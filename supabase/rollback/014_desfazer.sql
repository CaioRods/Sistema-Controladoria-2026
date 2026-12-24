-- =====================================================================
-- Desfaz a 014_comercial_ciclo.sql
--
-- Apaga só o que a 014 criou: as funções e as colunas novas de assinaturas
-- e tenants (as datas de cancelamento e de pedido de exclusão se perdem).
-- Não toca em app_data. Dados já excluídos pela 014 NÃO voltam (para isso,
-- só a cópia de segurança do Supabase).
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================

begin;

drop function if exists public.tenant_exportar_tabela(text, int, int, uuid);
drop function if exists public.tenant_exportar_indice(uuid);
drop function if exists public._aw_export_tenant(uuid);
drop function if exists public._aw_export_limpar(jsonb);
drop function if exists public.comercial_processar_exclusoes(timestamptz);
drop function if exists public.platform_tenant_excluir_agora(uuid, text);
drop function if exists public._tenant_excluir(uuid);
drop function if exists public._aw_exclusao_mantidas();
drop function if exists public.tenant_exclusao_cancelar();
drop function if exists public.tenant_exclusao_pedir(text);
drop function if exists public.comercial_situacao();
drop function if exists public.aw_comercial_versao();

drop index if exists public.tenants_exclusao_em;

alter table public.tenants drop column if exists excluida_em;
alter table public.tenants drop column if exists exclusao_pedida_por;
alter table public.tenants drop column if exists exclusao_motivo;
alter table public.tenants drop column if exists exclusao_em;
alter table public.tenants drop column if exists exclusao_pedida_em;

do $$
begin
    if to_regclass('public.assinaturas') is not null then
        alter table public.assinaturas drop column if exists fim_em;
        alter table public.assinaturas drop column if exists cancelamento_motivo;
        alter table public.assinaturas drop column if exists cancelada_em;
    end if;
    if to_regclass('public.planos') is not null then
        update public.planos
           set descricao = 'Várias unidades, API, SSO e auditoria completa para grandes operações.'
         where id = 'corporativo'
           and descricao = 'Para grandes operações: limites maiores, suporte 24x7 e gerente de conta.';
    end if;
end $$;

do $$
begin
    if to_regprocedure('public.aw_comercial_versao()') is not null then
        raise exception '014_desfazer: aw_comercial_versao ainda existe.';
    end if;
    raise notice '014 desfeita.';
end $$;

commit;
