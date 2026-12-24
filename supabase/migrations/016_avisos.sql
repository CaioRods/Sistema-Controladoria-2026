-- =====================================================================
-- 016 - Avisos fora da tela (rodada 4, tópico AVISOS)
--
-- O que esta migração cria:
--   * avisos                 -> um aviso por usuário (sino do sistema e e-mail)
--   * avisos_preferencias    -> o que cada usuário quer ver na tela e receber por e-mail
--   * aw_avisos_versao()     -> detecção pelo site (16)
--   * aw_avisos_tipos()      -> catálogo dos tipos de aviso
--   * avisos_meus(), avisos_marcar_lidos(), avisos_preferencias_salvar(),
--     avisos_preferencias_minhas()               -> usadas pelo site (usuário logado)
--   * avisos_varrer(), avisos_email_pendentes(), avisos_email_marcar()
--                                                -> só a tarefa agendada (service_role)
--   * gatilho aw_eventos_avisos em aw_eventos (da 009): compra criada avisa
--     quem aprova, nota divergente avisa o recebimento, mapa com divergência
--     avisa o encarregado, decisão de compra e requisição atendida avisam
--     quem pediu.
--
-- Nada aqui altera o app_data: os avisos só LEEM as listas. Sem a 009 (tabela
-- aw_eventos) a migração roda do mesmo jeito e o gatilho fica para depois:
-- rode a 016 de novo depois da 009 para ligá-lo. Os avisos de prazo (SLA de
-- chamado e compra parada) e de mapa com divergência também saem pela tarefa
-- avisos.sla (api/_tarefas/avisos.js), que chama avisos_varrer().
--
-- Exige 004 a 008. Pode ser rodada mais de uma vez. Desfazer:
-- supabase/rollback/016_desfazer.sql.
--
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================
begin;

do $$
begin
    if to_regprocedure('public.aw_pode(text,uuid)') is null then
        raise exception 'Rode 004 a 008 antes desta migração.';
    end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. Versão e catálogo
-- ---------------------------------------------------------------------
create or replace function public.aw_avisos_versao()
returns integer
language sql
immutable
set search_path = ''
as $$ select 16 $$;

-- "email" = valor padrão da preferência de e-mail para quem nunca escolheu
create or replace function public.aw_avisos_tipos()
returns jsonb
language sql
immutable
set search_path = ''
as $$
select $json$[
  {"tipo": "compra.aprovar",      "titulo": "Compra aguardando a minha aprovação",        "email": true},
  {"tipo": "compra.atrasada",     "titulo": "Compra parada na aprovação há mais de 24 h", "email": true},
  {"tipo": "compra.decisao",      "titulo": "Decisão sobre a compra que eu pedi",         "email": false},
  {"tipo": "requisicao.atendida", "titulo": "Requisição minha atendida ou recusada",      "email": false},
  {"tipo": "chamado.sla",         "titulo": "Chamado com prazo (SLA) vencido",            "email": true},
  {"tipo": "nota.divergente",     "titulo": "Nota fiscal com divergência",                "email": true},
  {"tipo": "mapa.divergente",     "titulo": "Mapa cego com divergência pendente",         "email": true}
]$json$::jsonb;
$$;

-- ---------------------------------------------------------------------
-- 2. Tabelas
-- ---------------------------------------------------------------------
create table if not exists public.avisos (
    id           bigserial primary key,
    tenant_id    uuid not null references public.tenants (id) on delete cascade,
    usuario_id   uuid null references public.profiles (id) on delete cascade,
    perfil       text null,              -- a quem se destinava (ex.: perm:mapas.tratar, perfil:encarregado)
    tipo         text not null,
    titulo       text not null,
    texto        text not null default '',
    link         text null,              -- id da tela (window.navTo)
    entidade     text null,
    entidade_id  text null,
    chave        text null,              -- evita aviso repetido para o mesmo fato
    criado_em    timestamptz not null default now(),
    lido_em      timestamptz null,
    email_em     timestamptz null
);
create unique index if not exists avisos_chave_unica on public.avisos (tenant_id, usuario_id, chave) where chave is not null;
create index if not exists avisos_usuario on public.avisos (tenant_id, usuario_id, criado_em desc);
create index if not exists avisos_email_pendente on public.avisos (criado_em) where email_em is null and lido_em is null;

