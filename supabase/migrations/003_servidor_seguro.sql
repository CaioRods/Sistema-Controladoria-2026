-- =====================================================================
-- Controladoria AW — 003: servidor mais seguro
--
-- Rode este arquivo inteiro no SQL Editor do Supabase (depois do 000, 001
-- e 002). Ele roda numa transação só: se algo der erro, nada é aplicado.
-- Pode ser rodado mais de uma vez sem problema.
--
-- O que faz:
--   A. Gravação com versão (app_data_save): duas pessoas salvando a mesma
--      lista ao mesmo tempo não se apagam mais; o site junta as alterações.
--      E um histórico leve de quem gravou o quê (app_data_audit).
--   B. Regras de acesso por lista: só administrador muda grupos e
--      personalizações; quem não é administrador não consegue mudar cargo,
--      setor, grupo nem permissões na lista de usuários.
--   D. Pasta "anexos" no Storage para fotos (personalizações do chat, fotos
--      de perfil e de ocorrências). O site move as fotos sozinho.
--   F. Cópias de segurança diárias (app_data_snapshots), guardadas por
--      30 dias, com restauração pelo administrador.
-- =====================================================================

-- ---------------------------------------------------------------------
-- A. Histórico leve + gravação com versão
-- ---------------------------------------------------------------------
create table if not exists public.app_data_audit (
    id          bigint generated always as identity primary key,
    key         text not null,
    changed_at  timestamptz not null default now(),
    changed_by  uuid default auth.uid(),
    username    text,
    old_size    integer,
    new_size    integer,
    old_items   integer,
    new_items   integer
);
create index if not exists app_data_audit_key_at on public.app_data_audit (key, changed_at desc);
alter table public.app_data_audit enable row level security;
revoke all on public.app_data_audit from anon;
grant select on public.app_data_audit to authenticated;

drop policy if exists "auditoria: admin lê" on public.app_data_audit;
create policy "auditoria: admin lê" on public.app_data_audit
    for select to authenticated using (public.is_admin());

