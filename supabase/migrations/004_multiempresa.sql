-- =====================================================================
-- Controladoria — 004: várias empresas no mesmo banco (multiempresa)
--
-- Rode este arquivo inteiro no SQL Editor do Supabase DEPOIS do 000, 001,
-- 002 e 003. Ele roda numa transação só: se algo der erro, nada é aplicado.
-- Pode ser rodado mais de uma vez sem problema.
--
-- O que faz:
--   1. Cria a tabela "tenants" (empresas clientes) e "platform_admins"
--      (donos do sistema, que atendem todas as empresas).
--   2. Cria a empresa "wilson" (Alimentos Wilson) e coloca nela TODOS os
--      dados que existem hoje: listas, usuários, pedidos de acesso,
--      histórico e cópias. Nada é apagado.
--   3. Acrescenta a coluna tenant_id em app_data, profiles, app_data_audit,
--      app_data_snapshots e access_requests. A chave da app_data passa a
--      ser (tenant_id, key): cada empresa tem as suas listas.
--   4. Regras de acesso (RLS) por empresa em tudo, inclusive no Storage
--      (pasta "anexos/<id da empresa>/...").
--   5. Empresa em "somente_leitura" ou "suspenso" (inadimplência) não grava;
--      "suspenso" também não lê (só o administrador da empresa, para exportar).
--   6. Adapta as funções do 001 e do 003 (usuários, gravação com versão,
--      regras de lista, cópias e restauração) para respeitarem a empresa.
--
-- O site atual da Wilson continua funcionando igual: o front não manda a
-- empresa; o banco descobre pelo usuário logado (current_tenant()).
-- Usuários da Wilson continuam entrando sem digitar a empresa.
--
-- Como desfazer: supabase/rollback/004_desfazer.sql (só enquanto houver
-- uma empresa só). Antes de rodar, faça um backup (Database > Backups ou
-- o botão "Fazer cópia agora" da tela Cópias do servidor).
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Empresas e donos do sistema
-- ---------------------------------------------------------------------
create table if not exists public.tenants (
    id             uuid primary key default gen_random_uuid(),
    slug           text not null unique
                   check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
    nome           text not null,
    cnpj           text,
    status         text not null default 'teste'
                   check (status in ('teste', 'ativo', 'atrasado', 'somente_leitura', 'suspenso')),
    plano          text not null default 'essencial'
                   check (plano in ('essencial', 'profissional', 'corporativo')),
    modulos        jsonb not null default '["*"]'::jsonb,   -- ["*"] = todos os módulos
    limites        jsonb not null default '{}'::jsonb,      -- {"usuarios":25,"docas":4,"unidades":1}; ausente = sem limite
    marca          jsonb not null default '{}'::jsonb,      -- {"nome","logoUrl","cor","rodape"}
    fuso           text not null default 'America/Sao_Paulo',
    email_dominio  text not null default '',                -- domínio interno dos logins (preenchido abaixo)
    padrao         boolean not null default false,          -- empresa usada quando o login não informa a empresa
    teste_ate      date,
    criado_em      timestamptz not null default now(),
    atualizado_em  timestamptz not null default now()
);
create unique index if not exists tenants_um_padrao on public.tenants (padrao) where padrao;
create unique index if not exists tenants_email_dominio on public.tenants (email_dominio) where email_dominio <> '';

-- Domínio interno dos logins: "usuario@<slug>.controladoria-aw.local".
-- A empresa padrão (Wilson) fica com o domínio antigo, para ninguém precisar trocar de login.
create or replace function public.tenants_before_fn()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.slug := lower(trim(new.slug));
    if coalesce(new.email_dominio, '') = '' then
        new.email_dominio := new.slug || '.controladoria-aw.local';
    end if;
    new.atualizado_em := now();
    return new;
end;
$$;
drop trigger if exists tenants_before on public.tenants;
create trigger tenants_before
    before insert or update on public.tenants
    for each row execute function public.tenants_before_fn();

create table if not exists public.platform_admins (
    user_id       uuid primary key references auth.users (id) on delete cascade,
    tenant_ativo  uuid references public.tenants (id) on delete set null, -- empresa que está atendendo agora
    criado_em     timestamptz not null default now()
);

alter table public.tenants         enable row level security;
alter table public.platform_admins enable row level security;
revoke all on public.tenants, public.platform_admins from anon;
grant select on public.tenants, public.platform_admins to authenticated;

-- A Alimentos Wilson vira a primeira empresa (e a padrão do login).
insert into public.tenants (slug, nome, status, plano, modulos, limites, marca, email_dominio, padrao)
values ('wilson', 'Alimentos Wilson', 'ativo', 'corporativo', '["*"]'::jsonb, '{}'::jsonb,
        '{"nome":"Alimentos Wilson","rodape":"Alimentos Wilson"}'::jsonb, 'controladoria-aw.local', true)
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------
-- 2. tenant_id nas tabelas e dados atuais na Wilson
-- ---------------------------------------------------------------------
do $$
declare
    v_w uuid := (select id from public.tenants where slug = 'wilson');
    v_pk text;
