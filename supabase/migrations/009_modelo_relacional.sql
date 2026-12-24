-- =====================================================================
-- Controladoria — 009: modelo relacional por empresa (modo "espelho")
--
-- Rode este arquivo inteiro no SQL Editor do Supabase DEPOIS da 004 a 008.
-- Ele roda numa transação só: se algo der erro, nada é aplicado. Pode ser
-- rodado mais de uma vez sem problema.
--
-- O que faz:
--   A. Tabelas de negócio por empresa (caminhões, mapas cegos, parceiros,
--      produtos, notas, pedidos, requisições, compras, chamados, RNC,
--      expedição, unidades, centros de custo, locais de estoque) e as de
--      estoque (movimentos, inventários, visão de saldos).
--   B. Um gatilho no app_data "espelha" cada lista conhecida nessas tabelas,
--      só os registros que mudaram (compara um hash). O app_data CONTINUA
--      sendo a fonte da verdade: as telas atuais gravam como sempre.
--      A projeção nunca impede a gravação: se der erro, ele fica anotado em
--      aw_projecao_erros e a lista é gravada normalmente.
--   C. Gravação de UM registro (app_data_item_salvar / app_data_item_excluir)
--      com versão por registro (_v), sem mandar a lista inteira.
--   D. Barramento de eventos (aw_eventos): <colecao>.criado, .status, .excluido.
--   E. migrar_app_data_para_tabelas(): preenche as tabelas com o que já existe.
--      Nunca apaga nem altera o app_data. Exemplo (Wilson):
--        select * from migrar_app_data_para_tabelas((select id from tenants where slug='wilson'));
--
-- Para desfazer: supabase/rollback/009_desfazer.sql (o app_data não é tocado).
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Depende da 004 a 008
-- ---------------------------------------------------------------------
do $$
begin
    if to_regprocedure('public.aw_pode(text,uuid)') is null then
        raise exception 'Rode 004 a 008 antes desta migração.';
    end if;
end;
$$;

-- pg_trgm para busca por nome/placa (se não der para criar, a busca segue sem o índice)
do $$
begin
    begin
        create extension if not exists pg_trgm schema extensions;
    exception when others then
        raise notice 'pg_trgm indisponível: %', sqlerrm;
    end;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. Empresa: modelo de dados
-- ---------------------------------------------------------------------
alter table public.tenants add column if not exists modelo_dados text not null default 'espelho';
do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'tenants_modelo_dados_check') then
        alter table public.tenants add constraint tenants_modelo_dados_check
            check (modelo_dados in ('legado', 'espelho', 'tabelas'));
    end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Catálogo das coleções (mesmo de AW.dados.colecoes)
-- ---------------------------------------------------------------------
create table if not exists public.aw_colecoes (
    nome           text primary key,
    chave          text not null unique,
    tabela         text not null,
    tipo_parceiro  text,
    itens_campo    text,
    itens_tabela   text
);
insert into public.aw_colecoes (nome, chave, tabela, tipo_parceiro, itens_campo, itens_tabela) values
    ('caminhoes',       'aw_caminhoes_v2',     'caminhoes',        null,             null,    null),
    ('mapas',           'mapas_cegos_v3',      'mapas_cegos',      null,             'rows',  'mapa_itens'),
    ('fornecedores',    'aw_suppliers',        'parceiros',        'fornecedor',     null,    null),
    ('transportadoras', 'aw_carriers',         'parceiros',        'transportadora', null,    null),
    ('motoristas',      'aw_drivers',          'motoristas',       null,             null,    null),
    ('veiculos',        'aw_plates',           'veiculos',         null,             null,    null),
    ('produtos',        'aw_products',         'produtos',         null,             null,    null),
    ('produtoParceiro', 'aw_produto_parceiro', 'produto_parceiro', null,             null,    null),
    ('nfe',             'aw_nfe',              'notas_fiscais',    null,             'itens', 'nota_itens'),
    ('pedidos',         'aw_pedidos',          'pedidos',          null,             'itens', 'pedido_itens'),
    ('requisicoes',     'aw_requisicoes',      'requisicoes',      null,             'itens', 'requisicao_itens'),
    ('compras',         'aw_compras',          'compras',          null,             null,    null),
    ('chamados',        'aw_chamados',         'chamados',         null,             null,    null),
    ('rnc',             'aw_rnc',              'rnc',              null,             null,    null),
    ('expedicao',       'aw_expedicao',        'expedicoes',       null,             null,    null),
    ('unidades',        'aw_unidades',         'unidades',         null,             null,    null),
    ('centrosCusto',    'aw_centros_custo',    'centros_custo',    null,             null,    null),
    ('estoqueLocais',   'aw_estoque_locais',   'estoque_locais',   null,             null,    null)
on conflict (nome) do update
    set chave = excluded.chave, tabela = excluded.tabela, tipo_parceiro = excluded.tipo_parceiro,
        itens_campo = excluded.itens_campo, itens_tabela = excluded.itens_tabela;

-- ---------------------------------------------------------------------
-- 3. Tabelas de negócio (colunas comuns + próprias)
-- ---------------------------------------------------------------------
do $$
declare
    -- tabela -> colunas próprias
    t record;
    v_comum text := $c$
        tenant_id      uuid not null references public.tenants (id) on delete cascade,
        id             text not null,
        unidade_id     text,
        versao         integer not null default 1,
        dados          jsonb not null default '{}'::jsonb,
        hash           text,
        criado_em      timestamptz not null default now(),
        atualizado_em  timestamptz not null default now(),
        atualizado_por text,
        excluido_em    timestamptz$c$;
