-- =====================================================================
-- Controladoria — DESFAZ a 010 (pasta privada de documentos).
--
-- Tira as regras de acesso e a função aw_documentos_versao. Depois disso
-- ninguém (pelo site) lê nem envia nada na pasta "documentos".
-- A pasta só é apagada se estiver VAZIA; se tiver arquivos, eles ficam
-- guardados (apague pelo painel do Storage, se quiser mesmo).
-- Não toca em app_data nem no bucket "anexos".
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================

begin;

drop policy if exists "documentos: empresa lê" on storage.objects;
drop policy if exists "documentos: empresa envia" on storage.objects;
drop policy if exists "documentos: empresa substitui" on storage.objects;
drop policy if exists "documentos: dono ou admin apaga" on storage.objects;
drop function if exists public.aw_documentos_versao();

do $$
begin
    if exists (select 1 from storage.objects where bucket_id = 'documentos') then
        raise notice 'A pasta "documentos" tem arquivos: ficou guardada (sem acesso pelo site).';
    else
        begin
            delete from storage.buckets where id = 'documentos';
        exception when others then
            raise notice 'Não deu para apagar a pasta vazia "documentos" por SQL (%): apague pelo painel.', sqlerrm;
        end;
    end if;
end;
$$;

commit;
