-- =====================================================================
-- Controladoria — 007: segurança (permissões de verdade no servidor)
--
-- Rode este arquivo inteiro no SQL Editor do Supabase DEPOIS da 004
-- (multiempresa) e, se existirem, da 005 e da 006. Ele roda numa
-- transação só: se algo der erro, nada é aplicado. Pode ser rodado mais
-- de uma vez sem problema.
--
-- O que faz:
--   A. Perfis por setor no servidor: a mesma matriz de perfis x permissões
--      da tela "Perfis e permissões" (frontend/js/erp-permissoes.js) vale
--      também no banco (função aw_pode).
--   B. Regras por lista (gatilho app_data_regras):
--        - só quem tem permissão exclui caminhões, mapas, pesagens e cadastros;
--        - mapa cego LANÇADO não muda (só o administrador, ou quem ele
--          liberou para editar); mapa ASSINADO pelo conferente não tem a
--          contagem alterada por outra pessoa;
--        - só o administrador muda a matriz de perfis, a configuração de
--          segurança e o perfil de cada usuário;
--        - grupos do chat: só o administrador do grupo muda membros.
--   C. Histórico por registro (registro_historico): quem mudou o quê,
--      campo a campo, em cada caminhão, mapa, pesagem, cadastro etc.
--      Guardado por 365 dias (a empresa escolhe em "Segurança").
--   D. Chat privado em tabela própria (chat_mensagens): cada pessoa só lê
--      o chat geral, as conversas dela e as dos grupos em que está. As
--      mensagens da lista antiga (aw_chat_messages) são copiadas para a
--      tabela nova; a cópia original fica em chat_legado_backup.
--   E. Verificação em duas etapas (aplicativo autenticador, TOTP): quem
--      ativou só acessa os dados depois de digitar o código; a empresa pode
--      exigir para administradores.
--   F. Setor "conferencia" vira "conferente" (pedido de acesso antigo).
--
-- O site continua funcionando igual antes e depois desta migração: ele
-- detecta a tabela de chat nova e passa a usá-la sozinho.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Depende da 004
-- ---------------------------------------------------------------------
do $$
begin
    if to_regprocedure('public.current_tenant()') is null then
        raise exception 'Rode antes a 004_multiempresa.sql (falta a função public.current_tenant()).';
    end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'app_data' and column_name = 'tenant_id') then
        raise exception 'Rode antes a 004_multiempresa.sql (a tabela app_data ainda não tem tenant_id).';
    end if;
end;
$$;

-- O site pergunta a versão para saber se a 007 está aplicada
create or replace function public.aw_seguranca_versao()
returns integer
language sql
immutable
set search_path = ''
as $$ select 7 $$;

-- ---------------------------------------------------------------------
-- A. Perfis e permissões
-- ---------------------------------------------------------------------

-- Nome de usuário (minúsculo) de quem está logado
create or replace function public.aw_eu()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select lower(p.username) from public.profiles p where p.id = auth.uid() and p.active;
$$;

-- Texto para data/hora sem quebrar com valor ruim
create or replace function public.aw_ts(p text)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
    if p is null or p = '' then return null; end if;
    return p::timestamptz;
exception when others then
    return null;
end;
$$;

-- Matriz padrão (perfil -> lista de permissões "modulo.acao").
-- "*" = tudo; "patio.*" = todas as ações do pátio; "*.ver" = ver tudo.
-- É a MESMA matriz de PERFIS_PADRAO em frontend/js/erp-permissoes.js
-- (o teste tests/permissoes.test.js confere que as duas são iguais).
create or replace function public.aw_perfis_padrao()
returns jsonb
language sql
immutable
set search_path = ''
as $$
select $json${
  "administrador": ["*"],
  "encarregado": ["patio.*", "mapas.ver", "mapas.criar", "mapas.editar", "mapas.assinar", "mapas.lancar", "mapas.tratar", "mapas.excluir", "pesagem.*", "carregamento.*", "recebimento.*", "cadastros.*", "produtos.*", "relatorios.*", "dashboard.ver", "notificacoes.*", "chat.*", "portaria.*", "qualidade.*", "chamados.*", "requisicoes.*", "compras.ver", "compras.criar", "expedicao.*", "manutencao.*", "usuarios.ver", "usuarios.criar", "configuracoes.ver"],
  "recebimento": ["patio.*", "mapas.ver", "mapas.criar", "mapas.editar", "mapas.assinar", "mapas.lancar", "mapas.tratar", "mapas.excluir", "pesagem.*", "carregamento.*", "recebimento.*", "cadastros.*", "produtos.*", "notificacoes.ver", "notificacoes.aprovar", "chat.*", "portaria.ver", "qualidade.ver", "qualidade.criar", "chamados.ver", "chamados.criar", "requisicoes.ver", "requisicoes.criar", "expedicao.ver", "configuracoes.ver"],
  "conferente": ["patio.ver", "mapas.ver", "mapas.criar", "mapas.editar", "mapas.assinar", "carregamento.ver", "produtos.ver", "chat.*", "chamados.ver", "chamados.criar", "requisicoes.ver", "requisicoes.criar", "configuracoes.ver"],
  "portaria": ["patio.ver", "patio.criar", "patio.editar", "portaria.*", "recebimento.ver", "chat.*", "chamados.ver", "chamados.criar", "configuracoes.ver"],
  "balanca": ["patio.ver", "pesagem.*", "produtos.ver", "chat.*", "chamados.ver", "chamados.criar", "configuracoes.ver"],
  "qualidade": ["patio.ver", "mapas.ver", "pesagem.ver", "qualidade.*", "cadastros.ver", "produtos.ver", "relatorios.ver", "chat.*", "chamados.ver", "chamados.criar", "requisicoes.ver", "requisicoes.criar", "configuracoes.ver"],
  "compras": ["mapas.ver", "recebimento.ver", "cadastros.*", "produtos.*", "compras.*", "requisicoes.*", "qualidade.ver", "relatorios.*", "dashboard.ver", "chat.*", "chamados.ver", "chamados.criar", "configuracoes.ver"],
  "expedicao": ["patio.ver", "patio.criar", "patio.editar", "patio.mover", "patio.liberar", "carregamento.*", "expedicao.*", "produtos.ver", "chat.*", "chamados.ver", "chamados.criar", "requisicoes.ver", "requisicoes.criar", "configuracoes.ver"],
  "manutencao": ["patio.ver", "manutencao.*", "chamados.*", "requisicoes.ver", "requisicoes.criar", "chat.*", "configuracoes.ver"],
  "financeiro": ["recebimento.ver", "cadastros.ver", "compras.ver", "financeiro.*", "relatorios.*", "dashboard.ver", "chat.*", "chamados.ver", "chamados.criar", "configuracoes.ver"],
  "diretoria": ["*.ver", "relatorios.exportar", "financeiro.exportar"],
  "fornecedor": ["recebimento.ver", "configuracoes.ver"],
  "transportadora": ["recebimento.ver", "configuracoes.ver"]
}$json$::jsonb;
$$;

