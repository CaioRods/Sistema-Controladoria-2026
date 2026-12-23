-- =====================================================================
-- 008 - Módulos por setor (chamados, portaria, qualidade, requisições,
--       expedição, importação)
--
-- Os módulos novos guardam os dados no app_data (chaves aw_chamados,
-- aw_equipamentos, aw_preventivas, aw_pessoas, aw_visitas, aw_fila_tokens,
-- aw_rnc, aw_laudos, aw_qual_specs, aw_requisicoes, aw_compras,
-- aw_expedicao, aw_importacoes, aw_setores_cfg), então NÃO precisam de
-- tabela nova. Esta migração cria só a consulta pública da fila do
-- motorista (pages/fila.html), que funciona sem login:
--
--   public.fila_publica(p_token text) -> jsonb
--     { ok, status, posicao, total, setor, doca, placa (mascarada),
--       chegada, chamado_em, atualizado, empresa }
--
-- Não devolve nome, CPF, empresa da carga, nota nem nada pessoal. O token é
-- um UUID aleatório gerado na tela Portaria > Fila do motorista e vence em
-- 36 horas.
--
-- Funciona com ou sem a 004 (multiempresa): se app_data tiver tenant_id, a
-- fila é lida só da empresa dona do token. Idempotente. Rode depois da 004
-- (se ela existir). Para desfazer: drop function public.fila_publica(text);
-- =====================================================================
begin;

create or replace function public.fila_publica(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_has_tenant boolean;
    v_has_tenants_tbl boolean;
    v_tenant uuid;
    v_tok jsonb;
    v_patio jsonb;
    v_t jsonb;
    v_pos int := 0;
    v_tot int := 0;
    v_placa text;
    v_emp text;
    v_agora text := to_char((now() at time zone 'America/Sao_Paulo'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
    if p_token is null or p_token !~ '^[A-Za-z0-9_-]{16,80}$' then
        return jsonb_build_object('ok', false, 'erro', 'Link inválido. Leia o QR de novo.');
    end if;

    select exists (select 1 from information_schema.columns
                   where table_schema = 'public' and table_name = 'app_data' and column_name = 'tenant_id')
      into v_has_tenant;

    if v_has_tenant then
        execute $q$
            select e, d.tenant_id
              from public.app_data d,
                   jsonb_array_elements(case when jsonb_typeof(d.value) = 'array' then d.value else '[]'::jsonb end) e
             where d.key = 'aw_fila_tokens' and e->>'id' = $1
             limit 1 $q$
          into v_tok, v_tenant using p_token;
        if v_tok is not null then
            execute 'select value from public.app_data where key = $1 and tenant_id is not distinct from $2'
              into v_patio using 'aw_caminhoes_v2', v_tenant;
        end if;
    else
        select e into v_tok
          from public.app_data d,
               jsonb_array_elements(case when jsonb_typeof(d.value) = 'array' then d.value else '[]'::jsonb end) e
         where d.key = 'aw_fila_tokens' and e->>'id' = p_token
         limit 1;
        if v_tok is not null then
            select value into v_patio from public.app_data where key = 'aw_caminhoes_v2';
        end if;
    end if;

    if v_tok is null then
        return jsonb_build_object('ok', false, 'erro', 'Link não encontrado ou vencido.');
    end if;
    if coalesce(v_tok->>'expiraEm', '') <> '' and v_tok->>'expiraEm' < v_agora then
        return jsonb_build_object('ok', false, 'erro', 'Este link venceu. Peça um novo na portaria.');
    end if;
    if v_patio is null or jsonb_typeof(v_patio) <> 'array' then
        return jsonb_build_object('ok', false, 'erro', 'Fila indisponível no momento.');
    end if;

    select e into v_t from jsonb_array_elements(v_patio) e where e->>'id' = v_tok->>'patioId' limit 1;
    if v_t is null then
        return jsonb_build_object('ok', false, 'erro', 'Veículo não encontrado na fila.');
    end if;

    -- posição entre os caminhões em FILA do mesmo setor, por ordem de chegada
    select coalesce(max(case when x.id = v_t->>'id' then x.n end), 0), count(*)
      into v_pos, v_tot
      from (select e->>'id' as id, row_number() over (order by e->>'chegada', e->>'id') as n
              from jsonb_array_elements(v_patio) e
             where e->>'status' = 'FILA' and coalesce(e->>'local', '') = coalesce(v_t->>'local', '')) x;

    v_placa := upper(regexp_replace(coalesce(v_t->>'placa', ''), '[^A-Za-z0-9]', '', 'g'));
    v_placa := case when length(v_placa) = 7 then substr(v_placa, 1, 3) || '-' || substr(v_placa, 4, 1) || '**' || substr(v_placa, 7, 1) else '***' end;

    -- nome da empresa (marca), quando a 004 existir
    select exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'tenants')
      into v_has_tenants_tbl;
    if v_has_tenants_tbl and v_tenant is not null then
        begin
            execute 'select coalesce(marca->>''nome'', nome) from public.tenants where id = $1' into v_emp using v_tenant;
        exception when others then v_emp := null;
        end;
    end if;

    return jsonb_build_object(
        'ok', true,
        'status', v_t->>'status',
        'posicao', case when v_t->>'status' = 'FILA' then v_pos else 0 end,
        'total', v_tot,
        'setor', coalesce(nullif(v_t->>'localSpec', ''), v_t->>'local', ''),
        'doca', coalesce(v_t->>'doca', v_t->>'dockName', ''),
        'placa', v_placa,
        'chegada', v_t->>'chegada',
        'chamado_em', v_t->>'chamadoEm',
        'atualizado', v_agora,
        'empresa', v_emp
    );
end $$;

revoke all on function public.fila_publica(text) from public;
grant execute on function public.fila_publica(text) to anon, authenticated;

-- Conferência
do $$
begin
    if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public' and p.proname = 'fila_publica') then
        raise exception '008: função fila_publica não foi criada';
    end if;
    raise notice '008 ok: fila_publica criada. Teste: select public.fila_publica(''token-de-teste-123456'');';
end $$;

commit;
