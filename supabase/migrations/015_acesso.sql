-- =====================================================================
-- 015 - Acesso: e-mail de contato, recuperação de senha, convite,
--       login com Google/Microsoft, prazo da sessão e 2FA por empresa
--
-- O que muda:
--   profiles.email_contato      e-mail real (opcional) para "Esqueci a senha"
--                               e convites. O login continua sendo o usuário
--                               de sempre (o e-mail interno não muda).
--   tenants.metodos_login       ["senha"] (padrão), ["senha","google"],
--                               ["senha","google","azure"]. "senha" fica
--                               sempre ligado: ninguém perde o acesso.
--   tenants.sessao_horas        horas SEM USO até a sessão encerrar
--                               (padrão 12; 0 = sem prazo).
--   tenants.exigir_mfa          verificação em duas etapas obrigatória para
--                               TODOS os usuários da empresa (padrão: não).
--   acesso_logins               registro das entradas (quando, método, IP,
--                               navegador, deu certo). Só o admin lê.
--
-- Funções (todas checam a empresa de quem chama):
--   aw_acesso_versao()                      -> 15  (o site detecta a 015)
--   acesso_metodos(p_slug text)             -> ["senha",...]  (sem login: tela de entrada)
--   acesso_config()                         -> {metodos, sessao_horas, exigir_mfa} (usuário ativo)
--   acesso_registrar(p_metodo text)         -> {permitido, motivo, metodos, sessao_horas, exigir_mfa, tem_mfa}
--   perfil_email_salvar(p_username, p_email)   o próprio usuário ou o admin da empresa
--   acesso_config_salvar(p jsonb)           -> config nova (só admin)
--   acesso_mfa_ok()                         -> false quando a empresa exige 2FA e a
--                                              sessão não passou pelo código (aal2)
--
-- Regra nova no app_data (política RESTRITIVA "acesso: 2FA exigido"): com
-- exigir_mfa ligado, quem não digitou o código do aplicativo nesta sessão
-- não lê nem grava. Com exigir_mfa desligado (o padrão) nada muda.
--
-- Exige 004 a 008. Idempotente (pode rodar de novo). Não altera app_data.
-- Desfazer: supabase/rollback/015_desfazer.sql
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
-- 1. Colunas novas
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists email_contato text;
alter table public.tenants  add column if not exists metodos_login jsonb not null default '["senha"]'::jsonb;
alter table public.tenants  add column if not exists sessao_horas integer not null default 12;
alter table public.tenants  add column if not exists exigir_mfa boolean not null default false;

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'profiles_email_contato_ck') then
        alter table public.profiles add constraint profiles_email_contato_ck
            check (email_contato is null or (length(email_contato) <= 200 and email_contato ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'));
    end if;
    if not exists (select 1 from pg_constraint where conname = 'tenants_sessao_horas_ck') then
        alter table public.tenants add constraint tenants_sessao_horas_ck check (sessao_horas between 0 and 720);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'tenants_metodos_login_ck') then
        alter table public.tenants add constraint tenants_metodos_login_ck check (jsonb_typeof(metodos_login) = 'array');
    end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Registro de entradas
-- ---------------------------------------------------------------------
create table if not exists public.acesso_logins (
    id         bigserial primary key,
    tenant_id  uuid references public.tenants (id) on delete cascade,
    user_id    uuid,
    username   text,
    quando     timestamptz not null default now(),
    metodo     text not null default 'senha',
    ip         text,
    ua         text,
    ok         boolean not null default true
);
create index if not exists acesso_logins_tenant_quando on public.acesso_logins (tenant_id, quando desc);
create index if not exists acesso_logins_ip_quando on public.acesso_logins (ip, quando desc);
create index if not exists acesso_logins_user_quando on public.acesso_logins (user_id, quando desc);

alter table public.acesso_logins enable row level security;
revoke all on public.acesso_logins from anon;
revoke insert, update, delete, truncate on public.acesso_logins from authenticated;
grant select on public.acesso_logins to authenticated;
drop policy if exists "acesso: admin lê as entradas" on public.acesso_logins;
create policy "acesso: admin lê as entradas" on public.acesso_logins
    for select to authenticated
    using (tenant_id = public.current_tenant() and public.is_admin());

-- ---------------------------------------------------------------------
-- 3. Funções
-- ---------------------------------------------------------------------
create or replace function public.aw_acesso_versao()
returns integer
language sql
immutable
set search_path = ''
as $$ select 15 $$;

-- Só os métodos conhecidos, sem repetir, com "senha" sempre presente.
create or replace function public._acesso_metodos_limpos(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
    select coalesce(jsonb_agg(m order by o), '["senha"]'::jsonb)
      from (
        select m, min(o) o from (
            select 'senha'::text m, 0 o
            union all
            select lower(x.v), x.o::int
              from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end)
                   with ordinality x(v, o)
        ) a
        where m in ('senha', 'google', 'azure')
        group by m
      ) b;
$$;

-- Tela de login (sem login): quais botões mostrar. Empresa desconhecida = só senha.
create or replace function public.acesso_metodos(p_slug text default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce(
        (select public._acesso_metodos_limpos(t.metodos_login)
           from public.tenants t
          where case when coalesce(trim(p_slug), '') = '' then t.padrao
                     else t.slug = lower(trim(p_slug)) end
            and t.status <> 'suspenso'
          limit 1),
        '["senha"]'::jsonb);
$$;

-- Configuração de acesso da empresa atual (qualquer usuário ativo dela).
create or replace function public.acesso_config()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select jsonb_build_object(
               'metodos', public._acesso_metodos_limpos(t.metodos_login),
               'sessao_horas', t.sessao_horas,
               'exigir_mfa', t.exigir_mfa)
      from public.tenants t
     where t.id = public.current_tenant()
       and public.is_active_user();
$$;

-- A empresa exige 2FA e esta sessão ainda não passou pelo código?
create or replace function public.acesso_mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select auth.uid() is null
        or public.is_platform_admin()
        or coalesce((select t.exigir_mfa from public.tenants t where t.id = public.current_tenant()), false) = false
        or coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2';
$$;

-- Registra a entrada (chamado pelo site logo depois do login) e devolve o
-- que o site precisa: se o método é permitido, prazo da sessão e 2FA.
create or replace function public.acesso_registrar(p_metodo text default 'senha')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_uid     uuid := auth.uid();
    v_t       uuid := public.current_tenant();
    v_p       public.profiles;
    v_ten     public.tenants;
    v_metodo  text := lower(coalesce(nullif(trim(p_metodo), ''), 'senha'));
    v_metodos jsonb;
    v_hdr     jsonb;
    v_ip      text;
    v_ua      text;
    v_ok      boolean := true;
    v_motivo  text := null;
    v_tem_mfa boolean;
begin
    if v_uid is null then
        raise exception 'Acesso negado.';
    end if;
    if v_metodo not in ('senha', 'google', 'azure', 'convite', 'recuperar') then
        v_metodo := 'outro';
    end if;

    begin
        v_hdr := nullif(current_setting('request.headers', true), '')::jsonb;
    exception when others then v_hdr := null;
    end;
    v_ip := left(trim(split_part(coalesce(v_hdr->>'x-forwarded-for', v_hdr->>'x-real-ip', ''), ',', 1)), 64);
    v_ua := left(coalesce(v_hdr->>'user-agent', ''), 300);

    select * into v_p from public.profiles where id = v_uid;
    select * into v_ten from public.tenants where id = v_t;
    v_metodos := public._acesso_metodos_limpos(v_ten.metodos_login);

    if v_p.id is null or not v_p.active then
        v_ok := false; v_motivo := 'sem_perfil';
    elsif v_metodo in ('google', 'azure') and not (v_metodos ? v_metodo) and not public.is_platform_admin() then
        v_ok := false; v_motivo := 'metodo_desligado';
    end if;

    v_tem_mfa := exists (select 1 from auth.mfa_factors f where f.user_id = v_uid and f.status::text = 'verified');

    insert into public.acesso_logins (tenant_id, user_id, username, metodo, ip, ua, ok)
    values (coalesce(v_t, v_p.tenant_id), v_uid, v_p.username, v_metodo, nullif(v_ip, ''), nullif(v_ua, ''), v_ok);

    -- guarda só 180 dias de histórico de entradas
    delete from public.acesso_logins
     where tenant_id = coalesce(v_t, v_p.tenant_id) and quando < now() - interval '180 days';

    return jsonb_build_object(
        'permitido', v_ok,
        'motivo', v_motivo,
        'metodos', v_metodos,
        'sessao_horas', coalesce(v_ten.sessao_horas, 12),
        'exigir_mfa', coalesce(v_ten.exigir_mfa, false),
        'tem_mfa', v_tem_mfa);
end;
$$;

-- E-mail de contato: o próprio usuário ou o admin da empresa. Vazio apaga.
create or replace function public.perfil_email_salvar(p_username text, p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t     uuid := public.current_tenant();
    v_alvo  public.profiles;
    v_email text := lower(nullif(trim(coalesce(p_email, '')), ''));
begin
    if auth.uid() is null or v_t is null or not public.is_active_user() or not public.aw_mfa_ok() then
        raise exception 'Acesso negado.';
    end if;
    select * into v_alvo from public.profiles
     where tenant_id = v_t and lower(username) = lower(trim(coalesce(p_username, '')));
    if v_alvo.id is null then
        raise exception 'Usuário não encontrado nesta empresa.';
    end if;
    if v_alvo.id <> auth.uid() and not public.is_admin() then
        raise exception 'Acesso negado: só o próprio usuário ou o administrador alteram o e-mail.';
    end if;
    if v_email is not null and (length(v_email) > 200 or v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
        raise exception 'E-mail inválido.';
    end if;
    update public.profiles set email_contato = v_email where id = v_alvo.id;
end;
$$;

-- Configuração de acesso da empresa (só admin).
--   p = {"metodos":["senha","google"], "sessao_horas":12, "exigir_mfa":false}
-- Campos ausentes ficam como estão.
create or replace function public.acesso_config_salvar(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t     uuid := public.current_tenant();
    v_horas integer;
    v_mfa   boolean;
begin
    if v_t is null or not public.is_admin() or not public.aw_mfa_ok() then
        raise exception 'Acesso negado: só o administrador altera o acesso da empresa.';
    end if;
    if not public.tenant_liberado() then
        raise exception 'Empresa em modo somente leitura: não é possível alterar o acesso.';
    end if;
    p := coalesce(p, '{}'::jsonb);

    if p ? 'sessao_horas' then
        begin
            v_horas := (p->>'sessao_horas')::integer;
        exception when others then
            raise exception 'Prazo da sessão inválido.';
        end;
        if v_horas is null or v_horas < 0 or v_horas > 720 then
            raise exception 'O prazo da sessão vai de 0 (sem prazo) a 720 horas.';
        end if;
        update public.tenants set sessao_horas = v_horas where id = v_t;
    end if;

    if p ? 'metodos' then
        update public.tenants set metodos_login = public._acesso_metodos_limpos(p->'metodos') where id = v_t;
    end if;

    if p ? 'exigir_mfa' then
        v_mfa := coalesce((p->>'exigir_mfa')::boolean, false);
        if v_mfa and not public.is_platform_admin()
           and not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status::text = 'verified') then
            raise exception 'Ative a verificação em duas etapas na sua própria conta antes de exigir de todos.';
        end if;
        update public.tenants set exigir_mfa = v_mfa where id = v_t;
    end if;

    return public.acesso_config();
end;
$$;

revoke all on function public._acesso_metodos_limpos(jsonb) from public, anon, authenticated;
revoke all on function public.acesso_metodos(text) from public;
revoke all on function public.acesso_config() from public, anon;
revoke all on function public.acesso_mfa_ok() from public;
revoke all on function public.acesso_registrar(text) from public, anon;
revoke all on function public.perfil_email_salvar(text, text) from public, anon;
revoke all on function public.acesso_config_salvar(jsonb) from public, anon;

grant execute on function public.aw_acesso_versao() to anon, authenticated;
grant execute on function public.acesso_metodos(text) to anon, authenticated;
grant execute on function public.acesso_config() to authenticated;
grant execute on function public.acesso_mfa_ok() to anon, authenticated;
grant execute on function public.acesso_registrar(text) to authenticated;
grant execute on function public.perfil_email_salvar(text, text) to authenticated;
grant execute on function public.acesso_config_salvar(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 4. 2FA exigido pela empresa vale também no banco (política restritiva)
-- ---------------------------------------------------------------------
drop policy if exists "acesso: 2FA exigido" on public.app_data;
create policy "acesso: 2FA exigido" on public.app_data
    as restrictive
    for all to authenticated
    using (public.acesso_mfa_ok())
    with check (public.acesso_mfa_ok());

-- ---------------------------------------------------------------------
-- 5. Conferência
-- ---------------------------------------------------------------------
do $$
begin
    if public.aw_acesso_versao() <> 15 then raise exception '015: versão errada'; end if;
    if to_regclass('public.acesso_logins') is null then raise exception '015: tabela acesso_logins faltando'; end if;
    if to_regprocedure('public.acesso_registrar(text)') is null
       or to_regprocedure('public.acesso_config()') is null
       or to_regprocedure('public.acesso_metodos(text)') is null
       or to_regprocedure('public.perfil_email_salvar(text,text)') is null
       or to_regprocedure('public.acesso_config_salvar(jsonb)') is null then
        raise exception '015: função faltando';
    end if;
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'profiles' and column_name = 'email_contato') then
        raise exception '015: coluna profiles.email_contato faltando';
    end if;
    if public._acesso_metodos_limpos('["google","x","GOOGLE"]'::jsonb) <> '["senha","google"]'::jsonb then
        raise exception '015: limpeza dos métodos errada: %', public._acesso_metodos_limpos('["google","x","GOOGLE"]'::jsonb);
    end if;
    if exists (select 1 from public.tenants where exigir_mfa) then
        raise notice '015: atenção, há empresa com 2FA obrigatório ligado.';
    end if;
    raise notice '015 ok: acesso (e-mail de contato, métodos de login, prazo da sessão, 2FA por empresa e registro de entradas).';
end $$;

commit;