begin
    for t in select * from (values
        ('caminhoes',        'placa text, status text, doca text, motorista text, fornecedor text, fornecedor_id text, transportadora text, chegada_em timestamptz, entrada_em timestamptz, saida_em timestamptz', 'tenant_id, id'),
        ('mapas_cegos',      'numero text, status text, fornecedor text, nf_numero text, lancado_em timestamptz, placa text, data_ref text, setor text', 'tenant_id, id'),
        ('parceiros',        'tipo text not null, nome text, apelido text, cnpj text, codigo_erp text', 'tenant_id, tipo, id'),
        ('motoristas',       'nome text, documento text', 'tenant_id, id'),
        ('veiculos',         'placa text', 'tenant_id, id'),
        ('produtos',         'codigo text, nome text, ncm text, unidade_medida text, ean text, codigo_erp text', 'tenant_id, id'),
        ('produto_parceiro', 'produto_id text, parceiro_id text, codigo_parceiro text, unidade_parceiro text', 'tenant_id, id'),
        ('notas_fiscais',    'chave text, numero text, serie text, emitente_cnpj text, emitente_nome text, emissao timestamptz, valor_total numeric, status text, placa text', 'tenant_id, id'),
        ('pedidos',          'numero text, parceiro_id text, fornecedor_nome text, status text, emissao timestamptz, previsao timestamptz', 'tenant_id, id'),
        ('requisicoes',      'numero text, status text, centro_custo text, solicitante text, setor text, data_em timestamptz', 'tenant_id, id'),
        ('compras',          'numero text, status text, valor_total numeric, centro_custo text, nivel_aprovacao integer, solicitante text, data_em timestamptz', 'tenant_id, id'),
        ('chamados',         'numero text, status text, prioridade text, equipamento_id text, aberto_em timestamptz, prazo_em timestamptz, concluido_em timestamptz, area text, responsavel text', 'tenant_id, id'),
        ('rnc',              'numero text, status text, fornecedor text, data_em timestamptz', 'tenant_id, id'),
        ('expedicoes',       'numero text, status text, cliente text, previsao text', 'tenant_id, id'),
        ('unidades',         'nome text, cnpj text, ativo boolean', 'tenant_id, id'),
        ('centros_custo',    'codigo text, nome text, ativo boolean', 'tenant_id, id'),
        ('estoque_locais',   'codigo text, nome text, ativo boolean', 'tenant_id, id')
    ) as x(tabela, colunas, pk) loop
        execute format('create table if not exists public.%I (%s, %s, primary key (%s))', t.tabela, v_comum, t.colunas, t.pk);
        execute format('create index if not exists %I on public.%I (tenant_id, atualizado_em desc)', t.tabela || '_tenant_atualizado', t.tabela);
        if t.colunas ~ '(^|, )status text' then
            execute format('create index if not exists %I on public.%I (tenant_id, status)', t.tabela || '_tenant_status', t.tabela);
        end if;
    end loop;
end;
$$;

-- Itens (chave: empresa, registro pai e posição na lista)
do $$
declare
    t record;
    v_comum text := $c$
        tenant_id  uuid not null references public.tenants (id) on delete cascade,
        pai_id     text not null,
        seq        integer not null,
        id         text,
        dados      jsonb not null default '{}'::jsonb$c$;
begin
    for t in select * from (values
        ('mapa_itens',       'produto_id text, descricao text, qtd_contada numeric, qtd_nf numeric, unidade_medida text'),
        ('nota_itens',       'produto_id text, descricao text, cfop text, ncm text, qtd numeric, v_unit numeric, v_total numeric, unidade_medida text'),
        ('pedido_itens',     'produto_id text, descricao text, qtd numeric, v_unit numeric, qtd_recebida numeric, unidade_medida text'),
        ('requisicao_itens', 'produto_id text, descricao text, qtd numeric, qtd_entregue numeric, unidade_medida text, local_id text')
    ) as x(tabela, colunas) loop
        execute format('create table if not exists public.%I (%s, %s, primary key (tenant_id, pai_id, seq))', t.tabela, v_comum, t.colunas);
        execute format('create index if not exists %I on public.%I (tenant_id, produto_id)', t.tabela || '_tenant_produto', t.tabela);
    end loop;
end;
$$;

-- Busca por texto (trigram), se o pg_trgm existir
do $$
declare
    t record;
begin
    if not exists (select 1 from pg_extension where extname = 'pg_trgm') then
        raise notice 'Sem pg_trgm: índices de busca por texto não criados.';
        return;
    end if;
    for t in select * from (values
        ('parceiros', 'nome'), ('produtos', 'nome'), ('motoristas', 'nome'), ('unidades', 'nome'),
        ('centros_custo', 'nome'), ('estoque_locais', 'nome'),
        ('caminhoes', 'placa'), ('veiculos', 'placa'), ('mapas_cegos', 'placa'), ('notas_fiscais', 'numero')
    ) as x(tabela, coluna) loop
        begin
            execute format('create index if not exists %I on public.%I using gin (%I extensions.gin_trgm_ops)',
                           t.tabela || '_' || t.coluna || '_trgm', t.tabela, t.coluna);
        exception when others then
            raise notice 'Índice de busca % não criado: %', t.tabela, sqlerrm;
        end;
    end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Estoque (só no banco; gravado pelas funções da 011)
-- ---------------------------------------------------------------------
create table if not exists public.estoque_movimentos (
    id          bigint generated always as identity primary key,
    tenant_id   uuid not null references public.tenants (id) on delete cascade,
    produto_id  text not null,
    local_id    text,
    quantidade  numeric not null,                 -- + entrada, - saída
    tipo        text not null check (tipo in ('entrada', 'saida', 'ajuste')),
    origem      text not null default 'manual',
    origem_id   text not null default '',
    seq         integer not null default 1,
    quando      timestamptz not null default now(),
    por         text,
    obs         text
);
create unique index if not exists estoque_movimentos_origem
    on public.estoque_movimentos (tenant_id, origem, origem_id, produto_id, seq);
create index if not exists estoque_movimentos_produto on public.estoque_movimentos (tenant_id, produto_id, local_id);
create index if not exists estoque_movimentos_quando on public.estoque_movimentos (tenant_id, quando desc);

create table if not exists public.inventarios (
    tenant_id     uuid not null references public.tenants (id) on delete cascade,
    id            text not null,
    local_id      text,
    status        text not null default 'aberto' check (status in ('aberto', 'em_contagem', 'aprovado', 'cancelado')),
    aberto_em     timestamptz not null default now(),
    aberto_por    text,
    aprovado_em   timestamptz,
    aprovado_por  text,
    dados         jsonb not null default '{}'::jsonb,
    primary key (tenant_id, id)
);
create table if not exists public.inventario_itens (
    tenant_id      uuid not null,
    inventario_id  text not null,
    produto_id     text not null,
    saldo_sistema  numeric,
    contagem1      numeric,
    contagem2      numeric,
    contado_por    text,
    contado_em     timestamptz,
    primary key (tenant_id, inventario_id, produto_id),
    foreign key (tenant_id, inventario_id) references public.inventarios (tenant_id, id) on delete cascade
);

