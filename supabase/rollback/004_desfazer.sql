-- =====================================================================
-- Controladoria — DESFAZ a 004 (e a 005), voltando ao banco de uma empresa só.
--
-- Use SÓ se a 004 deu problema e ainda existe UMA empresa (a Wilson).
-- Se outra empresa já foi cadastrada, os dados dela serão APAGADOS
-- (o script para antes, a não ser que você troque "false" por "true" abaixo).
--
-- Depois deste arquivo, rode de novo, nesta ordem, para recriar as funções
-- e regras antigas: 002_trancar_app_data.sql e 003_servidor_seguro.sql
-- (e, se quiser o pedido de acesso de 5 campos, só a parte de funções do 001).
-- =====================================================================

begin;

do $$
declare
    v_outras integer;
    apagar_outras_empresas boolean := false;   -- troque para true para apagar as outras empresas
begin
    if to_regclass('public.tenants') is null then
        raise notice 'A 004 não está aplicada. Nada a desfazer.';
        return;
    end if;
    select count(*) into v_outras from public.tenants where slug <> 'wilson';
    if v_outras > 0 and not apagar_outras_empresas then
        raise exception 'Há % empresa(s) além da Wilson. Os dados delas seriam apagados. Pare e faça backup.', v_outras;
    end if;
end;
$$;

-- 005
drop table if exists public.integracoes;
drop function if exists public.integracoes_status();
drop function if exists public.integracoes_touch();

-- Políticas do Storage por empresa
drop policy if exists "anexos: empresa envia" on storage.objects;
drop policy if exists "anexos: empresa vê" on storage.objects;
drop policy if exists "anexos: dono ou admin da empresa apaga" on storage.objects;

-- Dados de outras empresas (se autorizado acima)
do $$
declare
    v_w uuid := (select id from public.tenants where slug = 'wilson');
begin
    if v_w is null then return; end if;
    delete from public.app_data where tenant_id <> v_w;
    delete from public.app_data_snapshots where tenant_id <> v_w;
    delete from public.app_data_audit where tenant_id <> v_w;
    delete from public.access_requests where tenant_id <> v_w;
    delete from auth.users where id in (select id from public.profiles where tenant_id <> v_w);
end;
$$;

-- Chaves primárias antigas e colunas (as políticas que dependem saem junto)
alter table public.app_data alter column tenant_id drop default;
alter table public.app_data drop constraint if exists app_data_pkey;
alter table public.app_data add constraint app_data_pkey primary key (key);
alter table public.app_data drop column if exists tenant_id cascade;

alter table public.app_data_snapshots drop constraint if exists app_data_snapshots_pkey;
alter table public.app_data_snapshots add constraint app_data_snapshots_pkey primary key (dia, key);
alter table public.app_data_snapshots drop column if exists tenant_id cascade;

drop index if exists public.app_data_audit_tenant_key_at;
alter table public.app_data_audit drop column if exists tenant_id cascade;
create index if not exists app_data_audit_key_at on public.app_data_audit (key, changed_at desc);

alter table public.access_requests drop column if exists tenant_id cascade;

drop index if exists public.profiles_tenant_username;
alter table public.profiles drop column if exists tenant_id cascade;
alter table public.profiles add constraint profiles_username_key unique (username);

-- Funções novas da 004
drop function if exists public.platform_criar_empresa(text, text, text, text, text, integer);
drop function if exists public.platform_entrar_empresa(text);
drop function if exists public.tenant_salvar_marca(jsonb);
drop function if exists public.tenant_atual();
drop function if exists public.tenant_publico(text);
drop function if exists public.request_access(text, text, text, text, text, text);
drop function if exists public.username_to_email(text, uuid);
drop function if exists public.tenant_pode_ler();
drop function if exists public.tenant_liberado();
drop function if exists public.tenant_status_efetivo(uuid);
drop function if exists public.tenant_padrao();

-- is_active_user / is_admin voltam a ser como no 001
create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.profiles where id = auth.uid() and active);
$$;
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.profiles where id = auth.uid() and active and role = 'admin');
$$;

-- Pedido de acesso de 5 campos (como no 001)
create or replace function public.request_access(
    p_full_name text, p_display_name text, p_username text, p_role_requested text, p_sector_requested text)
returns void language plpgsql security definer set search_path = '' as $$
begin
    if coalesce(trim(p_full_name), '') = '' or coalesce(trim(p_username), '') = '' then
        raise exception 'Preencha nome e usuário.';
    end if;
    if length(p_full_name) > 120 or length(p_username) > 40 or length(coalesce(p_display_name, '')) > 120 then
        raise exception 'Dados muito longos.';
    end if;
    if (select count(*) from public.access_requests
         where status = 'pending' and created_at > now() - interval '1 hour') > 30 then
        raise exception 'Muitos pedidos recentes. Tente mais tarde.';
    end if;
    insert into public.access_requests (full_name, display_name, username, role_requested, sector_requested)
    values (trim(p_full_name), nullif(trim(p_display_name), ''), trim(p_username), p_role_requested, p_sector_requested);
end;
$$;
grant execute on function public.request_access(text, text, text, text, text) to anon, authenticated;

drop policy if exists "empresas: a própria ou dono do sistema" on public.tenants;
drop policy if exists "donos: o próprio" on public.platform_admins;
drop function if exists public.current_tenant() cascade;
drop function if exists public.is_platform_admin() cascade;
drop table if exists public.platform_admins;
drop table if exists public.tenants;
drop function if exists public.tenants_before_fn();

-- Regras de leitura dos perfis e pedidos como no 001
drop policy if exists "perfis: logados leem" on public.profiles;
create policy "perfis: logados leem" on public.profiles
    for select to authenticated using (public.is_active_user() or id = auth.uid());
drop policy if exists "pedidos: admin e encarregado leem" on public.access_requests;
create policy "pedidos: admin e encarregado leem" on public.access_requests
    for select to authenticated
    using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.active and p.role in ('admin', 'Encarregado')));
drop policy if exists "pedidos: admin e encarregado atualizam" on public.access_requests;
create policy "pedidos: admin e encarregado atualizam" on public.access_requests
    for update to authenticated
    using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.active and p.role in ('admin', 'Encarregado')))
    with check (true);

commit;

-- AGORA rode de novo 002_trancar_app_data.sql e 003_servidor_seguro.sql
-- (recriam as regras da app_data, a gravação com versão, as cópias e o Storage).
-- E, para admin_save_user/admin_delete_user antigos, rode só a seção
-- "Funções chamadas pelo site" do 001_auth_perfis.sql.
