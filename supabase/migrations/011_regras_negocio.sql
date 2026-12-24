-- =====================================================================
-- Controladoria — 011: regras de negócio e auditoria no banco
--
-- Rode este arquivo inteiro no SQL Editor do Supabase DEPOIS da 009
-- (modelo relacional). Ele roda numa transação só: se algo der erro, nada
-- é aplicado. Pode ser rodado mais de uma vez sem problema.
--
-- O que faz:
--   A. Numeração no banco: cada empresa tem um contador por coleção
--      (chamados, requisições, compras, expedição...). Dois computadores
--      pedindo número ao mesmo tempo nunca recebem o mesmo.
--   B. Auditoria imutável: cada decisão (aprovar compra, atender
--      requisição, reabrir mapa, inventário) fica registrada com quem,
--      quando, antes e depois. Ninguém altera nem apaga.
--   C. Regras decididas no banco, numa transação só:
--        compra_aprovar       alçada de valor (aw_setores_cfg.alcadas);
--        requisicao_atender   entrega e saída do estoque;
--        mapa_reabrir         só quem libera edição, com motivo;
--        inventario_abrir / inventario_contar / inventario_aprovar
--                             contagem e ajuste de estoque.
--      Cada uma confere a permissão (aw_pode), a situação da empresa e o
--      módulo do plano; repetir a mesma operação (p_op) devolve o mesmo
--      resultado sem gravar de novo.
--   D. Estoque pelo mapa cego: quando o mapa é LANÇADO, as quantidades
--      contadas entram no estoque (relançar não duplica; se a contagem
--      mudou, entra só a diferença).
--
-- O site continua funcionando igual sem esta migração: ele pergunta
-- aw_regras_versao() e, se ela não existir, faz tudo como antes.
-- Para desfazer: supabase/rollback/011_desfazer.sql
--
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Dependências
-- ---------------------------------------------------------------------
do $$
begin
    if to_regprocedure('public.aw_pode(text,uuid)') is null then
        raise exception 'Rode 004 a 008 antes desta migração.';
    end if;
    if to_regprocedure('public._aw_item_patch(uuid,text,text,jsonb)') is null
       or to_regclass('public.aw_eventos') is null
       or to_regclass('public.estoque_movimentos') is null
       or to_regclass('public.inventarios') is null
       or to_regclass('public.inventario_itens') is null then
        raise exception 'Rode antes a 009_modelo_relacional.sql (faltam _aw_item_patch, aw_eventos ou as tabelas de estoque).';
    end if;
end;
$$;

-- O site pergunta a versão para saber se a 011 está aplicada
create or replace function public.aw_regras_versao()
returns integer
language sql
immutable
set search_path = ''
as $$ select 11 $$;

-- ---------------------------------------------------------------------
-- Utilidades internas
-- ---------------------------------------------------------------------

