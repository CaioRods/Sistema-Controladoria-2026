-- =====================================================================
-- Desfaz a 012 (fiscal). Apaga SÓ o que a 012 criou; não toca no app_data.
--
-- Atenção: apaga as regras fiscais e o histórico de divergências gravados nas
-- tabelas. As regras que já estavam no app_data (aw_fiscal_regras) continuam
-- lá. Também apaga o token do provedor de NF-e (integracoes tipo 'nfe').
--
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================

begin;

drop function if exists public.fiscal_divergencia_resolver(text, text, int, text);
drop function if exists public.fiscal_conferencia_salvar(text, jsonb);
drop function if exists public.fiscal_regra_salvar(jsonb);
drop function if exists public._fiscal_usuario();
drop function if exists public._fiscal_confere(boolean);
drop function if exists public.aw_fiscal_versao();

drop table if exists public.nfe_divergencias;
drop table if exists public.fiscal_regras;

-- integracoes: volta a regra da 005 (só se for a que a 012 colocou)
do $$
declare
    v_def text;
begin
    if to_regclass('public.integracoes') is null then return; end if;
    select pg_get_constraintdef(c.oid) into v_def
      from pg_constraint c
     where c.conrelid = 'public.integracoes'::regclass and c.contype = 'c' and c.conname = 'integracoes_tipo_check';
    if v_def = 'CHECK ((tipo = ANY (ARRAY[''entrada''::text, ''sankhya''::text, ''nfe''::text])))' then
        delete from public.integracoes where tipo = 'nfe';
        alter table public.integracoes drop constraint integracoes_tipo_check;
        alter table public.integracoes add constraint integracoes_tipo_check check (tipo in ('entrada', 'sankhya'));
    end if;
end $$;

do $$
begin
    if to_regclass('public.nfe_divergencias') is not null or to_regprocedure('public.aw_fiscal_versao()') is not null then
        raise exception '012_desfazer: sobrou objeto da 012.';
    end if;
    raise notice '012 desfeita.';
end $$;

commit;
