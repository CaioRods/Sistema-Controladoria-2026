-- =====================================================================
-- Controladoria — 013: API pública de leitura e webhooks por empresa
--
-- Rode DEPOIS da 004..008 e da 009 (modelo relacional). A 012 (fiscal) é
-- opcional: o evento "nota.divergente" só aparece quando ela existir.
-- Numa transação só; pode ser rodado mais de uma vez sem mudar nada.
--
-- O que faz:
--   1. api_tokens: tokens de leitura da API (/api/v1) por empresa. O banco
--      guarda SÓ o hash SHA-256; o token aparece uma única vez, na criação.
--      api_uso: contador por minuto (limite de requisições por token).
--   2. webhooks + webhook_entregas: a empresa cadastra endereços https que
--      recebem eventos; cada evento vira uma "entrega" numa fila (outbox)
--      que a Vercel envia com assinatura HMAC e reenvio com espera.
--   3. Gatilho aw_eventos_integracoes (AFTER INSERT ON aw_eventos, da 009):
--      enfileira as entregas dos webhooks ativos que assinam o tipo.
--      O gatilho NUNCA impede o evento (erro vira aviso no log).
--   4. Funções para a tela "API e webhooks" (administrador) e para o servidor
--      (chave de serviço): autenticar token, reservar e concluir entregas.
--
-- Tudo só vale para empresa com o módulo "api" (tokens) ou "webhooks"
-- (webhooks) no plano. A Wilson (módulos ["*"]) tem os dois.
--
-- Como desfazer: supabase/rollback/013_desfazer.sql (não toca em app_data).
--
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================

begin;

do $$
begin
    if to_regprocedure('public.aw_pode(text,uuid)') is null then
        raise exception 'Rode 004 a 008 antes desta migração.';
    end if;
    if to_regclass('public.aw_eventos') is null then
        raise exception 'Rode a 009 (modelo relacional) antes desta migração.';
    end if;
end $$;

-- ---------------------------------------------------------------------
-- 0. Versão e catálogo de eventos públicos
-- ---------------------------------------------------------------------
create or replace function public.aw_integracoes_eventos()
returns text[]
language sql
immutable
set search_path = ''
as $$
    select array['mapas.status', 'caminhoes.status', 'compra.aprovada', 'requisicao.atendida', 'nota.divergente']::text[];
$$;

create or replace function public.aw_integracoes_versao()
returns jsonb
language sql
stable
set search_path = ''
as $$
    select jsonb_build_object('versao', 13, 'eventos', to_jsonb(public.aw_integracoes_eventos()));
$$;