begin
    -- app_data -----------------------------------------------------------
    alter table public.app_data add column if not exists tenant_id uuid references public.tenants (id) on delete restrict;
    update public.app_data set tenant_id = v_w where tenant_id is null;
    alter table public.app_data alter column tenant_id set not null;

    select string_agg(a.attname, ',' order by a.attname) into v_pk
      from pg_index i
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
     where i.indrelid = 'public.app_data'::regclass and i.indisprimary;
    if v_pk is distinct from 'key,tenant_id' then
        execute (select 'alter table public.app_data drop constraint ' || quote_ident(conname)
                   from pg_constraint where conrelid = 'public.app_data'::regclass and contype = 'p');
        alter table public.app_data add constraint app_data_pkey primary key (tenant_id, key);
    end if;

    -- profiles -----------------------------------------------------------
    alter table public.profiles add column if not exists tenant_id uuid references public.tenants (id) on delete restrict;
    update public.profiles set tenant_id = v_w where tenant_id is null;
    alter table public.profiles alter column tenant_id set not null;
    alter table public.profiles drop constraint if exists profiles_username_key;

    -- access_requests ----------------------------------------------------
    alter table public.access_requests add column if not exists tenant_id uuid references public.tenants (id) on delete cascade;
    update public.access_requests set tenant_id = v_w where tenant_id is null;
    alter table public.access_requests alter column tenant_id set not null;

    -- app_data_audit -----------------------------------------------------
    alter table public.app_data_audit add column if not exists tenant_id uuid references public.tenants (id) on delete cascade;
    update public.app_data_audit set tenant_id = v_w where tenant_id is null;
    alter table public.app_data_audit alter column tenant_id set not null;

    -- app_data_snapshots -------------------------------------------------
    alter table public.app_data_snapshots add column if not exists tenant_id uuid references public.tenants (id) on delete cascade;
    update public.app_data_snapshots set tenant_id = v_w where tenant_id is null;
    alter table public.app_data_snapshots alter column tenant_id set not null;

    select string_agg(a.attname, ',' order by a.attname) into v_pk
      from pg_index i
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
     where i.indrelid = 'public.app_data_snapshots'::regclass and i.indisprimary;
    if v_pk is distinct from 'dia,key,tenant_id' then
        execute (select 'alter table public.app_data_snapshots drop constraint ' || quote_ident(conname)
                   from pg_constraint where conrelid = 'public.app_data_snapshots'::regclass and contype = 'p');
        alter table public.app_data_snapshots add constraint app_data_snapshots_pkey primary key (tenant_id, dia, key);
    end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Funções de empresa
-- ---------------------------------------------------------------------
create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select auth.uid() is not null
       and exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

-- Empresa do usuário logado. Dono do sistema: a empresa que escolheu atender
-- (platform_entrar_empresa); se não escolheu, a do próprio perfil.
create or replace function public.current_tenant()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce(
        (select pa.tenant_ativo from public.platform_admins pa where pa.user_id = auth.uid()),
        (select p.tenant_id from public.profiles p where p.id = auth.uid() and p.active)
    );
$$;

create or replace function public.tenant_padrao()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
    select id from public.tenants where padrao limit 1;
$$;

