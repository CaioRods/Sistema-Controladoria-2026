-- =====================================================================
-- Controladoria AW — 001: login com Supabase Auth (PARTE 1, sem quebrar nada)
--
-- Rode este arquivo inteiro no SQL Editor do Supabase ANTES de publicar
-- o novo front. Ele só ACRESCENTA coisas: o site atual continua
-- funcionando normalmente depois dele.
--
-- O que faz:
--   1. Cria a tabela "profiles" (papel, setor e status de cada pessoa).
--   2. Cria a tabela "access_requests" (pedidos do botão "Solicitar Acesso").
--   3. Cria as funções que o sistema usa para criar/editar/excluir contas.
--   4. Copia os usuários atuais para o Supabase Auth, mantendo a senha
--      atual de cada um e OBRIGANDO a troca no próximo login.
--
-- Pode ser rodado mais de uma vez sem problema.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
    id                    uuid primary key references auth.users (id) on delete cascade,
    username              text not null unique,
    role                  text not null default 'user'
                          check (role in ('admin', 'Encarregado', 'user')),
    sector                text not null default 'conferente',
    sub_type              text,
    label                 text,
    full_name             text,
    active                boolean not null default true,
    must_change_password  boolean not null default true,
    created_at            timestamptz not null default now()
);

create table if not exists public.access_requests (
    id                bigint generated always as identity primary key,
    full_name         text not null,
    display_name      text,
    username          text not null,
    role_requested    text,
    sector_requested  text,
    status            text not null default 'pending'
                      check (status in ('pending', 'approved', 'rejected')),
    created_at        timestamptz not null default now()
);

alter table public.profiles        enable row level security;
alter table public.access_requests enable row level security;

-- ---------------------------------------------------------------------
-- Funções auxiliares
-- ---------------------------------------------------------------------

-- Usuário "Balanca" vira o e-mail interno "balanca@controladoria-aw.local".
-- A MESMA regra existe em frontend/js/auth.js (usernameToEmail).
create or replace function public.username_to_email(p_username text)
returns text
language sql
immutable
set search_path = ''
as $$
    select regexp_replace(
               translate(lower(trim(p_username)),
                         'áàâãäéèêëíìîïóòôõöúùûüçñ',
                         'aaaaaeeeeiiiiooooouuuucn'),
               '[^a-z0-9._-]', '_', 'g')
           || '@controladoria-aw.local';
$$;

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.profiles
        where id = auth.uid() and active
    );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.profiles
        where id = auth.uid() and active and role = 'admin'
    );
$$;

-- Normaliza os papéis antigos ("Administrador", "admin", "Encarregado"...).
create or replace function public.normalize_role(p_role text)
returns text
language sql
immutable
set search_path = ''
as $$
    select case
        when p_role ilike '%admin%'    then 'admin'
        when p_role ilike '%encarreg%' then 'Encarregado'
        else 'user'
    end;
$$;

-- Cria o usuário direto no Supabase Auth. Uso INTERNO: não é exposto ao site.
create or replace function public._create_auth_user(p_email text, p_password text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_id uuid := gen_random_uuid();
begin
    insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
        created_at, updated_at,
        confirmation_token, recovery_token, email_change_token_new, email_change
    ) values (
        '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
        p_email, extensions.crypt(p_password, extensions.gen_salt('bf')),
        now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
        now(), now(),
        '', '', '', ''
    );

    insert into auth.identities (
        id, provider_id, user_id, identity_data, provider,
        last_sign_in_at, created_at, updated_at
    ) values (
        gen_random_uuid(), v_id::text, v_id,
        jsonb_build_object('sub', v_id::text, 'email', p_email, 'email_verified', true),
        'email', now(), now(), now()
    );

    return v_id;
end;
$$;