-- A empresa tem o módulo no plano? (["*"] ou lista vazia/ausente = todos)
create or replace function public.tenant_tem_modulo(p_modulo text, p_tenant uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce((
        select case
            when jsonb_typeof(t.modulos) is distinct from 'array' then true
            when jsonb_array_length(t.modulos) = 0 then true
            else t.modulos ? '*' or t.modulos ? p_modulo
        end
          from public.tenants t
         where t.id = coalesce(p_tenant, public.current_tenant())), false);
$$;

-- Número do JSON ("1.234,56", "12.5", 12) sem quebrar com valor ruim
create or replace function public._rn_num(p jsonb)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
    t text;
begin
    if p is null or jsonb_typeof(p) = 'null' then return 0; end if;
    if jsonb_typeof(p) = 'number' then return (p #>> '{}')::numeric; end if;
    if jsonb_typeof(p) <> 'string' then return 0; end if;
    t := trim(p #>> '{}');
    if t like '%,%' then t := replace(replace(t, '.', ''), ',', '.'); end if;
    t := substring(t from '-?[0-9]+(?:\.[0-9]+)?');
    if t is null then return 0; end if;
    return t::numeric;
exception when others then
    return 0;
end;
$$;

-- Texto para comparar nomes (sem acento, minúsculo, espaços únicos)
create or replace function public._rn_norm(p text)
returns text
language sql
immutable
set search_path = ''
as $$
    select regexp_replace(trim(translate(lower(coalesce(p, '')),
           'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')), '\s+', ' ', 'g');
$$;

-- Hora no mesmo formato do site (getBrazilTime: hora de Brasília com "Z")
create or replace function public._rn_agora(p_tenant uuid default null)
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select to_char(now() at time zone coalesce(
               (select t.fuso from public.tenants t where t.id = coalesce(p_tenant, public.current_tenant())),
               'America/Sao_Paulo'),
           'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
$$;

-- Chave em app_data de uma coleção (catálogo da 009 + coleções dos setores)
create or replace function public._rn_chave(p_colecao text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v text;
begin
    if p_colecao is null or p_colecao = '' then return null; end if;
    if p_colecao like 'aw\_%' or p_colecao in ('mapas_cegos_v3', 'mapa_cego_users', 'mapa_cego_groups') then
        return p_colecao;
    end if;
    begin
        execute 'select public.aw_colecao_chave($1)' into v using p_colecao;
    exception when others then
        v := null;
    end;
    return coalesce(v, case p_colecao
        when 'chamados'     then 'aw_chamados'
        when 'requisicoes'  then 'aw_requisicoes'
        when 'compras'      then 'aw_compras'
        when 'expedicao'    then 'aw_expedicao'
        when 'rnc'          then 'aw_rnc'
        when 'visitas'      then 'aw_visitas'
        when 'laudos'       then 'aw_laudos'
        when 'pessoas'      then 'aw_pessoas'
        when 'equipamentos' then 'aw_equipamentos'
        when 'preventivas'  then 'aw_preventivas'
        when 'importacoes'  then 'aw_importacoes'
        when 'mapas'        then 'mapas_cegos_v3'
        when 'caminhoes'    then 'aw_caminhoes_v2'
        when 'pedidos'      then 'aw_pedidos'
        else 'aw_' || p_colecao
    end);
end;
$$;

-- Um registro de uma lista de app_data
create or replace function public._rn_item(p_tenant uuid, p_key text, p_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select x.value
      from public.app_data a,
           jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) x
     where a.tenant_id = p_tenant and a.key = p_key and x.value->>'id' = p_id
     limit 1;
$$;

-- Altera o registro pela função da 009, avisando a regra por lista
-- (app_data_regras) de que a permissão já foi conferida aqui.
create or replace function public._rn_patch(p_tenant uuid, p_key text, p_id text, p_patch jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v jsonb;
begin
    perform set_config('aw.rpc', '1', true);
    v := public._aw_item_patch(p_tenant, p_key, p_id, p_patch);
    perform set_config('aw.rpc', '', true);
    return v;
end;
$$;

-- Confere quem está chamando. Erros com código para o site:
--   42501 sem permissão (hint: modulo | permissao | sessao | mfa)
--   P0423 somente leitura
create or replace function public._rn_exigir(p_perms text[], p_modulos text[] default null)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t  uuid := public.current_tenant();
    v_ok boolean := false;
    p    text;
begin
    if auth.uid() is null or v_t is null then
        raise exception 'Sessão expirada: entre novamente.' using errcode = '42501', hint = 'sessao';
    end if;
    if not public.is_active_user() then
        raise exception 'Usuário inativo ou de outra empresa.' using errcode = '42501', hint = 'sessao';
    end if;
    if not public.aw_mfa_ok() then
        raise exception 'Digite o código da verificação em duas etapas para continuar.' using errcode = '42501', hint = 'mfa';
    end if;
    if not public.tenant_liberado() then
        raise exception 'Empresa em modo somente leitura: as alterações não foram gravadas.'
            using errcode = 'P0423', hint = 'somente_leitura';
    end if;
    if p_modulos is not null and array_length(p_modulos, 1) > 0 then
        foreach p in array p_modulos loop
            if public.tenant_tem_modulo(p, v_t) then v_ok := true; exit; end if;
        end loop;
        if not v_ok then
            raise exception 'O plano da empresa não inclui este módulo.' using errcode = '42501', hint = 'modulo';
        end if;
    end if;
    if p_perms is not null and array_length(p_perms, 1) > 0 then
        v_ok := false;
        foreach p in array p_perms loop
            if public.aw_pode(p, v_t) then v_ok := true; exit; end if;
        end loop;
        if not v_ok then
            raise exception 'Acesso negado: seu perfil não pode fazer esta operação (%).', p_perms[1]
                using errcode = '42501', hint = 'permissao';
        end if;
    end if;
    return v_t;
end;
$$;

-- ---------------------------------------------------------------------
-- A. Numeração
-- ---------------------------------------------------------------------
create table if not exists public.sequencias (
    tenant_id     uuid not null references public.tenants (id) on delete cascade,
    colecao       text not null,
    ultimo        bigint not null default 0,
    atualizado_em timestamptz not null default now(),
    primary key (tenant_id, colecao)
);
alter table public.sequencias enable row level security;
revoke all on public.sequencias from anon, authenticated;
grant select on public.sequencias to authenticated;
drop policy if exists "sequencias: leitura da empresa" on public.sequencias;
create policy "sequencias: leitura da empresa" on public.sequencias
    for select to authenticated
    using (tenant_id = public.current_tenant() and public.tenant_pode_ler());

-- Próximo número da coleção. Na primeira vez parte do maior "numero" da
-- lista em app_data; depois, do contador (o que for maior, para nunca
-- repetir um número dado por um computador com o site antigo).
create or replace function public.aw_proximo_numero(p_colecao text)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_t   uuid;
    v_key text := public._rn_chave(p_colecao);
    v_max bigint;
    v_n   bigint;
begin
    v_t := public._rn_exigir(null, null);
    if v_key is null then
        raise exception 'Coleção não informada.' using errcode = 'P0422';
    end if;

    -- trava o contador da coleção (cria na primeira vez)
    insert into public.sequencias (tenant_id, colecao, ultimo)
    values (v_t, p_colecao, 0)
    on conflict (tenant_id, colecao) do nothing;
    perform 1 from public.sequencias s where s.tenant_id = v_t and s.colecao = p_colecao for update;

    select coalesce(max(floor(public._rn_num(x.value->'numero'))), 0)::bigint into v_max
      from public.app_data a,
           jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) x
     where a.tenant_id = v_t and a.key = v_key;

    update public.sequencias s
       set ultimo = greatest(s.ultimo, coalesce(v_max, 0)) + 1, atualizado_em = now()
     where s.tenant_id = v_t and s.colecao = p_colecao
    returning s.ultimo into v_n;
    return v_n;
end;
$$;

-- ---------------------------------------------------------------------
-- B. Auditoria imutável
-- ---------------------------------------------------------------------
create table if not exists public.auditoria (
    id          bigint generated always as identity primary key,
    tenant_id   uuid not null references public.tenants (id) on delete cascade,
    quando      timestamptz not null default now(),
    usuario_id  uuid,
    usuario     text,
    acao        text not null,
    entidade    text,
    entidade_id text,
    antes       jsonb,
    depois      jsonb,
    motivo      text,
    ip          text,
    op          text,
    resultado   jsonb,
    constraint auditoria_op_unica unique (tenant_id, op)
);
create index if not exists auditoria_tenant_quando on public.auditoria (tenant_id, quando desc);
create index if not exists auditoria_tenant_entidade on public.auditoria (tenant_id, entidade, entidade_id);
alter table public.auditoria enable row level security;
revoke all on public.auditoria from anon, authenticated;
grant select on public.auditoria to authenticated;
drop policy if exists "auditoria: leitura do administrador" on public.auditoria;
create policy "auditoria: leitura do administrador" on public.auditoria
    for select to authenticated
    using (tenant_id = public.current_tenant() and public.is_admin());

-- Ninguém altera. Apagar só quando a empresa inteira é excluída (o
-- registro da empresa já sumiu ou quem apaga é o dono do sistema).
create or replace function public.auditoria_imutavel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'DELETE'
       and (not exists (select 1 from public.tenants t where t.id = old.tenant_id)
            or public.is_platform_admin()) then
        return old;
    end if;
    raise exception 'A auditoria não pode ser alterada nem apagada.' using errcode = '42501';
end;
$$;
drop trigger if exists auditoria_imutavel on public.auditoria;
create trigger auditoria_imutavel
    before update or delete on public.auditoria
    for each row execute function public.auditoria_imutavel();

-- Registra uma operação (uso interno das funções abaixo)
create or replace function public.aw_auditar(
    p_acao text, p_entidade text, p_entidade_id text,
    p_antes jsonb default null, p_depois jsonb default null,
    p_motivo text default null, p_op text default null, p_resultado jsonb default null)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_ip text;
    v_id bigint;
begin
    begin
        execute 'select public._req_ip()' into v_ip;
    exception when others then
        v_ip := null;
    end;
    insert into public.auditoria (tenant_id, usuario_id, usuario, acao, entidade, entidade_id,
                                  antes, depois, motivo, ip, op, resultado)
    values (public.current_tenant(), auth.uid(), public.aw_eu(), p_acao, p_entidade, p_entidade_id,
            p_antes, p_depois, left(p_motivo, 600), v_ip, nullif(p_op, ''), p_resultado)
    returning id into v_id;
    return v_id;
end;
$$;

-- Mesma operação repetida (o celular reenviou): devolve o resultado gravado
create or replace function public._rn_op_feita(p_tenant uuid, p_op text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v jsonb;
begin
    if p_op is null or p_op = '' then return null; end if;
    if length(p_op) > 120 then
        raise exception 'Identificador da operação muito longo.' using errcode = 'P0422';
    end if;
    perform pg_advisory_xact_lock(hashtext('aw_op:' || p_tenant::text || ':' || p_op));
    select a.resultado into v from public.auditoria a where a.tenant_id = p_tenant and a.op = p_op;
    if found then
        return coalesce(v, '{}'::jsonb) || jsonb_build_object('repetido', true);
    end if;
    return null;
end;
$$;

-- Versão da lista depois da gravação (o site usa para não dar conflito falso)
create or replace function public._rn_versao_lista(p_tenant uuid, p_key text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
    select a.updated_at from public.app_data a where a.tenant_id = p_tenant and a.key = p_key;
$$;

-- ---------------------------------------------------------------------
-- Estoque: utilidades
-- ---------------------------------------------------------------------

-- Produto de uma linha (mapa, requisição): id explícito, código ou nome do
-- cadastro aw_products; sem cadastro, "DESC:<NOME>".
create or replace function public._rn_produto_ref(p_tenant uuid, p_linha jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_id   text := nullif(trim(coalesce(p_linha->>'produtoId', p_linha->>'productId', p_linha->>'produto_id', '')), '');
    v_cod  text := nullif(trim(coalesce(p_linha->>'codigo', p_linha->>'code', p_linha->>'cod', '')), '');
    v_desc text := nullif(upper(trim(coalesce(p_linha->>'desc', p_linha->>'descricao', p_linha->>'nome', ''))), '');
    v      text;
begin
    if v_id is not null then return v_id; end if;
    if v_cod is not null then
        select x.value->>'id' into v
          from public.app_data a,
               jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) x
         where a.tenant_id = p_tenant and a.key = 'aw_products' and trim(coalesce(x.value->>'codigo', '')) = v_cod
         limit 1;
        if v is not null then return v; end if;
    end if;
    if v_desc is not null then
        select x.value->>'id' into v
          from public.app_data a,
               jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) x
         where a.tenant_id = p_tenant and a.key = 'aw_products' and upper(trim(coalesce(x.value->>'nome', ''))) = v_desc
         limit 1;
        if v is not null then return v; end if;
        return 'DESC:' || left(v_desc, 200);
    end if;
    return null;
end;
$$;

-- Local de estoque padrão (aw_estoque_locais: o marcado como padrão ou
-- recebimento; senão o primeiro; sem cadastro, nenhum)
create or replace function public._rn_local_padrao(p_tenant uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select x.value->>'id'
      from public.app_data a,
           jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) with ordinality x(value, i)
     where a.tenant_id = p_tenant and a.key = 'aw_estoque_locais' and nullif(x.value->>'id', '') is not null
       and coalesce(x.value->>'ativo', 'true') <> 'false'
     order by (x.value->>'padrao' = 'true' or x.value->>'recebimento' = 'true') desc nulls last, x.i
     limit 1;
$$;

-- Saldo de um produto num local (direto do livro de movimentos)
create or replace function public._rn_saldo(p_tenant uuid, p_produto text, p_local text)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce(sum(m.quantidade), 0)
      from public.estoque_movimentos m
     where m.tenant_id = p_tenant and m.produto_id = p_produto
       and m.local_id is not distinct from p_local;
$$;

-- Lança no livro a DIFERENÇA entre o total desejado de uma origem e o que
-- já foi lançado para ela (assim relançar não duplica e correção entra só
-- o que mudou). Devolve a quantidade lançada agora.
create or replace function public._rn_estoque_acertar(
    p_tenant uuid, p_origem text, p_origem_id text, p_produto text, p_local text,
    p_total numeric, p_tipo text, p_por text, p_seq_base int default 0)
returns numeric
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_ja   numeric;
    v_seq  int;
    v_dif  numeric;
begin
    if p_produto is null then return 0; end if;
    select coalesce(sum(m.quantidade), 0), coalesce(max(m.seq), p_seq_base)
      into v_ja, v_seq
      from public.estoque_movimentos m
     where m.tenant_id = p_tenant and m.origem = p_origem and m.origem_id = p_origem_id
       and m.produto_id = p_produto
       and m.seq between p_seq_base and p_seq_base + 999;
    v_dif := coalesce(p_total, 0) - v_ja;
    if v_dif = 0 then return 0; end if;
    insert into public.estoque_movimentos (tenant_id, produto_id, local_id, quantidade, tipo, origem, origem_id, seq, quando, por)
    values (p_tenant, p_produto, p_local, v_dif,
            case when p_tipo = 'entrada' and v_dif < 0 then 'ajuste'
                 when p_tipo = 'saida' and v_dif > 0 then 'ajuste'
                 else p_tipo end,
            p_origem, p_origem_id, greatest(v_seq, p_seq_base) + 1, now(), p_por)
    on conflict do nothing;
    return v_dif;
end;
$$;

-- ---------------------------------------------------------------------
-- C. Regras de negócio
-- ---------------------------------------------------------------------

-- Aprovar ou reprovar o nível atual de uma solicitação de compra.
-- A alçada é a de aw_setores_cfg (item "cfg", parte "alcadas"), a mesma
-- que a tela Requisições e Compras usa.
create or replace function public.compra_aprovar(p_id text, p_decisao text, p_obs text default null, p_op text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_t        uuid;
    v_key      text := 'aw_compras';
    v_feito    jsonb;
    v_c        jsonb;
    v_niveis   jsonb;
    v_alc      jsonb;
    v_n        jsonb;
    v_idx      int;
    v_nivel    int;
    v_cfg_n    jsonb;
    v_aprov    jsonb;
    v_eu       text := upper(coalesce(public.aw_eu(), ''));
    v_ok       boolean := false;
    v_total    numeric;
    v_aprovar  boolean;
    v_agora    text;
    v_status   text;
    v_patch    jsonb;
    v_novo     jsonb;
    v_res      jsonb;
    v_req      jsonb;
    v_me       public.profiles;
    v_prox     jsonb;
begin
    v_t := public._rn_exigir(null, array['requisicoes', 'pedidos']);
    v_feito := public._rn_op_feita(v_t, p_op);
    if v_feito is not null then return v_feito; end if;

    p_decisao := lower(trim(coalesce(p_decisao, '')));
    if p_decisao not in ('aprovar', 'reprovar') then
        raise exception 'Decisão inválida: use aprovar ou reprovar.' using errcode = 'P0422';
    end if;
    v_aprovar := p_decisao = 'aprovar';
    if not v_aprovar and nullif(trim(coalesce(p_obs, '')), '') is null then
        raise exception 'Escreva o motivo da reprovação.' using errcode = 'P0422';
    end if;

    perform 1 from public.app_data a where a.tenant_id = v_t and a.key = v_key for update;
    v_c := public._rn_item(v_t, v_key, p_id);
    if v_c is null then
        raise exception 'Solicitação de compra não encontrada.' using errcode = 'P0404';
    end if;
    if coalesce(v_c->>'status', '') <> 'AGUARDANDO' then
        raise exception 'Esta solicitação não está aguardando aprovação (situação atual: %).', coalesce(v_c->>'status', '---')
            using errcode = 'P0409';
    end if;

    -- alçadas configuradas (padrão igual ao do site)
    select x.value->'alcadas' into v_alc
      from public.app_data a,
           jsonb_array_elements(case when jsonb_typeof(a.value) = 'array' then a.value else '[]'::jsonb end) x
     where a.tenant_id = v_t and a.key = 'aw_setores_cfg' and x.value->>'id' = 'cfg'
     limit 1;
    if jsonb_typeof(v_alc) is distinct from 'array' or jsonb_array_length(v_alc) = 0 then
        v_alc := '[{"nivel":1,"nome":"Compras","ate":5000,"aprovadores":[]},{"nivel":2,"nome":"Financeiro","ate":50000,"aprovadores":[]},{"nivel":3,"nome":"Diretoria","ate":null,"aprovadores":[]}]'::jsonb;
    end if;

    -- total: cotação escolhida ou soma dos itens
    select public._rn_num(x.value->'valor') into v_total
      from jsonb_array_elements(case when jsonb_typeof(v_c->'cotacoes') = 'array' then v_c->'cotacoes' else '[]'::jsonb end) x
     where x.value->>'escolhida' = 'true' limit 1;
    if coalesce(v_total, 0) <= 0 then
        select coalesce(sum(public._rn_num(x.value->'qtd') * public._rn_num(x.value->'valorUnit')), 0) into v_total
          from jsonb_array_elements(case when jsonb_typeof(v_c->'itens') = 'array' then v_c->'itens' else '[]'::jsonb end) x;
    end if;

    -- níveis da compra; se faltar algum nível que o valor exige (lista
    -- adulterada ou alçada mudou), os que faltam entram no fim
    v_niveis := case when jsonb_typeof(v_c->'niveis') = 'array' then v_c->'niveis' else '[]'::jsonb end;
    for v_cfg_n in
        select x.value from jsonb_array_elements(v_alc) with ordinality x(value, i)
         order by public._rn_num(x.value->'nivel'), x.i
    loop
        if not exists (select 1 from jsonb_array_elements(v_niveis) y
                        where public._rn_num(y.value->'nivel') = public._rn_num(v_cfg_n->'nivel')) then
            v_niveis := v_niveis || jsonb_build_array(jsonb_build_object(
                'nivel', public._rn_num(v_cfg_n->'nivel'), 'nome', coalesce(v_cfg_n->>'nome', 'Nível')));
        end if;
        exit when v_cfg_n->'ate' is not null and jsonb_typeof(v_cfg_n->'ate') <> 'null'
                  and nullif(v_cfg_n->>'ate', '') is not null and public._rn_num(v_cfg_n->'ate') >= v_total;
    end loop;

    -- nível atual: o primeiro sem decisão
    select x.value, (x.i - 1)::int into v_n, v_idx
      from jsonb_array_elements(v_niveis) with ordinality x(value, i)
     where nullif(x.value->>'decisao', '') is null
     order by x.i limit 1;
    if v_n is null then
        raise exception 'Todos os níveis desta solicitação já foram decididos.' using errcode = 'P0409';
    end if;
    v_nivel := floor(public._rn_num(v_n->'nivel'))::int;

    -- quem pode decidir este nível (mesma regra da tela)
    if public.is_admin() then
        v_ok := true;
    elsif public._rn_norm(v_c->>'solicitante') = public._rn_norm(public.aw_eu()) then
        raise exception 'Quem pediu não aprova a própria solicitação.' using errcode = '42501', hint = 'permissao';
    elsif public.aw_pode('requisicoes.aprovar_' || v_nivel, v_t) then
        v_ok := true;
    else
        select x.value into v_cfg_n from jsonb_array_elements(v_alc) x
         where public._rn_num(x.value->'nivel') = v_nivel limit 1;
        v_aprov := coalesce(case when jsonb_typeof(v_cfg_n->'aprovadores') = 'array' then v_cfg_n->'aprovadores' end,
                            case when jsonb_typeof(v_n->'aprovadores') = 'array' then v_n->'aprovadores' end,
                            '[]'::jsonb);
        if jsonb_array_length(v_aprov) > 0 then
            v_ok := exists (select 1 from jsonb_array_elements_text(v_aprov) z
                             where public._rn_norm(z) = public._rn_norm(public.aw_eu()));
        elsif v_nivel = 1 then
            v_ok := public.aw_pode('requisicoes.comprar', v_t);
        else
            select * into v_me from public.profiles p where p.id = auth.uid();
            v_ok := public._rn_norm(v_n->>'nome') <> ''
                    and public._rn_norm(coalesce(v_me.sector, '')) like '%' || public._rn_norm(v_n->>'nome') || '%';
        end if;
    end if;
    if not v_ok then
        raise exception 'Você não está na alçada deste nível (%).', coalesce(v_n->>'nome', v_nivel::text)
            using errcode = '42501', hint = 'permissao';
    end if;

    v_agora := public._rn_agora(v_t);
    v_niveis := jsonb_set(v_niveis, array[v_idx::text], v_n || jsonb_build_object(
        'decisao', case when v_aprovar then 'APROVADO' else 'REPROVADO' end,
        'por', v_eu, 'em', v_agora, 'obs', coalesce(trim(p_obs), '')));

    select x.value into v_prox from jsonb_array_elements(v_niveis) x
     where nullif(x.value->>'decisao', '') is null limit 1;
    v_status := case when not v_aprovar then 'REPROVADA' when v_prox is null then 'APROVADA' else 'AGUARDANDO' end;

    v_patch := jsonb_build_object(
        'niveis', v_niveis,
        'status', v_status,
        'total', v_total,
        'historico', case when jsonb_typeof(v_c->'historico') = 'array' then v_c->'historico' else '[]'::jsonb end
                     || jsonb_build_array(jsonb_build_object('em', v_agora, 'por', v_eu,
                        'texto', left(coalesce(v_n->>'nome', 'Nível') || ': ' || case when v_aprovar then 'aprovado' else 'reprovado' end
                                      || coalesce(' · ' || nullif(trim(p_obs), ''), ''), 600))));
    if v_status = 'APROVADA' then v_patch := v_patch || jsonb_build_object('aprovadaEm', v_agora); end if;

    v_novo := public._rn_patch(v_t, v_key, p_id, v_patch);

    if v_status = 'APROVADA' then
        perform public.aw_emitir('compra.aprovada', 'compras', p_id, jsonb_build_object('numero', v_c->'numero', 'total', v_total));
    elsif v_status = 'REPROVADA' then
        perform public.aw_emitir('compra.reprovada', 'compras', p_id, jsonb_build_object('numero', v_c->'numero', 'motivo', p_obs));
    end if;

    v_res := jsonb_build_object('ok', true, 'item', v_novo, 'status', v_status,
                                'proximo_nivel', v_prox->>'nome', 'chave', v_key,
                                'updated_at', public._rn_versao_lista(v_t, v_key));
    perform public.aw_auditar('compra.' || p_decisao, 'compras', p_id,
        jsonb_build_object('status', v_c->'status', 'niveis', v_c->'niveis'),
        jsonb_build_object('status', v_status, 'niveis', v_niveis, 'total', v_total),
        p_obs, p_op, v_res);
    return v_res;
end;
$$;

-- Atender (total ou em parte) uma requisição ao almoxarifado.
-- p_itens: [{ idx?, quantidade, produtoId?, localId? }] na ordem dos itens
-- da requisição, ou { itens: [...], retiradoPor, obs }. Item com localId
-- gera saída no estoque (só a diferença do que já saiu antes).
create or replace function public.requisicao_atender(p_id text, p_itens jsonb, p_op text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_t      uuid;
    v_key    text := 'aw_requisicoes';
    v_feito  jsonb;
    v_r      jsonb;
    v_lista  jsonb;
    v_extra  jsonb := '{}'::jsonb;
    v_its    jsonb;
    v_novos  jsonb := '[]'::jsonb;
    it       record;
    v_p      jsonb;
    v_ent    numeric;
    v_qtd    numeric;
    v_total  boolean := true;
    v_algum  boolean := false;
    v_status text;
    v_agora  text;
    v_eu     text := upper(coalesce(public.aw_eu(), ''));
    v_ret    text;
    v_obs    text;
    v_prod   text;
    v_saidas jsonb := '[]'::jsonb;
    v_mov    numeric;
    v_novo   jsonb;
    v_res    jsonb;
begin
    v_t := public._rn_exigir(array['requisicoes.atender'], array['requisicoes']);
    v_feito := public._rn_op_feita(v_t, p_op);
    if v_feito is not null then return v_feito; end if;

    if jsonb_typeof(p_itens) = 'object' then
        v_extra := p_itens;
        v_lista := case when jsonb_typeof(p_itens->'itens') = 'array' then p_itens->'itens' else '[]'::jsonb end;
    elsif jsonb_typeof(p_itens) = 'array' then
        v_lista := p_itens;
    else
        raise exception 'Informe os itens entregues.' using errcode = 'P0422';
    end if;

    perform 1 from public.app_data a where a.tenant_id = v_t and a.key = v_key for update;
    v_r := public._rn_item(v_t, v_key, p_id);
    if v_r is null then
        raise exception 'Requisição não encontrada.' using errcode = 'P0404';
    end if;
    if coalesce(v_r->>'status', '') in ('ATENDIDA', 'RECUSADA', 'CANCELADA') then
        raise exception 'Esta requisição já está encerrada (situação atual: %).', v_r->>'status' using errcode = 'P0409';
    end if;
    v_its := case when jsonb_typeof(v_r->'itens') = 'array' then v_r->'itens' else '[]'::jsonb end;
    if jsonb_array_length(v_its) = 0 then
        raise exception 'A requisição não tem itens.' using errcode = 'P0422';
    end if;

    v_agora := public._rn_agora(v_t);
    for it in select x.value as v, (x.i - 1)::int as k from jsonb_array_elements(v_its) with ordinality x(value, i) loop
        v_p := null;
        select y.value into v_p from jsonb_array_elements(v_lista) y
         where y.value ? 'idx' and floor(public._rn_num(y.value->'idx'))::int = it.k limit 1;
        if v_p is null then
            select y.value into v_p from jsonb_array_elements(v_lista) with ordinality y(value, i)
             where not (y.value ? 'idx') and (y.i - 1)::int = it.k limit 1;
        end if;
        v_qtd := public._rn_num(it.v->'qtd');
        v_ent := case when v_p is null then coalesce(public._rn_num(it.v->'entregue'), 0)
                      else public._rn_num(coalesce(v_p->'quantidade', v_p->'entregue')) end;
        if v_ent < 0 or v_ent > v_qtd * 10 then
            raise exception 'Confira a quantidade entregue do item % (%).', it.k + 1, coalesce(it.v->>'desc', '') using errcode = 'P0422';
        end if;
        if v_ent > 0 then v_algum := true; end if;
        if v_ent < v_qtd then v_total := false; end if;

        v_prod := null;
        if v_p is not null and nullif(v_p->>'localId', '') is not null then
            v_prod := coalesce(nullif(v_p->>'produtoId', ''), public._rn_produto_ref(v_t, it.v));
            v_mov := public._rn_estoque_acertar(v_t, 'requisicao', p_id, v_prod, v_p->>'localId',
                                                -v_ent, 'saida', v_eu, (it.k + 1) * 1000);
            if v_mov <> 0 then
                v_saidas := v_saidas || jsonb_build_array(jsonb_build_object('produto_id', v_prod, 'local_id', v_p->>'localId', 'quantidade', v_mov));
            end if;
        end if;
        v_novos := v_novos || jsonb_build_array(it.v || jsonb_build_object('entregue', v_ent)
                   || case when v_prod is not null then jsonb_build_object('produtoId', v_prod, 'localId', v_p->>'localId') else '{}'::jsonb end);
    end loop;

    if not v_algum then
        raise exception 'Nenhum item entregue. Use "Recusar" se não houver material.' using errcode = 'P0422';
    end if;
    v_status := case when v_total then 'ATENDIDA' else 'PARCIAL' end;
    v_ret := upper(coalesce(nullif(trim(v_extra->>'retiradoPor'), ''), v_r->>'retiradoPor', ''));
    v_obs := nullif(trim(coalesce(v_extra->>'obs', '')), '');

    v_novo := public._rn_patch(v_t, v_key, p_id, jsonb_build_object(
        'itens', v_novos, 'status', v_status, 'atendidoPor', v_eu, 'atendidoEm', v_agora, 'retiradoPor', v_ret,
        'historico', case when jsonb_typeof(v_r->'historico') = 'array' then v_r->'historico' else '[]'::jsonb end
                     || jsonb_build_array(jsonb_build_object('em', v_agora, 'por', v_eu,
                        'texto', left(case when v_total then 'Entregue' else 'Entregue em parte' end || ' a ' || coalesce(nullif(v_ret, ''), '---')
                                      || coalesce(' · ' || v_obs, ''), 600)))));

    perform public.aw_emitir('requisicao.atendida', 'requisicoes', p_id,
        jsonb_build_object('numero', v_r->'numero', 'status', v_status, 'saidas', v_saidas));
    v_res := jsonb_build_object('ok', true, 'item', v_novo, 'status', v_status, 'saidas', v_saidas,
                                'chave', v_key, 'updated_at', public._rn_versao_lista(v_t, v_key));
    perform public.aw_auditar('requisicao.atender', 'requisicoes', p_id,
        jsonb_build_object('status', v_r->'status', 'itens', v_r->'itens'),
        jsonb_build_object('status', v_status, 'itens', v_novos, 'saidas', v_saidas),
        v_obs, p_op, v_res);
    return v_res;
end;
$$;

-- Reabrir (desbloquear) um mapa cego lançado, com motivo
create or replace function public.mapa_reabrir(p_id text, p_motivo text, p_op text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_t     uuid;
    v_key   text := 'mapas_cegos_v3';
    v_feito jsonb;
    v_m     jsonb;
    v_agora text;
    v_eu    text := upper(coalesce(public.aw_eu(), ''));
    v_novo  jsonb;
    v_res   jsonb;
begin
    v_t := public._rn_exigir(array['mapas.desbloquear', 'mapas.liberar_edicao'], array['mapas']);
    v_feito := public._rn_op_feita(v_t, p_op);
    if v_feito is not null then return v_feito; end if;
    if length(trim(coalesce(p_motivo, ''))) < 3 then
        raise exception 'Escreva o motivo da reabertura.' using errcode = 'P0422';
    end if;

    perform 1 from public.app_data a where a.tenant_id = v_t and a.key = v_key for update;
    v_m := public._rn_item(v_t, v_key, p_id);
    if v_m is null then
        raise exception 'Mapa cego não encontrado.' using errcode = 'P0404';
    end if;
    if v_m->'launched' is distinct from 'true'::jsonb then
        raise exception 'Este mapa não está lançado.' using errcode = 'P0409';
    end if;

    v_agora := public._rn_agora(v_t);
    v_novo := public._rn_patch(v_t, v_key, p_id, jsonb_build_object(
        'launched', false, 'forceUnlock', false, 'authorizedEditor', null,
        'reaberturas', case when jsonb_typeof(v_m->'reaberturas') = 'array' then v_m->'reaberturas' else '[]'::jsonb end
                       || jsonb_build_array(jsonb_build_object('em', v_agora, 'por', v_eu, 'motivo', left(trim(p_motivo), 600)))));

    perform public.aw_emitir('mapa.reaberto', 'mapas', p_id, jsonb_build_object('motivo', left(trim(p_motivo), 600)));
    v_res := jsonb_build_object('ok', true, 'item', jsonb_build_object('id', p_id, 'launched', false,
                                'reaberturas', v_novo->'reaberturas', '_v', v_novo->'_v'),
                                'chave', v_key, 'updated_at', public._rn_versao_lista(v_t, v_key));
    perform public.aw_auditar('mapa.reabrir', 'mapas', p_id,
        jsonb_build_object('launched', v_m->'launched', 'lancadoEm', v_m->'lancadoEm', 'lancadoPor', v_m->'lancadoPor'),
        jsonb_build_object('launched', false), p_motivo, p_op, v_res);
    return v_res;
end;
$$;

-- Abrir inventário de um local (todos os produtos com saldo no local, ou
-- só os informados). Um local só tem um inventário aberto por vez.
create or replace function public.inventario_abrir(p_local_id text, p_produtos jsonb default null, p_op text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_t     uuid;
    v_feito jsonb;
    v_id    text;
    v_eu    text := upper(coalesce(public.aw_eu(), ''));
    v_n     int;
    v_res   jsonb;
begin
    v_t := public._rn_exigir(array['estoque.inventariar', 'requisicoes.atender'], array['requisicoes', 'estoque']);
    v_feito := public._rn_op_feita(v_t, p_op);
    if v_feito is not null then return v_feito; end if;
    if nullif(trim(coalesce(p_local_id, '')), '') is null then
        raise exception 'Escolha o local do inventário.' using errcode = 'P0422';
    end if;
    perform pg_advisory_xact_lock(hashtext('aw_inv:' || v_t::text || ':' || p_local_id));
    if exists (select 1 from public.inventarios i
                where i.tenant_id = v_t and i.local_id = p_local_id and i.status in ('aberto', 'em_contagem')) then
        raise exception 'Já existe um inventário aberto para este local.' using errcode = 'P0409';
    end if;

    v_id := 'INV_' || to_char(now(), 'YYYYMMDDHH24MISS') || '_' || substr(md5(random()::text || clock_timestamp()::text), 1, 6);
    insert into public.inventarios (tenant_id, id, local_id, status, aberto_em, aberto_por)
    values (v_t, v_id, p_local_id, 'aberto', now(), v_eu);

    if jsonb_typeof(p_produtos) = 'array' and jsonb_array_length(p_produtos) > 0 then
        insert into public.inventario_itens (tenant_id, inventario_id, produto_id, saldo_sistema)
        select distinct on (p.v) v_t, v_id, p.v, public._rn_saldo(v_t, p.v, p_local_id)
          from (select nullif(trim(x), '') as v from jsonb_array_elements_text(p_produtos) x) p
         where p.v is not null;
    else
        insert into public.inventario_itens (tenant_id, inventario_id, produto_id, saldo_sistema)
        select v_t, v_id, m.produto_id, sum(m.quantidade)
          from public.estoque_movimentos m
         where m.tenant_id = v_t and m.local_id = p_local_id and m.produto_id is not null
         group by m.produto_id;
    end if;
    get diagnostics v_n = row_count;

    v_res := jsonb_build_object('ok', true, 'id', v_id, 'local_id', p_local_id, 'itens', v_n);
    perform public.aw_auditar('inventario.abrir', 'inventarios', v_id, null,
        jsonb_build_object('local_id', p_local_id, 'itens', v_n), null, p_op, v_res);
    return v_res;
end;
$$;

-- Registrar a contagem (1 ou 2) de um produto no inventário. Produto que
-- não estava na lista entra com o saldo do sistema de agora.
create or replace function public.inventario_contar(p_id text, p_produto_id text, p_quantidade numeric,
                                                    p_contagem int default 1, p_op text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_t     uuid;
    v_feito jsonb;
    v_inv   public.inventarios;
    v_eu    text := upper(coalesce(public.aw_eu(), ''));
    v_res   jsonb;
begin
    v_t := public._rn_exigir(array['estoque.inventariar', 'requisicoes.atender'], array['requisicoes', 'estoque']);
    v_feito := public._rn_op_feita(v_t, p_op);
    if v_feito is not null then return v_feito; end if;
    if p_contagem is null or p_contagem not in (1, 2) then
        raise exception 'A contagem é a 1 ou a 2.' using errcode = 'P0422';
    end if;
    if p_quantidade is null or p_quantidade < 0 then
        raise exception 'Informe a quantidade contada (zero ou mais).' using errcode = 'P0422';
    end if;
    if nullif(trim(coalesce(p_produto_id, '')), '') is null then
        raise exception 'Informe o produto contado.' using errcode = 'P0422';
    end if;

    select * into v_inv from public.inventarios i where i.tenant_id = v_t and i.id = p_id for update;
    if not found then
        raise exception 'Inventário não encontrado.' using errcode = 'P0404';
    end if;
    if v_inv.status not in ('aberto', 'em_contagem') then
        raise exception 'Este inventário já foi encerrado (situação: %).', v_inv.status using errcode = 'P0409';
    end if;

    update public.inventario_itens ii
       set contagem1 = case when p_contagem = 1 then p_quantidade else ii.contagem1 end,
           contagem2 = case when p_contagem = 2 then p_quantidade else ii.contagem2 end,
           contado_por = v_eu, contado_em = now()
     where ii.tenant_id = v_t and ii.inventario_id = p_id and ii.produto_id = p_produto_id;
    if not found then
        insert into public.inventario_itens (tenant_id, inventario_id, produto_id, saldo_sistema, contagem1, contagem2, contado_por, contado_em)
        values (v_t, p_id, p_produto_id, public._rn_saldo(v_t, p_produto_id, v_inv.local_id),
                case when p_contagem = 1 then p_quantidade end, case when p_contagem = 2 then p_quantidade end, v_eu, now());
    end if;
    if v_inv.status = 'aberto' then
        update public.inventarios i set status = 'em_contagem' where i.tenant_id = v_t and i.id = p_id;
    end if;

    v_res := jsonb_build_object('ok', true, 'id', p_id, 'produto_id', p_produto_id, 'contagem', p_contagem, 'quantidade', p_quantidade);
    perform public.aw_auditar('inventario.contar', 'inventarios', p_id, null,
        jsonb_build_object('produto_id', p_produto_id, 'contagem', p_contagem, 'quantidade', p_quantidade), null, p_op, v_res);
    return v_res;
end;
$$;

-- Aprovar o inventário: cada produto contado gera ajuste = contagem final
-- (a 2, se houver; senão a 1) - saldo do sistema na abertura.
create or replace function public.inventario_aprovar(p_id text, p_op text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_t     uuid;
    v_feito jsonb;
    v_inv   public.inventarios;
    v_eu    text := upper(coalesce(public.aw_eu(), ''));
    it      record;
    v_seq   int := 0;
    v_dif   numeric;
    v_ajs   jsonb := '[]'::jsonb;
    v_res   jsonb;
begin
    v_t := public._rn_exigir(array['estoque.aprovar_ajuste'], array['requisicoes', 'estoque']);
    v_feito := public._rn_op_feita(v_t, p_op);
    if v_feito is not null then return v_feito; end if;

    select * into v_inv from public.inventarios i where i.tenant_id = v_t and i.id = p_id for update;
    if not found then
        raise exception 'Inventário não encontrado.' using errcode = 'P0404';
    end if;
    if v_inv.status not in ('aberto', 'em_contagem') then
        raise exception 'Este inventário já foi encerrado (situação: %).', v_inv.status using errcode = 'P0409';
    end if;
    if not exists (select 1 from public.inventario_itens ii
                    where ii.tenant_id = v_t and ii.inventario_id = p_id
                      and coalesce(ii.contagem2, ii.contagem1) is not null) then
        raise exception 'Nenhum produto foi contado neste inventário.' using errcode = 'P0422';
    end if;

    for it in
        select ii.produto_id, coalesce(ii.saldo_sistema, 0) as saldo, coalesce(ii.contagem2, ii.contagem1) as contado
          from public.inventario_itens ii
         where ii.tenant_id = v_t and ii.inventario_id = p_id and coalesce(ii.contagem2, ii.contagem1) is not null
         order by ii.produto_id
    loop
        v_seq := v_seq + 1;
        v_dif := it.contado - it.saldo;
        if v_dif <> 0 then
            insert into public.estoque_movimentos (tenant_id, produto_id, local_id, quantidade, tipo, origem, origem_id, seq, quando, por)
            values (v_t, it.produto_id, v_inv.local_id, v_dif, 'ajuste', 'inventario', p_id, v_seq, now(), v_eu)
            on conflict do nothing;
            v_ajs := v_ajs || jsonb_build_array(jsonb_build_object('produto_id', it.produto_id, 'saldo', it.saldo,
                                                                   'contado', it.contado, 'ajuste', v_dif));
        end if;
    end loop;

    update public.inventarios i set status = 'aprovado', aprovado_em = now(), aprovado_por = v_eu
     where i.tenant_id = v_t and i.id = p_id;

    perform public.aw_emitir('inventario.aprovado', 'inventarios', p_id,
        jsonb_build_object('local_id', v_inv.local_id, 'ajustes', jsonb_array_length(v_ajs)));
    v_res := jsonb_build_object('ok', true, 'id', p_id, 'ajustes', v_ajs);
    perform public.aw_auditar('inventario.aprovar', 'inventarios', p_id,
        jsonb_build_object('status', v_inv.status), jsonb_build_object('status', 'aprovado', 'ajustes', v_ajs), null, p_op, v_res);
    return v_res;
end;
$$;

-- ---------------------------------------------------------------------
-- D. Estoque pelo mapa cego lançado (eventos da 009)
-- ---------------------------------------------------------------------
-- Entradas do mapa: soma das quantidades CONTADAS por produto. Mapa que
-- não está lançado não mexe em nada. Devolve quantos produtos mudaram.
create or replace function public._rn_mapa_estoque(p_tenant uuid, p_mapa_id text)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
    v_m     jsonb;
    v_local text;
    v_por   text;
    r       record;
    v_n     int := 0;
begin
    v_m := public._rn_item(p_tenant, 'mapas_cegos_v3', p_mapa_id);
    if v_m is null or v_m->'launched' is distinct from 'true'::jsonb then
        return 0;
    end if;
    v_local := public._rn_local_padrao(p_tenant);
    v_por := upper(coalesce(nullif(v_m->>'lancadoPor', ''), 'sistema'));
    for r in
        with linhas as (
            select public._rn_produto_ref(p_tenant, x.value) as produto, public._rn_num(x.value->'qty') as qtd
              from jsonb_array_elements(case when jsonb_typeof(v_m->'rows') = 'array' then v_m->'rows' else '[]'::jsonb end) x
             where nullif(trim(coalesce(x.value->>'desc', '')), '') is not null
        ), novos as (
            select produto, sum(qtd) as total from linhas where produto is not null group by produto
        ), antigos as (
            select m.produto_id as produto from public.estoque_movimentos m
             where m.tenant_id = p_tenant and m.origem = 'mapa' and m.origem_id = p_mapa_id
             group by m.produto_id
        )
        select coalesce(n.produto, a.produto) as produto, coalesce(n.total, 0) as total
          from novos n full join antigos a on a.produto = n.produto
    loop
        if public._rn_estoque_acertar(p_tenant, 'mapa', p_mapa_id, r.produto, v_local, r.total, 'entrada', v_por, 0) <> 0 then
            v_n := v_n + 1;
        end if;
    end loop;
    return v_n;
end;
$$;

create or replace function public.aw_eventos_servidor_fn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if new.entidade_id is not null
       and (new.tipo like 'mapas.%' or new.entidade = 'mapas')
       and new.tipo <> 'mapa.reaberto' then
        begin
            perform public._rn_mapa_estoque(new.tenant_id, new.entidade_id);
        exception when others then
            begin
                insert into public.aw_projecao_erros (tenant_id, chave, erro)
                values (new.tenant_id, 'servidor:mapa:' || new.entidade_id, left(sqlerrm, 500));
            exception when others then
                null;
            end;
        end;
    end if;
    return new;
end;
$$;
drop trigger if exists aw_eventos_servidor on public.aw_eventos;
create trigger aw_eventos_servidor
    after insert on public.aw_eventos
    for each row execute function public.aw_eventos_servidor_fn();

-- ---------------------------------------------------------------------
-- Regra por lista (007) com a marca das funções acima
-- (única redefinição permitida: igual à 007 + a linha "aw.rpc")
-- ---------------------------------------------------------------------
create or replace function public.app_data_regras()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_eu      text;
    v_admin   boolean;
    v_old     jsonb;
    v_new     jsonb;
    v_id      text;
    v_perm    text;
    r         record;
    v_livres  text[] := public.aw_mapa_livres();
    v_trava   boolean;
    v_signer  text;
begin
    -- Funções internas (SQL Editor, cópia diária, restauração) não passam por aqui
    if auth.uid() is null then
        return new;
    end if;
    -- 011: operação feita por uma função de regra de negócio (já conferiu a permissão)
    if coalesce(current_setting('aw.rpc', true), '') = '1' then
        return new;
    end if;
    v_eu := public.aw_eu();

    -- Chat: a lista antiga não guarda mais mensagens. O que um computador com
    -- o site antigo mandar vai para a tabela nova (só as mensagens da própria
    -- pessoa) e a lista fica vazia.
    if new.key = 'aw_chat_messages' then
        if jsonb_typeof(new.value) = 'array' and jsonb_array_length(new.value) > 0 and v_eu is not null then
            insert into public.chat_mensagens
            select c.*
              from jsonb_array_elements(new.value) m,
                   lateral public.chat_de_legado(new.tenant_id, m.value, auth.uid()) c
             where nullif(m.value->>'id', '') is not null
               and nullif(m.value->>'recipient', '') is not null
               and lower(m.value->>'sender') = v_eu
               and (m.value->>'recipient' not like 'group\_%' or m.value->>'recipient' = any (public.chat_meus_grupos()))
            on conflict (tenant_id, id) do nothing;
        end if;
        new.value := '[]'::jsonb;
        return new;
    end if;

    v_admin := public.aw_admin_efetivo(new.tenant_id);
    if v_admin then
        return new;
    end if;

    -- Matriz de perfis e configuração de segurança: só administrador
    if new.key in ('aw_perfis', 'aw_seguranca') then
        if tg_op = 'INSERT' or new.value is distinct from old.value then
            raise exception 'Acesso negado: só o administrador altera perfis e segurança.';
        end if;
        return new;
    end if;

    if tg_op = 'UPDATE' and new.value is not distinct from old.value then
        return new;
    end if;

    -- Configuração dos setores (SLA, alçadas de compra, portaria): só quem
    -- tem "configurar" em algum desses módulos (padrão: só o administrador).
    -- A lista vazia (pré-carga do navegador) passa.
    if new.key = 'aw_setores_cfg' then
        if coalesce(new.value, '[]'::jsonb) <> '[]'::jsonb
           and not (public.aw_pode('chamados.configurar', new.tenant_id)
                 or public.aw_pode('requisicoes.configurar', new.tenant_id)
                 or public.aw_pode('portaria.configurar', new.tenant_id)) then
            raise exception 'Acesso negado: só quem configura os setores altera prazos e alçadas.';
        end if;
        return new;
    end if;

    v_old := case when tg_op = 'UPDATE' and jsonb_typeof(old.value) = 'array' then old.value else '[]'::jsonb end;
    v_new := case when jsonb_typeof(new.value) = 'array' then new.value else '[]'::jsonb end;

    -- Perfil de cada usuário: só administrador escolhe
    if new.key = 'mapa_cego_users' then
        if exists (
            select 1
              from jsonb_array_elements(v_new) n
              left join jsonb_array_elements(v_old) o
                on lower(o.value->>'username') = lower(n.value->>'username')
             where coalesce(n.value->'perfil', 'null'::jsonb) is distinct from coalesce(o.value->'perfil', 'null'::jsonb)
               and not (o.value is null and coalesce(n.value->>'perfil', '') = '')
        ) then
            raise exception 'Acesso negado: só o administrador escolhe o perfil de acesso dos usuários.';
        end if;
        return new;
    end if;

    -- Grupos do chat: membros só pelo administrador do grupo (sair do grupo pode)
    if new.key = 'aw_chat_groups' then
        for r in
            select o.value as o, n.value as n
              from jsonb_array_elements(v_old) o
              full join jsonb_array_elements(v_new) n on n.value->>'id' = o.value->>'id'
             where o.value is distinct from n.value
        loop
            if r.o is null then
                -- grupo novo: criado pela própria pessoa e com ela dentro
                if lower(coalesce(r.n->>'createdBy', '')) <> coalesce(v_eu, '')
                   or not exists (select 1 from jsonb_array_elements_text(
                                      case when jsonb_typeof(r.n->'members') = 'array' then r.n->'members' else '[]'::jsonb end) x
                                   where lower(x) = v_eu) then
                    raise exception 'Acesso negado: o grupo novo precisa ser criado por quem está logado.';
                end if;
            elsif exists (select 1 from jsonb_array_elements_text(
                              case when jsonb_typeof(r.o->'admins') = 'array' then r.o->'admins' else '[]'::jsonb end) x
                           where lower(x) = v_eu) then
                null; -- administrador do grupo muda o que quiser
            elsif r.n is null then
                -- some o grupo: só quando a pessoa era a última
                if exists (select 1 from jsonb_array_elements_text(
                               case when jsonb_typeof(r.o->'members') = 'array' then r.o->'members' else '[]'::jsonb end) x
                            where lower(x) <> v_eu) then
                    raise exception 'Acesso negado: só o administrador do grupo apaga o grupo.';
                end if;
            else
                -- membro comum: só pode sair (tirar o próprio nome)
                if (r.n - array['members', 'admins']) is distinct from (r.o - array['members', 'admins'])
                   or exists (select 1 from jsonb_array_elements_text(
                                  case when jsonb_typeof(r.n->'members') = 'array' then r.n->'members' else '[]'::jsonb end) x
                               where lower(x) = v_eu
                                  or lower(x) not in (select lower(y) from jsonb_array_elements_text(
                                         case when jsonb_typeof(r.o->'members') = 'array' then r.o->'members' else '[]'::jsonb end) y)) then
                    raise exception 'Acesso negado: só o administrador do grupo muda nome, foto e membros.';
                end if;
            end if;
        end loop;
        return new;
    end if;

    -- Exclusões por lista
    v_perm := case new.key
        when 'aw_caminhoes_v2'  then 'patio.excluir'
        when 'mapas_cegos_v3'   then 'mapas.excluir'
        when 'aw_materia_prima' then 'pesagem.excluir'
        when 'aw_suppliers'     then 'cadastros.excluir'
        when 'aw_carriers'      then 'cadastros.excluir'
        when 'aw_drivers'       then 'cadastros.excluir'
        when 'aw_plates'        then 'cadastros.excluir'
        when 'aw_products'      then 'cadastros.excluir'
    end;
    if v_perm is not null then
        select o.value->>'id' into v_id
          from jsonb_array_elements(v_old) o
         where o.value->>'id' is not null
           and not exists (select 1 from jsonb_array_elements(v_new) n where n.value->>'id' = o.value->>'id')
         limit 1;
        if v_id is not null and not public.aw_pode(v_perm, new.tenant_id) then
            raise exception 'Acesso negado: seu perfil não pode excluir registros desta lista (%).', v_perm;
        end if;
    end if;

    -- Mapa cego lançado / assinado
    if new.key = 'mapas_cegos_v3' then
        for r in
            select o.value as o, n.value as n
              from jsonb_array_elements(v_old) o
              left join jsonb_array_elements(v_new) n on n.value->>'id' = o.value->>'id'
             where o.value is distinct from n.value
               and (o.value->'launched' = 'true'::jsonb or coalesce(o.value->'signatures'->>'conf', '') <> '')
        loop
            -- lançado e não liberado para esta pessoa editar
            v_trava := r.o->'launched' = 'true'::jsonb
                       and not (r.o->'forceUnlock' = 'true'::jsonb and lower(coalesce(r.o->>'authorizedEditor', '')) = v_eu);
            if v_trava then
                if r.n is null then
                    raise exception 'Acesso negado: mapa cego lançado não pode ser excluído (só o administrador).';
                end if;
                if (r.n - v_livres - array['divergence', 'forceUnlock', 'authorizedEditor'])
                   is distinct from (r.o - v_livres - array['divergence', 'forceUnlock', 'authorizedEditor']) then
                    raise exception 'Acesso negado: mapa cego lançado não pode ser alterado (só o administrador).';
                end if;
                if (r.n->'divergence') is distinct from (r.o->'divergence') and not public.aw_pode('mapas.tratar', new.tenant_id) then
                    raise exception 'Acesso negado: seu perfil não trata divergências de mapa lançado.';
                end if;
                if ((r.n->'forceUnlock') is distinct from (r.o->'forceUnlock')
                    or (r.n->'authorizedEditor') is distinct from (r.o->'authorizedEditor'))
                   and not public.aw_pode('mapas.desbloquear', new.tenant_id) then
                    raise exception 'Acesso negado: só o administrador libera a edição de mapa lançado.';
                end if;
            elsif r.o->'launched' is distinct from 'true'::jsonb and r.n is not null then
                -- assinado pelo conferente: a contagem e a assinatura dele não mudam por outra pessoa
                v_signer := lower(coalesce(r.o->'signatures'->>'conf', ''));
                if v_eu is distinct from v_signer and v_eu is distinct from lower(coalesce(r.o->>'conferente', '')) then
                    if (r.n->'signatures'->'conf') is distinct from (r.o->'signatures'->'conf') then
                        raise exception 'Acesso negado: a assinatura do conferente não pode ser trocada por outra pessoa.';
                    end if;
                    if exists (
                        select 1
                          from jsonb_array_elements(case when jsonb_typeof(r.o->'rows') = 'array' then r.o->'rows' else '[]'::jsonb end)
                               with ordinality a(v, i)
                          left join jsonb_array_elements(case when jsonb_typeof(r.n->'rows') = 'array' then r.n->'rows' else '[]'::jsonb end)
                               with ordinality b(v, i)
                            on coalesce(b.v->>'id', b.i::text) = coalesce(a.v->>'id', a.i::text)
                         where coalesce(a.v->>'qty', '') <> ''
                           and (a.v->'qty') is distinct from (b.v->'qty')
                    ) then
                        raise exception 'Acesso negado: a contagem assinada pelo conferente não pode ser alterada por outra pessoa.';
                    end if;
                end if;
            end if;
        end loop;
    end if;

    return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Permissões das funções
-- ---------------------------------------------------------------------
revoke all on function public.aw_regras_versao() from public, anon;
grant execute on function public.aw_regras_versao() to authenticated;
revoke all on function public.tenant_tem_modulo(text, uuid) from public, anon;
grant execute on function public.tenant_tem_modulo(text, uuid) to authenticated;
revoke all on function public.aw_proximo_numero(text) from public, anon;
grant execute on function public.aw_proximo_numero(text) to authenticated;
revoke all on function public.compra_aprovar(text, text, text, text) from public, anon;
grant execute on function public.compra_aprovar(text, text, text, text) to authenticated;
revoke all on function public.requisicao_atender(text, jsonb, text) from public, anon;
grant execute on function public.requisicao_atender(text, jsonb, text) to authenticated;
revoke all on function public.mapa_reabrir(text, text, text) from public, anon;
grant execute on function public.mapa_reabrir(text, text, text) to authenticated;
revoke all on function public.inventario_abrir(text, jsonb, text) from public, anon;
grant execute on function public.inventario_abrir(text, jsonb, text) to authenticated;
revoke all on function public.inventario_contar(text, text, numeric, int, text) from public, anon;
grant execute on function public.inventario_contar(text, text, numeric, int, text) to authenticated;
revoke all on function public.inventario_aprovar(text, text) from public, anon;
grant execute on function public.inventario_aprovar(text, text) to authenticated;

-- internas: ninguém chama direto pelo site
revoke all on function public._rn_num(jsonb) from public, anon, authenticated;
revoke all on function public._rn_norm(text) from public, anon, authenticated;
revoke all on function public._rn_agora(uuid) from public, anon, authenticated;
revoke all on function public._rn_chave(text) from public, anon, authenticated;
revoke all on function public._rn_item(uuid, text, text) from public, anon, authenticated;
revoke all on function public._rn_patch(uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public._rn_exigir(text[], text[]) from public, anon, authenticated;
revoke all on function public.aw_auditar(text, text, text, jsonb, jsonb, text, text, jsonb) from public, anon, authenticated;
revoke all on function public._rn_op_feita(uuid, text) from public, anon, authenticated;
revoke all on function public._rn_versao_lista(uuid, text) from public, anon, authenticated;
revoke all on function public._rn_produto_ref(uuid, jsonb) from public, anon, authenticated;
revoke all on function public._rn_local_padrao(uuid) from public, anon, authenticated;
revoke all on function public._rn_saldo(uuid, text, text) from public, anon, authenticated;
revoke all on function public._rn_estoque_acertar(uuid, text, text, text, text, numeric, text, text, int) from public, anon, authenticated;
revoke all on function public._rn_mapa_estoque(uuid, text) from public, anon, authenticated;
revoke all on function public.aw_eventos_servidor_fn() from public, anon, authenticated;
revoke all on function public.auditoria_imutavel() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Conferência
-- ---------------------------------------------------------------------
do $$
begin
    if public.aw_regras_versao() <> 11 then raise exception 'Versão errada.'; end if;
    if (select count(*) from pg_trigger where tgname = 'aw_eventos_servidor') <> 1 then
        raise exception 'Gatilho aw_eventos_servidor não foi criado.';
    end if;
    if (select count(*) from pg_trigger where tgname = 'auditoria_imutavel') <> 1 then
        raise exception 'Gatilho auditoria_imutavel não foi criado.';
    end if;
    if position('aw.rpc' in pg_get_functiondef('public.app_data_regras()'::regprocedure)) = 0 then
        raise exception 'app_data_regras sem a marca aw.rpc.';
    end if;
    raise notice '011 aplicada: regras de negócio, numeração e auditoria no banco.';
end;
$$;

commit;

-- Conferência (tudo deve vir preenchido)
select
    public.aw_regras_versao()                                                    as versao,
    (select count(*) from public.sequencias)                                     as contadores,
    (select count(*) from public.auditoria)                                      as auditoria,
    (select count(*) from pg_trigger where tgname = 'aw_eventos_servidor')       as estoque_pelo_mapa,
    (select count(*) from pg_policies where tablename = 'auditoria')             as regras_auditoria;
