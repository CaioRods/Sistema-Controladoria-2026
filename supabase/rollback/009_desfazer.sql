-- =====================================================================
-- Controladoria — desfaz a 009 (modelo relacional)
--
-- Apaga SÓ o que a 009 criou: tabelas espelhadas, estoque, eventos,
-- catálogo, funções, gatilho e a coluna tenants.modelo_dados.
-- O app_data (a fonte da verdade) NÃO é tocado: as telas continuam
-- funcionando como antes da 009.
--
-- Rode DEPOIS de desfazer as migrações que dependem desta (016 até 010).
-- =====================================================================

begin;

drop trigger if exists app_data_projetar on public.app_data;

drop function if exists public.migrar_app_data_para_tabelas(uuid, text);
drop function if exists public._aw_item_patch(uuid, text, text, jsonb);
drop function if exists public.app_data_item_excluir(text, text);
drop function if exists public.app_data_item_salvar(text, jsonb, integer);
drop function if exists public.aw_colecao_chave(text);
drop function if exists public.aw_dados_versao();
drop function if exists public.app_data_projetar_fn();
drop function if exists public._aw_projetar(uuid, text, jsonb);
drop function if exists public.aw_emitir(text, text, text, jsonb);
drop function if exists public._aw_extrair_item(text, jsonb);
drop function if exists public._aw_extrair(text, jsonb);
drop function if exists public._aw_primeiro(jsonb);
drop function if exists public._aw_sem_base64(jsonb);
drop function if exists public._aw_repor_base64(jsonb, jsonb);
drop function if exists public._aw_bool(jsonb);
drop function if exists public._aw_int(jsonb);
drop function if exists public._aw_num(jsonb);
drop function if exists public._aw_txt(jsonb);

drop view if exists public.estoque_saldos;

drop table if exists public.inventario_itens cascade;
drop table if exists public.inventarios cascade;
drop table if exists public.estoque_movimentos cascade;
drop table if exists public.mapa_itens cascade;
drop table if exists public.nota_itens cascade;
drop table if exists public.pedido_itens cascade;
drop table if exists public.requisicao_itens cascade;
drop table if exists public.caminhoes cascade;
drop table if exists public.mapas_cegos cascade;
drop table if exists public.parceiros cascade;
drop table if exists public.motoristas cascade;
drop table if exists public.veiculos cascade;
drop table if exists public.produtos cascade;
drop table if exists public.produto_parceiro cascade;
drop table if exists public.notas_fiscais cascade;
drop table if exists public.pedidos cascade;
drop table if exists public.requisicoes cascade;
drop table if exists public.compras cascade;
drop table if exists public.chamados cascade;
drop table if exists public.rnc cascade;
drop table if exists public.expedicoes cascade;
drop table if exists public.unidades cascade;
drop table if exists public.centros_custo cascade;
drop table if exists public.estoque_locais cascade;
drop table if exists public.aw_eventos cascade;
drop table if exists public.aw_projecao_erros cascade;
drop table if exists public.aw_colecoes cascade;

alter table public.tenants drop constraint if exists tenants_modelo_dados_check;
alter table public.tenants drop column if exists modelo_dados;

-- A extensão pg_trgm fica (outras partes do banco podem usar).

do $$
begin
    if to_regclass('public.caminhoes') is not null or to_regclass('public.aw_eventos') is not null then
        raise exception 'Desfazer 009 incompleto.';
    end if;
    raise notice '009 desfeita; app_data intacto.';
end;
$$;

commit;