create or replace view public.estoque_saldos with (security_invoker = true) as
    select m.tenant_id, m.produto_id, m.local_id, sum(m.quantidade) as saldo
      from public.estoque_movimentos m
     group by m.tenant_id, m.produto_id, m.local_id;

-- ---------------------------------------------------------------------
-- 5. Eventos e erros da projeção
-- ---------------------------------------------------------------------
create table if not exists public.aw_eventos (
    id           bigint generated always as identity primary key,
    tenant_id    uuid not null references public.tenants (id) on delete cascade,
    tipo         text not null,
    entidade     text,
    entidade_id  text,
    dados        jsonb not null default '{}'::jsonb,
    criado_em    timestamptz not null default now()
);
create index if not exists aw_eventos_tenant_criado on public.aw_eventos (tenant_id, criado_em desc);
create index if not exists aw_eventos_tipo on public.aw_eventos (tenant_id, tipo, id);

create table if not exists public.aw_projecao_erros (
    id         bigint generated always as identity primary key,
    tenant_id  uuid,
    chave      text,
    erro       text,
    quando     timestamptz not null default now()
);
create index if not exists aw_projecao_erros_quando on public.aw_projecao_erros (quando desc);

-- ---------------------------------------------------------------------
-- 6. Acesso: leitura por empresa; ninguém escreve direto (só gatilho e funções)
-- ---------------------------------------------------------------------
do $$
declare
    t text;
