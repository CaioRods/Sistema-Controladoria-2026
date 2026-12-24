-- =====================================================================
-- DESFAZ a 015 (acesso). Apaga SÓ o que a 015 criou:
--   política "acesso: 2FA exigido" do app_data, funções acesso_*,
--   perfil_email_salvar, aw_acesso_versao, tabela acesso_logins e as
--   colunas profiles.email_contato, tenants.metodos_login,
--   tenants.sessao_horas e tenants.exigir_mfa.
-- Os e-mails de contato cadastrados e o histórico de entradas se perdem.
-- Não toca no app_data. Depois disto o site volta ao login só com senha.
-- =====================================================================
begin;

drop policy if exists "acesso: 2FA exigido" on public.app_data;

drop function if exists public.acesso_config_salvar(jsonb);
drop function if exists public.perfil_email_salvar(text, text);
drop function if exists public.acesso_registrar(text);
drop function if exists public.acesso_mfa_ok();
drop function if exists public.acesso_config();
drop function if exists public.acesso_metodos(text);
drop function if exists public._acesso_metodos_limpos(jsonb);
drop function if exists public.aw_acesso_versao();

drop table if exists public.acesso_logins;

alter table public.profiles drop constraint if exists profiles_email_contato_ck;
alter table public.tenants drop constraint if exists tenants_sessao_horas_ck;
alter table public.tenants drop constraint if exists tenants_metodos_login_ck;
alter table public.profiles drop column if exists email_contato;
alter table public.tenants drop column if exists metodos_login;
alter table public.tenants drop column if exists sessao_horas;
alter table public.tenants drop column if exists exigir_mfa;

do $$
begin
    if to_regprocedure('public.aw_acesso_versao()') is not null then raise exception 'rollback 015: função ainda existe'; end if;
    raise notice '015 desfeita.';
end $$;

commit;
