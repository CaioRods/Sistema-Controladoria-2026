-- =====================================================================
-- Controladoria AW — 002: trancar os dados (PARTE 2)
--
-- Rode este arquivo SÓ DEPOIS que o novo front (login com Supabase Auth)
-- estiver publicado na Vercel. A partir daqui, o site antigo para de
-- funcionar, porque ninguém sem login consegue mais ler ou gravar nada.
--
-- O que faz:
--   1. Apaga as senhas em texto puro que estavam na lista de usuários
--      (mapa_cego_users) e nos pedidos de acesso antigos (aw_requests).
--   2. Liga a segurança por linha (RLS) na tabela app_data:
--        - só quem está logado e ativo lê, cria e altera dados;
--        - só administrador apaga dados.
--
-- Pode ser rodado mais de uma vez sem problema.
-- =====================================================================

-- 1. Remove as senhas antigas ------------------------------------------
update public.app_data
   set value = (
       select coalesce(jsonb_agg(elem - 'password' - 'firstLogin'), '[]'::jsonb)
         from jsonb_array_elements(value::jsonb) elem
   )
 where key = 'mapa_cego_users'
   and jsonb_typeof(value::jsonb) = 'array';

update public.app_data
   set value = (
       select coalesce(jsonb_agg(elem - 'password'), '[]'::jsonb)
         from jsonb_array_elements(value::jsonb) elem
   )
 where key = 'aw_requests'
   and jsonb_typeof(value::jsonb) = 'array';

-- 2. RLS na app_data ---------------------------------------------------
alter table public.app_data enable row level security;

-- Só quem está logado usa a tabela; visitante não tem acesso nenhum.
revoke all on public.app_data from anon;
grant select, insert, update, delete on public.app_data to authenticated;

-- Remove qualquer política antiga (por exemplo, uma que liberava tudo).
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

create policy "app_data: logados leem" on public.app_data
    for select to authenticated
    using (public.is_active_user());

create policy "app_data: logados criam" on public.app_data
    for insert to authenticated
    with check (public.is_active_user());

create policy "app_data: logados alteram" on public.app_data
    for update to authenticated
    using (public.is_active_user())
    with check (public.is_active_user());

create policy "app_data: só admin apaga" on public.app_data
    for delete to authenticated
    using (public.is_admin());

-- Conferência: nenhuma senha deve sobrar na lista de usuários.
select count(*) as senhas_restantes
  from (select value::jsonb as v from public.app_data
         where key = 'mapa_cego_users' and jsonb_typeof(value::jsonb) = 'array') u,
       jsonb_array_elements(u.v) elem
 where elem ? 'password';