revoke all on function public._create_auth_user(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Funções chamadas pelo site
-- ---------------------------------------------------------------------

-- Cria ou edita uma conta.
--   Admin: qualquer conta e qualquer papel.
--   Encarregado: só contas de funcionário ("user") do próprio setor.
-- Se p_password vier preenchida, a senha é (re)definida e a pessoa
-- precisa trocá-la no próximo login.
create or replace function public.admin_save_user(
    p_username  text,
    p_password  text default null,
    p_role      text default 'user',
    p_sector    text default 'conferente',
    p_sub_type  text default null,
    p_label     text default null,
    p_full_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_me        public.profiles;
    v_role      text := public.normalize_role(p_role);
    v_sector    text := lower(coalesce(nullif(trim(p_sector), ''), 'conferente'));
    v_username  text := trim(p_username);
    v_existing  public.profiles;
    v_id        uuid;
begin
    select * into v_me from public.profiles where id = auth.uid() and active;
    if v_me.id is null then
        raise exception 'Acesso negado.';
    end if;

    if v_username is null or v_username = '' then
        raise exception 'Informe o nome de usuário.';
    end if;

    if p_password is not null and length(p_password) < 6 then
        raise exception 'A senha precisa ter pelo menos 6 caracteres.';
    end if;

    select * into v_existing from public.profiles where lower(username) = lower(v_username);

    if v_me.role <> 'admin' then
        if v_me.role <> 'Encarregado'
           or v_role <> 'user'
           or v_sector <> v_me.sector
           or (v_existing.id is not null and (v_existing.role <> 'user' or v_existing.sector <> v_me.sector)) then
            raise exception 'Acesso negado: encarregados só gerenciam funcionários do próprio setor.';
        end if;
    end if;

    if v_existing.id is null then
        if p_password is null then
            raise exception 'A senha é obrigatória para novos usuários.';
        end if;
        v_id := public._create_auth_user(public.username_to_email(v_username), p_password);
        insert into public.profiles (id, username, role, sector, sub_type, label, full_name, must_change_password)
        values (v_id, v_username, v_role, v_sector, nullif(p_sub_type, ''), p_label, p_full_name, true);
        return v_id;
    end if;

    if v_existing.id = v_me.id and v_role <> v_me.role then
        raise exception 'Você não pode alterar o seu próprio papel.';
    end if;

    update public.profiles
       set role      = v_role,
           sector    = v_sector,
           sub_type  = nullif(p_sub_type, ''),
           label     = coalesce(p_label, label),
           full_name = coalesce(p_full_name, full_name),
           must_change_password = must_change_password or p_password is not null
     where id = v_existing.id;

    if p_password is not null then
        update auth.users
           set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
               updated_at = now()
         where id = v_existing.id;
    end if;

    return v_existing.id;
end;
$$;

-- Exclui uma conta (somente admin, e nunca a própria).
create or replace function public.admin_delete_user(p_username text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_id uuid;
begin
    if not public.is_admin() then
        raise exception 'Acesso negado: apenas administradores excluem contas.';
    end if;

    select id into v_id from public.profiles where lower(username) = lower(trim(p_username));
    if v_id is null then
        return;
    end if;
    if v_id = auth.uid() then
        raise exception 'Você não pode excluir a sua própria conta.';
    end if;

    delete from auth.users where id = v_id;  -- o perfil sai junto (on delete cascade)
end;
$$;

-- Chamada logo depois que a pessoa troca a senha pelo Supabase Auth.
create or replace function public.clear_must_change()
returns void
language sql
security definer
set search_path = ''
as $$
    update public.profiles set must_change_password = false where id = auth.uid();
$$;

-- Botão "Solicitar Acesso" da tela de login (funciona sem estar logado).
-- O pedido NÃO leva senha: quem aprova define uma senha provisória.
create or replace function public.request_access(
    p_full_name        text,
    p_display_name     text,
    p_username         text,
    p_role_requested   text,
    p_sector_requested text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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

-- Usado pelo cron da Vercel (api/ping.js) para manter o banco acordado.
create or replace function public.ping()
returns timestamptz
language sql
stable
set search_path = ''
as $$ select now(); $$;

revoke all on function public.admin_save_user(text, text, text, text, text, text, text) from public, anon;
revoke all on function public.admin_delete_user(text)  from public, anon;
revoke all on function public.clear_must_change()      from public, anon;
grant execute on function public.admin_save_user(text, text, text, text, text, text, text) to authenticated;
grant execute on function public.admin_delete_user(text) to authenticated;
grant execute on function public.clear_must_change()     to authenticated;
grant execute on function public.request_access(text, text, text, text, text) to anon, authenticated;
grant execute on function public.ping() to anon, authenticated;
grant execute on function public.is_active_user() to authenticated;
grant execute on function public.is_admin()       to authenticated;

-- Projetos novos do Supabase não liberam tabelas para o site sozinhos.
-- As regras (RLS) abaixo decidem o que cada um vê.
revoke all on public.profiles, public.access_requests from anon;
grant select on public.profiles to authenticated;
grant select, update on public.access_requests to authenticated;

-- ---------------------------------------------------------------------
-- Regras de acesso (RLS) das tabelas novas
-- ---------------------------------------------------------------------
drop policy if exists "perfis: logados leem" on public.profiles;
create policy "perfis: logados leem" on public.profiles
    for select to authenticated
    using (public.is_active_user() or id = auth.uid());
-- Sem políticas de insert/update/delete: só as funções acima alteram perfis.

drop policy if exists "pedidos: admin e encarregado leem" on public.access_requests;
create policy "pedidos: admin e encarregado leem" on public.access_requests
    for select to authenticated
    using (exists (select 1 from public.profiles p
                    where p.id = auth.uid() and p.active and p.role in ('admin', 'Encarregado')));

drop policy if exists "pedidos: admin e encarregado atualizam" on public.access_requests;
create policy "pedidos: admin e encarregado atualizam" on public.access_requests
    for update to authenticated
    using (exists (select 1 from public.profiles p
                    where p.id = auth.uid() and p.active and p.role in ('admin', 'Encarregado')))
    with check (true);

-- ---------------------------------------------------------------------
-- Migração dos usuários atuais para o Supabase Auth
--   * Usa a senha que cada um tem hoje (ou a padrão antiga, 123/enc123).
--   * Marca todos para TROCAR a senha no próximo login, porque as senhas
--     atuais ficaram expostas.
--   * Usuários que já existem no Auth são ignorados.
-- ---------------------------------------------------------------------
do $$
declare
    v_blob    jsonb;
    v_groups  jsonb;
    v_user    jsonb;
    v_group   jsonb;
    v_name    text;
    v_pass    text;
    v_role    text;
    v_sector  text;
    v_sub     text;
    v_id      uuid;
    v_defaults jsonb := '[
        {"username":"Admin","password":"123","role":"admin","sector":"recebimento"},
        {"username":"Caio","password":"123","role":"user","sector":"recebimento"},
        {"username":"Balanca","password":"123","role":"user","sector":"recebimento"},
        {"username":"Recebimento","password":"123","role":"user","sector":"recebimento"},
        {"username":"Wayner","password":"123","role":"user","sector":"conferente","subType":"INFRA"},
        {"username":"Manutencao","password":"123","role":"user","sector":"conferente","subType":"MANUT"},
        {"username":"Fabricio","password":"123","role":"user","sector":"conferente","subType":"ALM"},
        {"username":"Clodoaldo","password":"123","role":"user","sector":"conferente","subType":"ALM"},
        {"username":"Guilherme","password":"123","role":"user","sector":"conferente","subType":"GAVA"},
        {"username":"EncarRec","password":"enc123","role":"Encarregado","sector":"recebimento"},
        {"username":"EncarConf","password":"enc123","role":"Encarregado","sector":"conferente"}
    ]'::jsonb;
begin
    select coalesce(value::jsonb, '[]'::jsonb) into v_blob   from public.app_data where key = 'mapa_cego_users';
    select coalesce(value::jsonb, '[]'::jsonb) into v_groups from public.app_data where key = 'mapa_cego_groups';
    v_blob   := coalesce(v_blob, '[]'::jsonb);
    v_groups := coalesce(v_groups, '[]'::jsonb);

    -- Padrões que não estão na lista salva entram com a senha antiga padrão.
    for v_user in select * from jsonb_array_elements(v_defaults) loop
        if not exists (select 1 from jsonb_array_elements(v_blob) b
                        where lower(b->>'username') = lower(v_user->>'username')) then
            v_blob := v_blob || jsonb_build_array(v_user);
        else
            -- Completa o registro salvo com os campos padrão que faltarem.
            select jsonb_agg(case when lower(b->>'username') = lower(v_user->>'username')
                                  then v_user || b else b end)
              into v_blob
              from jsonb_array_elements(v_blob) b;
        end if;
    end loop;

    for v_user in select * from jsonb_array_elements(v_blob) loop
        v_name := trim(v_user->>'username');
        continue when v_name is null or v_name = '';
        continue when exists (select 1 from public.profiles where lower(username) = lower(v_name));
        continue when exists (select 1 from auth.users where email = public.username_to_email(v_name));

        v_pass   := coalesce(nullif(v_user->>'password', ''), '123');
        v_role   := v_user->>'role';
        v_sector := v_user->>'sector';
        v_sub    := v_user->>'subType';

        -- Se o usuário está num grupo, o papel/setor vêm do grupo.
        if coalesce(v_user->>'group', '') <> '' then
            select g into v_group from jsonb_array_elements(v_groups) g
             where g->>'id' = v_user->>'group' or g->>'name' = v_user->>'group'
             limit 1;
            if v_group is not null then
                v_role   := coalesce(v_group->>'role', v_role);
                v_sector := coalesce(v_group->>'sector', v_sector);
                v_sub    := coalesce(v_group->>'subType', v_sub);
            end if;
            v_group := null;
        end if;

        v_id := public._create_auth_user(public.username_to_email(v_name), v_pass);
        insert into public.profiles (id, username, role, sector, sub_type, label, full_name, must_change_password)
        values (v_id, v_name, public.normalize_role(v_role),
                lower(coalesce(nullif(v_sector, ''), 'conferente')),
                nullif(v_sub, ''), v_user->>'label', v_user->>'fullname', true);
    end loop;
end;
$$;

-- Conferência: lista quem foi criado.
select username, role, sector, sub_type, must_change_password from public.profiles order by role, username;
