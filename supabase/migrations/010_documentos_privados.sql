-- =====================================================================
-- Controladoria — 010: pasta PRIVADA de documentos por empresa
--
-- Rode no SQL Editor do Supabase DEPOIS da 004 a 008 (e, se já tiver, da 009).
-- Pode ser rodada mais de uma vez sem problema.
--
-- O que faz:
--   1. Cria a pasta (bucket) "documentos", PRIVADA: nada é público; o site
--      pede um endereço assinado que vale poucos minutos (AW.anexos.url).
--   2. Cada empresa só enxerga a própria pasta: documentos/<id da empresa>/...
--      (ex.: documentos/<id>/nfe/<chave>.xml).
--   3. Ler: usuário ativo da empresa (inclusive em somente leitura).
--      Enviar/substituir: usuário ativo de empresa liberada para gravar.
--      Apagar: quem enviou ou o administrador da empresa.
--   4. Função aw_documentos_versao() = 10 (o site detecta se a 010 existe).
--
-- As fotos antigas continuam no bucket público "anexos" (não mexe nele).
-- Para desfazer: supabase/rollback/010_desfazer.sql.
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================

begin;

do $$
begin
    if to_regprocedure('public.aw_pode(text,uuid)') is null then
        raise exception 'Rode 004 a 008 antes desta migração.';
    end if;
    if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
        raise exception 'Storage do Supabase não encontrado neste banco.';
    end if;
end;
$$;

create or replace function public.aw_documentos_versao()
returns integer
language sql
immutable
set search_path = ''
as $$ select 10 $$;
grant execute on function public.aw_documentos_versao() to anon, authenticated;

-- 1. Pasta privada (até 10 MB por arquivo; XML, PDF e imagens)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documentos', 'documentos', false, 10485760,
        array['application/xml', 'text/xml', 'application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
    set public = false,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

-- 2. Regras de acesso (uma pasta por empresa)
drop policy if exists "documentos: empresa lê" on storage.objects;
create policy "documentos: empresa lê" on storage.objects
    for select to authenticated
    using (bucket_id = 'documentos'
           and public.is_active_user()
           and public.tenant_pode_ler()
           and (storage.foldername(name))[1] = public.current_tenant()::text);

drop policy if exists "documentos: empresa envia" on storage.objects;
create policy "documentos: empresa envia" on storage.objects
    for insert to authenticated
    with check (bucket_id = 'documentos'
                and public.is_active_user()
                and public.tenant_liberado()
                and (storage.foldername(name))[1] = public.current_tenant()::text
                and array_length(storage.foldername(name), 1) >= 2);

drop policy if exists "documentos: empresa substitui" on storage.objects;
create policy "documentos: empresa substitui" on storage.objects
    for update to authenticated
    using (bucket_id = 'documentos'
           and public.is_active_user()
           and public.tenant_liberado()
           and (storage.foldername(name))[1] = public.current_tenant()::text)
    with check (bucket_id = 'documentos'
                and (storage.foldername(name))[1] = public.current_tenant()::text);

drop policy if exists "documentos: dono ou admin apaga" on storage.objects;
create policy "documentos: dono ou admin apaga" on storage.objects
    for delete to authenticated
    using (bucket_id = 'documentos'
           and public.tenant_liberado()
           and (storage.foldername(name))[1] = public.current_tenant()::text
           and (owner_id = auth.uid()::text or public.is_admin()));

-- 3. Conferência
do $$
begin
    if not exists (select 1 from storage.buckets where id = 'documentos' and public = false) then
        raise exception 'Conferência: a pasta "documentos" não ficou privada.';
    end if;
    if (select count(*) from pg_policies
         where schemaname = 'storage' and tablename = 'objects' and policyname like 'documentos:%') <> 4 then
        raise exception 'Conferência: as 4 regras da pasta "documentos" não foram criadas.';
    end if;
    raise notice '010 aplicada: pasta privada "documentos" pronta.';
end;
$$;

commit;