-- Situação efetiva: teste vencido vira somente leitura.
create or replace function public.tenant_status_efetivo(p_tenant uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select case
        when t.status = 'teste' and t.teste_ate is not null
             and t.teste_ate < (now() at time zone t.fuso)::date then 'somente_leitura'
        else t.status
    end
    from public.tenants t where t.id = p_tenant;
$$;

-- A empresa pode GRAVAR? (teste em dia, ativo ou atrasado). Dono do sistema sempre pode.
create or replace function public.tenant_liberado()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_platform_admin()
        or coalesce(public.tenant_status_efetivo(public.current_tenant()) in ('teste', 'ativo', 'atrasado'), false);
$$;

-- Perfis redefinidos: valem só dentro da empresa atual.
create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_platform_admin()
        or exists (
            select 1 from public.profiles
             where id = auth.uid() and active
               and tenant_id = public.current_tenant()
        );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_platform_admin()
        or exists (
            select 1 from public.profiles
             where id = auth.uid() and active and role = 'admin'
               and tenant_id = public.current_tenant()
        );
$$;

-- A empresa pode LER? Suspensa: só o administrador (para exportar os dados).
create or replace function public.tenant_pode_ler()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select public.is_platform_admin()
        or coalesce(public.tenant_status_efetivo(public.current_tenant()) <> 'suspenso', false)
        or public.is_admin();
$$;

-- Quem grava sem dizer a empresa (o site) grava na própria empresa.
alter table public.app_data alter column tenant_id set default public.current_tenant();

create unique index if not exists profiles_tenant_username on public.profiles (tenant_id, lower(username));
create index if not exists access_requests_tenant on public.access_requests (tenant_id, status, created_at);
drop index if exists public.app_data_audit_key_at;
create index if not exists app_data_audit_tenant_key_at on public.app_data_audit (tenant_id, key, changed_at desc);

-- ---------------------------------------------------------------------
-- 4. Regras de acesso (RLS) por empresa
-- ---------------------------------------------------------------------
-- app_data: remove as políticas antigas (002) e cria as por empresa
do $$
declare
    p record;
begin
    for p in select policyname from pg_policies
              where schemaname = 'public' and tablename = 'app_data' loop
        execute format('drop policy %I on public.app_data', p.policyname);
    end loop;
end;
$$;

create policy "app_data: empresa lê" on public.app_data
    for select to authenticated
    using (tenant_id = public.current_tenant() and public.is_active_user() and public.tenant_pode_ler());

create policy "app_data: empresa cria" on public.app_data
    for insert to authenticated
    with check (tenant_id = public.current_tenant() and public.is_active_user() and public.tenant_liberado());

create policy "app_data: empresa altera" on public.app_data
    for update to authenticated
    using (tenant_id = public.current_tenant() and public.is_active_user())
    with check (tenant_id = public.current_tenant() and public.tenant_liberado());

create policy "app_data: admin da empresa apaga" on public.app_data
    for delete to authenticated
    using (tenant_id = public.current_tenant() and public.is_admin() and public.tenant_liberado());

-- profiles
drop policy if exists "perfis: logados leem" on public.profiles;
drop policy if exists "perfis: empresa lê" on public.profiles;
create policy "perfis: empresa lê" on public.profiles
    for select to authenticated
    using (id = auth.uid() or (tenant_id = public.current_tenant() and public.is_active_user()));

-- access_requests
drop policy if exists "pedidos: admin e encarregado leem" on public.access_requests;
drop policy if exists "pedidos: admin e encarregado atualizam" on public.access_requests;
create policy "pedidos: admin e encarregado leem" on public.access_requests
    for select to authenticated
    using (tenant_id = public.current_tenant()
           and (public.is_admin() or exists (select 1 from public.profiles p
                 where p.id = auth.uid() and p.active and p.role = 'Encarregado'
                   and p.tenant_id = public.current_tenant())));
create policy "pedidos: admin e encarregado atualizam" on public.access_requests
    for update to authenticated
    using (tenant_id = public.current_tenant()
           and (public.is_admin() or exists (select 1 from public.profiles p
                 where p.id = auth.uid() and p.active and p.role = 'Encarregado'
                   and p.tenant_id = public.current_tenant())))
    with check (tenant_id = public.current_tenant());

-- app_data_audit
drop policy if exists "auditoria: admin lê" on public.app_data_audit;
create policy "auditoria: admin lê" on public.app_data_audit
    for select to authenticated
    using (tenant_id = public.current_tenant() and public.is_admin());

-- tenants / platform_admins (escrita só pelas funções)
drop policy if exists "empresas: a própria ou dono do sistema" on public.tenants;
create policy "empresas: a própria ou dono do sistema" on public.tenants
    for select to authenticated
    using (id = public.current_tenant() or public.is_platform_admin());

drop policy if exists "donos: o próprio" on public.platform_admins;
create policy "donos: o próprio" on public.platform_admins
    for select to authenticated
    using (user_id = auth.uid() or public.is_platform_admin());

-- ---------------------------------------------------------------------
-- 5. Gatilhos e funções da 003 por empresa
-- ---------------------------------------------------------------------
create or replace function public.app_data_audit_fn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'UPDATE' and new.value is not distinct from old.value then
        return new;
    end if;
    insert into public.app_data_audit (tenant_id, key, username, old_size, new_size, old_items, new_items)
    values (
        new.tenant_id,
        new.key,
        (select p.username from public.profiles p where p.id = auth.uid()),
        case when tg_op = 'UPDATE' then pg_column_size(old.value) end,
        pg_column_size(new.value),
        case when tg_op = 'UPDATE' and jsonb_typeof(old.value) = 'array' then jsonb_array_length(old.value) end,
        case when jsonb_typeof(new.value) = 'array' then jsonb_array_length(new.value) end
    );
    return new;
end;
$$;

create or replace function public.app_data_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_me      public.profiles;
    v_old     jsonb;
    v_new     jsonb;
    e         jsonb;
    o         jsonb;
    f         text;
    protegidos text[] := array['role', 'sector', 'subType', 'group', 'permissions'];
begin
    -- Ninguém logado muda uma lista de empresa
    if auth.uid() is not null and tg_op = 'UPDATE' and new.tenant_id is distinct from old.tenant_id then
        raise exception 'Acesso negado: não é possível mudar a empresa de uma lista.';
    end if;

    -- Funções internas (cópia diária, restauração, painel) não passam por aqui
    if auth.uid() is null or public.is_admin() then
        return new;
    end if;

    -- Grupos (definem permissões) e personalizações: só administrador
    if new.key in ('mapa_cego_groups', 'aw_custom_easter_eggs') then
        if tg_op = 'INSERT' or new.value is distinct from old.value then
            raise exception 'Acesso negado: só administrador altera grupos e personalizações.';
        end if;
        return new;
    end if;

    if new.key = 'mapa_cego_users' then
        select * into v_me from public.profiles
         where id = auth.uid() and active and tenant_id = new.tenant_id;
        v_old := case when tg_op = 'UPDATE' and jsonb_typeof(old.value) = 'array' then old.value else '[]'::jsonb end;
        v_new := case when jsonb_typeof(new.value) = 'array' then new.value else '[]'::jsonb end;

        -- ninguém some da lista
        for o in select * from jsonb_array_elements(v_old) loop
            if not exists (
                select 1 from jsonb_array_elements(v_new) as x
                 where lower(x.value->>'username') = lower(o->>'username')
            ) then
                raise exception 'Acesso negado: só administrador remove usuários.';
            end if;
        end loop;

        for e in select * from jsonb_array_elements(v_new) loop
            o := null;
            select x.value into o from jsonb_array_elements(v_old) as x
             where lower(x.value->>'username') = lower(e->>'username') limit 1;
            if o is null then
                if v_me.role is distinct from 'Encarregado'
                   or coalesce(e->>'role', 'user') not in ('user', '')
                   or nullif(e->>'group', '') is not null
                   or (e ? 'permissions' and e->'permissions' <> 'null'::jsonb) then
                    raise exception 'Acesso negado: só administrador cria usuários com cargo, grupo ou permissões.';
                end if;
            else
                foreach f in array protegidos loop
                    if (e->f) is distinct from (o->f) then
                        raise exception 'Acesso negado: só administrador altera cargo, setor, grupo ou permissões.';
                    end if;
                end loop;
            end if;
        end loop;
    end if;

    return new;
end;
$$;

-- Gravação com versão, agora dentro da empresa do usuário (o site não manda a empresa).
create or replace function public.app_data_save(p_key text, p_value jsonb, p_expected timestamptz default null)
returns table (ok boolean, updated_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_at timestamptz;
    v_t  uuid := public.current_tenant();
begin
    if p_key is null or p_key = '' then
        raise exception 'Chave vazia.';
    end if;
    if v_t is null then
        raise exception 'Usuário sem empresa: entre novamente.';
    end if;
    if not public.tenant_liberado() then
        raise exception 'Empresa em modo somente leitura: as alterações não foram gravadas.'
            using hint = 'somente_leitura';
    end if;

    update public.app_data a
       set value = p_value
     where a.tenant_id = v_t
       and a.key = p_key
       and (p_expected is null or a.updated_at = p_expected)
    returning a.updated_at into v_at;
    if found then
        return query select true, v_at;
        return;
    end if;

    select a.updated_at into v_at from public.app_data a where a.tenant_id = v_t and a.key = p_key;
    if not found then
        insert into public.app_data (tenant_id, key, value) values (v_t, p_key, p_value)
        on conflict (tenant_id, key) do nothing
        returning app_data.updated_at into v_at;
        if v_at is not null then
            return query select true, v_at;
            return;
        end if;
        select a.updated_at into v_at from public.app_data a where a.tenant_id = v_t and a.key = p_key;
    end if;

    return query select false, v_at; -- conflito: outra pessoa gravou antes
end;
$$;

revoke all on function public.app_data_save(text, jsonb, timestamptz) from public, anon;
grant execute on function public.app_data_save(text, jsonb, timestamptz) to authenticated;

-- Cópia diária: o agendador (sem usuário) copia todas as empresas;
-- o administrador copia só a própria.
create or replace function public.app_data_snapshot()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_dia   date := (now() at time zone 'America/Sao_Paulo')::date;
    v_t     uuid := null;
    v_count integer := 0;
begin
    if auth.uid() is not null then
        if not public.is_admin() then
            raise exception 'Acesso negado.';
        end if;
        v_t := public.current_tenant();
    end if;

    insert into public.app_data_snapshots (tenant_id, dia, key, value, hash, size)
    select a.tenant_id, v_dia, a.key, a.value, md5(a.value::text), pg_column_size(a.value)
      from public.app_data a
     where (v_t is null or a.tenant_id = v_t)
       and md5(a.value::text) is distinct from (
               select s.hash from public.app_data_snapshots s
                where s.tenant_id = a.tenant_id and s.key = a.key and s.dia < v_dia
                order by s.dia desc limit 1)
    on conflict (tenant_id, dia, key) do update
        set value = excluded.value, hash = excluded.hash, size = excluded.size, created_at = now();
    get diagnostics v_count = row_count;

    delete from public.app_data_snapshots s
     where (v_t is null or s.tenant_id = v_t)
       and s.dia < v_dia - 30
       and s.dia < (select max(s2.dia) from public.app_data_snapshots s2
                     where s2.tenant_id = s.tenant_id and s2.key = s.key);

    delete from public.app_data_audit
     where (v_t is null or tenant_id = v_t)
       and changed_at < now() - interval '60 days';
    return v_count;
end;
$$;

create or replace function public.app_data_snapshots_list()
returns table (dia date, key text, size integer, itens integer, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Acesso negado.';
    end if;
    return query
        select s.dia, s.key, s.size,
               case when jsonb_typeof(s.value) = 'array' then jsonb_array_length(s.value) end,
               s.created_at
          from public.app_data_snapshots s
         where s.tenant_id = public.current_tenant()
         order by s.dia desc, s.key;
end;
$$;

create or replace function public.app_data_restore(p_key text, p_dia date)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t     uuid := public.current_tenant();
    v_value jsonb;
    v_at    timestamptz;
    v_hoje  date := (now() at time zone 'America/Sao_Paulo')::date;
begin
    if not public.is_admin() or v_t is null then
        raise exception 'Acesso negado.';
    end if;
    if not public.tenant_liberado() then
        raise exception 'Empresa em modo somente leitura: a restauração não foi feita.';
    end if;

    select s.value into v_value from public.app_data_snapshots s
     where s.tenant_id = v_t and s.key = p_key and s.dia <= p_dia
     order by s.dia desc limit 1;
    if v_value is null then
        raise exception 'Não há cópia de % até %.', p_key, p_dia;
    end if;

    insert into public.app_data_snapshots (tenant_id, dia, key, value, hash, size)
    select a.tenant_id, v_hoje, a.key, a.value, md5(a.value::text), pg_column_size(a.value)
      from public.app_data a where a.tenant_id = v_t and a.key = p_key
    on conflict (tenant_id, dia, key) do nothing;

    update public.app_data set value = v_value where tenant_id = v_t and key = p_key
    returning updated_at into v_at;
    if v_at is null then
        insert into public.app_data (tenant_id, key, value) values (v_t, p_key, v_value) returning updated_at into v_at;
    end if;
    return v_at;
end;
$$;

revoke all on function public.app_data_snapshot() from public, anon;
revoke all on function public.app_data_snapshots_list() from public, anon;
revoke all on function public.app_data_restore(text, date) from public, anon;
grant execute on function public.app_data_snapshot() to authenticated;
grant execute on function public.app_data_snapshots_list() to authenticated;
grant execute on function public.app_data_restore(text, date) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Usuários por empresa (funções do 001)
-- ---------------------------------------------------------------------
-- E-mail interno do login dentro de uma empresa.
create or replace function public.username_to_email(p_username text, p_tenant uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select regexp_replace(
               translate(lower(trim(p_username)),
                         'áàâãäéèêëíìîïóòôõöúùûüçñ',
                         'aaaaaeeeeiiiiooooouuuucn'),
               '[^a-z0-9._-]', '_', 'g')
           || '@' || (select t.email_dominio from public.tenants t where t.id = p_tenant);
$$;
revoke all on function public.username_to_email(text, uuid) from public, anon, authenticated;

-- Cria ou edita uma conta DENTRO da empresa de quem chama.
--   Admin da empresa: qualquer conta e qualquer papel da empresa.
--   Encarregado: só funcionários ("user") do próprio setor, da mesma empresa.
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
    v_t         uuid := public.current_tenant();
    v_me        public.profiles;
    v_platform  boolean := public.is_platform_admin();
    v_my_role   text;
    v_role      text := public.normalize_role(p_role);
    v_sector    text := lower(coalesce(nullif(trim(p_sector), ''), 'conferente'));
    v_username  text := trim(p_username);
    v_existing  public.profiles;
    v_limite    integer;
    v_id        uuid;
begin
    select * into v_me from public.profiles where id = auth.uid() and active and tenant_id = v_t;
    if v_t is null or (v_me.id is null and not v_platform) then
        raise exception 'Acesso negado.';
    end if;
    if not public.tenant_liberado() then
        raise exception 'Empresa em modo somente leitura: não é possível criar ou alterar contas.';
    end if;
    v_my_role := case when v_platform then 'admin' else v_me.role end;

    if v_username is null or v_username = '' then
        raise exception 'Informe o nome de usuário.';
    end if;
    if length(v_username) > 40 then
        raise exception 'Nome de usuário muito longo.';
    end if;
    if p_password is not null and length(p_password) < 6 then
        raise exception 'A senha precisa ter pelo menos 6 caracteres.';
    end if;

    select * into v_existing from public.profiles
     where tenant_id = v_t and lower(username) = lower(v_username);

    if v_my_role <> 'admin' then
        if v_my_role <> 'Encarregado'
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
        select nullif(t.limites->>'usuarios', '')::integer into v_limite from public.tenants t where t.id = v_t;
        if v_limite is not null
           and (select count(*) from public.profiles where tenant_id = v_t and active) >= v_limite then
            raise exception 'Limite de % usuários do plano atingido. Fale com o suporte para ampliar.', v_limite;
        end if;
        if exists (select 1 from auth.users where email = public.username_to_email(v_username, v_t)) then
            raise exception 'Já existe um login com esse nome nesta empresa. Escolha outro nome de usuário.';
        end if;
        v_id := public._create_auth_user(public.username_to_email(v_username, v_t), p_password);
        insert into public.profiles (id, tenant_id, username, role, sector, sub_type, label, full_name, must_change_password)
        values (v_id, v_t, v_username, v_role, v_sector, nullif(p_sub_type, ''), p_label, p_full_name, true);
        return v_id;
    end if;

    if v_existing.id = auth.uid() and v_role <> v_existing.role then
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

-- Exclui uma conta da própria empresa (somente admin, nunca a própria, nunca o último admin).
create or replace function public.admin_delete_user(p_username text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t   uuid := public.current_tenant();
    v_p   public.profiles;
begin
    if not public.is_admin() or v_t is null then
        raise exception 'Acesso negado: apenas administradores excluem contas.';
    end if;

    select * into v_p from public.profiles where tenant_id = v_t and lower(username) = lower(trim(p_username));
    if v_p.id is null then
        return;
    end if;
    if v_p.id = auth.uid() then
        raise exception 'Você não pode excluir a sua própria conta.';
    end if;
    if v_p.role = 'admin' and (select count(*) from public.profiles
                                where tenant_id = v_t and active and role = 'admin' and id <> v_p.id) = 0 then
        raise exception 'Não é possível excluir o último administrador da empresa.';
    end if;

    delete from auth.users where id = v_p.id;  -- o perfil sai junto (on delete cascade)
end;
$$;

-- Botão "Solicitar acesso" (sem login). Sem empresa informada = empresa padrão.
drop function if exists public.request_access(text, text, text, text, text);
create or replace function public.request_access(
    p_full_name        text,
    p_display_name     text,
    p_username         text,
    p_role_requested   text,
    p_sector_requested text,
    p_tenant_slug      text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t uuid;
begin
    if coalesce(trim(p_full_name), '') = '' or coalesce(trim(p_username), '') = '' then
        raise exception 'Preencha nome e usuário.';
    end if;
    if length(p_full_name) > 120 or length(p_username) > 40 or length(coalesce(p_display_name, '')) > 120
       or length(coalesce(p_role_requested, '')) > 40 or length(coalesce(p_sector_requested, '')) > 40 then
        raise exception 'Dados muito longos.';
    end if;

    if coalesce(trim(p_tenant_slug), '') = '' then
        v_t := public.tenant_padrao();
    else
        select id into v_t from public.tenants
         where slug = lower(trim(p_tenant_slug)) and status <> 'suspenso';
    end if;
    if v_t is null then
        raise exception 'Empresa não encontrada. Confira o código da empresa.';
    end if;

    if (select count(*) from public.access_requests
         where tenant_id = v_t and status = 'pending' and created_at > now() - interval '1 hour') > 30
       or (select count(*) from public.access_requests
            where created_at > now() - interval '1 hour') > 300 then
        raise exception 'Muitos pedidos recentes. Tente mais tarde.';
    end if;

    insert into public.access_requests (tenant_id, full_name, display_name, username, role_requested, sector_requested)
    values (v_t, trim(p_full_name), nullif(trim(p_display_name), ''), trim(p_username), p_role_requested, p_sector_requested);
end;
$$;

revoke all on function public.admin_save_user(text, text, text, text, text, text, text) from public, anon;
revoke all on function public.admin_delete_user(text) from public, anon;
grant execute on function public.admin_save_user(text, text, text, text, text, text, text) to authenticated;
grant execute on function public.admin_delete_user(text) to authenticated;
grant execute on function public.request_access(text, text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. Funções que o site usa para saber a empresa
-- ---------------------------------------------------------------------
-- Tela de login (sem login): descobre o domínio interno e a marca pública.
-- Sem código = empresa padrão. Não revela situação nem plano.
create or replace function public.tenant_publico(p_slug text default null)
returns table (slug text, nome text, email_dominio text, marca jsonb)
language sql
stable
security definer
set search_path = ''
as $$
    select t.slug, t.nome, t.email_dominio,
           jsonb_strip_nulls(jsonb_build_object(
               'nome', t.marca->>'nome', 'logoUrl', t.marca->>'logoUrl', 'cor', t.marca->>'cor'))
      from public.tenants t
     where case when coalesce(trim(p_slug), '') = '' then t.padrao
                else t.slug = lower(trim(p_slug)) end
     limit 1;
$$;

-- Empresa atual do usuário logado (o front monta o AWTenant com isto).
create or replace function public.tenant_atual()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select jsonb_build_object(
               'id', t.id, 'slug', t.slug, 'nome', t.nome, 'cnpj', t.cnpj,
               'status', public.tenant_status_efetivo(t.id),
               'plano', t.plano, 'modulos', t.modulos, 'limites', t.limites, 'marca', t.marca,
               'fuso', t.fuso, 'teste_ate', t.teste_ate, 'padrao', t.padrao,
               'isSuperAdmin', public.is_platform_admin(),
               'podeGravar', public.tenant_liberado())
      from public.tenants t
     where t.id = public.current_tenant()
       and public.is_active_user();
$$;

-- Dono do sistema escolhe qual empresa está atendendo (null = volta para a própria).
create or replace function public.platform_entrar_empresa(p_slug text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t uuid;
begin
    if not public.is_platform_admin() then
        raise exception 'Acesso negado.';
    end if;
    if coalesce(trim(p_slug), '') <> '' then
        select id into v_t from public.tenants where slug = lower(trim(p_slug));
        if v_t is null then
            raise exception 'Empresa não encontrada.';
        end if;
    end if;
    update public.platform_admins set tenant_ativo = v_t where user_id = auth.uid();
    return v_t;
end;
$$;

-- Dono do sistema cria uma empresa com o primeiro administrador.
-- (O cadastro público com teste grátis fica no 006, que pode chamar esta.)
create or replace function public.platform_criar_empresa(
    p_slug          text,
    p_nome          text,
    p_admin_usuario text,
    p_admin_senha   text,
    p_plano         text default 'essencial',
    p_dias_teste    integer default 14
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t  uuid;
    v_id uuid;
begin
    if auth.uid() is not null and not public.is_platform_admin() then
        raise exception 'Acesso negado.';
    end if;
    if coalesce(trim(p_admin_usuario), '') = '' or length(coalesce(p_admin_senha, '')) < 6 then
        raise exception 'Informe o usuário administrador e uma senha com pelo menos 6 caracteres.';
    end if;
    insert into public.tenants (slug, nome, status, plano, teste_ate)
    values (lower(trim(p_slug)), trim(p_nome), 'teste', coalesce(p_plano, 'essencial'),
            (now() at time zone 'America/Sao_Paulo')::date + coalesce(p_dias_teste, 14))
    returning id into v_t;

    v_id := public._create_auth_user(public.username_to_email(p_admin_usuario, v_t), p_admin_senha);
    insert into public.profiles (id, tenant_id, username, role, sector, label, must_change_password)
    values (v_id, v_t, trim(p_admin_usuario), 'admin', 'recebimento', 'Administrador', true);
    return v_t;
end;
$$;

-- Administrador da empresa grava a identidade visual (nome, logo, cor...).
-- Só campos conhecidos, cor no formato #rrggbb e no máximo ~400 KB (logo em data URL).
create or replace function public.tenant_salvar_marca(p_marca jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t uuid := public.current_tenant();
    v_m jsonb;
begin
    if v_t is null or not public.is_admin() then
        raise exception 'Só o administrador da empresa altera a marca.';
    end if;
    if not public.tenant_liberado() then
        raise exception 'Empresa em modo somente leitura: as alterações não foram gravadas.' using hint = 'somente_leitura';
    end if;
    if p_marca is null or jsonb_typeof(p_marca) <> 'object' then
        raise exception 'Marca inválida.';
    end if;
    select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_m
      from jsonb_each(p_marca)
     where key = any (array['nome', 'sistema', 'logoUrl', 'logoEscuroUrl', 'cor', 'rodape', 'frase', 'campanhas']);
    if v_m ? 'cor' and coalesce(v_m->>'cor', '') !~ '^#[0-9a-fA-F]{6}$' then
        raise exception 'Cor inválida. Use o formato #rrggbb.';
    end if;
    if octet_length(v_m::text) > 400000 then
        raise exception 'Marca grande demais (use uma imagem menor para o logo).';
    end if;
    update public.tenants set marca = v_m where id = v_t;
    return v_m;
end;
$$;
revoke all on function public.tenant_salvar_marca(jsonb) from public, anon;
grant execute on function public.tenant_salvar_marca(jsonb) to authenticated;

revoke all on function public.platform_entrar_empresa(text) from public, anon;
revoke all on function public.platform_criar_empresa(text, text, text, text, text, integer) from public, anon;
revoke all on function public.tenant_atual() from public, anon;
grant execute on function public.platform_entrar_empresa(text) to authenticated;
grant execute on function public.platform_criar_empresa(text, text, text, text, text, integer) to authenticated;
grant execute on function public.tenant_atual() to authenticated;
grant execute on function public.tenant_publico(text) to anon, authenticated;
grant execute on function public.current_tenant() to authenticated;
grant execute on function public.tenant_liberado() to authenticated;
grant execute on function public.tenant_pode_ler() to authenticated;
grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.is_active_user() to authenticated;
grant execute on function public.is_admin() to authenticated;
revoke all on function public.tenant_padrao() from public, anon;
grant execute on function public.tenant_padrao() to authenticated;
revoke all on function public.tenant_status_efetivo(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 8. Storage: cada empresa na sua pasta (anexos/<id da empresa>/...)
--    As fotos antigas da Wilson (anexos/chat, anexos/perfil,
--    anexos/ocorrencias) continuam valendo para a empresa padrão.
-- ---------------------------------------------------------------------
do $$
begin
    if to_regclass('storage.objects') is null then
        raise notice 'Storage não encontrado: políticas de anexos não aplicadas.';
        return;
    end if;

    execute 'drop policy if exists "anexos: logados enviam" on storage.objects';
    execute 'drop policy if exists "anexos: logados veem" on storage.objects';
    execute 'drop policy if exists "anexos: dono ou admin apaga" on storage.objects';
    execute 'drop policy if exists "anexos: empresa envia" on storage.objects';
    execute 'drop policy if exists "anexos: empresa vê" on storage.objects';
    execute 'drop policy if exists "anexos: dono ou admin da empresa apaga" on storage.objects';

    execute $p$create policy "anexos: empresa envia" on storage.objects
        for insert to authenticated
        with check (bucket_id = 'anexos' and public.is_active_user() and public.tenant_liberado()
                    and (storage.foldername(name))[1] = public.current_tenant()::text)$p$;

    execute $p$create policy "anexos: empresa vê" on storage.objects
        for select to authenticated
        using (bucket_id = 'anexos' and public.is_active_user()
               and ((storage.foldername(name))[1] = public.current_tenant()::text
                    or (public.current_tenant() = public.tenant_padrao()
                        and (storage.foldername(name))[1] in ('chat', 'perfil', 'ocorrencias'))))$p$;

    execute $p$create policy "anexos: dono ou admin da empresa apaga" on storage.objects
        for delete to authenticated
        using (bucket_id = 'anexos'
               and ((storage.foldername(name))[1] = public.current_tenant()::text
                    or (public.current_tenant() = public.tenant_padrao()
                        and (storage.foldername(name))[1] in ('chat', 'perfil', 'ocorrencias')))
               and (owner_id = auth.uid()::text or public.is_admin()))$p$;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Tempo real: a app_data já está na publicação (000). Com a coluna
--    tenant_id, o site filtra "tenant_id=eq.<id>" e o Supabase só entrega
--    linhas que o usuário pode ler (RLS). Nada a fazer aqui além de conferir.
-- ---------------------------------------------------------------------
do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables
                        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'app_data') then
        execute 'alter publication supabase_realtime add table public.app_data';
    end if;
end;
$$;

commit;

-- ---------------------------------------------------------------------
-- Conferência (tudo deve estar preenchido; "sem_empresa" deve ser 0)
-- ---------------------------------------------------------------------
select
    (select count(*) from public.tenants)                                             as empresas,
    (select slug from public.tenants where padrao)                                    as empresa_padrao,
    (select count(*) from public.app_data a join public.tenants t on t.id = a.tenant_id
      where t.slug = 'wilson')                                                        as listas_da_wilson,
    (select count(*) from public.profiles p join public.tenants t on t.id = p.tenant_id
      where t.slug = 'wilson')                                                        as usuarios_da_wilson,
    (select count(*) from public.app_data where tenant_id is null)
  + (select count(*) from public.profiles where tenant_id is null)                    as sem_empresa,
    (select count(*) from pg_policies where schemaname = 'public' and tablename = 'app_data') as regras_app_data,
    (select string_agg(a.attname, ',' order by a.attname) from pg_index i
       join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
      where i.indrelid = 'public.app_data'::regclass and i.indisprimary)              as chave_app_data;