-- A lista concede a permissão? (aceita "*", "modulo.*" e "*.acao")
create or replace function public.aw_lista_concede(p_lista jsonb, p_perm text)
returns boolean
language sql
immutable
set search_path = ''
as $$
    select case
        when jsonb_typeof(p_lista) is distinct from 'array' then false
        else exists (
            select 1 from jsonb_array_elements_text(p_lista) g(v)
             where g.v in ('*', p_perm, split_part(p_perm, '.', 1) || '.*', '*.' || split_part(p_perm, '.', 2))
        )
    end;
$$;

-- Ações dos módulos novos (setores) que valem como uma ação comum quando o
-- perfil não lista a ação exata. Igual a ACAO_EQUIVALENTE no erp-permissoes.js.
create or replace function public.aw_acao_concede(p_lista jsonb, p_perm text)
returns boolean
language sql
immutable
set search_path = ''
as $$
    select public.aw_lista_concede(p_lista, p_perm)
        or coalesce(public.aw_lista_concede(p_lista, split_part(p_perm, '.', 1) || '.' ||
               case split_part(p_perm, '.', 2)
                   when 'abrir' then 'criar' when 'registrar' then 'criar' when 'solicitar' then 'criar'
                   when 'atender' then 'editar' when 'inspecionar' then 'editar' when 'baixar' then 'editar'
                   when 'configurar' then 'aprovar' when 'autorizar' then 'aprovar'
               end), false);
$$;

