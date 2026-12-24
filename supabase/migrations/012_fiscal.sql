-- =====================================================================
-- 012 - FISCAL: regras fiscais da empresa e divergências das NF-e
--
-- O que faz:
--   1. fiscal_regras: as regras de conferência de cada empresa (tolerâncias,
--      alíquota de ICMS por UF, ST e IPI por NCM, CFOP não aceito). Não há
--      tabela legal embutida: são ALERTAS para conferência, não cálculo oficial.
--   2. nfe_divergencias: os alertas da conferência de cada nota (abertos e
--      resolvidos), lidos só pela própria empresa.
--   3. Funções (o site chama):
--        aw_fiscal_versao()                                   -> 12
--        fiscal_regra_salvar(p jsonb)                         -> regra gravada
--        fiscal_conferencia_salvar(p_chave, p_divergencias)   -> nº de abertas
--        fiscal_divergencia_resolver(p_chave, p_codigo, p_item, p_obs) -> nº resolvidas
--      Quando a conferência tem alerta de gravidade alta, emite o evento
--      "nota.divergente" em aw_eventos (se a 009 estiver aplicada).
--   4. Copia as regras que a empresa já tinha no app_data (aw_fiscal_regras)
--      para a tabela nova (uma vez; NUNCA altera o app_data).
--   5. Aceita o tipo 'nfe' em integracoes (token do provedor de NF-e, cifrado
--      pelo servidor da Vercel como as credenciais do Sankhya).
--
-- Exige 004 a 008. A 009 é opcional (sem ela, só não sai o evento).
-- Idempotente: rodar duas vezes não muda nada. Desfazer: rollback/012_desfazer.sql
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
-- Versão
-- ---------------------------------------------------------------------
create or replace function public.aw_fiscal_versao()
returns int
language sql
stable
set search_path = ''
as $$ select 12 $$;
revoke all on function public.aw_fiscal_versao() from public;
grant execute on function public.aw_fiscal_versao() to anon, authenticated;

-- ---------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------
create table if not exists public.fiscal_regras (
    tenant_id      uuid not null default public.current_tenant() references public.tenants (id) on delete cascade,
    id             text not null,
    tipo           text not null check (tipo in ('tolerancia', 'icms', 'st', 'ipi', 'cfop')),
    chave          text not null,
    valor          jsonb not null default '{}'::jsonb,
    ativo          boolean not null default true,
    criado_em      timestamptz not null default now(),
    atualizado_em  timestamptz not null default now(),
    atualizado_por text,
    primary key (tenant_id, id)
);
create index if not exists fiscal_regras_tipo on public.fiscal_regras (tenant_id, tipo, chave);

create table if not exists public.nfe_divergencias (
    id            bigserial primary key,
    tenant_id     uuid not null default public.current_tenant() references public.tenants (id) on delete cascade,
    chave_nfe     text not null,
    codigo        text not null,
    gravidade     text not null check (gravidade in ('alta', 'media', 'baixa')),
    item          int,
    mensagem      text not null,
    dados         jsonb not null default '{}'::jsonb,
    criado_em     timestamptz not null default now(),
    resolvido_em  timestamptz,
    resolvido_por text,
    resolucao     text
);
create index if not exists nfe_divergencias_chave on public.nfe_divergencias (tenant_id, chave_nfe);
create index if not exists nfe_divergencias_abertas on public.nfe_divergencias (tenant_id, gravidade, criado_em desc) where resolvido_em is null;
create index if not exists nfe_divergencias_data on public.nfe_divergencias (tenant_id, criado_em desc);

-- Regras de acesso: cada empresa lê só o que é dela; ninguém grava direto
alter table public.fiscal_regras enable row level security;
alter table public.nfe_divergencias enable row level security;
revoke insert, update, delete, truncate on public.fiscal_regras from anon, authenticated;
revoke insert, update, delete, truncate on public.nfe_divergencias from anon, authenticated;
revoke all on public.fiscal_regras from anon;
revoke all on public.nfe_divergencias from anon;
grant select on public.fiscal_regras to authenticated;
grant select on public.nfe_divergencias to authenticated;

drop policy if exists fiscal_regras_ler on public.fiscal_regras;
create policy fiscal_regras_ler on public.fiscal_regras
    for select to authenticated
    using (tenant_id = public.current_tenant() and public.tenant_pode_ler());