-- A empresa tem o módulo? Usa tenant_tem_modulo (011) quando existir;
-- senão lê tenants.modulos (["*"] = todos).
create or replace function public._aw_int_modulo(p_tenant uuid, p_modulo text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v boolean;
begin
    if p_tenant is null then
        return false;
    end if;
    if to_regprocedure('public.tenant_tem_modulo(text,uuid)') is not null then
        begin
            execute 'select public.tenant_tem_modulo($1, $2)' into v using p_modulo, p_tenant;
            return coalesce(v, false);
        exception when others then
            v := null; -- cai na leitura direta
        end;
    end if;
    select (t.modulos ? '*') or (t.modulos ? p_modulo) into v from public.tenants t where t.id = p_tenant;
    return coalesce(v, false);
end;
$$;

-- Hash do token (igual ao tokenHash do Node: sha256 em hex do texto UTF-8)
create or replace function public._aw_int_hash(p_texto text)
returns text
language sql
immutable
set search_path = ''
as $$
    select encode(sha256(convert_to(coalesce(p_texto, ''), 'UTF8')), 'hex');
$$;

-- Texto aleatório (hex, 64 caracteres = 256 bits) sem depender de extensão
create or replace function public._aw_int_aleatorio()
returns text
language sql
volatile
set search_path = ''
as $$
    select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
$$;

-- Administrador que pode mexer em integrações (segundo fator quando exigido)
create or replace function public._aw_int_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.aw_admin_efetivo() and public.aw_mfa_ok() and public.tenant_liberado();
$$;

-- Endereço de webhook aceitável: só https, sem usuário/senha na URL,
-- sem localhost, rede interna ou IP privado (contra SSRF). O servidor
-- confere de novo na hora de enviar (inclusive o IP resolvido pelo DNS).
create or replace function public._aw_webhook_url_ok(p_url text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
    v_host text;
    v_ip inet;
begin
    if p_url is null or length(p_url) > 500 then
        return false;
    end if;
    if p_url !~* '^https://[a-z0-9.-]+(:[0-9]{1,5})?(/[^[:space:]]*)?$' then
        return false;
    end if;
    v_host := lower(substring(p_url from '^https://([^/:?#]+)'));
    if v_host is null or v_host = '' or v_host !~ '\.' then
        return false;
    end if;
    if v_host = 'localhost' or v_host ~ '\.(localhost|local|internal|lan|home|corp|intranet)$' then
        return false;
    end if;
    if v_host ~ '^[0-9.]+$' then
        begin
            v_ip := v_host::inet;
        exception when others then
            return false;
        end;
        if v_ip << '0.0.0.0/8'::inet or v_ip << '10.0.0.0/8'::inet or v_ip << '100.64.0.0/10'::inet
           or v_ip << '127.0.0.0/8'::inet or v_ip << '169.254.0.0/16'::inet or v_ip << '172.16.0.0/12'::inet
           or v_ip << '192.168.0.0/16'::inet or v_ip << '192.0.0.0/24'::inet or v_ip << '198.18.0.0/15'::inet
           or v_ip >= '224.0.0.0'::inet then
            return false;
        end if;
    end if;
    return true;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. Tokens da API
-- ---------------------------------------------------------------------
create table if not exists public.api_tokens (
    id             uuid primary key default gen_random_uuid(),
    tenant_id      uuid not null references public.tenants (id) on delete cascade,
    nome           text not null check (length(nome) between 1 and 80),
    prefixo        text not null,                  -- começo do token, para reconhecer na lista
    hash           text not null unique,           -- sha256 (hex) do token
    escopos        text[] not null default array['leitura']::text[]
                   check (escopos <@ array['leitura']::text[] and cardinality(escopos) > 0),
    criado_por     uuid,
    criado_em      timestamptz not null default now(),
    ultimo_uso_em  timestamptz,
    revogado_em    timestamptz
);
create index if not exists api_tokens_tenant on public.api_tokens (tenant_id, criado_em desc);

create table if not exists public.api_uso (
    token_id  uuid not null references public.api_tokens (id) on delete cascade,
    minuto    timestamptz not null,
    n         integer not null default 0,
    primary key (token_id, minuto)
);

alter table public.api_tokens enable row level security;
alter table public.api_uso enable row level security;
revoke all on public.api_tokens from anon, authenticated;
revoke all on public.api_uso from anon, authenticated;
-- Sem política: a tela usa as funções abaixo; o servidor usa a chave de serviço.

create or replace function public.api_token_criar(p_nome text, p_escopos text[] default array['leitura']::text[])
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_tenant uuid := public.current_tenant();
    v_token text;
    v_nome text := btrim(coalesce(p_nome, ''));
    v_escopos text[] := coalesce(p_escopos, array['leitura']::text[]);
begin
    if not public._aw_int_admin() then
        raise exception 'Só o administrador da empresa cria tokens da API.' using errcode = '42501';
    end if;
    if not public._aw_int_modulo(v_tenant, 'api') then
        raise exception 'A API não faz parte do plano desta empresa.' using errcode = '42501';
    end if;
    if v_nome = '' then
        raise exception 'Dê um nome ao token (ex.: "BI da diretoria").';
    end if;
    if cardinality(v_escopos) = 0 or not (v_escopos <@ array['leitura']::text[]) then
        raise exception 'Escopo inválido: nesta versão a API é só de leitura.';
    end if;
    if (select count(*) from public.api_tokens where tenant_id = v_tenant and revogado_em is null) >= 20 then
        raise exception 'Limite de 20 tokens ativos. Revogue um que não usa mais.';
    end if;
    v_token := 'awk_' || public._aw_int_aleatorio();
    insert into public.api_tokens (tenant_id, nome, prefixo, hash, escopos, criado_por)
    values (v_tenant, left(v_nome, 80), left(v_token, 12), public._aw_int_hash(v_token), v_escopos, auth.uid());
    return v_token;
end;
$$;

create or replace function public.api_token_revogar(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    n integer;
begin
    if not public._aw_int_admin() then
        raise exception 'Só o administrador da empresa revoga tokens da API.' using errcode = '42501';
    end if;
    update public.api_tokens set revogado_em = now()
     where id = p_id and tenant_id = public.current_tenant() and revogado_em is null;
    get diagnostics n = row_count;
    return n > 0;
end;
$$;

create or replace function public.api_tokens_listar()
returns table (id uuid, nome text, prefixo text, escopos text[], criado_em timestamptz,
               ultimo_uso_em timestamptz, revogado_em timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Acesso negado.' using errcode = '42501';
    end if;
    return query
        select t.id, t.nome, t.prefixo, t.escopos, t.criado_em, t.ultimo_uso_em, t.revogado_em
          from public.api_tokens t
         where t.tenant_id = public.current_tenant()
         order by t.revogado_em is not null, t.criado_em desc;
end;
$$;

-- Servidor (chave de serviço): confere o token pelo hash, conta o uso do
-- minuto e devolve a empresa. Token revogado não conta uso.
create or replace function public.api_token_autenticar(p_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v public.api_tokens%rowtype;
    v_minuto timestamptz := date_trunc('minute', now());
    v_n integer;
    v_tenant jsonb;
begin
    select * into v from public.api_tokens where hash = p_hash;
    if not found then
        return null;
    end if;
    select jsonb_build_object('id', t.id, 'slug', t.slug, 'nome', t.nome,
                              'status', public.tenant_status_efetivo(t.id), 'plano', t.plano,
                              'modulos', t.modulos, 'padrao', t.padrao)
      into v_tenant
      from public.tenants t where t.id = v.tenant_id;
    if v.revogado_em is not null then
        return jsonb_build_object('id', v.id, 'tenant_id', v.tenant_id, 'escopos', to_jsonb(v.escopos),
                                  'revogado', true, 'uso_minuto', 0, 'tenant', v_tenant);
    end if;
    insert into public.api_uso as u (token_id, minuto, n) values (v.id, v_minuto, 1)
        on conflict (token_id, minuto) do update set n = u.n + 1
        returning u.n into v_n;
    if v_n = 1 then
        delete from public.api_uso where token_id = v.id and minuto < v_minuto - interval '10 minutes';
    end if;
    update public.api_tokens set ultimo_uso_em = now()
     where id = v.id and (ultimo_uso_em is null or ultimo_uso_em < now() - interval '1 minute');
    return jsonb_build_object('id', v.id, 'tenant_id', v.tenant_id, 'nome', v.nome, 'escopos', to_jsonb(v.escopos),
                              'revogado', false, 'uso_minuto', v_n, 'tenant', v_tenant);
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Webhooks e fila de entregas (outbox)
-- ---------------------------------------------------------------------
create table if not exists public.webhooks (
    id             uuid primary key default gen_random_uuid(),
    tenant_id      uuid not null references public.tenants (id) on delete cascade,
    url            text not null check (public._aw_webhook_url_ok(url)),
    eventos        text[] not null check (cardinality(eventos) > 0),
    descricao      text not null default '',
    segredo        text not null,                  -- chave do HMAC (o servidor assina com ela)
    ativo          boolean not null default true,
    criado_por     uuid,
    criado_em      timestamptz not null default now(),
    atualizado_em  timestamptz not null default now()
);
create index if not exists webhooks_tenant on public.webhooks (tenant_id) where ativo;

create table if not exists public.webhook_entregas (
    id           bigint generated always as identity primary key,
    tenant_id    uuid not null references public.tenants (id) on delete cascade,
    webhook_id   uuid not null references public.webhooks (id) on delete cascade,
    evento_id    bigint,                           -- aw_eventos.id (nulo no teste manual)
    tipo         text not null,
    corpo        jsonb not null,
    tentativas   integer not null default 0,
    proxima_em   timestamptz not null default now(),
    status       text not null default 'pendente' check (status in ('pendente', 'entregue', 'falhou')),
    ultimo_http  integer,
    ultimo_erro  text,
    criado_em    timestamptz not null default now(),
    entregue_em  timestamptz,
    unique (webhook_id, evento_id)
);
create index if not exists webhook_entregas_fila on public.webhook_entregas (proxima_em, id) where status = 'pendente';
create index if not exists webhook_entregas_tenant on public.webhook_entregas (tenant_id, criado_em desc);

alter table public.webhooks enable row level security;
alter table public.webhook_entregas enable row level security;
revoke all on public.webhooks from anon, authenticated;
revoke all on public.webhook_entregas from anon, authenticated;

-- Corpo enviado ao cliente (o mesmo formato no gatilho e no teste manual)
create or replace function public._aw_webhook_corpo(p_evento_id bigint, p_tenant uuid, p_tipo text, p_entidade text,
                                                   p_entidade_id text, p_dados jsonb, p_quando timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select jsonb_build_object(
        'id', 'evt_' || coalesce(p_evento_id::text, 'teste_' || public._aw_int_aleatorio()),
        'tipo', p_tipo,
        'criado_em', to_char(p_quando at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'empresa', (select t.slug from public.tenants t where t.id = p_tenant),
        'entidade', p_entidade,
        'entidade_id', p_entidade_id,
        'dados', coalesce(p_dados, '{}'::jsonb)
    );
$$;

create or replace function public.webhook_salvar(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_tenant uuid := public.current_tenant();
    v_id uuid;
    v_url text := btrim(coalesce(p->>'url', ''));
    v_eventos text[];
    v_desc text := left(btrim(coalesce(p->>'descricao', '')), 200);
    v_ativo boolean := coalesce((p->>'ativo')::boolean, true);
    v_segredo text := null;
    v_existe boolean;
begin
    if not public._aw_int_admin() then
        raise exception 'Só o administrador da empresa cadastra webhooks.' using errcode = '42501';
    end if;
    if not public._aw_int_modulo(v_tenant, 'webhooks') then
        raise exception 'Webhooks não fazem parte do plano desta empresa.' using errcode = '42501';
    end if;
    if not public._aw_webhook_url_ok(v_url) then
        raise exception 'Endereço inválido: use https:// com um domínio público (nada de localhost ou rede interna).';
    end if;
    select coalesce(array_agg(distinct e order by e), array[]::text[]) into v_eventos
      from jsonb_array_elements_text(coalesce(p->'eventos', '[]'::jsonb)) e;
    if cardinality(v_eventos) = 0 then
        raise exception 'Escolha pelo menos um evento.';
    end if;
    if not (v_eventos <@ (public.aw_integracoes_eventos() || array['*']::text[])) then
        raise exception 'Evento desconhecido. Use: %', array_to_string(public.aw_integracoes_eventos(), ', ');
    end if;

    v_id := nullif(p->>'id', '')::uuid;
    if v_id is not null then
        select true into v_existe from public.webhooks where id = v_id and tenant_id = v_tenant;
        if not coalesce(v_existe, false) then
            raise exception 'Webhook não encontrado.';
        end if;
        if coalesce((p->>'novo_segredo')::boolean, false) then
            v_segredo := 'whsec_' || public._aw_int_aleatorio();
        end if;
        update public.webhooks
           set url = v_url, eventos = v_eventos, descricao = v_desc, ativo = v_ativo,
               segredo = coalesce(v_segredo, segredo), atualizado_em = now()
         where id = v_id and tenant_id = v_tenant;
    else
        if (select count(*) from public.webhooks where tenant_id = v_tenant) >= 10 then
            raise exception 'Limite de 10 webhooks por empresa.';
        end if;
        v_segredo := 'whsec_' || public._aw_int_aleatorio();
        insert into public.webhooks (tenant_id, url, eventos, descricao, segredo, ativo, criado_por)
        values (v_tenant, v_url, v_eventos, v_desc, v_segredo, v_ativo, auth.uid())
        returning id into v_id;
    end if;
    -- o segredo só volta na criação ou quando é trocado
    return jsonb_build_object('id', v_id) || case when v_segredo is null then '{}'::jsonb
                                                  else jsonb_build_object('segredo', v_segredo) end;
end;
$$;

create or replace function public.webhook_excluir(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    n integer;
begin
    if not public._aw_int_admin() then
        raise exception 'Só o administrador da empresa exclui webhooks.' using errcode = '42501';
    end if;
    delete from public.webhooks where id = p_id and tenant_id = public.current_tenant();
    get diagnostics n = row_count;
    return n > 0;
end;
$$;

create or replace function public.webhooks_listar()
returns table (id uuid, url text, eventos text[], descricao text, ativo boolean, criado_em timestamptz,
               atualizado_em timestamptz, pendentes bigint, falhas bigint, ultima_entrega timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Acesso negado.' using errcode = '42501';
    end if;
    return query
        select w.id, w.url, w.eventos, w.descricao, w.ativo, w.criado_em, w.atualizado_em,
               (select count(*) from public.webhook_entregas e where e.webhook_id = w.id and e.status = 'pendente'),
               (select count(*) from public.webhook_entregas e where e.webhook_id = w.id and e.status = 'falhou'),
               (select max(e.entregue_em) from public.webhook_entregas e where e.webhook_id = w.id)
          from public.webhooks w
         where w.tenant_id = public.current_tenant()
         order by w.criado_em;
end;
$$;

create or replace function public.webhook_entregas_listar(p_limite integer default 100)
returns table (id bigint, webhook_id uuid, url text, tipo text, status text, tentativas integer,
               ultimo_http integer, ultimo_erro text, criado_em timestamptz, proxima_em timestamptz,
               entregue_em timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Acesso negado.' using errcode = '42501';
    end if;
    return query
        select e.id, e.webhook_id, w.url, e.tipo, e.status, e.tentativas, e.ultimo_http, e.ultimo_erro,
               e.criado_em, e.proxima_em, e.entregue_em
          from public.webhook_entregas e
          join public.webhooks w on w.id = e.webhook_id
         where e.tenant_id = public.current_tenant()
         order by e.id desc
         limit greatest(1, least(coalesce(p_limite, 100), 500));
end;
$$;

-- Manda um evento de teste ("teste.ping") para o webhook
create or replace function public.webhook_testar(p_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_tenant uuid := public.current_tenant();
    v_id bigint;
begin
    if not public._aw_int_admin() then
        raise exception 'Só o administrador da empresa testa webhooks.' using errcode = '42501';
    end if;
    if not exists (select 1 from public.webhooks where id = p_id and tenant_id = v_tenant) then
        raise exception 'Webhook não encontrado.';
    end if;
    insert into public.webhook_entregas (tenant_id, webhook_id, evento_id, tipo, corpo)
    values (v_tenant, p_id, null, 'teste.ping',
            public._aw_webhook_corpo(null, v_tenant, 'teste.ping', 'webhooks', p_id::text,
                                     jsonb_build_object('mensagem', 'Teste enviado pela tela API e webhooks.'), now()))
    returning id into v_id;
    return v_id;
end;
$$;

-- Põe uma entrega que falhou de volta na fila
create or replace function public.webhook_reenviar(p_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    n integer;
begin
    if not public._aw_int_admin() then
        raise exception 'Só o administrador da empresa reenvia entregas.' using errcode = '42501';
    end if;
    update public.webhook_entregas
       set status = 'pendente', tentativas = 0, proxima_em = now(), ultimo_erro = null
     where id = p_id and tenant_id = public.current_tenant() and status <> 'pendente';
    get diagnostics n = row_count;
    return n > 0;
end;
$$;

-- Servidor: reserva as próximas entregas (trava por 5 minutos para dois
-- envios ao mesmo tempo não mandarem a mesma entrega).
create or replace function public.webhook_entregas_reservar(p_limite integer default 50)
returns table (id bigint, tenant_id uuid, webhook_id uuid, tipo text, corpo jsonb, tentativas integer,
               url text, segredo text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
    return query
        with alvo as (
            select e.id
              from public.webhook_entregas e
              join public.webhooks w on w.id = e.webhook_id and w.ativo
             where e.status = 'pendente' and e.proxima_em <= now()
             order by e.proxima_em, e.id
             limit greatest(1, least(coalesce(p_limite, 50), 200))
               for update of e skip locked
        ), upd as (
            update public.webhook_entregas e
               set proxima_em = now() + interval '5 minutes'
              from alvo
             where e.id = alvo.id
            returning e.id, e.tenant_id, e.webhook_id, e.tipo, e.corpo, e.tentativas
        )
        select u.id, u.tenant_id, u.webhook_id, u.tipo, u.corpo, u.tentativas, w.url, w.segredo
          from upd u
          join public.webhooks w on w.id = u.webhook_id
         order by u.id;
end;
$$;

-- Servidor: apaga entregas concluídas com mais de 30 dias
create or replace function public.webhook_entregas_limpar()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    n integer;
begin
    delete from public.webhook_entregas
     where status in ('entregue', 'falhou') and criado_em < now() - interval '30 days';
    get diagnostics n = row_count;
    return n;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Gatilho: evento da 009 vira entrega para quem assina
-- ---------------------------------------------------------------------
create or replace function public.aw_eventos_integracoes_fn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    begin
        if new.tenant_id is null or not (new.tipo = any (public.aw_integracoes_eventos())) then
            return null;
        end if;
        if not exists (select 1 from public.webhooks w where w.tenant_id = new.tenant_id and w.ativo) then
            return null;
        end if;
        if not public._aw_int_modulo(new.tenant_id, 'webhooks') then
            return null;
        end if;
        insert into public.webhook_entregas (tenant_id, webhook_id, evento_id, tipo, corpo)
        select new.tenant_id, w.id, new.id, new.tipo,
               public._aw_webhook_corpo(new.id, new.tenant_id, new.tipo, new.entidade, new.entidade_id,
                                        new.dados, coalesce(new.criado_em, now()))
          from public.webhooks w
         where w.tenant_id = new.tenant_id and w.ativo
           and (new.tipo = any (w.eventos) or '*' = any (w.eventos))
        on conflict (webhook_id, evento_id) do nothing;
    exception when others then
        raise warning 'aw_eventos_integracoes: % (evento % ignorado pelos webhooks)', sqlerrm, new.id;
    end;
    return null;
end;
$$;

drop trigger if exists aw_eventos_integracoes on public.aw_eventos;
create trigger aw_eventos_integracoes
    after insert on public.aw_eventos
    for each row execute function public.aw_eventos_integracoes_fn();

-- ---------------------------------------------------------------------
-- 4. Permissões das funções
-- ---------------------------------------------------------------------
revoke all on function public._aw_int_modulo(uuid, text) from public, anon, authenticated;
revoke all on function public._aw_int_admin() from public, anon, authenticated;
revoke all on function public._aw_int_aleatorio() from public, anon, authenticated;
revoke all on function public._aw_webhook_corpo(bigint, uuid, text, text, text, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.aw_eventos_integracoes_fn() from public, anon, authenticated;

revoke all on function public.api_token_autenticar(text) from public, anon, authenticated;
revoke all on function public.webhook_entregas_reservar(integer) from public, anon, authenticated;
revoke all on function public.webhook_entregas_limpar() from public, anon, authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function public.api_token_autenticar(text) to service_role;
        grant execute on function public.webhook_entregas_reservar(integer) to service_role;
        grant execute on function public.webhook_entregas_limpar() to service_role;
        grant select, insert, update, delete on public.api_tokens, public.api_uso, public.webhooks,
              public.webhook_entregas to service_role;
    end if;
end $$;

revoke all on function public.api_token_criar(text, text[]) from public, anon;
revoke all on function public.api_token_revogar(uuid) from public, anon;
revoke all on function public.api_tokens_listar() from public, anon;
revoke all on function public.webhook_salvar(jsonb) from public, anon;
revoke all on function public.webhook_excluir(uuid) from public, anon;
revoke all on function public.webhooks_listar() from public, anon;
revoke all on function public.webhook_entregas_listar(integer) from public, anon;
revoke all on function public.webhook_testar(uuid) from public, anon;
revoke all on function public.webhook_reenviar(bigint) from public, anon;
grant execute on function public.api_token_criar(text, text[]) to authenticated;
grant execute on function public.api_token_revogar(uuid) to authenticated;
grant execute on function public.api_tokens_listar() to authenticated;
grant execute on function public.webhook_salvar(jsonb) to authenticated;
grant execute on function public.webhook_excluir(uuid) to authenticated;
grant execute on function public.webhooks_listar() to authenticated;
grant execute on function public.webhook_entregas_listar(integer) to authenticated;
grant execute on function public.webhook_testar(uuid) to authenticated;
grant execute on function public.webhook_reenviar(bigint) to authenticated;
grant execute on function public.aw_integracoes_versao() to anon, authenticated;
grant execute on function public.aw_integracoes_eventos() to anon, authenticated;

-- ---------------------------------------------------------------------
-- Conferência
-- ---------------------------------------------------------------------
do $$
begin
    if to_regclass('public.api_tokens') is null or to_regclass('public.webhooks') is null
       or to_regclass('public.webhook_entregas') is null or to_regclass('public.api_uso') is null then
        raise exception '013: faltou criar alguma tabela.';
    end if;
    if not exists (select 1 from pg_trigger where tgname = 'aw_eventos_integracoes' and not tgisinternal) then
        raise exception '013: gatilho aw_eventos_integracoes não foi criado.';
    end if;
    if (select bool_and(relrowsecurity) from pg_class
         where oid in ('public.api_tokens'::regclass, 'public.api_uso'::regclass,
                       'public.webhooks'::regclass, 'public.webhook_entregas'::regclass)) is not true then
        raise exception '013: RLS desligado em alguma tabela.';
    end if;
    if public._aw_webhook_url_ok('http://exemplo.com.br/x') or public._aw_webhook_url_ok('https://127.0.0.1/x')
       or public._aw_webhook_url_ok('https://10.0.0.5/x') or not public._aw_webhook_url_ok('https://exemplo.com.br/hook') then
        raise exception '013: conferência de URL do webhook errada.';
    end if;
    raise notice '013 ok: API de leitura e webhooks. Versão: %', public.aw_integracoes_versao();
end $$;

commit;
