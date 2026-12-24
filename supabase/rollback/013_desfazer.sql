-- =====================================================================
-- Controladoria — DESFAZ a 013 (API pública de leitura e webhooks)
--
-- Apaga SÓ o que a 013 criou: tokens da API, contador de uso, webhooks,
-- fila de entregas, o gatilho em aw_eventos e as funções da 013.
-- Não toca em app_data nem nas tabelas da 009. Os tokens e webhooks
-- cadastrados são perdidos (os clientes precisarão de tokens novos).
--
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================

begin;

do $$
begin
    if to_regclass('public.aw_eventos') is not null then
        execute 'drop trigger if exists aw_eventos_integracoes on public.aw_eventos';
    end if;
end $$;

drop function if exists public.aw_eventos_integracoes_fn();
drop function if exists public.webhook_entregas_limpar();
drop function if exists public.webhook_entregas_reservar(integer);
drop function if exists public.webhook_reenviar(bigint);
drop function if exists public.webhook_testar(uuid);
drop function if exists public.webhook_entregas_listar(integer);
drop function if exists public.webhooks_listar();
drop function if exists public.webhook_excluir(uuid);
drop function if exists public.webhook_salvar(jsonb);
drop function if exists public._aw_webhook_corpo(bigint, uuid, text, text, text, jsonb, timestamptz);
drop function if exists public.api_token_autenticar(text);
drop function if exists public.api_tokens_listar();
drop function if exists public.api_token_revogar(uuid);
drop function if exists public.api_token_criar(text, text[]);

drop table if exists public.webhook_entregas;
drop table if exists public.webhooks;
drop table if exists public.api_uso;
drop table if exists public.api_tokens;

drop function if exists public._aw_webhook_url_ok(text);
drop function if exists public._aw_int_admin();
drop function if exists public._aw_int_aleatorio();
drop function if exists public._aw_int_hash(text);
drop function if exists public._aw_int_modulo(uuid, text);
drop function if exists public.aw_integracoes_versao();
drop function if exists public.aw_integracoes_eventos();

do $$
begin
    if to_regclass('public.api_tokens') is not null or to_regclass('public.webhooks') is not null
       or to_regprocedure('public.aw_integracoes_versao()') is not null then
        raise exception 'Rollback da 013 incompleto.';
    end if;
    raise notice '013 desfeita: API e webhooks removidos (app_data intacto).';
end $$;

commit;