drop policy if exists nfe_divergencias_ler on public.nfe_divergencias;
create policy nfe_divergencias_ler on public.nfe_divergencias
    for select to authenticated
    using (tenant_id = public.current_tenant() and public.tenant_pode_ler());

-- ---------------------------------------------------------------------
-- Auxiliar: confere usuário ativo, empresa liberada e módulo do plano
-- ---------------------------------------------------------------------
create or replace function public._fiscal_confere(p_gravar boolean)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t  uuid := public.current_tenant();
    v_ok boolean;
begin
    if auth.uid() is null or v_t is null or not public.is_active_user() then
        raise exception 'Faça login para continuar.' using errcode = '42501';
    end if;
    if p_gravar and not public.tenant_liberado() then
        raise exception 'A conta da empresa está somente para leitura.' using errcode = '42501';
    end if;
    -- 011 (opcional): módulo do plano
    if to_regprocedure('public.tenant_tem_modulo(text,uuid)') is not null then
        execute 'select public.tenant_tem_modulo($1, $2)' into v_ok using 'portal-xml', v_t;
        if v_ok is false then
            raise exception 'O plano da empresa não inclui o Portal de XML.' using errcode = '42501';
        end if;
    end if;
    return v_t;
end;
$$;
revoke all on function public._fiscal_confere(boolean) from public, anon, authenticated;