-- Guarda só tamanhos (não a lista inteira): a cópia diária cuida da restauração.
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
    insert into public.app_data_audit (key, username, old_size, new_size, old_items, new_items)
    values (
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

drop trigger if exists app_data_audit on public.app_data;
create trigger app_data_audit
    after insert or update on public.app_data
    for each row execute function public.app_data_audit_fn();

-- Grava só se a lista no servidor ainda for a versão que o site conhece.
-- Se outra pessoa gravou no meio, devolve ok = false e o site junta as duas.
-- "security invoker": as regras de acesso (RLS) da app_data continuam valendo.
create or replace function public.app_data_save(p_key text, p_value jsonb, p_expected timestamptz default null)
returns table (ok boolean, updated_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_at timestamptz;
begin
    if p_key is null or p_key = '' then
        raise exception 'Chave vazia.';
    end if;

    update public.app_data a
       set value = p_value
     where a.key = p_key
       and (p_expected is null or a.updated_at = p_expected)
    returning a.updated_at into v_at;
    if found then
        return query select true, v_at;
        return;
    end if;

    select a.updated_at into v_at from public.app_data a where a.key = p_key;
    if not found then
        insert into public.app_data (key, value) values (p_key, p_value)
        on conflict (key) do nothing
        returning app_data.updated_at into v_at;
        if v_at is not null then
            return query select true, v_at;
            return;
        end if;
        select a.updated_at into v_at from public.app_data a where a.key = p_key;
    end if;

    return query select false, v_at; -- conflito: outra pessoa gravou antes
end;
$$;

revoke all on function public.app_data_save(text, jsonb, timestamptz) from public, anon;
grant execute on function public.app_data_save(text, jsonb, timestamptz) to authenticated;

-- ---------------------------------------------------------------------
-- B. Regras de acesso por lista
-- ---------------------------------------------------------------------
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
        select * into v_me from public.profiles where id = auth.uid() and active;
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
                -- usuário novo: só encarregado, e só funcionário comum sem permissões extras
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

drop trigger if exists app_data_guard on public.app_data;
create trigger app_data_guard
    before insert or update on public.app_data
    for each row execute function public.app_data_guard();

-- ---------------------------------------------------------------------
-- D. Storage: pasta "anexos" para fotos
-- ---------------------------------------------------------------------
-- Pública para leitura (o endereço de cada foto é um código aleatório que
-- só aparece dentro do sistema); só quem está logado e ativo envia.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('anexos', 'anexos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update
    set public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "anexos: logados enviam" on storage.objects;
create policy "anexos: logados enviam" on storage.objects
    for insert to authenticated
    with check (bucket_id = 'anexos' and public.is_active_user());

drop policy if exists "anexos: logados veem" on storage.objects;
create policy "anexos: logados veem" on storage.objects
    for select to authenticated
    using (bucket_id = 'anexos' and public.is_active_user());

drop policy if exists "anexos: dono ou admin apaga" on storage.objects;
create policy "anexos: dono ou admin apaga" on storage.objects
    for delete to authenticated
    using (bucket_id = 'anexos' and (owner_id = auth.uid()::text or public.is_admin()));

-- ---------------------------------------------------------------------
-- F. Cópias de segurança diárias
-- ---------------------------------------------------------------------
create table if not exists public.app_data_snapshots (
    dia        date not null,
    key        text not null,
    value      jsonb not null,
    hash       text not null,
    size       integer not null,
    created_at timestamptz not null default now(),
    primary key (dia, key)
);
alter table public.app_data_snapshots enable row level security;
revoke all on public.app_data_snapshots from anon, authenticated;
-- Sem política: ninguém lê direto; o administrador usa as funções abaixo.

-- Copia cada lista que mudou desde a última cópia (as que não mudaram não
-- ocupam espaço de novo). Apaga cópias com mais de 30 dias, mas sempre
-- mantém a cópia mais recente de cada lista. Limpa o histórico com mais de 60 dias.
create or replace function public.app_data_snapshot()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_dia   date := (now() at time zone 'America/Sao_Paulo')::date;
    v_count integer := 0;
begin
    if auth.uid() is not null and not public.is_admin() then
        raise exception 'Acesso negado.';
    end if;

    insert into public.app_data_snapshots (dia, key, value, hash, size)
    select v_dia, a.key, a.value, md5(a.value::text), pg_column_size(a.value)
      from public.app_data a
     where md5(a.value::text) is distinct from (
               select s.hash from public.app_data_snapshots s
                where s.key = a.key and s.dia < v_dia
                order by s.dia desc limit 1)
    on conflict (dia, key) do update
        set value = excluded.value, hash = excluded.hash, size = excluded.size, created_at = now();
    get diagnostics v_count = row_count;

    delete from public.app_data_snapshots s
     where s.dia < v_dia - 30
       and s.dia < (select max(s2.dia) from public.app_data_snapshots s2 where s2.key = s.key);

    delete from public.app_data_audit where changed_at < now() - interval '60 days';
    return v_count;
end;
$$;

revoke all on function public.app_data_snapshot() from public, anon;
grant execute on function public.app_data_snapshot() to authenticated;

-- Lista as cópias (sem o conteúdo), para a tela do administrador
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
         order by s.dia desc, s.key;
end;
$$;

revoke all on function public.app_data_snapshots_list() from public, anon;
grant execute on function public.app_data_snapshots_list() to authenticated;

-- Restaura uma lista para a cópia mais recente até o dia escolhido.
-- Antes, guarda a versão atual numa cópia do dia (dá para desfazer).
create or replace function public.app_data_restore(p_key text, p_dia date)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_value jsonb;
    v_at    timestamptz;
    v_hoje  date := (now() at time zone 'America/Sao_Paulo')::date;
begin
    if not public.is_admin() then
        raise exception 'Acesso negado.';
    end if;

    select s.value into v_value from public.app_data_snapshots s
     where s.key = p_key and s.dia <= p_dia
     order by s.dia desc limit 1;
    if v_value is null then
        raise exception 'Não há cópia de % até %.', p_key, p_dia;
    end if;

    -- a versão de agora vira a cópia de hoje (se ainda não houver uma)
    insert into public.app_data_snapshots (dia, key, value, hash, size)
    select v_hoje, a.key, a.value, md5(a.value::text), pg_column_size(a.value)
      from public.app_data a where a.key = p_key
    on conflict (dia, key) do nothing;

    update public.app_data set value = v_value where key = p_key
    returning updated_at into v_at;
    if v_at is null then
        insert into public.app_data (key, value) values (p_key, v_value) returning updated_at into v_at;
    end if;
    return v_at;
end;
$$;

revoke all on function public.app_data_restore(text, date) from public, anon;
grant execute on function public.app_data_restore(text, date) to authenticated;

-- Agenda a cópia todo dia às 03:00 (horário de Brasília = 06:00 UTC).
-- Se o pg_cron não puder ser ligado, o resto continua valendo e a cópia
-- pode ser feita pelo botão "Fazer cópia agora" no sistema.
do $$
begin
    begin
        create extension if not exists pg_cron;
    exception when others then
        raise notice 'pg_cron indisponível: %', sqlerrm;
    end;
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        perform cron.unschedule(jobid) from cron.job where jobname = 'aw-copia-diaria';
        perform cron.schedule('aw-copia-diaria', '0 6 * * *', 'select public.app_data_snapshot()');
    end if;
end;
$$;

-- Primeira cópia agora
select public.app_data_snapshot() as listas_copiadas;

-- Conferência
select
    (select count(*) from pg_proc where proname = 'app_data_save')            as gravacao_com_versao,
    (select count(*) from pg_trigger where tgname = 'app_data_guard')         as regras_de_acesso,
    (select count(*) from storage.buckets where id = 'anexos')                as pasta_anexos,
    (select count(*) from public.app_data_snapshots)                          as copias,
    (select count(*) from pg_extension where extname = 'pg_cron')             as copia_agendada;
