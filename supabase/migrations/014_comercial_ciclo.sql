-- =====================================================================
-- Controladoria — 014: ciclo de vida do cliente (cancelar, exportar, excluir)
--
-- Rode no SQL Editor do Supabase DEPOIS da 004 a 008 (a 009 a 013 são
-- opcionais: a exclusão e a exportação pegam qualquer tabela com tenant_id,
-- inclusive as que vierem depois). Roda numa transação só e pode ser
-- rodada mais de uma vez. Para desfazer: supabase/rollback/014_desfazer.sql.
--
-- O que faz:
--   A. aw_comercial_versao()            -> {"versao":14}
--   B. assinaturas: cancelada_em, cancelamento_motivo, fim_em
--      tenants: exclusao_pedida_em, exclusao_em, exclusao_motivo,
--               exclusao_pedida_por, excluida_em
--   C. comercial_situacao()              o que "Minha assinatura" precisa a mais
--   D. tenant_exclusao_pedir(motivo)     admin da empresa; agenda para +30 dias
--      tenant_exclusao_cancelar()        admin da empresa
--   E. _tenant_excluir(tenant)           interno: apaga os dados da empresa
--      platform_tenant_excluir_agora(tenant, slug)   só o dono do SaaS
--      comercial_processar_exclusoes(agora)          só o servidor (tarefa diária)
--   F. tenant_exportar_indice() / tenant_exportar_tabela(tabela, pagina, tamanho)
--      exportação completa para o administrador (também em somente leitura
--      e suspensa)
--   G. Texto do plano Corporativo sem prometer o que ainda não existe
--
-- A exclusão apaga as linhas da empresa em TODA tabela do schema public com
-- coluna tenant_id (laço pelo information_schema), menos o mínimo fiscal:
-- faturas, assinaturas, termos_aceites e billing_eventos. A linha da empresa
-- (tenants) fica, anonimizada e suspensa, porque as faturas apontam para ela.
-- A empresa padrão (Wilson) nunca é excluída por estas funções.
-- Arquivos no Storage NÃO são apagados aqui (fica para a rodada 5).
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================

begin;

do $$
begin
    if to_regprocedure('public.aw_pode(text,uuid)') is null then
        raise exception 'Rode 004 a 008 antes desta migração.';
    end if;
    if to_regclass('public.assinaturas') is null or to_regclass('public.planos') is null then
        raise exception 'Rode a 006_comercial.sql antes desta migração.';
    end if;
end $$;

-- ---------------------------------------------------------------------
-- A. Versão (o navegador e a API detectam se a 014 foi aplicada)
-- ---------------------------------------------------------------------
create or replace function public.aw_comercial_versao()
returns jsonb
language sql
stable
set search_path = ''
as $$
    select jsonb_build_object('versao', 14, 'cancelamento', true, 'exclusao', true, 'exportacao', true);
$$;
revoke all on function public.aw_comercial_versao() from public;
grant execute on function public.aw_comercial_versao() to anon, authenticated;

-- ---------------------------------------------------------------------
-- B. Colunas novas (só acrescenta)
-- ---------------------------------------------------------------------
alter table public.assinaturas add column if not exists cancelada_em        timestamptz;
alter table public.assinaturas add column if not exists cancelamento_motivo text;
alter table public.assinaturas add column if not exists fim_em              date;   -- acesso normal até este dia

alter table public.tenants add column if not exists exclusao_pedida_em  timestamptz;
alter table public.tenants add column if not exists exclusao_em         timestamptz;  -- quando os dados serão apagados
alter table public.tenants add column if not exists exclusao_motivo     text;
alter table public.tenants add column if not exists exclusao_pedida_por uuid;
alter table public.tenants add column if not exists excluida_em         timestamptz;  -- quando foram apagados

create index if not exists tenants_exclusao_em on public.tenants (exclusao_em)
    where exclusao_em is not null and excluida_em is null;

-- ---------------------------------------------------------------------
-- C. Situação do ciclo para a tela "Minha assinatura" (só administrador)
-- ---------------------------------------------------------------------
create or replace function public.comercial_situacao()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t uuid := public.current_tenant();
    t public.tenants;
    a public.assinaturas;
begin
    if v_t is null or not public.is_admin() then return null; end if;
    select * into t from public.tenants where id = v_t;
    select * into a from public.assinaturas where tenant_id = v_t;
    return jsonb_build_object(
        'versao', 14,
        'padrao', coalesce(t.padrao, false),
        'exclusao_pedida_em', t.exclusao_pedida_em,
        'exclusao_em', t.exclusao_em,
        'exclusao_motivo', t.exclusao_motivo,
        'assinatura', case when a.tenant_id is null then null else jsonb_build_object(
            'status', a.status, 'cancelada_em', a.cancelada_em,
            'cancelamento_motivo', a.cancelamento_motivo, 'fim_em', a.fim_em, 'isento', a.isento) end
    );