create or replace function public._fiscal_usuario()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((select p.username from public.profiles p where p.id = auth.uid()), 'sistema') $$;
revoke all on function public._fiscal_usuario() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- fiscal_regra_salvar(p) -> a regra gravada (ou {"excluida": true})
--   p = { id?, tipo, chave, valor, ativo }   |   { id, excluir: true }
-- ---------------------------------------------------------------------
create or replace function public.fiscal_regra_salvar(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t     uuid := public._fiscal_confere(true);
    v_id    text := nullif(trim(coalesce(p->>'id', '')), '');
    v_tipo  text := lower(trim(coalesce(p->>'tipo', '')));
    v_chave text := upper(trim(coalesce(p->>'chave', '')));
    v_valor jsonb := coalesce(p->'valor', '{}'::jsonb);
    v_row   public.fiscal_regras;
begin
    if not (public.is_admin() or public.aw_pode('fiscal.regras', v_t)) then
        raise exception 'Só o administrador (ou quem tem a permissão "Fiscal: regras") altera as regras fiscais.' using errcode = '42501';
    end if;

    if coalesce((p->>'excluir')::boolean, false) then
        if v_id is null then raise exception 'Informe a regra a excluir.'; end if;
        delete from public.fiscal_regras where tenant_id = v_t and id = v_id;
        return jsonb_build_object('id', v_id, 'excluida', true);
    end if;

    if v_tipo not in ('tolerancia', 'icms', 'st', 'ipi', 'cfop') then
        raise exception 'Tipo de regra inválido: %.', v_tipo;
    end if;
    if v_chave = '' or length(v_chave) > 20 then
        raise exception 'Informe a chave da regra (até 20 caracteres).';
    end if;
    if v_tipo = 'cfop' and v_chave !~ '^\d{4}$' then
        raise exception 'CFOP tem 4 dígitos.';
    end if;
    if v_tipo in ('st', 'ipi') and v_chave <> '*' and v_chave !~ '^\d{2,8}$' then
        raise exception 'Use o NCM (ou o começo dele, de 2 a 8 dígitos).';
    end if;
    if v_tipo = 'icms' and v_chave <> '*' and v_chave !~ '^[A-Z]{2}$' then
        raise exception 'Use a UF de origem (ex.: SP) ou *.';
    end if;
    if jsonb_typeof(v_valor) <> 'object' or length(v_valor::text) > 2000 then
        raise exception 'Valor da regra inválido.';
    end if;
    if v_id is null then
        v_id := 'fr_' || substr(md5(random()::text || clock_timestamp()::text), 1, 12);
    end if;

    insert into public.fiscal_regras as r (tenant_id, id, tipo, chave, valor, ativo, atualizado_em, atualizado_por)
    values (v_t, v_id, v_tipo, v_chave, v_valor, coalesce((p->>'ativo')::boolean, true), now(), public._fiscal_usuario())
    on conflict (tenant_id, id) do update
       set tipo = excluded.tipo, chave = excluded.chave, valor = excluded.valor, ativo = excluded.ativo,
           atualizado_em = now(), atualizado_por = excluded.atualizado_por
    returning * into v_row;

    return to_jsonb(v_row) - 'tenant_id';
end;
$$;
revoke all on function public.fiscal_regra_salvar(jsonb) from public, anon;
grant execute on function public.fiscal_regra_salvar(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- fiscal_conferencia_salvar(chave, divergencias) -> nº de alertas abertos
--   Substitui os alertas ABERTOS da nota (os resolvidos ficam no histórico,
--   e o mesmo alerta já resolvido não volta a abrir).
--   divergencias = [{ codigo, gravidade, item, mensagem, dados }]
-- ---------------------------------------------------------------------
create or replace function public.fiscal_conferencia_salvar(p_chave text, p_divergencias jsonb)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t      uuid := public._fiscal_confere(true);
    v_chave  text := regexp_replace(coalesce(p_chave, ''), '\D', '', 'g');
    v_lista  jsonb := case when jsonb_typeof(p_divergencias) = 'array' then p_divergencias else '[]'::jsonb end;
    v_antes  text[];
    v_altas  text[];
    v_n      int := 0;
    d        jsonb;
    v_grav   text;
    v_cod    text;
    v_item   int;
begin
    if length(v_chave) <> 44 then
        raise exception 'Chave da NF-e inválida (precisa de 44 dígitos).';
    end if;
    if jsonb_array_length(v_lista) > 300 then
        raise exception 'Conferência com alertas demais (máximo 300).';
    end if;

    select coalesce(array_agg(distinct codigo || '#' || coalesce(item::text, '')), '{}') into v_antes
      from public.nfe_divergencias
     where tenant_id = v_t and chave_nfe = v_chave and resolvido_em is null and gravidade = 'alta';

    delete from public.nfe_divergencias where tenant_id = v_t and chave_nfe = v_chave and resolvido_em is null;

    for d in select * from jsonb_array_elements(v_lista) loop
        v_grav := lower(coalesce(d->>'gravidade', 'media'));
        if v_grav not in ('alta', 'media', 'baixa') then v_grav := 'media'; end if;
        v_cod  := left(upper(coalesce(nullif(trim(d->>'codigo'), ''), 'ALERTA')), 60);
        v_item := case when (d->>'item') ~ '^\d{1,4}$' then (d->>'item')::int else null end;
        -- já resolvido antes: não reabre
        if exists (select 1 from public.nfe_divergencias x
                    where x.tenant_id = v_t and x.chave_nfe = v_chave and x.codigo = v_cod
                      and x.item is not distinct from v_item and x.resolvido_em is not null) then
            continue;
        end if;
        insert into public.nfe_divergencias (tenant_id, chave_nfe, codigo, gravidade, item, mensagem, dados)
        values (v_t, v_chave, v_cod, v_grav, v_item, left(coalesce(d->>'mensagem', v_cod), 500),
                case when jsonb_typeof(d->'dados') = 'object' and length((d->'dados')::text) <= 2000 then d->'dados' else '{}'::jsonb end);
        v_n := v_n + 1;
    end loop;

    select coalesce(array_agg(distinct codigo || '#' || coalesce(item::text, '')), '{}') into v_altas
      from public.nfe_divergencias
     where tenant_id = v_t and chave_nfe = v_chave and resolvido_em is null and gravidade = 'alta';

    -- evento só quando aparece alerta alto novo (009 opcional)
    if cardinality(v_altas) > 0 and not (v_altas <@ v_antes)
       and to_regprocedure('public.aw_emitir(text,text,text,jsonb)') is not null then
        execute 'select public.aw_emitir($1, $2, $3, $4)'
           using 'nota.divergente', 'nfe', v_chave,
                 jsonb_build_object('chave', v_chave, 'numero', ltrim(substr(v_chave, 26, 9), '0'),
                                    'cnpj_emitente', substr(v_chave, 7, 14), 'altas', cardinality(v_altas),
                                    'codigos', to_jsonb(v_altas));
    end if;

    return v_n;
end;
$$;
revoke all on function public.fiscal_conferencia_salvar(text, jsonb) from public, anon;
grant execute on function public.fiscal_conferencia_salvar(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- fiscal_divergencia_resolver(chave, codigo?, item?, obs?) -> nº resolvidas
--   Sem código: resolve todos os alertas abertos da nota.
-- ---------------------------------------------------------------------
create or replace function public.fiscal_divergencia_resolver(p_chave text, p_codigo text default null, p_item int default null, p_obs text default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t     uuid := public._fiscal_confere(true);
    v_chave text := regexp_replace(coalesce(p_chave, ''), '\D', '', 'g');
    v_n     int;
begin
    if not (public.is_admin() or public.aw_pode('fiscal.resolver', v_t)) then
        raise exception 'Você não tem permissão para resolver alertas fiscais.' using errcode = '42501';
    end if;
    update public.nfe_divergencias
       set resolvido_em = now(), resolvido_por = public._fiscal_usuario(), resolucao = left(nullif(trim(coalesce(p_obs, '')), ''), 500)
     where tenant_id = v_t and chave_nfe = v_chave and resolvido_em is null
       and (p_codigo is null or codigo = upper(p_codigo))
       and (p_codigo is null or p_item is null or item = p_item);
    get diagnostics v_n = row_count;
    return v_n;
end;
$$;
revoke all on function public.fiscal_divergencia_resolver(text, text, int, text) from public, anon;
grant execute on function public.fiscal_divergencia_resolver(text, text, int, text) to authenticated;

-- ---------------------------------------------------------------------
-- Regras que já estavam no app_data (sem a 012 o site grava lá)
-- ---------------------------------------------------------------------
insert into public.fiscal_regras (tenant_id, id, tipo, chave, valor, ativo, atualizado_por)
select a.tenant_id, x.value->>'id', lower(x.value->>'tipo'), upper(x.value->>'chave'),
       case when jsonb_typeof(x.value->'valor') = 'object' then x.value->'valor' else '{}'::jsonb end,
       coalesce((x.value->>'ativo')::boolean, true), 'migracao-012'
  from public.app_data a
 cross join lateral jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) x
 where a.key = 'aw_fiscal_regras' and a.tenant_id is not null
   and nullif(x.value->>'id', '') is not null
   and lower(x.value->>'tipo') in ('tolerancia', 'icms', 'st', 'ipi', 'cfop')
   and nullif(x.value->>'chave', '') is not null
   and coalesce((x.value->>'__deleted')::boolean, false) = false
on conflict (tenant_id, id) do nothing;

-- ---------------------------------------------------------------------
-- integracoes (005): aceita o tipo 'nfe' (provedor de consulta de NF-e)
--   Só troca a regra se ela ainda for exatamente a da 005.
-- ---------------------------------------------------------------------
do $$
declare
    v_def text;
begin
    if to_regclass('public.integracoes') is null then return; end if;
    select pg_get_constraintdef(c.oid) into v_def
      from pg_constraint c
     where c.conrelid = 'public.integracoes'::regclass and c.contype = 'c' and c.conname = 'integracoes_tipo_check';
    if v_def is null or v_def like '%''nfe''%' then return; end if;
    if v_def in ('CHECK ((tipo = ANY (ARRAY[''entrada''::text, ''sankhya''::text])))') then
        alter table public.integracoes drop constraint integracoes_tipo_check;
        alter table public.integracoes add constraint integracoes_tipo_check check (tipo in ('entrada', 'sankhya', 'nfe'));
    else
        raise notice 'integracoes_tipo_check foi alterada por outra migração (%); o tipo nfe não foi incluído.', v_def;
    end if;
end $$;

-- ---------------------------------------------------------------------
-- Conferência
-- ---------------------------------------------------------------------
do $$
begin
    if public.aw_fiscal_versao() <> 12 then raise exception '012: versão errada.'; end if;
    if to_regclass('public.fiscal_regras') is null or to_regclass('public.nfe_divergencias') is null then
        raise exception '012: tabelas não foram criadas.';
    end if;
    if not (select relrowsecurity from pg_class where oid = 'public.nfe_divergencias'::regclass) then
        raise exception '012: RLS desligada em nfe_divergencias.';
    end if;
    if to_regprocedure('public.fiscal_conferencia_salvar(text,jsonb)') is null
       or to_regprocedure('public.fiscal_regra_salvar(jsonb)') is null
       or to_regprocedure('public.fiscal_divergencia_resolver(text,text,integer,text)') is null then
        raise exception '012: funções não foram criadas.';
    end if;
    raise notice '012 fiscal aplicada (regras: %, divergências: %).',
        (select count(*) from public.fiscal_regras), (select count(*) from public.nfe_divergencias);
end $$;

commit;