-- Perfil de quem não tem perfil escolhido na matriz (vem do cargo/setor).
-- Igual a perfilDerivado() no erp-permissoes.js.
create or replace function public.aw_perfil_derivado(p_role text, p_sector text, p_sub text)
returns text
language sql
immutable
set search_path = ''
as $$
    select case
        when r like '%admin%' then 'administrador'
        when r like '%encarreg%' then 'encarregado'
        when s in ('conferente', 'conferencia') then
            case sub
                when 'MANUT' then 'manutencao' when 'INFRA' then 'manutencao'
                when 'LAB' then 'qualidade' when 'PESAGEM' then 'balanca'
                when 'GAVA' then 'portaria' when 'COMPRAS' then 'compras'
                else 'conferente'
            end
        when s in ('recebimento', 'portaria', 'balanca', 'qualidade', 'compras', 'expedicao',
                   'manutencao', 'financeiro', 'diretoria', 'fornecedor', 'transportadora') then s
        else 'conferente'
    end
    from (select lower(coalesce(p_role, '')) as r,
                 translate(lower(trim(coalesce(p_sector, ''))), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') as s,
                 upper(trim(coalesce(p_sub, ''))) as sub) x;
$$;

-- Valor booleano de um objeto de permissões antigo (grupos/usuários)
create or replace function public.aw_bool(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
    select case when p = 'true'::jsonb then true when p = 'false'::jsonb then false end;
$$;

-- O usuário logado pode? Mesmas regras do AW.perm.pode() do site.
--   1. administrador da empresa (ou dono do sistema): sim;
--   2. com perfil escolhido na matriz: a lista do perfil (aw_perfis da
--      empresa ou o padrão);
--   3. sem perfil (como hoje): as permissões antigas do grupo/usuário para o
--      que já existia; o perfil do setor para o resto.
create or replace function public.aw_pode(p_perm text, p_tenant uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t      uuid := coalesce(p_tenant, public.current_tenant());
    v_me     public.profiles;
    v_users  jsonb;
    v_u      jsonb;
    v_perfil text;
    v_custom jsonb;
    v_lista  jsonb;
    v_grupos jsonb;
    v_g      jsonb;
    v_flag   text;
    v_val    boolean;
begin
    if auth.uid() is null then return true; end if;    -- funções internas
    if public.is_admin() then return true; end if;

    select * into v_me from public.profiles where id = auth.uid() and active and tenant_id = v_t;
    if not found then return false; end if;

    select a.value into v_users from public.app_data a where a.tenant_id = v_t and a.key = 'mapa_cego_users';
    if jsonb_typeof(v_users) = 'array' then
        select x.value into v_u from jsonb_array_elements(v_users) x
         where lower(x.value->>'username') = lower(v_me.username) limit 1;
    end if;

    v_perfil := nullif(trim(coalesce(v_u->>'perfil', '')), '');
    if v_perfil is not null then
        if v_perfil = 'administrador' then return true; end if;
        select a.value into v_custom from public.app_data a where a.tenant_id = v_t and a.key = 'aw_perfis';
        if jsonb_typeof(v_custom) = 'array' then
            select x.value->'perms' into v_lista from jsonb_array_elements(v_custom) x
             where x.value->>'id' = v_perfil limit 1;
        end if;
        if v_lista is null then v_lista := public.aw_perfis_padrao()->v_perfil; end if;
        return public.aw_acao_concede(v_lista, p_perm);
    end if;

    -- Sem perfil: regras antigas (iguais às do resolveUserPermissions)
    if p_perm = 'mapas.tratar' then
        return lower(coalesce(v_me.sector, '')) = 'recebimento';
    end if;
    v_flag := case p_perm
        when 'patio.criar'       then 'canEditTruck'
        when 'patio.editar'      then 'canEditTruck'
        when 'patio.excluir'     then 'canDeleteTruck'
        when 'patio.mover'       then 'canMoveTruck'
        when 'patio.liberar'     then 'canReleaseTruck'
        when 'mapas.assinar'     then 'canSignMap'
        when 'mapas.excluir'     then 'canDeleteTruck'
        when 'pesagem.excluir'   then 'canDeleteTruck'
        when 'cadastros.criar'   then 'canManageCatalogs'
        when 'cadastros.editar'  then 'canManageCatalogs'
        when 'cadastros.excluir' then 'canManageCatalogs'
    end;
    if v_flag is not null then
        if nullif(v_u->>'group', '') is not null then
            select a.value into v_grupos from public.app_data a where a.tenant_id = v_t and a.key = 'mapa_cego_groups';
            if jsonb_typeof(v_grupos) = 'array' then
                select x.value into v_g from jsonb_array_elements(v_grupos) x
                 where x.value->>'id' = v_u->>'group' or x.value->>'name' = v_u->>'group' limit 1;
            end if;
        end if;
        if v_g is not null then
            if jsonb_typeof(v_g->'permissions') = 'object' then
                v_val := public.aw_bool(v_g->'permissions'->v_flag);
            elsif v_flag = 'canSignMap' then
                v_val := lower(coalesce(v_g->>'sector', '')) = 'conferente';
            else
                v_val := lower(coalesce(v_g->>'sector', '')) = 'recebimento';
            end if;
        elsif jsonb_typeof(v_u->'permissions') = 'object' then
            v_val := public.aw_bool(v_u->'permissions'->v_flag);
        end if;
        if v_val is null then
            v_val := case when v_flag = 'canSignMap' then lower(coalesce(v_me.sector, '')) = 'conferente'
                          else lower(coalesce(v_me.sector, '')) = 'recebimento' end;
        end if;
        return v_val;
    end if;

    return public.aw_acao_concede(
        public.aw_perfis_padrao()->public.aw_perfil_derivado(v_me.role, v_me.sector, v_me.sub_type), p_perm);
end;
$$;

-- Configuração de segurança da empresa (lista aw_seguranca, item "cfg")
create or replace function public.aw_seguranca_cfg(p_tenant uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce((
        select x.value
          from public.app_data a,
               jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) x
         where a.tenant_id = coalesce(p_tenant, public.current_tenant()) and a.key = 'aw_seguranca'
           and x.value->>'id' = 'cfg'
         limit 1), '{}'::jsonb);
$$;

-- ---------------------------------------------------------------------
-- E. Verificação em duas etapas (Supabase Auth MFA, TOTP)
-- ---------------------------------------------------------------------
create or replace function public.aw_tem_mfa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select auth.uid() is not null
       and exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status::text = 'verified');
$$;

-- Quem ativou o segundo fator precisa ter digitado o código nesta sessão (aal2)
create or replace function public.aw_mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select auth.uid() is null
        or not public.aw_tem_mfa()
        or coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2';
$$;

-- Administrador "de verdade": se a empresa exige o segundo fator para
-- administradores, só vale com ele ativado.
create or replace function public.aw_admin_efetivo(p_tenant uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_admin()
       and (public.is_platform_admin()
            or coalesce(public.aw_bool(public.aw_seguranca_cfg(p_tenant)->'mfaAdminObrigatorio'), false) = false
            or public.aw_tem_mfa());
$$;

-- ---------------------------------------------------------------------
-- D. Chat privado em tabela própria
-- ---------------------------------------------------------------------
create table if not exists public.chat_mensagens (
    tenant_id     uuid not null default public.current_tenant() references public.tenants (id) on delete cascade,
    id            text not null,
    remetente     text not null,
    remetente_id  uuid default auth.uid(),
    destino       text not null,                -- 'global', nome de usuário (privada) ou id do grupo
    tipo          text not null default 'global' check (tipo in ('global', 'privada', 'grupo')),
    texto         text not null default '' check (length(texto) <= 8000),
    extra         jsonb not null default '{}'::jsonb,
    criado_em     timestamptz not null default now(),
    editada       boolean not null default false,
    editada_em    timestamptz,
    apagada       boolean not null default false,
    apagada_em    timestamptz,
    lida_por      text[] not null default '{}',
    oculta_para   text[] not null default '{}',
    primary key (tenant_id, id)
);
create index if not exists chat_mensagens_tenant_em on public.chat_mensagens (tenant_id, criado_em desc);
create index if not exists chat_mensagens_tenant_destino on public.chat_mensagens (tenant_id, destino, criado_em desc);
alter table public.chat_mensagens enable row level security;
revoke all on public.chat_mensagens from anon;
grant select, insert, update, delete on public.chat_mensagens to authenticated;

-- Cópia da lista antiga, antes de esvaziar (só pelo SQL Editor)
create table if not exists public.chat_legado_backup (
    tenant_id  uuid not null,
    value      jsonb not null,
    copiado_em timestamptz not null default now()
);
alter table public.chat_legado_backup enable row level security;
revoke all on public.chat_legado_backup from anon, authenticated;

-- Grupos do chat em que o usuário logado está
create or replace function public.chat_meus_grupos()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce(array_agg(g.value->>'id'), '{}'::text[])
      from public.app_data a,
           jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) g
     where a.tenant_id = public.current_tenant() and a.key = 'aw_chat_groups'
       and exists (
           select 1 from jsonb_array_elements_text(
                   case when jsonb_typeof(g.value->'members') = 'array' then g.value->'members' else '[]'::jsonb end) m(v)
            where lower(m.v) = public.aw_eu());
$$;

-- Tipo pela destinação e colunas que ninguém muda depois de enviada
create or replace function public.chat_mensagens_fn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        new.tipo := case when new.destino = 'global' then 'global'
                         when new.destino like 'group\_%' then 'grupo'
                         else 'privada' end;
        if auth.uid() is not null then
            new.remetente_id := auth.uid();
            new.lida_por := array[lower(new.remetente)];
            new.oculta_para := '{}';
        end if;
        return new;
    end if;
    -- UPDATE: lida_por e oculta_para só pelas funções chat_marcar_lidas/chat_ocultar
    if coalesce(current_setting('aw.chat_rpc', true), '') <> '1' then
        new.lida_por    := old.lida_por;
        new.oculta_para := old.oculta_para;
    end if;
    new.tenant_id    := old.tenant_id;
    new.id           := old.id;
    new.remetente    := old.remetente;
    new.remetente_id := old.remetente_id;
    new.destino      := old.destino;
    new.tipo         := old.tipo;
    new.criado_em    := old.criado_em;
    return new;
end;
$$;

drop trigger if exists chat_mensagens_bi on public.chat_mensagens;
create trigger chat_mensagens_bi
    before insert or update on public.chat_mensagens
    for each row execute function public.chat_mensagens_fn();

drop policy if exists "chat: participantes leem" on public.chat_mensagens;
create policy "chat: participantes leem" on public.chat_mensagens
    for select to authenticated
    using (tenant_id = public.current_tenant() and public.is_active_user() and (
              destino = 'global'
           or remetente_id = auth.uid()
           or lower(remetente) = (select public.aw_eu())
           or (tipo = 'privada' and lower(destino) = (select public.aw_eu()))
           or (tipo = 'grupo' and destino = any (coalesce((select public.chat_meus_grupos()), '{}'::text[])))));

drop policy if exists "chat: envia em nome próprio" on public.chat_mensagens;
create policy "chat: envia em nome próprio" on public.chat_mensagens
    for insert to authenticated
    with check (tenant_id = public.current_tenant() and public.is_active_user() and public.tenant_liberado()
                and lower(remetente) = (select public.aw_eu())
                and (destino not like 'group\_%' or destino = any (coalesce((select public.chat_meus_grupos()), '{}'::text[]))));

drop policy if exists "chat: remetente edita" on public.chat_mensagens;
create policy "chat: remetente edita" on public.chat_mensagens
    for update to authenticated
    using (tenant_id = public.current_tenant() and remetente_id = auth.uid())
    with check (tenant_id = public.current_tenant() and remetente_id = auth.uid());

drop policy if exists "chat: admin apaga" on public.chat_mensagens;
create policy "chat: admin apaga" on public.chat_mensagens
    for delete to authenticated
    using (tenant_id = public.current_tenant() and public.is_admin());

-- Marcar como lidas / esconder "só para mim" (só acrescenta o próprio nome)
create or replace function public.chat_marcar_lidas(p_ids text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_eu text := public.aw_eu();
    v_n  integer;
begin
    if v_eu is null or not public.aw_mfa_ok() then raise exception 'Acesso negado.'; end if;
    perform set_config('aw.chat_rpc', '1', true);
    update public.chat_mensagens c
       set lida_por = array_append(c.lida_por, v_eu)
     where c.tenant_id = public.current_tenant() and c.id = any (p_ids)
       and not (v_eu = any (c.lida_por))
       and (c.destino = 'global' or c.remetente_id = auth.uid()
            or (c.tipo = 'privada' and lower(c.destino) = v_eu)
            or (c.tipo = 'grupo' and c.destino = any (public.chat_meus_grupos())));
    get diagnostics v_n = row_count;
    perform set_config('aw.chat_rpc', '', true);
    return v_n;
end;
$$;

create or replace function public.chat_ocultar(p_ids text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_eu text := public.aw_eu();
    v_n  integer;
begin
    if v_eu is null or not public.aw_mfa_ok() then raise exception 'Acesso negado.'; end if;
    perform set_config('aw.chat_rpc', '1', true);
    update public.chat_mensagens c
       set oculta_para = array_append(c.oculta_para, v_eu)
     where c.tenant_id = public.current_tenant() and c.id = any (p_ids)
       and not (v_eu = any (c.oculta_para))
       and (c.destino = 'global' or c.remetente_id = auth.uid()
            or (c.tipo = 'privada' and lower(c.destino) = v_eu)
            or (c.tipo = 'grupo' and c.destino = any (public.chat_meus_grupos())));
    get diagnostics v_n = row_count;
    perform set_config('aw.chat_rpc', '', true);
    return v_n;
end;
$$;

revoke all on function public.chat_marcar_lidas(text[]) from public, anon;
revoke all on function public.chat_ocultar(text[]) from public, anon;
grant execute on function public.chat_marcar_lidas(text[]) to authenticated;
grant execute on function public.chat_ocultar(text[]) to authenticated;

-- Uma mensagem no formato antigo (aw_chat_messages) vira linha da tabela
create or replace function public.chat_de_legado(p_tenant uuid, m jsonb, p_remetente_id uuid)
returns public.chat_mensagens
language sql
stable
set search_path = ''
as $$
    select p_tenant,
           m->>'id',
           coalesce(m->>'sender', ''),
           p_remetente_id,
           m->>'recipient',
           case when m->>'recipient' = 'global' then 'global'
                when m->>'recipient' like 'group\_%' then 'grupo' else 'privada' end,
           left(coalesce(m->>'text', ''), 8000),
           m - array['id', 'sender', 'recipient', 'text', 'timestamp', 'edited', 'editedAt',
                     'deleted', 'deletedAt', 'readBy', 'deletedFor'],
           coalesce(public.aw_ts(m->>'timestamp'), now()),
           coalesce(public.aw_bool(m->'edited'), false),
           public.aw_ts(m->>'editedAt'),
           coalesce(public.aw_bool(m->'deleted'), false),
           public.aw_ts(m->>'deletedAt'),
           array(select lower(x) from jsonb_array_elements_text(
                     case when jsonb_typeof(m->'readBy') = 'array' then m->'readBy' else '[]'::jsonb end) x),
           array(select lower(x) from jsonb_array_elements_text(
                     case when jsonb_typeof(m->'deletedFor') = 'array' then m->'deletedFor' else '[]'::jsonb end) x);
$$;

-- ---------------------------------------------------------------------
-- B. Regras por lista
-- ---------------------------------------------------------------------
-- Campos que mudam num mapa já lançado sem ser "alteração do mapa"
-- (saída do caminhão, envio ao ERP, vínculo com o pedido).
create or replace function public.aw_mapa_livres()
returns text[]
language sql
immutable
set search_path = ''
as $$
    select array['saida', 'entrada', 'NUNOTA', 'NUNOTAS', 'sankhyaEnviadoEm', '__pedidoAplicado',
                 'atualizadoEm', 'updatedAt'];
$$;

create or replace function public.app_data_regras()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_eu      text;
    v_admin   boolean;
    v_old     jsonb;
    v_new     jsonb;
    v_id      text;
    v_perm    text;
    r         record;
    v_livres  text[] := public.aw_mapa_livres();
    v_trava   boolean;
    v_signer  text;
begin
    -- Funções internas (SQL Editor, cópia diária, restauração) não passam por aqui
    if auth.uid() is null then
        return new;
    end if;
    v_eu := public.aw_eu();

    -- Chat: a lista antiga não guarda mais mensagens. O que um computador com
    -- o site antigo mandar vai para a tabela nova (só as mensagens da própria
    -- pessoa) e a lista fica vazia.
    if new.key = 'aw_chat_messages' then
        if jsonb_typeof(new.value) = 'array' and jsonb_array_length(new.value) > 0 and v_eu is not null then
            insert into public.chat_mensagens
            select c.*
              from jsonb_array_elements(new.value) m,
                   lateral public.chat_de_legado(new.tenant_id, m.value, auth.uid()) c
             where nullif(m.value->>'id', '') is not null
               and nullif(m.value->>'recipient', '') is not null
               and lower(m.value->>'sender') = v_eu
               and (m.value->>'recipient' not like 'group\_%' or m.value->>'recipient' = any (public.chat_meus_grupos()))
            on conflict (tenant_id, id) do nothing;
        end if;
        new.value := '[]'::jsonb;
        return new;
    end if;

    v_admin := public.aw_admin_efetivo(new.tenant_id);
    if v_admin then
        return new;
    end if;

    -- Matriz de perfis e configuração de segurança: só administrador
    if new.key in ('aw_perfis', 'aw_seguranca') then
        if tg_op = 'INSERT' or new.value is distinct from old.value then
            raise exception 'Acesso negado: só o administrador altera perfis e segurança.';
        end if;
        return new;
    end if;

    if tg_op = 'UPDATE' and new.value is not distinct from old.value then
        return new;
    end if;

    -- Configuração dos setores (SLA, alçadas de compra, portaria): só quem
    -- tem "configurar" em algum desses módulos (padrão: só o administrador).
    -- A lista vazia (pré-carga do navegador) passa.
    if new.key = 'aw_setores_cfg' then
        if coalesce(new.value, '[]'::jsonb) <> '[]'::jsonb
           and not (public.aw_pode('chamados.configurar', new.tenant_id)
                 or public.aw_pode('requisicoes.configurar', new.tenant_id)
                 or public.aw_pode('portaria.configurar', new.tenant_id)) then
            raise exception 'Acesso negado: só quem configura os setores altera prazos e alçadas.';
        end if;
        return new;
    end if;

    v_old := case when tg_op = 'UPDATE' and jsonb_typeof(old.value) = 'array' then old.value else '[]'::jsonb end;
    v_new := case when jsonb_typeof(new.value) = 'array' then new.value else '[]'::jsonb end;

    -- Perfil de cada usuário: só administrador escolhe
    if new.key = 'mapa_cego_users' then
        if exists (
            select 1
              from jsonb_array_elements(v_new) n
              left join jsonb_array_elements(v_old) o
                on lower(o.value->>'username') = lower(n.value->>'username')
             where coalesce(n.value->'perfil', 'null'::jsonb) is distinct from coalesce(o.value->'perfil', 'null'::jsonb)
               and not (o.value is null and coalesce(n.value->>'perfil', '') = '')
        ) then
            raise exception 'Acesso negado: só o administrador escolhe o perfil de acesso dos usuários.';
        end if;
        return new;
    end if;

    -- Grupos do chat: membros só pelo administrador do grupo (sair do grupo pode)
    if new.key = 'aw_chat_groups' then
        for r in
            select o.value as o, n.value as n
              from jsonb_array_elements(v_old) o
              full join jsonb_array_elements(v_new) n on n.value->>'id' = o.value->>'id'
             where o.value is distinct from n.value
        loop
            if r.o is null then
                -- grupo novo: criado pela própria pessoa e com ela dentro
                if lower(coalesce(r.n->>'createdBy', '')) <> coalesce(v_eu, '')
                   or not exists (select 1 from jsonb_array_elements_text(
                                      case when jsonb_typeof(r.n->'members') = 'array' then r.n->'members' else '[]'::jsonb end) x
                                   where lower(x) = v_eu) then
                    raise exception 'Acesso negado: o grupo novo precisa ser criado por quem está logado.';
                end if;
            elsif exists (select 1 from jsonb_array_elements_text(
                              case when jsonb_typeof(r.o->'admins') = 'array' then r.o->'admins' else '[]'::jsonb end) x
                           where lower(x) = v_eu) then
                null; -- administrador do grupo muda o que quiser
            elsif r.n is null then
                -- some o grupo: só quando a pessoa era a última
                if exists (select 1 from jsonb_array_elements_text(
                               case when jsonb_typeof(r.o->'members') = 'array' then r.o->'members' else '[]'::jsonb end) x
                            where lower(x) <> v_eu) then
                    raise exception 'Acesso negado: só o administrador do grupo apaga o grupo.';
                end if;
            else
                -- membro comum: só pode sair (tirar o próprio nome)
                if (r.n - array['members', 'admins']) is distinct from (r.o - array['members', 'admins'])
                   or exists (select 1 from jsonb_array_elements_text(
                                  case when jsonb_typeof(r.n->'members') = 'array' then r.n->'members' else '[]'::jsonb end) x
                               where lower(x) = v_eu
                                  or lower(x) not in (select lower(y) from jsonb_array_elements_text(
                                         case when jsonb_typeof(r.o->'members') = 'array' then r.o->'members' else '[]'::jsonb end) y)) then
                    raise exception 'Acesso negado: só o administrador do grupo muda nome, foto e membros.';
                end if;
            end if;
        end loop;
        return new;
    end if;

    -- Exclusões por lista
    v_perm := case new.key
        when 'aw_caminhoes_v2'  then 'patio.excluir'
        when 'mapas_cegos_v3'   then 'mapas.excluir'
        when 'aw_materia_prima' then 'pesagem.excluir'
        when 'aw_suppliers'     then 'cadastros.excluir'
        when 'aw_carriers'      then 'cadastros.excluir'
        when 'aw_drivers'       then 'cadastros.excluir'
        when 'aw_plates'        then 'cadastros.excluir'
        when 'aw_products'      then 'cadastros.excluir'
    end;
    if v_perm is not null then
        select o.value->>'id' into v_id
          from jsonb_array_elements(v_old) o
         where o.value->>'id' is not null
           and not exists (select 1 from jsonb_array_elements(v_new) n where n.value->>'id' = o.value->>'id')
         limit 1;
        if v_id is not null and not public.aw_pode(v_perm, new.tenant_id) then
            raise exception 'Acesso negado: seu perfil não pode excluir registros desta lista (%).', v_perm;
        end if;
    end if;

    -- Mapa cego lançado / assinado
    if new.key = 'mapas_cegos_v3' then
        for r in
            select o.value as o, n.value as n
              from jsonb_array_elements(v_old) o
              left join jsonb_array_elements(v_new) n on n.value->>'id' = o.value->>'id'
             where o.value is distinct from n.value
               and (o.value->'launched' = 'true'::jsonb or coalesce(o.value->'signatures'->>'conf', '') <> '')
        loop
            -- lançado e não liberado para esta pessoa editar
            v_trava := r.o->'launched' = 'true'::jsonb
                       and not (r.o->'forceUnlock' = 'true'::jsonb and lower(coalesce(r.o->>'authorizedEditor', '')) = v_eu);
            if v_trava then
                if r.n is null then
                    raise exception 'Acesso negado: mapa cego lançado não pode ser excluído (só o administrador).';
                end if;
                if (r.n - v_livres - array['divergence', 'forceUnlock', 'authorizedEditor'])
                   is distinct from (r.o - v_livres - array['divergence', 'forceUnlock', 'authorizedEditor']) then
                    raise exception 'Acesso negado: mapa cego lançado não pode ser alterado (só o administrador).';
                end if;
                if (r.n->'divergence') is distinct from (r.o->'divergence') and not public.aw_pode('mapas.tratar', new.tenant_id) then
                    raise exception 'Acesso negado: seu perfil não trata divergências de mapa lançado.';
                end if;
                if ((r.n->'forceUnlock') is distinct from (r.o->'forceUnlock')
                    or (r.n->'authorizedEditor') is distinct from (r.o->'authorizedEditor'))
                   and not public.aw_pode('mapas.desbloquear', new.tenant_id) then
                    raise exception 'Acesso negado: só o administrador libera a edição de mapa lançado.';
                end if;
            elsif r.o->'launched' is distinct from 'true'::jsonb and r.n is not null then
                -- assinado pelo conferente: a contagem e a assinatura dele não mudam por outra pessoa
                v_signer := lower(coalesce(r.o->'signatures'->>'conf', ''));
                if v_eu is distinct from v_signer and v_eu is distinct from lower(coalesce(r.o->>'conferente', '')) then
                    if (r.n->'signatures'->'conf') is distinct from (r.o->'signatures'->'conf') then
                        raise exception 'Acesso negado: a assinatura do conferente não pode ser trocada por outra pessoa.';
                    end if;
                    if exists (
                        select 1
                          from jsonb_array_elements(case when jsonb_typeof(r.o->'rows') = 'array' then r.o->'rows' else '[]'::jsonb end)
                               with ordinality a(v, i)
                          left join jsonb_array_elements(case when jsonb_typeof(r.n->'rows') = 'array' then r.n->'rows' else '[]'::jsonb end)
                               with ordinality b(v, i)
                            on coalesce(b.v->>'id', b.i::text) = coalesce(a.v->>'id', a.i::text)
                         where coalesce(a.v->>'qty', '') <> ''
                           and (a.v->'qty') is distinct from (b.v->'qty')
                    ) then
                        raise exception 'Acesso negado: a contagem assinada pelo conferente não pode ser alterada por outra pessoa.';
                    end if;
                end if;
            end if;
        end loop;
    end if;

    return new;
end;
$$;

drop trigger if exists app_data_regras on public.app_data;
create trigger app_data_regras
    before insert or update on public.app_data
    for each row execute function public.app_data_regras();

-- ---------------------------------------------------------------------
-- C. Histórico por registro
-- ---------------------------------------------------------------------
create table if not exists public.registro_historico (
    id           bigint generated always as identity primary key,
    tenant_id    uuid not null default public.current_tenant() references public.tenants (id) on delete cascade,
    colecao      text not null,                 -- chave da lista (aw_caminhoes_v2, mapas_cegos_v3...)
    registro_id  text not null,
    acao         text not null check (acao in ('criou', 'alterou', 'excluiu')),
    campos       jsonb not null default '{}'::jsonb,   -- { "campo": { "de": ..., "para": ... } }
    antes        jsonb,                         -- registro inteiro, só quando foi excluído (para restaurar)
    hash         text,                          -- md5 do registro depois da mudança
    usuario      text,
    user_id      uuid default auth.uid(),
    em           timestamptz not null default now()
);
create index if not exists registro_historico_reg on public.registro_historico (tenant_id, colecao, registro_id, em desc);
create index if not exists registro_historico_em on public.registro_historico (tenant_id, em desc);
alter table public.registro_historico enable row level security;
revoke all on public.registro_historico from anon, authenticated;
grant select on public.registro_historico to authenticated;

drop policy if exists "historico: admin e quem vê segurança" on public.registro_historico;
create policy "historico: admin e quem vê segurança" on public.registro_historico
    for select to authenticated
    using (tenant_id = public.current_tenant() and (public.is_admin() or public.aw_pode('seguranca.ver')));

-- Listas acompanhadas: toda lista de registros com "id", menos chat, caixas
-- de entrada, configurações e registros de log.
create or replace function public.aw_hist_rastreia(p_key text)
returns boolean
language sql
immutable
set search_path = ''
as $$
    select p_key is not null
       and p_key not in ('aw_chat_messages', 'aw_custom_easter_eggs', 'aw_sankhya_inbox', 'aw_seguranca')
       and p_key !~ '(_cfg|_config|_log|_logs|inbox|_fila|_cache|_audit)$'
       and p_key !~ '^(aw_fu_|sk_|tmp_)';
$$;

-- Valor que vai para o histórico: textos longos e fotos/assinaturas resumidos
create or replace function public.aw_hist_valor(v jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
    select case
        when v is null then null
        when jsonb_typeof(v) = 'string' and (v #>> '{}') like 'data:%' then to_jsonb('(arquivo ou assinatura)'::text)
        when jsonb_typeof(v) = 'string' and length(v #>> '{}') > 300 then to_jsonb(left(v #>> '{}', 300) || '...')
        when jsonb_typeof(v) in ('object', 'array') and length(v::text) > 2000
            then to_jsonb('(conteúdo grande: ' || length(v::text) || ' caracteres)')
        else v
    end;
$$;

-- Diferença campo a campo (um nível)
create or replace function public.aw_diff_raso(a jsonb, b jsonb, p_prefixo text default '')
returns jsonb
language sql
immutable
set search_path = ''
as $$
    select coalesce(jsonb_object_agg(p_prefixo || k.k,
               jsonb_build_object('de', public.aw_hist_valor(a->k.k), 'para', public.aw_hist_valor(b->k.k))), '{}'::jsonb)
      from (select jsonb_object_keys(case when jsonb_typeof(a) = 'object' then a else '{}'::jsonb end) as k
             union
            select jsonb_object_keys(case when jsonb_typeof(b) = 'object' then b else '{}'::jsonb end)) k
     where k.k not in ('atualizadoEm', 'updatedAt', 'updated_at', '_ts', '_rev')
       and (a->k.k) is distinct from (b->k.k);
$$;

-- Diferença com um nível a mais para listas de itens (ex.: linhas do mapa: "rows[3].qty")
create or replace function public.aw_diff(a jsonb, b jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
    r   jsonb := '{}'::jsonb;
    k   text;
    va  jsonb;
    vb  jsonb;
    sub jsonb;
begin
    if jsonb_typeof(a) is distinct from 'object' or jsonb_typeof(b) is distinct from 'object' then
        return jsonb_build_object('(valor)', jsonb_build_object('de', public.aw_hist_valor(a), 'para', public.aw_hist_valor(b)));
    end if;
    for k in select x from jsonb_object_keys(a) x union select y from jsonb_object_keys(b) y loop
        if k in ('atualizadoEm', 'updatedAt', 'updated_at', '_ts', '_rev') then continue; end if;
        va := a->k;
        vb := b->k;
        if va is not distinct from vb then continue; end if;
        if jsonb_typeof(va) = 'array' and jsonb_typeof(vb) = 'array'
           and jsonb_array_length(va) + jsonb_array_length(vb) <= 600
           and coalesce(jsonb_typeof(va->0), jsonb_typeof(vb->0)) = 'object' then
            select coalesce(jsonb_object_agg(d.key, d.value), '{}'::jsonb) into sub
              from (select coalesce(o.v->>'id', o.i::text, n.v->>'id', n.i::text) as ident, o.v as ov, n.v as nv
                      from jsonb_array_elements(va) with ordinality o(v, i)
                      full join jsonb_array_elements(vb) with ordinality n(v, i)
                        on coalesce(n.v->>'id', n.i::text) = coalesce(o.v->>'id', o.i::text)
                     where o.v is distinct from n.v) p,
                   lateral jsonb_each(case
                       when p.ov is null then jsonb_build_object(k || '[' || p.ident || ']', jsonb_build_object('de', null, 'para', 'incluído'))
                       when p.nv is null then jsonb_build_object(k || '[' || p.ident || ']', jsonb_build_object('de', 'existia', 'para', 'removido'))
                       else public.aw_diff_raso(p.ov, p.nv, k || '[' || p.ident || '].') end) d;
            r := r || sub;
        else
            r := r || jsonb_build_object(k, jsonb_build_object('de', public.aw_hist_valor(va), 'para', public.aw_hist_valor(vb)));
        end if;
    end loop;
    return r;
end;
$$;

-- Gatilho: depois de gravar uma lista, registra o que mudou em cada registro.
-- Nunca impede a gravação: se algo falhar aqui, só avisa no log.
create or replace function public.app_data_historico_fn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_old  jsonb;
    v_new  jsonb;
    v_idf  text;
    v_user text;
begin
    if tg_op = 'UPDATE' and new.value is not distinct from old.value then return null; end if;
    if not public.aw_hist_rastreia(new.key) or jsonb_typeof(new.value) is distinct from 'array' then return null; end if;
    begin
        v_old := case when tg_op = 'UPDATE' and jsonb_typeof(old.value) = 'array' then old.value else '[]'::jsonb end;
        v_new := new.value;
        if jsonb_array_length(v_old) > 20000 or jsonb_array_length(v_new) > 20000 then return null; end if;
        v_idf := case when new.key = 'mapa_cego_users' then 'username' else 'id' end;
        select p.username into v_user from public.profiles p where p.id = auth.uid();

        insert into public.registro_historico (tenant_id, colecao, registro_id, acao, campos, antes, hash, usuario, user_id)
        select new.tenant_id, new.key, d.rid, d.acao, d.campos, d.antes, d.hash, v_user, auth.uid()
          from (
            select coalesce(n.rid, o.rid) as rid,
                   case when o.v is null then 'criou' when n.v is null then 'excluiu' else 'alterou' end as acao,
                   case when o.v is null or n.v is null then '{}'::jsonb else public.aw_diff(o.v, n.v) end as campos,
                   case when n.v is null then o.v end as antes,
                   case when n.v is not null then md5(n.v::text) end as hash
              from (select x.value->>v_idf as rid, x.value as v from jsonb_array_elements(v_old) x
                     where nullif(x.value->>v_idf, '') is not null) o
              full join (select x.value->>v_idf as rid, x.value as v from jsonb_array_elements(v_new) x
                          where nullif(x.value->>v_idf, '') is not null) n on n.rid = o.rid
             where o.v is distinct from n.v
          ) d
         where d.acao <> 'alterou' or d.campos <> '{}'::jsonb;
    exception when others then
        raise warning '[historico] % (%): %', new.key, sqlstate, sqlerrm;
    end;
    return null;
end;
$$;

drop trigger if exists app_data_historico on public.app_data;
create trigger app_data_historico
    after insert or update on public.app_data
    for each row execute function public.app_data_historico_fn();

-- Limpeza: guarda o histórico pelos dias escolhidos pela empresa
-- (aw_seguranca "retencaoDias", de 30 a 3650; padrão 365).
create or replace function public.registro_historico_limpar()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_n integer;
begin
    if auth.uid() is not null and not public.is_admin() then
        raise exception 'Acesso negado.';
    end if;
    delete from public.registro_historico h
     using (select t.id,
                   least(greatest(coalesce(case when (public.aw_seguranca_cfg(t.id)->>'retencaoDias') ~ '^\d{1,5}$'
                                                then (public.aw_seguranca_cfg(t.id)->>'retencaoDias')::integer end, 365), 30), 3650) as dias
              from public.tenants t) c
     where h.tenant_id = c.id
       and (auth.uid() is null or h.tenant_id = public.current_tenant())
       and h.em < now() - make_interval(days => c.dias);
    get diagnostics v_n = row_count;
    return v_n;
end;
$$;

revoke all on function public.registro_historico_limpar() from public, anon;
grant execute on function public.registro_historico_limpar() to authenticated;

do $$
begin
    begin
        create extension if not exists pg_cron;
    exception when others then
        raise notice 'pg_cron indisponível: %', sqlerrm;
    end;
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        perform cron.unschedule(jobid) from cron.job where jobname = 'aw-historico-limpeza';
        perform cron.schedule('aw-historico-limpeza', '30 6 * * *', 'select public.registro_historico_limpar()');
    end if;
end;
$$;

-- ---------------------------------------------------------------------
-- E (cont.). Segundo fator obrigatório nas tabelas de dados
-- "restrictive": soma às regras que já existem; quem não ativou o segundo
-- fator não percebe diferença.
-- ---------------------------------------------------------------------
drop policy if exists "mfa: segundo fator" on public.app_data;
create policy "mfa: segundo fator" on public.app_data
    as restrictive for all to authenticated
    using (public.aw_mfa_ok()) with check (public.aw_mfa_ok());

drop policy if exists "mfa: segundo fator" on public.chat_mensagens;
create policy "mfa: segundo fator" on public.chat_mensagens
    as restrictive for all to authenticated
    using (public.aw_mfa_ok()) with check (public.aw_mfa_ok());

drop policy if exists "mfa: segundo fator" on public.registro_historico;
create policy "mfa: segundo fator" on public.registro_historico
    as restrictive for select to authenticated
    using (public.aw_mfa_ok());

-- Permissões das funções
revoke all on function public.aw_pode(text, uuid) from public, anon;
grant execute on function public.aw_pode(text, uuid) to authenticated;
revoke all on function public.aw_eu() from public, anon;
grant execute on function public.aw_eu() to authenticated;
revoke all on function public.aw_tem_mfa() from public, anon;
grant execute on function public.aw_tem_mfa() to authenticated;
revoke all on function public.aw_mfa_ok() from public, anon;
grant execute on function public.aw_mfa_ok() to authenticated;
revoke all on function public.chat_meus_grupos() from public, anon;
grant execute on function public.chat_meus_grupos() to authenticated;
revoke all on function public.aw_seguranca_cfg(uuid) from public, anon;
revoke all on function public.aw_admin_efetivo(uuid) from public, anon;
grant execute on function public.aw_seguranca_versao() to authenticated;

-- ---------------------------------------------------------------------
-- D (cont.). Copia as mensagens antigas para a tabela nova
-- ---------------------------------------------------------------------
insert into public.chat_legado_backup (tenant_id, value)
select a.tenant_id, a.value
  from public.app_data a
 where a.key = 'aw_chat_messages' and jsonb_typeof(a.value) = 'array' and jsonb_array_length(a.value) > 0;

insert into public.chat_mensagens
select c.*
  from public.app_data a,
       jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) m,
       lateral public.chat_de_legado(a.tenant_id, m.value,
            (select p.id from public.profiles p
              where p.tenant_id = a.tenant_id and lower(p.username) = lower(m.value->>'sender') limit 1)) c
 where a.key = 'aw_chat_messages'
   and nullif(m.value->>'id', '') is not null
   and nullif(m.value->>'recipient', '') is not null
on conflict (tenant_id, id) do nothing;

update public.app_data set value = '[]'::jsonb
 where key = 'aw_chat_messages' and jsonb_typeof(value) = 'array' and jsonb_array_length(value) > 0;

-- Tempo real da tabela nova (o Supabase só entrega a quem pode ler)
do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables
                        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_mensagens') then
        execute 'alter publication supabase_realtime add table public.chat_mensagens';
    end if;
end;
$$;

-- ---------------------------------------------------------------------
-- F. Setor "conferencia" (pedido de acesso antigo) vira "conferente"
-- ---------------------------------------------------------------------
create or replace function public.profiles_setor_fn()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if lower(trim(coalesce(new.sector, ''))) in ('conferencia', 'conferência') then
        new.sector := 'conferente';
    end if;
    return new;
end;
$$;

drop trigger if exists profiles_setor on public.profiles;
create trigger profiles_setor
    before insert or update of sector on public.profiles
    for each row execute function public.profiles_setor_fn();

update public.profiles set sector = 'conferente' where lower(trim(sector)) in ('conferencia', 'conferência');
update public.access_requests set sector_requested = 'conferente'
 where lower(trim(coalesce(sector_requested, ''))) in ('conferencia', 'conferência');
update public.app_data a
   set value = (select jsonb_agg(case when lower(x.value->>'sector') in ('conferencia', 'conferência')
                                      then jsonb_set(x.value, '{sector}', '"conferente"') else x.value end order by x.i)
                  from jsonb_array_elements(a.value) with ordinality x(value, i))
 where a.key = 'mapa_cego_users' and jsonb_typeof(a.value) = 'array'
   and exists (select 1 from jsonb_array_elements(a.value) y where lower(y.value->>'sector') in ('conferencia', 'conferência'));

commit;

-- ---------------------------------------------------------------------
-- Conferência (tudo deve vir preenchido; "chat_na_lista_antiga" deve ser 0)
-- ---------------------------------------------------------------------
select
    public.aw_seguranca_versao()                                                          as versao,
    (select count(*) from pg_trigger where tgname = 'app_data_regras')                    as regras_por_lista,
    (select count(*) from pg_trigger where tgname = 'app_data_historico')                 as historico_por_registro,
    (select count(*) from public.chat_mensagens)                                          as mensagens_no_chat_novo,
    (select coalesce(sum(jsonb_array_length(value)), 0) from public.app_data
      where key = 'aw_chat_messages' and jsonb_typeof(value) = 'array')                   as chat_na_lista_antiga,
    (select count(*) from pg_policies where schemaname = 'public' and tablename = 'chat_mensagens') as regras_chat,
    (select count(*) from pg_policies where policyname = 'mfa: segundo fator')            as regras_segundo_fator,
    (select count(*) from pg_extension where extname = 'pg_cron')                         as limpeza_agendada,
    jsonb_typeof(public.aw_perfis_padrao())                                               as matriz_padrao;
