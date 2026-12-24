-- =====================================================================
-- Desfaz a 016 (avisos). Apaga SÓ o que a 016 criou: as tabelas avisos e
-- avisos_preferencias (com os avisos já gerados), as funções e o gatilho em
-- aw_eventos. Não toca no app_data nem nas tabelas da 009.
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================
begin;

do $$
begin
    if to_regclass('public.aw_eventos') is not null then
        execute 'drop trigger if exists aw_eventos_avisos on public.aw_eventos';
    end if;
end $$;

drop function if exists public.aw_eventos_avisos_fn();
drop function if exists public.avisos_preferencias_salvar(jsonb);
drop function if exists public.avisos_preferencias_minhas();
drop function if exists public.avisos_marcar_lidos(bigint[]);
drop function if exists public.avisos_meus(integer);
drop function if exists public.avisos_email_marcar(bigint[]);
drop function if exists public.avisos_email_pendentes(integer);
drop function if exists public.avisos_varrer(timestamptz);
drop function if exists public._avisos_de_evento(uuid, text, text, text, jsonb);
drop function if exists public._avisos_mapa(uuid, jsonb);
drop function if exists public._avisos_compra_aprovar(uuid, jsonb, text);
drop function if exists public._avisos_compra_alvos(uuid, jsonb);
drop function if exists public._avisos_criar(uuid, text[], text, text, text, text, text, text, text, text, text);
drop function if exists public._avisos_usuarios(uuid, text[]);
drop function if exists public._avisos_itens(uuid, text, text);
drop function if exists public._avisos_registro(uuid, text, text);
drop function if exists public._avisos_pref(uuid, uuid, text);
drop function if exists public._avisos_dinheiro(numeric);
drop function if exists public._avisos_hora(text);
drop function if exists public._avisos_num(text);
drop function if exists public.aw_avisos_tipos();
drop function if exists public.aw_avisos_versao();

drop table if exists public.avisos_preferencias;
drop table if exists public.avisos;

do $$
begin
    if to_regclass('public.avisos') is not null or to_regprocedure('public.aw_avisos_versao()') is not null then
        raise exception '016 não foi desfeita por completo';
    end if;
    raise notice '016 desfeita.';
end $$;

commit;
