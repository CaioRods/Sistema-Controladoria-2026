-- =====================================================================
-- 000 - Tabela principal do sistema (para um projeto Supabase novo)
-- Cada linha guarda uma lista inteira em JSON: caminhões, mapas cegos,
-- produtos, chat etc. Rode ANTES do 001.
-- =====================================================================

create table if not exists public.app_data (
    key        text primary key,
    value      jsonb not null default '[]'::jsonb,
    updated_at timestamptz not null default now()
);

create or replace function public.app_data_touch()
returns trigger language plpgsql as $$
begin
    new.updated_at := now();
    return new;
end $$;

drop trigger if exists app_data_touch on public.app_data;
create trigger app_data_touch
    before insert or update on public.app_data
    for each row execute function public.app_data_touch();

-- Projetos novos do Supabase ligam o RLS sozinhos em toda tabela nova, o que
-- bloquearia a importação do backup. Fica desligado só até o 002, que liga de novo.
alter table public.app_data disable row level security;

-- Projetos novos do Supabase não liberam tabelas para o site sozinhos.
-- O "anon" só serve para a importação do backup; o 002 tira esse acesso.
grant select, insert, update, delete on public.app_data to anon, authenticated;

-- Atualização em tempo real das telas (home.html escuta esta tabela)
do $$
begin
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (
           select 1 from pg_publication_tables
           where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'app_data'
       ) then
        execute 'alter publication supabase_realtime add table public.app_data';
    end if;
end $$;

select 'app_data pronta' as status;