end;
$$;
revoke all on function public.comercial_situacao() from public, anon;
grant execute on function public.comercial_situacao() to authenticated;

-- ---------------------------------------------------------------------
-- D. Pedido de exclusão (o administrador da empresa)
-- ---------------------------------------------------------------------
create or replace function public.tenant_exclusao_pedir(p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t uuid := public.current_tenant();
    t public.tenants;
begin
    if auth.uid() is null or v_t is null then raise exception 'Entre no sistema.'; end if;
    if not public.is_admin() then raise exception 'Só o administrador da empresa pede a exclusão dos dados.'; end if;
    select * into t from public.tenants where id = v_t for update;
    if t.padrao then raise exception 'A empresa principal não pode ser excluída por aqui. Fale com o suporte.'; end if;
    if t.excluida_em is not null then raise exception 'Os dados desta empresa já foram excluídos.'; end if;
    if t.exclusao_em is null then
        update public.tenants set
            exclusao_pedida_em = now(),
            exclusao_em = now() + interval '30 days',
            exclusao_motivo = left(nullif(trim(coalesce(p_motivo, '')), ''), 1000),
            exclusao_pedida_por = auth.uid()
        where id = v_t
        returning * into t;
    end if;
    return jsonb_build_object('slug', t.slug, 'nome', t.nome, 'email_contato', t.email_contato,
                              'exclusao_pedida_em', t.exclusao_pedida_em, 'exclusao_em', t.exclusao_em);
end;
$$;
revoke all on function public.tenant_exclusao_pedir(text) from public, anon;
grant execute on function public.tenant_exclusao_pedir(text) to authenticated;

create or replace function public.tenant_exclusao_cancelar()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t uuid := public.current_tenant();
    t public.tenants;
begin
    if auth.uid() is null or v_t is null then raise exception 'Entre no sistema.'; end if;
    if not public.is_admin() then raise exception 'Só o administrador da empresa cancela o pedido de exclusão.'; end if;
    select * into t from public.tenants where id = v_t for update;
    if t.excluida_em is not null then raise exception 'Os dados desta empresa já foram excluídos.'; end if;
    update public.tenants set exclusao_pedida_em = null, exclusao_em = null, exclusao_motivo = null, exclusao_pedida_por = null
     where id = v_t
     returning * into t;
    return jsonb_build_object('slug', t.slug, 'nome', t.nome, 'email_contato', t.email_contato, 'cancelado', true);
end;
$$;
revoke all on function public.tenant_exclusao_cancelar() from public, anon;
grant execute on function public.tenant_exclusao_cancelar() to authenticated;

-- ---------------------------------------------------------------------
-- E. Exclusão
-- ---------------------------------------------------------------------
-- Tabelas que ficam (mínimo fiscal e prova dos aceites)
create or replace function public._aw_exclusao_mantidas()
returns text[]
language sql
immutable
set search_path = ''
as $$
    select array['tenants', 'faturas', 'assinaturas', 'termos_aceites', 'billing_eventos']::text[];
$$;

-- Interno: apaga os dados da empresa. Ninguém de fora chama direto.
create or replace function public._tenant_excluir(p_tenant uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    t        public.tenants;
    r        record;
    v_n      bigint;
    v_pass   int := 0;
    v_total  bigint;
    v_tabs   jsonb := '{}'::jsonb;
    v_falhas jsonb;
    v_users  bigint := 0;
begin
    select * into t from public.tenants where id = p_tenant for update;
    if not found then raise exception 'Empresa não encontrada.'; end if;
    if t.padrao then raise exception 'A empresa principal não pode ser excluída.'; end if;
    if t.excluida_em is not null then
        return jsonb_build_object('ja_excluida', true, 'slug', t.slug, 'excluida_em', t.excluida_em);
    end if;

    -- Logins da empresa (o perfil cai junto: profiles.id -> auth.users on delete cascade)
    begin
        delete from auth.users u where u.id in (select p.id from public.profiles p where p.tenant_id = p_tenant);
        get diagnostics v_users = row_count;
    exception when others then
        v_users := 0;   -- sem permissão no auth: os perfis saem no laço abaixo
    end;

    -- Toda tabela do public com tenant_id, várias passadas (chaves estrangeiras e
    -- gatilhos que gravam em outra tabela durante a exclusão)
    loop
        v_pass := v_pass + 1;
        v_total := 0;
        v_falhas := '{}'::jsonb;
        for r in
            select c.table_name::text as tabela
              from information_schema.columns c
              join information_schema.tables tb
                on tb.table_schema = c.table_schema and tb.table_name = c.table_name
             where c.table_schema = 'public' and c.column_name = 'tenant_id'
               and tb.table_type = 'BASE TABLE'
               and c.table_name::text <> all (public._aw_exclusao_mantidas())
             order by 1
        loop
            begin
                execute format('delete from public.%I where tenant_id = $1', r.tabela) using p_tenant;
                get diagnostics v_n = row_count;
                v_total := v_total + v_n;
                if v_n > 0 then
                    v_tabs := v_tabs || jsonb_build_object(r.tabela, coalesce((v_tabs ->> r.tabela)::bigint, 0) + v_n);
                end if;
            exception when others then
                v_falhas := v_falhas || jsonb_build_object(r.tabela, sqlerrm);
            end;
        end loop;
        exit when (v_total = 0 and v_falhas = '{}'::jsonb) or v_pass >= 6;
    end loop;

    if v_falhas <> '{}'::jsonb then
        raise exception 'Exclusão incompleta, nada foi apagado: %', v_falhas::text;
    end if;

    -- A linha da empresa fica (as faturas apontam para ela), sem dados pessoais
    update public.tenants set
        status = 'suspenso', excluida_em = now(),
        marca = '{}'::jsonb, modulos = '[]'::jsonb, limites = '{}'::jsonb,
        email_contato = null, telefone = null, responsavel = null, setor_atuacao = null,
        exclusao_pedida_por = null
    where id = p_tenant;

    return jsonb_build_object('slug', t.slug, 'nome', t.nome, 'email_contato', t.email_contato,
                              'excluida_em', now(), 'logins', v_users, 'tabelas', v_tabs, 'passadas', v_pass);
end;
$$;
revoke all on function public._tenant_excluir(uuid) from public, anon, authenticated;

-- O dono do SaaS exclui agora (digitando o código da empresa igual)
create or replace function public.platform_tenant_excluir_agora(p_tenant uuid, p_confirmar_slug text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    t public.tenants;
    v jsonb;
begin
    if not public.is_platform_admin() then raise exception 'Acesso negado.'; end if;
    select * into t from public.tenants where id = p_tenant;
    if not found then raise exception 'Empresa não encontrada.'; end if;
    if lower(trim(coalesce(p_confirmar_slug, ''))) <> t.slug then
        raise exception 'Confirmação incorreta: digite o código da empresa (%).', t.slug;
    end if;
    v := public._tenant_excluir(p_tenant);
    insert into public.super_acoes (admin_id, admin_email, tenant_id, acao, antes, depois, motivo, ip)
    values (auth.uid(), (select u.email from auth.users u where u.id = auth.uid()), p_tenant, 'excluir_empresa',
            jsonb_build_object('slug', t.slug, 'status', t.status, 'exclusao_em', t.exclusao_em),
            v - 'email_contato', coalesce(t.exclusao_motivo, 'exclusão pelo painel'), public._req_ip());
    return v;
end;
$$;
revoke all on function public.platform_tenant_excluir_agora(uuid, text) from public, anon;
grant execute on function public.platform_tenant_excluir_agora(uuid, text) to authenticated;

-- Tarefa diária (api/_tarefas/comercial.js, com a chave de serviço):
-- exclui as empresas cujo prazo de 30 dias venceu. Uma com erro não para as outras.
create or replace function public.comercial_processar_exclusoes(p_agora timestamptz default now())
returns table (tenant_id uuid, slug text, nome text, email_contato text, excluida_em timestamptz, erro text)
language plpgsql
security definer
set search_path = ''
as $$
declare
    r record;
    v jsonb;
begin
    if auth.uid() is not null and not public.is_platform_admin() then raise exception 'Acesso negado.'; end if;
    for r in
        select t.id, t.slug, t.nome, t.email_contato from public.tenants t
         where t.exclusao_em is not null and t.excluida_em is null and t.exclusao_em <= p_agora and not t.padrao
         order by t.exclusao_em
    loop
        begin
            v := public._tenant_excluir(r.id);
            insert into public.super_acoes (tenant_id, acao, antes, depois, motivo)
            values (r.id, 'excluir_empresa', jsonb_build_object('slug', r.slug), v - 'email_contato', 'prazo de 30 dias do pedido de exclusão');
            tenant_id := r.id; slug := r.slug; nome := r.nome; email_contato := r.email_contato;
            excluida_em := now(); erro := null;
        exception when others then
            tenant_id := r.id; slug := r.slug; nome := r.nome; email_contato := null;
            excluida_em := null; erro := sqlerrm;
        end;
        return next;
    end loop;
end;
$$;
revoke all on function public.comercial_processar_exclusoes(timestamptz) from public, anon, authenticated;
do $$
begin
    if exists (select 1 from pg_roles where rolname = 'service_role') then
        grant execute on function public.comercial_processar_exclusoes(timestamptz) to service_role;
    end if;
end $$;

-- ---------------------------------------------------------------------
-- F. Exportação completa (administrador da empresa ou dono do SaaS)
-- ---------------------------------------------------------------------
-- Tira campos com segredo de cada linha (senhas, tokens, credenciais)
create or replace function public._aw_export_limpar(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
      from jsonb_each(p) e
     where e.key !~* '(senha|password|token|segredo|secret|credencia|chave_api|api_key)';
$$;

create or replace function public._aw_export_tenant(p_tenant uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t uuid := coalesce(p_tenant, public.current_tenant());
begin
    if v_t is null then raise exception 'Entre no sistema.'; end if;
    if public.is_platform_admin() then return v_t; end if;
    if v_t <> public.current_tenant() or not public.is_admin() then
        raise exception 'Só o administrador da empresa exporta os dados.';
    end if;
    return v_t;
end;
$$;
revoke all on function public._aw_export_tenant(uuid) from public, anon, authenticated;

-- Lista das tabelas com dados da empresa e quantas linhas cada uma tem
create or replace function public.tenant_exportar_indice(p_tenant uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t uuid := public._aw_export_tenant(p_tenant);
    r record;
    v_n bigint;
    v_lista jsonb := '[]'::jsonb;
    t public.tenants;
begin
    select * into t from public.tenants where id = v_t;
    for r in
        select c.table_name::text as tabela
          from information_schema.columns c
          join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
         where c.table_schema = 'public' and c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
         order by 1
    loop
        execute format('select count(*) from public.%I where tenant_id = $1', r.tabela) into v_n using v_t;
        if v_n > 0 then v_lista := v_lista || jsonb_build_object('tabela', r.tabela, 'linhas', v_n); end if;
    end loop;
    return jsonb_build_object(
        'empresa', public._aw_export_limpar(to_jsonb(t) - 'email_dominio'),
        'tabelas', v_lista,
        'gerado_em', now());
end;
$$;
revoke all on function public.tenant_exportar_indice(uuid) from public, anon;
grant execute on function public.tenant_exportar_indice(uuid) to authenticated;

-- Uma página de uma tabela (tamanho de 1 a 1000 linhas)
create or replace function public.tenant_exportar_tabela(p_tabela text, p_pagina int default 1, p_tamanho int default 500, p_tenant uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t uuid := public._aw_export_tenant(p_tenant);
    v_tam int := greatest(1, least(coalesce(p_tamanho, 500), 1000));
    v_pag int := greatest(1, coalesce(p_pagina, 1));
    v_linhas jsonb;
begin
    if not exists (
        select 1 from information_schema.columns c
          join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
         where c.table_schema = 'public' and c.column_name = 'tenant_id' and tb.table_type = 'BASE TABLE'
           and c.table_name::text = p_tabela
    ) then
        raise exception 'Tabela sem dados da empresa: %', p_tabela;
    end if;
    execute format(
        'select coalesce(jsonb_agg(public._aw_export_limpar(to_jsonb(x))), ''[]''::jsonb)
           from (select * from public.%I where tenant_id = $1 order by 1 limit $2 offset $3) x', p_tabela)
       into v_linhas using v_t, v_tam, (v_pag - 1) * v_tam;
    return jsonb_build_object('tabela', p_tabela, 'pagina', v_pag, 'tamanho', v_tam, 'linhas', v_linhas,
                              'fim', jsonb_array_length(v_linhas) < v_tam);
end;
$$;
revoke all on function public.tenant_exportar_tabela(text, int, int, uuid) from public, anon;
grant execute on function public.tenant_exportar_tabela(text, int, int, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- G. Plano Corporativo sem promessa do que ainda não existe
--    (só troca se ainda for o texto original da 006)
-- ---------------------------------------------------------------------
update public.planos
   set descricao = 'Para grandes operações: limites maiores, suporte 24x7 e gerente de conta.',
       atualizado_em = now()
 where id = 'corporativo'
   and descricao = 'Várias unidades, API, SSO e auditoria completa para grandes operações.';

-- ---------------------------------------------------------------------
-- Conferência
-- ---------------------------------------------------------------------
do $$
begin
    if to_regprocedure('public.tenant_exclusao_pedir(text)') is null
       or to_regprocedure('public.platform_tenant_excluir_agora(uuid,text)') is null
       or to_regprocedure('public.comercial_processar_exclusoes(timestamptz)') is null
       or to_regprocedure('public.tenant_exportar_tabela(text,integer,integer,uuid)') is null then
        raise exception '014: funções não foram criadas.';
    end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'assinaturas' and column_name = 'fim_em') then
        raise exception '014: coluna assinaturas.fim_em não foi criada.';
    end if;
    raise notice '014 aplicada: cancelamento, exportação e exclusão prontos.';
end $$;

commit;