begin
    foreach t in array array['caminhoes', 'mapas_cegos', 'mapa_itens', 'parceiros', 'motoristas', 'veiculos', 'produtos',
                             'produto_parceiro', 'notas_fiscais', 'nota_itens', 'pedidos', 'pedido_itens', 'requisicoes',
                             'requisicao_itens', 'compras', 'chamados', 'rnc', 'expedicoes', 'unidades', 'centros_custo',
                             'estoque_locais', 'estoque_movimentos', 'inventarios', 'inventario_itens'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on public.%I from anon', t);
        execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
        execute format('grant select on public.%I to authenticated', t);
        execute format('drop policy if exists %I on public.%I', t || ': empresa lê', t);
        execute format('create policy %I on public.%I for select to authenticated using (tenant_id = public.current_tenant() and public.tenant_pode_ler())',
                       t || ': empresa lê', t);
    end loop;

    foreach t in array array['aw_eventos', 'aw_projecao_erros'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on public.%I from anon', t);
        execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
        execute format('grant select on public.%I to authenticated', t);
        execute format('drop policy if exists %I on public.%I', t || ': admin lê', t);
        execute format('create policy %I on public.%I for select to authenticated using (public.is_admin() and tenant_id = public.current_tenant())',
                       t || ': admin lê', t);
    end loop;
end;
$$;

alter table public.aw_colecoes enable row level security;
revoke all on public.aw_colecoes from anon;
revoke insert, update, delete, truncate on public.aw_colecoes from authenticated;
grant select on public.aw_colecoes to authenticated;
drop policy if exists "colecoes: logados leem" on public.aw_colecoes;
create policy "colecoes: logados leem" on public.aw_colecoes for select to authenticated using (true);

revoke all on public.estoque_saldos from anon;
grant select on public.estoque_saldos to authenticated;

-- ---------------------------------------------------------------------
-- 7. Funções de apoio (conversões que nunca dão erro)
-- ---------------------------------------------------------------------
-- Texto de um valor JSON (número e booleano viram texto; objeto e lista, nulo)
create or replace function public._aw_txt(p jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
    select case jsonb_typeof(p)
        when 'string'  then nullif(p #>> '{}', '')
        when 'number'  then p #>> '{}'
        when 'boolean' then p #>> '{}'
        else null end;
$$;

-- Número de um valor JSON (aceita "1.234,56" e "12.5")
create or replace function public._aw_num(p jsonb)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
    t text;
begin
    if p is null then return null; end if;
    if jsonb_typeof(p) = 'number' then return (p #>> '{}')::numeric; end if;
    if jsonb_typeof(p) <> 'string' then return null; end if;
    t := btrim(p #>> '{}');
    if t = '' then return null; end if;
    if position(',' in t) > 0 then t := replace(replace(t, '.', ''), ',', '.'); end if;
    return t::numeric;
exception when others then
    return null;
end;
$$;

create or replace function public._aw_int(p jsonb)
returns integer
language sql
immutable
set search_path = ''
as $$
    select case when public._aw_num(p) between -2147483648 and 2147483647 then trunc(public._aw_num(p))::integer end;
$$;

create or replace function public._aw_bool(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
    select case
        when jsonb_typeof(p) = 'boolean' then (p #>> '{}')::boolean
        when jsonb_typeof(p) = 'string' then lower(p #>> '{}') in ('true', 's', 'sim', '1')
        when jsonb_typeof(p) = 'number' then (p #>> '{}') <> '0'
        else null end;
$$;

-- Troca fotos/arquivos em base64 (data:... com mais de 200 caracteres) por um aviso
create or replace function public._aw_sem_base64(j jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
    r jsonb;
begin
    if j is null then return null; end if;
    if jsonb_typeof(j) = 'string' then
        if left(j #>> '{}', 5) = 'data:' and length(j #>> '{}') > 200 then
            return to_jsonb('[base64 removido]'::text);
        end if;
        return j;
    end if;
    if jsonb_typeof(j) not in ('object', 'array') or strpos(j::text, '"data:') = 0 then
        return j;
    end if;
    if jsonb_typeof(j) = 'object' then
        select coalesce(jsonb_object_agg(e.k, public._aw_sem_base64(e.v)), '{}'::jsonb) into r from jsonb_each(j) e(k, v);
    else
        select coalesce(jsonb_agg(public._aw_sem_base64(e.v) order by e.o), '[]'::jsonb) into r
          from jsonb_array_elements(j) with ordinality e(v, o);
    end if;
    return r;
end;
$$;

-- Registro lido da tabela traz "[base64 removido]" no lugar das fotos: ao gravar,
-- o banco repõe o valor original que está no app_data (mesmo caminho no JSON).
create or replace function public._aw_repor_base64(novo jsonb, antigo jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
    r jsonb;
begin
    if novo is null or antigo is null or strpos(novo::text, '[base64 removido]') = 0 then
        return novo;
    end if;
    if jsonb_typeof(novo) = 'string' then
        return case when novo #>> '{}' = '[base64 removido]' and jsonb_typeof(antigo) = 'string' then antigo else novo end;
    end if;
    if jsonb_typeof(novo) = 'object' and jsonb_typeof(antigo) = 'object' then
        select coalesce(jsonb_object_agg(e.k, public._aw_repor_base64(e.v, antigo -> e.k)), '{}'::jsonb) into r
          from jsonb_each(novo) e(k, v);
        return r;
    end if;
    if jsonb_typeof(novo) = 'array' and jsonb_typeof(antigo) = 'array' then
        select coalesce(jsonb_agg(public._aw_repor_base64(e.v, antigo -> (e.o::integer - 1)) order by e.o), '[]'::jsonb) into r
          from jsonb_array_elements(novo) with ordinality e(v, o);
        return r;
    end if;
    return novo;
end;
$$;

-- Primeiro elemento de uma lista JSON (ou nulo)
create or replace function public._aw_primeiro(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
    select case when jsonb_typeof(p) = 'array' and jsonb_array_length(p) > 0 then p -> 0 end;
$$;

-- Colunas próprias de um registro, por coleção (os nomes do JSON conferidos nas telas)
create or replace function public._aw_extrair(p_colecao text, i jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
    r0 jsonb;
begin
    case p_colecao
    when 'caminhoes' then
        return jsonb_build_object(
            'placa', public._aw_txt(i->'placa'),
            'status', public._aw_txt(i->'status'),
            'doca', coalesce(public._aw_txt(i->'doca'), public._aw_txt(i->'localSpec'), public._aw_txt(i->'local')),
            'motorista', public._aw_txt(i->'motorista'),
            'fornecedor', coalesce(public._aw_txt(i->'fornecedor'), public._aw_txt(i->'empresa')),
            'fornecedor_id', public._aw_txt(i->'supplierId'),
            'transportadora', coalesce(public._aw_txt(i->'transportadora'), public._aw_txt(i->'empresa')),
            'chegada_em', public.aw_ts(public._aw_txt(i->'chegada')),
            'entrada_em', public.aw_ts(public._aw_txt(i->'entrada')),
            'saida_em', public.aw_ts(public._aw_txt(i->'saida')));
    when 'mapas' then
        r0 := public._aw_primeiro(i->'rows');
        return jsonb_build_object(
            'numero', coalesce(public._aw_txt(i->'numero'), public._aw_txt(i->'NUNICO')),
            'status', case when public._aw_bool(i->'launched') then 'lancado'
                           when coalesce(i#>>'{signatures,conf}', '') <> '' then 'conferido'
                           else 'aberto' end,
            'fornecedor', coalesce(public._aw_txt(i->'fornecedor'), public._aw_txt(r0->'forn')),
            'nf_numero', coalesce(public._aw_txt(i->'nf'), public._aw_txt(r0->'nf')),
            'lancado_em', public.aw_ts(coalesce(public._aw_txt(i->'lancadoEm'), public._aw_txt(i->'launchedAt'))),
            'placa', public._aw_txt(i->'placa'),
            'data_ref', public._aw_txt(i->'date'),
            'setor', public._aw_txt(i->'setor'));
    when 'fornecedores', 'transportadoras' then
        return jsonb_build_object(
            'nome', public._aw_txt(i->'nome'),
            'apelido', public._aw_txt(i->'apelido'),
            'cnpj', public._aw_txt(i->'cnpj'),
            'codigo_erp', public._aw_txt(i->'CODPARC'));
    when 'motoristas' then
        return jsonb_build_object(
            'nome', public._aw_txt(i->'nome'),
            'documento', coalesce(public._aw_txt(i->'documento'), public._aw_txt(i->'doc'), public._aw_txt(i->'cpf')));
    when 'veiculos' then
        return jsonb_build_object('placa', coalesce(public._aw_txt(i->'placa'), public._aw_txt(i->'numero')));
    when 'produtos' then
        return jsonb_build_object(
            'codigo', coalesce(public._aw_txt(i->'codigo'), public._aw_txt(i->'CODPROD')),
            'nome', public._aw_txt(i->'nome'),
            'ncm', coalesce(public._aw_txt(i->'ncm'), public._aw_txt(i->'NCM')),
            'unidade_medida', coalesce(public._aw_txt(i->'unidade'), public._aw_txt(i->'un'), public._aw_txt(i->'CODVOL')),
            'ean', coalesce(public._aw_txt(i->'ean'), public._aw_txt(i->'REFERENCIA')),
            'codigo_erp', public._aw_txt(i->'CODPROD'));
    when 'produtoParceiro' then
        return jsonb_build_object(
            'produto_id', coalesce(public._aw_txt(i->'CODPROD'), public._aw_txt(i->'produtoId')),
            'parceiro_id', coalesce(public._aw_txt(i->'CODPARC'), public._aw_txt(i->'parceiroId')),
            'codigo_parceiro', coalesce(public._aw_txt(i->'CODPROPARC'), public._aw_txt(i->'codigoParceiro')),
            'unidade_parceiro', public._aw_txt(i->'UNIDADEPARC'));
    when 'nfe' then
        return jsonb_build_object(
            'chave', public._aw_txt(i->'chave'),
            'numero', public._aw_txt(i->'numero'),
            'serie', public._aw_txt(i->'serie'),
            'emitente_cnpj', public._aw_txt(i#>'{emitente,cnpj}'),
            'emitente_nome', public._aw_txt(i#>'{emitente,nome}'),
            'emissao', public.aw_ts(public._aw_txt(i->'emissao')),
            'valor_total', coalesce(public._aw_num(i#>'{totais,nota}'), public._aw_num(i->'valorTotal')),
            'status', public._aw_txt(i->'status'),
            'placa', coalesce(public._aw_txt(i->'placa'), public._aw_txt(i#>'{transporte,placa}')));
    when 'pedidos' then
        return jsonb_build_object(
            'numero', public._aw_txt(i->'numero'),
            'parceiro_id', coalesce(public._aw_txt(i->'CODPARC'), public._aw_txt(i->'parceiroId')),
            'fornecedor_nome', coalesce(public._aw_txt(i#>'{fornecedor,nome}'), public._aw_txt(i->'fornecedor')),
            'status', public._aw_txt(i->'status'),
            'emissao', public.aw_ts(public._aw_txt(i->'emissao')),
            'previsao', public.aw_ts(public._aw_txt(i->'previsao')));
    when 'requisicoes' then
        return jsonb_build_object(
            'numero', public._aw_txt(i->'numero'),
            'status', public._aw_txt(i->'status'),
            'centro_custo', public._aw_txt(i->'centroCusto'),
            'solicitante', public._aw_txt(i->'solicitante'),
            'setor', public._aw_txt(i->'setor'),
            'data_em', public.aw_ts(public._aw_txt(i->'data')));
    when 'compras' then
        return jsonb_build_object(
            'numero', public._aw_txt(i->'numero'),
            'status', public._aw_txt(i->'status'),
            'valor_total', coalesce(public._aw_num(i->'total'), public._aw_num(i->'valorTotal')),
            'centro_custo', public._aw_txt(i->'centroCusto'),
            'nivel_aprovacao', (select count(*)::integer
                                  from jsonb_array_elements(case when jsonb_typeof(i->'niveis') = 'array' then i->'niveis' else '[]'::jsonb end) n
                                 where coalesce(n->>'decisao', '') <> ''),
            'solicitante', public._aw_txt(i->'solicitante'),
            'data_em', public.aw_ts(public._aw_txt(i->'data')));
    when 'chamados' then
        return jsonb_build_object(
            'numero', public._aw_txt(i->'numero'),
            'status', public._aw_txt(i->'status'),
            'prioridade', public._aw_txt(i->'prioridade'),
            'equipamento_id', public._aw_txt(i->'equipamentoId'),
            'aberto_em', public.aw_ts(public._aw_txt(i->'abertoEm')),
            'prazo_em', public.aw_ts(public._aw_txt(i->'abertoEm'))
                        + make_interval(secs => coalesce(public._aw_num(i->'slaHoras'), 0) * 3600),
            'concluido_em', public.aw_ts(public._aw_txt(i->'concluidoEm')),
            'area', public._aw_txt(i->'area'),
            'responsavel', public._aw_txt(i->'responsavel'));
    when 'rnc' then
        return jsonb_build_object(
            'numero', public._aw_txt(i->'numero'),
            'status', public._aw_txt(i->'status'),
            'fornecedor', public._aw_txt(i->'fornecedor'),
            'data_em', public.aw_ts(public._aw_txt(i->'data')));
    when 'expedicao' then
        return jsonb_build_object(
            'numero', public._aw_txt(i->'numero'),
            'status', public._aw_txt(i->'status'),
            'cliente', public._aw_txt(i->'cliente'),
            'previsao', public._aw_txt(i->'previsao'));
    when 'unidades' then
        return jsonb_build_object('nome', public._aw_txt(i->'nome'), 'cnpj', public._aw_txt(i->'cnpj'),
                                  'ativo', coalesce(public._aw_bool(i->'ativo'), true));
    when 'centrosCusto' then
        return jsonb_build_object('codigo', public._aw_txt(i->'codigo'), 'nome', public._aw_txt(i->'nome'),
                                  'ativo', coalesce(public._aw_bool(i->'ativo'), true));
    when 'estoqueLocais' then
        return jsonb_build_object('codigo', public._aw_txt(i->'codigo'), 'nome', public._aw_txt(i->'nome'),
                                  'ativo', coalesce(public._aw_bool(i->'ativo'), true));
    else
        return '{}'::jsonb;
    end case;
end;
$$;

-- Colunas próprias de um item (linha do mapa, item da nota/pedido/requisição)
create or replace function public._aw_extrair_item(p_colecao text, i jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
    case p_colecao
    when 'mapas' then
        return jsonb_build_object(
            'produto_id', coalesce(public._aw_txt(i->'CODPROD'), public._aw_txt(i->'cod')),
            'descricao', public._aw_txt(i->'desc'),
            'qtd_contada', public._aw_num(i->'qty'),
            'qtd_nf', public._aw_num(i->'qty_nf'),
            'unidade_medida', public._aw_txt(i->'un'));
    when 'nfe' then
        return jsonb_build_object(
            'produto_id', coalesce(public._aw_txt(i->'codigo'), public._aw_txt(i->'CODPROD')),
            'descricao', public._aw_txt(i->'descricao'),
            'cfop', public._aw_txt(i->'cfop'),
            'ncm', public._aw_txt(i->'ncm'),
            'qtd', public._aw_num(i->'quantidade'),
            'v_unit', public._aw_num(i->'valorUnit'),
            'v_total', public._aw_num(i->'valorTotal'),
            'unidade_medida', public._aw_txt(i->'unidade'));
    when 'pedidos' then
        return jsonb_build_object(
            'produto_id', coalesce(public._aw_txt(i->'CODPROD'), public._aw_txt(i->'codigo')),
            'descricao', public._aw_txt(i->'descricao'),
            'qtd', public._aw_num(i->'quantidade'),
            'v_unit', public._aw_num(i->'valorUnit'),
            'qtd_recebida', public._aw_num(i->'recebido'),
            'unidade_medida', public._aw_txt(i->'unidade'));
    when 'requisicoes' then
        return jsonb_build_object(
            'produto_id', coalesce(public._aw_txt(i->'produtoId'), public._aw_txt(i->'codigo'), public._aw_txt(i->'CODPROD')),
            'descricao', public._aw_txt(i->'desc'),
            'qtd', public._aw_num(i->'qtd'),
            'qtd_entregue', public._aw_num(i->'entregue'),
            'unidade_medida', public._aw_txt(i->'un'),
            'local_id', public._aw_txt(i->'localId'));
    else
        return '{}'::jsonb;
    end case;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Eventos
-- ---------------------------------------------------------------------
-- Interno (as RPCs da 011 em diante chamam; os clientes não).
-- Empresa: a do usuário; sem usuário (SQL Editor), a marcada em aw.tenant.
create or replace function public.aw_emitir(p_tipo text, p_entidade text, p_entidade_id text, p_dados jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_t  uuid := coalesce(public.current_tenant(), nullif(current_setting('aw.tenant', true), '')::uuid);
    v_id bigint;
begin
    if v_t is null then
        raise exception 'Evento sem empresa.';
    end if;
    insert into public.aw_eventos (tenant_id, tipo, entidade, entidade_id, dados)
    values (v_t, p_tipo, p_entidade, p_entidade_id, coalesce(p_dados, '{}'::jsonb))
    returning id into v_id;
    return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. Projeção: lista do app_data -> tabela (só o que mudou)
-- ---------------------------------------------------------------------
create or replace function public._aw_projetar(p_tenant uuid, p_key text, p_value jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    c          public.aw_colecoes;
    v_lista    jsonb := case when jsonb_typeof(p_value) = 'array' then p_value else '[]'::jsonb end;
    v_pk       text;
    v_set      text;
    v_tipo     text := '';
    v_eu       text;
    v_eventos  boolean;
    v_rec      jsonb;
    v_novo_st  text;
    v_n        integer := 0;
    r          record;
    ev         jsonb := '[]'::jsonb;
begin
    select * into c from public.aw_colecoes where chave = p_key;
    if not found or p_tenant is null then
        return 0;
    end if;

    v_pk := case when c.tipo_parceiro is not null then 'tenant_id, tipo, id' else 'tenant_id, id' end;
    if c.tipo_parceiro is not null then
        v_tipo := format(' and t.tipo = %L', c.tipo_parceiro);
    end if;
    select string_agg(format('%I = excluded.%I', col.column_name, col.column_name), ', ' order by col.ordinal_position)
      into v_set
      from information_schema.columns col
     where col.table_schema = 'public' and col.table_name = c.tabela
       and col.column_name not in ('tenant_id', 'id', 'tipo', 'criado_em');

    begin v_eu := public.aw_eu(); exception when others then v_eu := null; end;

    -- Sem eventos: na migração de dados e na primeira projeção da lista (tabela
    -- vazia para a empresa), para não disparar milhares de avisos de "criado".
    execute format('select exists (select 1 from public.%I t where t.tenant_id = $1%s)', c.tabela, v_tipo)
       into v_eventos using p_tenant;
    v_eventos := v_eventos and coalesce(current_setting('aw.sem_eventos', true), '') <> '1';

    -- 1. Registros novos ou alterados (o último da lista vale, se o id repetir)
    for r in execute format($q$
        select s.* from (
            select distinct on (e.value->>'id')
                   e.value as item, e.value->>'id' as rid, md5(e.value::text) as h,
                   t.hash as hash_antigo, to_jsonb(t)->>'status' as status_antigo,
                   (t.id is not null) as existia, t.excluido_em
              from jsonb_array_elements($1) with ordinality e(value, ord)
              left join public.%I t on t.tenant_id = $2 and t.id = e.value->>'id'%s
             where jsonb_typeof(e.value) = 'object' and coalesce(e.value->>'id', '') <> ''
             order by e.value->>'id', e.ord desc
        ) s
        where s.hash_antigo is distinct from s.h or s.excluido_em is not null $q$, c.tabela, v_tipo)
        using v_lista, p_tenant
    loop
        v_rec := public._aw_extrair(c.nome, r.item) || jsonb_build_object(
            'tenant_id', p_tenant, 'id', r.rid,
            'unidade_id', coalesce(public._aw_txt(r.item->'unidadeId'), public._aw_txt(r.item->'unidade_id')),
            'versao', coalesce(public._aw_int(r.item->'_v'), 1),
            'dados', public._aw_sem_base64(r.item), 'hash', r.h,
            'criado_em', now(), 'atualizado_em', now(), 'atualizado_por', v_eu, 'excluido_em', null);
        if c.tipo_parceiro is not null then
            v_rec := v_rec || jsonb_build_object('tipo', c.tipo_parceiro);
        end if;
        execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1) on conflict (%s) do update set %s',
                       c.tabela, c.tabela, v_pk, v_set)
          using v_rec;

        if c.itens_tabela is not null then
            execute format('delete from public.%I where tenant_id = $1 and pai_id = $2', c.itens_tabela) using p_tenant, r.rid;
            execute format($q$
                insert into public.%I
                select (jsonb_populate_record(null::public.%I,
                        public._aw_extrair_item($3, x.value) || jsonb_build_object(
                            'tenant_id', $1, 'pai_id', $2, 'seq', x.ord, 'id', public._aw_txt(x.value->'id'),
                            'dados', public._aw_sem_base64(x.value)))).*
                  from jsonb_array_elements($4) with ordinality x(value, ord)
                 where jsonb_typeof(x.value) = 'object' $q$, c.itens_tabela, c.itens_tabela)
              using p_tenant, r.rid, c.nome,
                    case when jsonb_typeof(r.item->c.itens_campo) = 'array' then r.item->c.itens_campo else '[]'::jsonb end;
        end if;

        v_novo_st := v_rec->>'status';
        if not v_eventos then
            null;
        elsif not r.existia or r.excluido_em is not null then
            ev := ev || jsonb_build_array(jsonb_build_object('tipo', c.nome || '.criado', 'id', r.rid, 'dados', '{}'::jsonb));
        elsif v_novo_st is distinct from r.status_antigo then
            ev := ev || jsonb_build_array(jsonb_build_object('tipo', c.nome || '.status', 'id', r.rid,
                                                             'dados', jsonb_build_object('de', r.status_antigo, 'para', v_novo_st)));
        end if;
        v_n := v_n + 1;
    end loop;

    -- 2. Registros que saíram da lista: exclusão lógica
    for r in execute format($q$
        update public.%I t set excluido_em = now(), atualizado_em = now(), atualizado_por = $3
         where t.tenant_id = $1 and t.excluido_em is null%s
           and not exists (select 1 from jsonb_array_elements($2) e where e.value->>'id' = t.id)
        returning t.id $q$, c.tabela, v_tipo)
        using p_tenant, v_lista, v_eu
    loop
        v_n := v_n + 1;
        continue when not v_eventos;
        ev := ev || jsonb_build_array(jsonb_build_object('tipo', c.nome || '.excluido', 'id', r.id, 'dados', '{}'::jsonb));
    end loop;

    -- 3. Eventos, depois de projetar pais e itens
    if v_eventos and jsonb_array_length(ev) > 0 then
        insert into public.aw_eventos (tenant_id, tipo, entidade, entidade_id, dados)
        select p_tenant, x->>'tipo', c.nome, x->>'id', x->'dados'
          from jsonb_array_elements(ev) x;
    end if;

    return v_n;
end;
$$;

-- Gatilho: nunca impede a gravação da lista
create or replace function public.app_data_projetar_fn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'UPDATE' and new.value is not distinct from old.value then
        return null;
    end if;
    if not exists (select 1 from public.aw_colecoes where chave = new.key) then
        return null;
    end if;
    begin
        if coalesce((select t.modelo_dados from public.tenants t where t.id = new.tenant_id), 'espelho') = 'legado' then
            return null;
        end if;
        perform public._aw_projetar(new.tenant_id, new.key, new.value);
    exception when others then
        begin
            insert into public.aw_projecao_erros (tenant_id, chave, erro)
            values (new.tenant_id, new.key, left(sqlstate || ' ' || sqlerrm, 2000));
        exception when others then
            null;
        end;
    end;
    return null;
end;
$$;

drop trigger if exists app_data_projetar on public.app_data;
create trigger app_data_projetar
    after insert or update of value on public.app_data
    for each row execute function public.app_data_projetar_fn();

-- ---------------------------------------------------------------------
-- 10. Funções para o site
-- ---------------------------------------------------------------------
create or replace function public.aw_dados_versao()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    select jsonb_build_object(
        'versao', 9,
        'modo', coalesce((select t.modelo_dados from public.tenants t where t.id = public.current_tenant()), 'espelho'));
$$;

create or replace function public.aw_colecao_chave(p_colecao text)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
    select c.chave from public.aw_colecoes c where c.nome = p_colecao;
$$;

-- Grava UM registro dentro da lista (troca pelo id ou acrescenta).
-- "security invoker": as regras de acesso do app_data (RLS e gatilhos da
-- 003, 004 e 007) continuam valendo como numa gravação da lista inteira.
create or replace function public.app_data_item_salvar(p_key text, p_item jsonb, p_versao_esperada integer default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_t      uuid := public.current_tenant();
    v_lista  jsonb;
    v_id     text;
    v_idx    integer;
    v_atual  jsonb;
    v_vatual integer;
    v_novo   jsonb;
    v_at     timestamptz;
    v_antes  timestamptz;
begin
    if p_key is null or p_key = '' then
        raise exception 'Chave vazia.';
    end if;
    if p_item is null or jsonb_typeof(p_item) <> 'object' then
        raise exception 'Registro inválido.';
    end if;
    if v_t is null then
        raise exception 'Usuário sem empresa: entre novamente.';
    end if;
    if not public.tenant_liberado() then
        raise exception 'Empresa em modo somente leitura: as alterações não foram gravadas.'
            using hint = 'somente_leitura';
    end if;

    select a.value, a.updated_at into v_lista, v_antes from public.app_data a where a.tenant_id = v_t and a.key = p_key for update;
    if not found then
        insert into public.app_data (tenant_id, key, value) values (v_t, p_key, '[]'::jsonb)
        on conflict (tenant_id, key) do nothing;
        select a.value, a.updated_at into v_lista, v_antes from public.app_data a where a.tenant_id = v_t and a.key = p_key for update;
    end if;
    v_lista := case when jsonb_typeof(v_lista) = 'array' then v_lista else '[]'::jsonb end;

    v_id := nullif(public._aw_txt(p_item->'id'), '');
    if v_id is null then
        v_id := upper(regexp_replace(p_key, '^aw_', '')) || '_' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint
                || '_' || substr(md5(random()::text), 1, 5);
    end if;

    select (x.o - 1)::integer, x.e into v_idx, v_atual
      from jsonb_array_elements(v_lista) with ordinality x(e, o)
     where x.e->>'id' = v_id
     order by x.o desc limit 1;

    v_vatual := case when v_idx is null then 0 else coalesce(public._aw_int(v_atual->'_v'), 1) end;
    if p_versao_esperada is not null and v_vatual <> p_versao_esperada then
        raise exception using errcode = 'P0409', message = 'conflito_versao',
            detail = jsonb_build_object('versao', v_vatual, 'item', v_atual)::text;
    end if;

    v_novo := public._aw_repor_base64(p_item, v_atual) || jsonb_build_object('id', v_id, '_v', v_vatual + 1);
    if v_idx is null then
        v_lista := v_lista || jsonb_build_array(v_novo);
    else
        v_lista := jsonb_set(v_lista, array[v_idx::text], v_novo);
    end if;

    update public.app_data a set value = v_lista
     where a.tenant_id = v_t and a.key = p_key
    returning a.updated_at into v_at;

    return jsonb_build_object('item', v_novo, 'versao', v_vatual + 1, 'updated_at', v_at, 'anterior', v_antes);
end;
$$;

create or replace function public.app_data_item_excluir(p_key text, p_id text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_t     uuid := public.current_tenant();
    v_lista jsonb;
    v_nova  jsonb;
    v_at    timestamptz;
    v_antes timestamptz;
begin
    if p_key is null or p_key = '' or coalesce(p_id, '') = '' then
        raise exception 'Chave ou registro vazio.';
    end if;
    if v_t is null then
        raise exception 'Usuário sem empresa: entre novamente.';
    end if;
    if not public.tenant_liberado() then
        raise exception 'Empresa em modo somente leitura: as alterações não foram gravadas.'
            using hint = 'somente_leitura';
    end if;

    select a.value, a.updated_at into v_lista, v_at from public.app_data a
     where a.tenant_id = v_t and a.key = p_key for update;
    if not found or jsonb_typeof(v_lista) <> 'array' then
        return jsonb_build_object('updated_at', v_at, 'anterior', v_at);
    end if;
    select coalesce(jsonb_agg(x.e order by x.o), '[]'::jsonb) into v_nova
      from jsonb_array_elements(v_lista) with ordinality x(e, o)
     where x.e->>'id' is distinct from p_id;
    if v_nova = v_lista then
        return jsonb_build_object('updated_at', v_at, 'anterior', v_at);
    end if;
    v_antes := v_at;
    update public.app_data a set value = v_nova
     where a.tenant_id = v_t and a.key = p_key
    returning a.updated_at into v_at;
    return jsonb_build_object('updated_at', v_at, 'anterior', v_antes);
end;
$$;

-- Interno (RPCs da 011): mescla um pedaço no registro e devolve o registro novo
create or replace function public._aw_item_patch(p_tenant uuid, p_key text, p_id text, p_patch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_lista jsonb;
    v_idx   integer;
    v_atual jsonb;
    v_novo  jsonb;
begin
    select a.value into v_lista from public.app_data a
     where a.tenant_id = p_tenant and a.key = p_key for update;
    if not found or jsonb_typeof(v_lista) <> 'array' then
        raise exception 'Registro não encontrado.' using errcode = 'P0002';
    end if;
    select (x.o - 1)::integer, x.e into v_idx, v_atual
      from jsonb_array_elements(v_lista) with ordinality x(e, o)
     where x.e->>'id' = p_id
     order by x.o desc limit 1;
    if v_idx is null then
        raise exception 'Registro não encontrado.' using errcode = 'P0002';
    end if;
    v_novo := v_atual || coalesce(p_patch, '{}'::jsonb)
              || jsonb_build_object('id', p_id, '_v', coalesce(public._aw_int(v_atual->'_v'), 1) + 1);
    update public.app_data a set value = jsonb_set(v_lista, array[v_idx::text], v_novo)
     where a.tenant_id = p_tenant and a.key = p_key;
    return v_novo;
end;
$$;

-- Preenche as tabelas com o que já existe no app_data (idempotente).
-- Só o dono do sistema (ou o SQL Editor). Nunca altera o app_data.
create or replace function public.migrar_app_data_para_tabelas(p_tenant uuid default null, p_chave text default null)
returns table (chave text, registros integer, projetados integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
    r record;
begin
    if auth.uid() is not null and not public.is_platform_admin() then
        raise exception 'Acesso negado: só o dono do sistema migra os dados.';
    end if;
    perform set_config('aw.sem_eventos', '1', true);
    for r in
        select a.tenant_id, a.key, a.value
          from public.app_data a
          join public.aw_colecoes c on c.chave = a.key
         where (p_tenant is null or a.tenant_id = p_tenant)
           and (p_chave is null or a.key = p_chave)
         order by a.tenant_id, a.key
    loop
        chave := r.key;
        registros := case when jsonb_typeof(r.value) = 'array' then jsonb_array_length(r.value) else 0 end;
        projetados := public._aw_projetar(r.tenant_id, r.key, r.value);
        return next;
    end loop;
    perform set_config('aw.sem_eventos', '', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 11. Permissões das funções
-- ---------------------------------------------------------------------
revoke all on function public._aw_txt(jsonb) from public, anon;
revoke all on function public._aw_num(jsonb) from public, anon;
revoke all on function public._aw_int(jsonb) from public, anon;
revoke all on function public._aw_bool(jsonb) from public, anon;
revoke all on function public._aw_primeiro(jsonb) from public, anon;
grant execute on function public._aw_txt(jsonb) to authenticated;
grant execute on function public._aw_num(jsonb) to authenticated;
grant execute on function public._aw_int(jsonb) to authenticated;
grant execute on function public._aw_bool(jsonb) to authenticated;
grant execute on function public._aw_primeiro(jsonb) to authenticated;

revoke all on function public._aw_sem_base64(jsonb) from public, anon, authenticated;
revoke all on function public._aw_repor_base64(jsonb, jsonb) from public, anon;
grant execute on function public._aw_repor_base64(jsonb, jsonb) to authenticated;
revoke all on function public._aw_extrair(text, jsonb) from public, anon, authenticated;
revoke all on function public._aw_extrair_item(text, jsonb) from public, anon, authenticated;
revoke all on function public.aw_emitir(text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public._aw_projetar(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.app_data_projetar_fn() from public, anon, authenticated;
revoke all on function public._aw_item_patch(uuid, text, text, jsonb) from public, anon, authenticated;

revoke all on function public.aw_dados_versao() from public, anon;
revoke all on function public.aw_colecao_chave(text) from public, anon;
revoke all on function public.app_data_item_salvar(text, jsonb, integer) from public, anon;
revoke all on function public.app_data_item_excluir(text, text) from public, anon;
revoke all on function public.migrar_app_data_para_tabelas(uuid, text) from public, anon;
grant execute on function public.aw_dados_versao() to authenticated;
grant execute on function public.aw_colecao_chave(text) to authenticated;
grant execute on function public.app_data_item_salvar(text, jsonb, integer) to authenticated;
grant execute on function public.app_data_item_excluir(text, text) to authenticated;
grant execute on function public.migrar_app_data_para_tabelas(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 12. Conferência
-- ---------------------------------------------------------------------
do $$
declare
    v_faltam text;
begin
    select string_agg(x, ', ') into v_faltam from unnest(array[
        'caminhoes', 'mapas_cegos', 'mapa_itens', 'parceiros', 'motoristas', 'veiculos', 'produtos', 'produto_parceiro',
        'notas_fiscais', 'nota_itens', 'pedidos', 'pedido_itens', 'requisicoes', 'requisicao_itens', 'compras',
        'chamados', 'rnc', 'expedicoes', 'unidades', 'centros_custo', 'estoque_locais', 'estoque_movimentos',
        'inventarios', 'inventario_itens', 'estoque_saldos', 'aw_eventos', 'aw_projecao_erros', 'aw_colecoes']) x
     where to_regclass('public.' || x) is null;
    if v_faltam is not null then
        raise exception '009 incompleta, faltam: %', v_faltam;
    end if;
    if not exists (select 1 from pg_trigger where tgname = 'app_data_projetar') then
        raise exception '009 incompleta: gatilho app_data_projetar não existe.';
    end if;
    raise notice '009 aplicada: % coleções no catálogo.', (select count(*) from public.aw_colecoes);
end;
$$;

commit;

select '009 aplicada: rode migrar_app_data_para_tabelas() para preencher as tabelas' as status;