create table if not exists public.avisos_preferencias (
    tenant_id     uuid not null references public.tenants (id) on delete cascade,
    usuario_id    uuid not null references public.profiles (id) on delete cascade,
    tipo          text not null,         -- um tipo do catálogo ou "*" (todos)
    tela          boolean not null default true,
    email         boolean not null default false,
    atualizado_em timestamptz not null default now(),
    primary key (tenant_id, usuario_id, tipo)
);

alter table public.avisos enable row level security;
alter table public.avisos_preferencias enable row level security;

drop policy if exists avisos_ler_meus on public.avisos;
create policy avisos_ler_meus on public.avisos
    for select to authenticated
    using (usuario_id = auth.uid() and tenant_id = public.current_tenant() and public.tenant_pode_ler());

drop policy if exists avisos_pref_ler_minhas on public.avisos_preferencias;
create policy avisos_pref_ler_minhas on public.avisos_preferencias
    for select to authenticated
    using (usuario_id = auth.uid() and tenant_id = public.current_tenant());

-- Ninguém grava direto: só as funções abaixo (security definer).
revoke all on public.avisos, public.avisos_preferencias from anon;
revoke insert, update, delete, truncate on public.avisos, public.avisos_preferencias from authenticated;
grant select on public.avisos, public.avisos_preferencias to authenticated;
revoke all on sequence public.avisos_id_seq from anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Auxiliares internos
-- ---------------------------------------------------------------------
-- Número sem quebrar com texto ruim ("1.234,50" ou "1234.5")
create or replace function public._avisos_num(p text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare v text := trim(coalesce(p, ''));
begin
    if v = '' then return null; end if;
    if position(',' in v) > 0 then v := replace(replace(v, '.', ''), ',', '.'); end if;
    return v::numeric;
exception when others then
    return null;
end;
$$;

-- Os horários do sistema são gravados no relógio de Brasília com "Z" no fim
-- (getBrazilTime): lê como hora local, sem converter de novo.
create or replace function public._avisos_hora(p text)
returns timestamp
language plpgsql
immutable
set search_path = ''
as $$
begin
    if p is null or trim(p) = '' then return null; end if;
    return regexp_replace(trim(p), '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$', '')::timestamp;
exception when others then
    return null;
end;
$$;

create or replace function public._avisos_dinheiro(p numeric)
returns text
language sql
immutable
set search_path = ''
as $$
    select case when p is null then '' else 'R$ ' || replace(replace(replace(to_char(p, 'FM999G999G999G990D00'), ',', '#'), '.', ','), '#', '.') end;
$$;

-- Preferência efetiva (tipo exato, depois "*", depois o padrão do catálogo)
create or replace function public._avisos_pref(p_tenant uuid, p_usuario uuid, p_tipo text, out tela boolean, out email boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare r record;
begin
    select ap.tela, ap.email into r from public.avisos_preferencias ap
     where ap.tenant_id = p_tenant and ap.usuario_id = p_usuario and ap.tipo = p_tipo;
    if found then tela := r.tela; email := r.email; return; end if;
    select ap.tela, ap.email into r from public.avisos_preferencias ap
     where ap.tenant_id = p_tenant and ap.usuario_id = p_usuario and ap.tipo = '*';
    if found then tela := r.tela; email := r.email; return; end if;
    tela := true;
    email := coalesce((select (x.value->>'email')::boolean from jsonb_array_elements(public.aw_avisos_tipos()) x
                        where x.value->>'tipo' = p_tipo limit 1), false);
end;
$$;

-- Um registro de uma lista do app_data (a fonte da verdade nesta rodada)
create or replace function public._avisos_registro(p_tenant uuid, p_chave text, p_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select x.value
      from public.app_data a,
           jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) x
     where a.tenant_id = p_tenant and a.key = p_chave and x.value->>'id' = p_id
     limit 1;
$$;

-- Itens de uma lista: da tabela da 009 quando existir (mais leve), senão do app_data
create or replace function public._avisos_itens(p_tenant uuid, p_tabela text, p_chave text)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if p_tabela is not null and to_regclass('public.' || p_tabela) is not null then
        begin
            return query execute format('select t.dados from public.%I t where t.tenant_id = $1 and t.excluido_em is null', p_tabela)
                using p_tenant;
            return;
        exception when others then
            null;  -- colunas diferentes do contrato: lê do app_data
        end;
    end if;
    return query
        select x.value
          from public.app_data a,
               jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) x
         where a.tenant_id = p_tenant and a.key = p_chave;
end;
$$;

-- Usuários (da empresa) de cada alvo:
--   usuario:<login>    -> a pessoa
--   perfil:<nome>      -> cargo (admin, encarregado) ou perfil derivado do setor (compras, financeiro...)
--   perm:<modulo.acao> -> quem tem a permissão (mesma regra do aw_pode da 007)
create or replace function public._avisos_usuarios(p_tenant uuid, p_alvos text[])
returns setof uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_alvo text;
    v_tipo text;
    v_val  text;
    v_old  text := coalesce(current_setting('request.jwt.claim.sub', true), '');
    v_ids  uuid[] := '{}';
    v_ok   boolean;
    p      record;
begin
    foreach v_alvo in array coalesce(p_alvos, '{}'::text[]) loop
        v_tipo := split_part(v_alvo, ':', 1);
        v_val := substr(v_alvo, length(v_tipo) + 2);
        if coalesce(v_val, '') = '' then continue; end if;
        if v_tipo = 'usuario' then
            v_ids := v_ids || array(select pr.id from public.profiles pr
                                     where pr.tenant_id = p_tenant and pr.active and lower(pr.username) = lower(v_val));
        elsif v_tipo = 'perfil' then
            v_ids := v_ids || array(select pr.id from public.profiles pr
                                     where pr.tenant_id = p_tenant and pr.active
                                       and (lower(pr.role) = lower(v_val)
                                            or public.aw_perfil_derivado(pr.role, pr.sector, pr.sub_type) = lower(v_val))
                                     order by pr.created_at limit 500);
        elsif v_tipo = 'perm' then
            -- avalia o aw_pode "como" cada usuário e devolve o usuário logado no fim
            for p in select pr.id from public.profiles pr
                      where pr.tenant_id = p_tenant and pr.active order by pr.created_at limit 500 loop
                perform set_config('request.jwt.claim.sub', p.id::text, true);
                begin
                    v_ok := public.aw_pode(v_val, p_tenant);
                exception when others then
                    v_ok := false;
                end;
                if v_ok then v_ids := v_ids || p.id; end if;
            end loop;
            perform set_config('request.jwt.claim.sub', v_old, true);
        end if;
    end loop;
    return query select distinct u from unnest(v_ids) u;
exception when others then
    perform set_config('request.jwt.claim.sub', v_old, true);
    raise;
end;
$$;

-- Cria o aviso para cada usuário dos alvos (sem repetir pela chave).
-- p_reserva: alvo usado quando os alvos não acham ninguém.
-- p_excluir: login que não recebe (quem pediu não aprova a própria compra).
create or replace function public._avisos_criar(
    p_tenant uuid, p_alvos text[], p_tipo text, p_titulo text, p_texto text,
    p_link text, p_entidade text, p_entidade_id text, p_chave text,
    p_reserva text default null, p_excluir text default null)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_ids   uuid[];
    v_u     uuid;
    v_pref  record;
    v_n     integer;
    v_total integer := 0;
    v_excl  uuid := null;
begin
    if p_tenant is null then return 0; end if;
    if p_excluir is not null and trim(p_excluir) <> '' then
        select pr.id into v_excl from public.profiles pr
         where pr.tenant_id = p_tenant and lower(pr.username) = lower(trim(p_excluir)) limit 1;
    end if;
    v_ids := array(select u from public._avisos_usuarios(p_tenant, p_alvos) u where v_excl is null or u <> v_excl);
    if coalesce(array_length(v_ids, 1), 0) = 0 and p_reserva is not null then
        v_ids := array(select u from public._avisos_usuarios(p_tenant, array[p_reserva]) u where v_excl is null or u <> v_excl);
    end if;
    foreach v_u in array coalesce(v_ids, '{}'::uuid[]) loop
        select * into v_pref from public._avisos_pref(p_tenant, v_u, p_tipo);
        if not (coalesce(v_pref.tela, true) or coalesce(v_pref.email, false)) then continue; end if;
        insert into public.avisos (tenant_id, usuario_id, perfil, tipo, titulo, texto, link, entidade, entidade_id, chave)
        values (p_tenant, v_u, array_to_string(p_alvos, ','), p_tipo, left(coalesce(p_titulo, ''), 200),
                left(coalesce(p_texto, ''), 600), p_link, p_entidade, p_entidade_id, p_chave)
        on conflict (tenant_id, usuario_id, chave) where chave is not null do nothing;
        get diagnostics v_n = row_count;
        v_total := v_total + v_n;
    end loop;
    return v_total;
end;
$$;

-- Quem aprova o nível atual de uma compra (lista de alçadas do aw_setores_cfg,
-- a mesma regra do erp-requisicoes.js): os aprovadores do nível; sem lista, o
-- nível 1 vai para quem compra e os outros para o perfil com o nome do nível.
create or replace function public._avisos_compra_alvos(p_tenant uuid, p_compra jsonb, out alvos text[], out nivel integer, out nivel_nome text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_n   jsonb;
    v_cfg jsonb;
    v_alc jsonb;
begin
    alvos := '{}';
    select x.value into v_n
      from jsonb_array_elements(case when jsonb_typeof(p_compra->'niveis') = 'array' then p_compra->'niveis' else '[]'::jsonb end) with ordinality x(value, o)
     where coalesce(x.value->>'decisao', '') = ''
     order by x.o limit 1;
    nivel := coalesce((public._avisos_num(v_n->>'nivel'))::integer, 1);
    nivel_nome := coalesce(v_n->>'nome', 'Compras');
    v_cfg := public._avisos_registro(p_tenant, 'aw_setores_cfg', 'cfg');
    if jsonb_typeof(v_cfg->'alcadas') = 'array' then
        select x.value into v_alc from jsonb_array_elements(v_cfg->'alcadas') x
         where public._avisos_num(x.value->>'nivel') = nivel limit 1;
    end if;
    if jsonb_typeof(v_alc->'aprovadores') = 'array' and jsonb_array_length(v_alc->'aprovadores') > 0 then
        alvos := array(select 'usuario:' || trim(a.value) from jsonb_array_elements_text(v_alc->'aprovadores') a(value) where trim(a.value) <> '');
    elsif nivel = 1 then
        alvos := array['perm:requisicoes.comprar'];
    else
        alvos := array['perfil:' || lower(public.aw_perfil_derivado('user', nivel_nome, null)), 'perfil:' || lower(nivel_nome)];
    end if;
end;
$$;

create or replace function public._avisos_compra_aprovar(p_tenant uuid, c jsonb, p_tipo text)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    a   record;
    v_t text;
begin
    if c is null or c->>'status' is distinct from 'AGUARDANDO' then return 0; end if;
    select * into a from public._avisos_compra_alvos(p_tenant, c);
    v_t := concat_ws(' · ', nullif(c->>'setor', ''), nullif(c->>'fornecedorSugerido', ''),
                     nullif(public._avisos_dinheiro(public._avisos_num(c->>'total')), ''), 'nível ' || a.nivel_nome);
    return public._avisos_criar(
        p_tenant, a.alvos, p_tipo,
        case when p_tipo = 'compra.atrasada'
             then 'Compra nº ' || coalesce(c->>'numero', '?') || ' parada na aprovação há mais de 24 h'
             else 'Compra nº ' || coalesce(c->>'numero', '?') || ' aguardando a sua aprovação' end,
        v_t, 'requisicoes', 'compras', c->>'id', p_tipo || ':' || (c->>'id') || ':' || a.nivel,
        'perfil:admin', c->>'solicitante');
end;
$$;

create or replace function public._avisos_mapa(p_tenant uuid, m jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
    if m is null or jsonb_typeof(m->'divergence') is distinct from 'object'
       or upper(coalesce(m->'divergence'->>'status', '')) <> 'PENDENTE' then
        return 0;
    end if;
    return public._avisos_criar(
        p_tenant, array['perfil:encarregado'], 'mapa.divergente',
        'Mapa cego com divergência' || coalesce(' · placa ' || nullif(m->>'placa', ''), ''),
        concat_ws(' · ', nullif(m->>'setor', ''), left(nullif(m->'divergence'->>'reason', ''), 200)),
        'mapas', 'mapas', m->>'id', 'mapa.divergente:' || (m->>'id') || ':' || coalesce(m->'divergence'->>'date', ''),
        'perfil:admin', null);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Reação aos eventos da 009 (aw_eventos)
-- ---------------------------------------------------------------------
create or replace function public._avisos_de_evento(p_tenant uuid, p_tipo text, p_entidade text, p_id text, p_dados jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_para text := upper(coalesce(p_dados->>'para', ''));
    r      jsonb;
    v_n    integer := 0;
    v_num  text;
begin
    if p_tenant is null or p_tipo is null then return 0; end if;

    -- Compras: nova (ou que voltou a aguardar) avisa quem aprova o nível atual
    if p_tipo in ('compras.criado', 'compra.aprovada') or (p_tipo = 'compras.status' and v_para = 'AGUARDANDO') then
        r := coalesce(public._avisos_registro(p_tenant, 'aw_compras', p_id), case when p_dados ? 'status' then p_dados end);
        v_n := v_n + public._avisos_compra_aprovar(p_tenant, r, 'compra.aprovar');
    end if;
    -- Compras: aprovada ou reprovada avisa quem pediu
    if p_tipo in ('compra.aprovada', 'compra.reprovada') or (p_tipo = 'compras.status' and v_para in ('APROVADA', 'REPROVADA')) then
        r := coalesce(r, public._avisos_registro(p_tenant, 'aw_compras', p_id));
        if r is not null and r->>'status' in ('APROVADA', 'REPROVADA') and coalesce(r->>'solicitante', '') <> '' then
            v_n := v_n + public._avisos_criar(
                p_tenant, array['usuario:' || (r->>'solicitante')], 'compra.decisao',
                'Compra nº ' || coalesce(r->>'numero', '?') || case when r->>'status' = 'APROVADA' then ' aprovada' else ' reprovada' end,
                concat_ws(' · ', nullif(r->>'setor', ''), nullif(public._avisos_dinheiro(public._avisos_num(r->>'total')), '')),
                'requisicoes', 'compras', r->>'id', 'compra.decisao:' || (r->>'id') || ':' || (r->>'status'));
        end if;
    end if;
    -- Requisições: atendida, atendida em parte ou recusada avisa quem pediu
    if p_tipo = 'requisicao.atendida' or (p_tipo = 'requisicoes.status' and v_para in ('ATENDIDA', 'PARCIAL', 'RECUSADA')) then
        r := public._avisos_registro(p_tenant, 'aw_requisicoes', p_id);
        if r is not null and r->>'status' in ('ATENDIDA', 'PARCIAL', 'RECUSADA') and coalesce(r->>'solicitante', '') <> '' then
            v_n := v_n + public._avisos_criar(
                p_tenant, array['usuario:' || (r->>'solicitante')], 'requisicao.atendida',
                'Requisição nº ' || coalesce(r->>'numero', '?') || ' ' ||
                    case r->>'status' when 'ATENDIDA' then 'atendida' when 'PARCIAL' then 'atendida em parte' else 'recusada' end,
                concat_ws(' · ', nullif(r->>'setor', ''), 'por ' || nullif(r->>'atendidoPor', '')),
                'requisicoes', 'requisicoes', r->>'id', 'requisicao:' || (r->>'id') || ':' || (r->>'status'));
        end if;
    end if;
    -- Nota fiscal com divergência (FISCAL, 012): avisa o recebimento
    if p_tipo = 'nota.divergente' then
        r := public._avisos_registro(p_tenant, 'aw_nfe', p_id);
        v_num := coalesce(nullif(p_dados->>'numero', ''), r->>'numero', p_id);
        v_n := v_n + public._avisos_criar(
            p_tenant, array['perm:mapas.tratar'], 'nota.divergente',
            'NF ' || v_num || ' com divergência',
            coalesce(nullif(p_dados->>'resumo', ''),
                     nullif(concat_ws(' · ', nullif(coalesce(r->'emitente'->>'nome', p_dados->>'emitente'), ''),
                                      case when jsonb_typeof(p_dados->'alertas') = 'array'
                                           then jsonb_array_length(p_dados->'alertas') || ' alerta(s)' end), ''),
                     'Confira a nota no Portal de XML.'),
            'portal-xml', 'nfe', p_id, 'nota.divergente:' || p_id, 'perfil:admin', null);
    end if;
    -- Mapa cego: divergência pendente avisa o encarregado
    if p_tipo in ('mapas.criado', 'mapas.status', 'mapa.reaberto') then
        v_n := v_n + public._avisos_mapa(p_tenant, public._avisos_registro(p_tenant, 'mapas_cegos_v3', p_id));
    end if;
    return v_n;
end;
$$;

-- O gatilho nunca impede o evento: erro vira aviso no log do banco.
create or replace function public.aw_eventos_avisos_fn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    begin
        perform public._avisos_de_evento(new.tenant_id, new.tipo, new.entidade, new.entidade_id, coalesce(new.dados, '{}'::jsonb));
    exception when others then
        raise warning 'avisos: evento % não gerou aviso: %', new.tipo, sqlerrm;
    end;
    return null;
end;
$$;

do $$
begin
    if to_regclass('public.aw_eventos') is not null then
        execute 'drop trigger if exists aw_eventos_avisos on public.aw_eventos';
        execute 'create trigger aw_eventos_avisos after insert on public.aw_eventos for each row execute function public.aw_eventos_avisos_fn()';
    else
        raise notice 'Tabela aw_eventos (009) não existe: o gatilho dos avisos fica para depois. Rode a 016 de novo depois da 009.';
    end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. Varredura de prazos (tarefa agendada avisos.sla)
-- ---------------------------------------------------------------------
create or replace function public.avisos_varrer(p_agora timestamptz default now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    t        record;
    x        jsonb;
    v_local  timestamp;
    v_prazo  timestamp;
    v_ch     integer := 0;
    v_cp     integer := 0;
    v_mp     integer := 0;
    v_emp    integer := 0;
    v_mod    jsonb;
begin
    for t in select tt.id, tt.fuso, tt.modulos from public.tenants tt
              where public.tenant_status_efetivo(tt.id) <> 'suspenso' order by tt.criado_em loop
        v_emp := v_emp + 1;
        v_local := (p_agora at time zone coalesce(nullif(t.fuso, ''), 'America/Sao_Paulo'));
        v_mod := case when jsonb_typeof(t.modulos) = 'array' then t.modulos else '["*"]'::jsonb end;
        begin
            -- Chamados com prazo vencido (o prazo pausa enquanto AGUARDANDO)
            if v_mod ? '*' or v_mod ? 'chamados' then
                for x in select * from public._avisos_itens(t.id, 'chamados', 'aw_chamados') loop
                    continue when coalesce(x->>'status', '') in ('CONCLUIDO', 'CANCELADO', 'AGUARDANDO');
                    v_prazo := public._avisos_hora(x->>'abertoEm');
                    continue when v_prazo is null;
                    v_prazo := v_prazo + make_interval(mins => (coalesce(public._avisos_num(x->>'slaHoras'), 24) * 60
                                                               + coalesce(public._avisos_num(x->>'pausaMin'), 0))::integer);
                    continue when v_prazo >= v_local;
                    v_ch := v_ch + public._avisos_criar(
                        t.id, array_remove(array['perm:chamados.atender',
                                                 case when coalesce(x->>'responsavel', '') <> '' then 'usuario:' || (x->>'responsavel') end], null),
                        'chamado.sla',
                        'Chamado nº ' || coalesce(x->>'numero', '?') || ' com prazo vencido',
                        concat_ws(' · ', left(nullif(x->>'titulo', ''), 120), nullif(x->>'area', ''),
                                  'prioridade ' || nullif(lower(x->>'prioridade'), ''),
                                  'venceu em ' || to_char(v_prazo, 'DD/MM HH24:MI')),
                        'chamados', 'chamados', x->>'id', 'chamado.sla:' || (x->>'id'), 'perfil:admin', null);
                end loop;
            end if;
            -- Compras aguardando aprovação há mais de 24 horas
            if v_mod ? '*' or v_mod ? 'requisicoes' then
                for x in select * from public._avisos_itens(t.id, 'compras', 'aw_compras') loop
                    continue when coalesce(x->>'status', '') <> 'AGUARDANDO';
                    continue when public._avisos_hora(x->>'data') is null
                               or public._avisos_hora(x->>'data') > v_local - interval '24 hours';
                    v_cp := v_cp + public._avisos_compra_aprovar(t.id, x, 'compra.atrasada');
                end loop;
            end if;
            -- Mapas com divergência pendente (últimos 30 dias)
            for x in select * from public._avisos_itens(t.id, 'mapas_cegos', 'mapas_cegos_v3') loop
                continue when coalesce(x->>'date', '') < to_char(v_local - interval '30 days', 'YYYY-MM-DD');
                v_mp := v_mp + public._avisos_mapa(t.id, x);
            end loop;
        exception when others then
            raise warning 'avisos: varredura da empresa % falhou: %', t.id, sqlerrm;
        end;
    end loop;
    return jsonb_build_object('empresas', v_emp, 'chamados', v_ch, 'compras', v_cp, 'mapas', v_mp);
end;
$$;

-- ---------------------------------------------------------------------
-- 6. E-mail (tarefa agendada avisos.email)
-- ---------------------------------------------------------------------
-- Avisos ainda não lidos nem mandados, de até 2 dias, de quem quer e-mail e
-- tem endereço de verdade (os logins internos "@...local" ficam de fora).
create or replace function public.avisos_email_pendentes(p_limite integer default 500)
returns table (id bigint, tenant_id uuid, empresa text, usuario_id uuid, email text, nome text,
               tipo text, titulo text, texto text, link text, criado_em timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
    select a.id, a.tenant_id, t.nome, a.usuario_id, u.email::text,
           coalesce(nullif(pr.full_name, ''), pr.username), a.tipo, a.titulo, a.texto, a.link, a.criado_em
      from public.avisos a
      join public.tenants t on t.id = a.tenant_id
      join public.profiles pr on pr.id = a.usuario_id and pr.active
      join auth.users u on u.id = a.usuario_id
     where a.email_em is null and a.lido_em is null
       and a.criado_em > now() - interval '2 days'
       and public.tenant_status_efetivo(a.tenant_id) <> 'suspenso'
       and coalesce(u.email, '') ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'
       and u.email !~* '\.local$'
       and (public._avisos_pref(a.tenant_id, a.usuario_id, a.tipo)).email
     order by a.usuario_id, a.criado_em
     limit greatest(1, least(coalesce(p_limite, 500), 2000));
$$;

create or replace function public.avisos_email_marcar(p_ids bigint[])
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare v_n integer;
begin
    update public.avisos set email_em = now() where id = any (coalesce(p_ids, '{}'::bigint[])) and email_em is null;
    get diagnostics v_n = row_count;
    return v_n;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Funções do site (usuário logado)
-- ---------------------------------------------------------------------
create or replace function public.avisos_meus(p_limite integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t uuid := public.current_tenant();
    v_u uuid := auth.uid();
begin
    if v_u is null or v_t is null or not public.tenant_pode_ler() then
        return jsonb_build_object('avisos', '[]'::jsonb, 'nao_lidos', 0);
    end if;
    return jsonb_build_object(
        'avisos', coalesce((
            select jsonb_agg(to_jsonb(x) order by x.criado_em desc, x.id desc)
              from (select a.id, a.tipo, a.titulo, a.texto, a.link, a.entidade, a.entidade_id, a.criado_em, a.lido_em
                      from public.avisos a
                     where a.tenant_id = v_t and a.usuario_id = v_u
                       and (public._avisos_pref(v_t, v_u, a.tipo)).tela
                     order by a.criado_em desc, a.id desc
                     limit greatest(1, least(coalesce(p_limite, 50), 200))) x), '[]'::jsonb),
        'nao_lidos', (select count(*) from public.avisos a
                       where a.tenant_id = v_t and a.usuario_id = v_u and a.lido_em is null
                         and (public._avisos_pref(v_t, v_u, a.tipo)).tela));
end;
$$;

-- p_ids nulo = marca todos os meus
create or replace function public.avisos_marcar_lidos(p_ids bigint[] default null)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare v_n integer;
begin
    if auth.uid() is null or public.current_tenant() is null then return 0; end if;
    update public.avisos a set lido_em = now()
     where a.tenant_id = public.current_tenant() and a.usuario_id = auth.uid() and a.lido_em is null
       and (p_ids is null or a.id = any (p_ids));
    get diagnostics v_n = row_count;
    return v_n;
end;
$$;

create or replace function public.avisos_preferencias_minhas()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t uuid := public.current_tenant();
    v_u uuid := auth.uid();
begin
    if v_u is null or v_t is null then return '[]'::jsonb; end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object('tipo', x.value->>'tipo', 'titulo', x.value->>'titulo',
                                            'tela', (public._avisos_pref(v_t, v_u, x.value->>'tipo')).tela,
                                            'email', (public._avisos_pref(v_t, v_u, x.value->>'tipo')).email) order by x.o)
          from jsonb_array_elements(public.aw_avisos_tipos()) with ordinality x(value, o)), '[]'::jsonb);
end;
$$;

-- p = [{"tipo":"chamado.sla","tela":true,"email":false}, ...]  ou  {"chamado.sla":{"tela":true,"email":false}}
create or replace function public.avisos_preferencias_salvar(p jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_t  uuid := public.current_tenant();
    v_u  uuid := auth.uid();
    v_l  jsonb;
    x    jsonb;
    v_tp text;
begin
    if v_u is null or v_t is null or not public.is_active_user() then
        raise exception 'Entre no sistema para salvar as preferências.' using errcode = '42501';
    end if;
    if jsonb_typeof(p) = 'array' then
        v_l := p;
    elsif jsonb_typeof(p) = 'object' then
        select coalesce(jsonb_agg(jsonb_build_object('tipo', e.key) || case when jsonb_typeof(e.value) = 'object' then e.value else '{}'::jsonb end), '[]'::jsonb)
          into v_l from jsonb_each(p) e;
    else
        raise exception 'Preferências inválidas.' using errcode = '22023';
    end if;
    for x in select value from jsonb_array_elements(v_l) loop
        v_tp := x->>'tipo';
        continue when v_tp is null;
        if v_tp <> '*' and not exists (select 1 from jsonb_array_elements(public.aw_avisos_tipos()) c where c.value->>'tipo' = v_tp) then
            raise exception 'Tipo de aviso desconhecido: %', v_tp using errcode = '22023';
        end if;
        insert into public.avisos_preferencias (tenant_id, usuario_id, tipo, tela, email, atualizado_em)
        values (v_t, v_u, v_tp,
                coalesce((x->>'tela')::boolean, (public._avisos_pref(v_t, v_u, v_tp)).tela),
                coalesce((x->>'email')::boolean, (public._avisos_pref(v_t, v_u, v_tp)).email), now())
        on conflict (tenant_id, usuario_id, tipo)
        do update set tela = excluded.tela, email = excluded.email, atualizado_em = now();
    end loop;
    return public.avisos_preferencias_minhas();
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Quem pode chamar o quê
-- ---------------------------------------------------------------------
revoke all on function public._avisos_num(text) from public, anon, authenticated;
revoke all on function public._avisos_hora(text) from public, anon, authenticated;
revoke all on function public._avisos_dinheiro(numeric) from public, anon, authenticated;
revoke all on function public._avisos_pref(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public._avisos_registro(uuid, text, text) from public, anon, authenticated;
revoke all on function public._avisos_itens(uuid, text, text) from public, anon, authenticated;
revoke all on function public._avisos_usuarios(uuid, text[]) from public, anon, authenticated;
revoke all on function public._avisos_criar(uuid, text[], text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public._avisos_compra_alvos(uuid, jsonb) from public, anon, authenticated;
revoke all on function public._avisos_compra_aprovar(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public._avisos_mapa(uuid, jsonb) from public, anon, authenticated;
revoke all on function public._avisos_de_evento(uuid, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.aw_eventos_avisos_fn() from public, anon, authenticated;
revoke all on function public.avisos_varrer(timestamptz) from public, anon, authenticated;
revoke all on function public.avisos_email_pendentes(integer) from public, anon, authenticated;
revoke all on function public.avisos_email_marcar(bigint[]) from public, anon, authenticated;

revoke all on function public.avisos_meus(integer) from public, anon;
revoke all on function public.avisos_marcar_lidos(bigint[]) from public, anon;
revoke all on function public.avisos_preferencias_minhas() from public, anon;
revoke all on function public.avisos_preferencias_salvar(jsonb) from public, anon;
grant execute on function public.aw_avisos_versao() to anon, authenticated;
grant execute on function public.aw_avisos_tipos() to authenticated;
grant execute on function public.avisos_meus(integer) to authenticated;
grant execute on function public.avisos_marcar_lidos(bigint[]) to authenticated;
grant execute on function public.avisos_preferencias_minhas() to authenticated;
grant execute on function public.avisos_preferencias_salvar(jsonb) to authenticated;

-- A tarefa agendada (api/_tarefas/avisos.js) roda com a service_role do Supabase
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        execute 'grant execute on function public.avisos_varrer(timestamptz) to service_role';
        execute 'grant execute on function public.avisos_email_pendentes(integer) to service_role';
        execute 'grant execute on function public.avisos_email_marcar(bigint[]) to service_role';
        execute 'grant select, update on public.avisos to service_role';
    end if;
end $$;

-- ---------------------------------------------------------------------
-- 9. Conferência
-- ---------------------------------------------------------------------
do $$
begin
    if public.aw_avisos_versao() <> 16 then raise exception 'versão dos avisos errada'; end if;
    if to_regclass('public.avisos') is null or to_regclass('public.avisos_preferencias') is null then
        raise exception 'tabelas dos avisos não foram criadas';
    end if;
    if not (select relrowsecurity from pg_class where oid = 'public.avisos'::regclass)
       or not (select relrowsecurity from pg_class where oid = 'public.avisos_preferencias'::regclass) then
        raise exception 'RLS desligado nas tabelas dos avisos';
    end if;
    raise notice '016 avisos: ok (gatilho em aw_eventos: %)',
        case when exists (select 1 from pg_trigger where tgname = 'aw_eventos_avisos') then 'ligado' else 'aguardando a 009' end;
end $$;

commit;
