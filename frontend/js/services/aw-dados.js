// =========================================================================
// CONTROLADORIA AW — AW.dados: acesso aos dados de negócio (rodada 4)
//
// Um só jeito de ler e gravar registros, nos dois modos do banco:
//   legado  -> sem a migração 009 (ou demonstração, prévia, sem rede):
//              lê as listas em memória (window.patioData...) ou o app_data,
//              grava como sempre (saveToServer / app_data_save).
//   espelho -> com a 009: lê as tabelas (filtro, período e paginação no
//              servidor) e grava UM registro (app_data_item_salvar).
// A tela não precisa saber o modo: os registros têm sempre o formato do
// JSON de hoje (mais o campo _v, a versão do registro, no modo espelho).
//
// Carregável sozinho: só precisa de window.supabaseClient (e, se houver,
// window.AWTenant). Carregar ANTES de services/aw-services.js.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};
    if (AW.dados) return;

    // ---------------------------------------------------------------------
    // Catálogo (mesmo da tabela aw_colecoes da 009)
    // ---------------------------------------------------------------------
    const CATALOGO = {
        caminhoes:       { chave: 'aw_caminhoes_v2',     tabela: 'caminhoes',        global: 'patioData',           data: 'chegada',   col: 'chegada_em' },
        mapas:           { chave: 'mapas_cegos_v3',      tabela: 'mapas_cegos',      global: 'mapData',             data: 'date',      col: 'data_ref' },
        fornecedores:    { chave: 'aw_suppliers',        tabela: 'parceiros',        global: 'suppliersData',       tipo: 'fornecedor' },
        transportadoras: { chave: 'aw_carriers',         tabela: 'parceiros',        global: 'carriersData',        tipo: 'transportadora' },
        motoristas:      { chave: 'aw_drivers',          tabela: 'motoristas',       global: 'driversData' },
        veiculos:        { chave: 'aw_plates',           tabela: 'veiculos',         global: 'platesData' },
        produtos:        { chave: 'aw_products',         tabela: 'produtos',         global: 'productsData' },
        produtoParceiro: { chave: 'aw_produto_parceiro', tabela: 'produto_parceiro', global: 'produtoParceiroData' },
        nfe:             { chave: 'aw_nfe',              tabela: 'notas_fiscais',    global: 'nfeData',             data: 'emissao',   col: 'emissao' },
        pedidos:         { chave: 'aw_pedidos',          tabela: 'pedidos',          global: 'pedidosData',         data: 'emissao',   col: 'emissao' },
        requisicoes:     { chave: 'aw_requisicoes',      tabela: 'requisicoes',      global: 'requisicoesData',     data: 'data',      col: 'data_em' },
        compras:         { chave: 'aw_compras',          tabela: 'compras',          global: 'comprasData',         data: 'data',      col: 'data_em' },
        chamados:        { chave: 'aw_chamados',         tabela: 'chamados',         global: 'chamadosData',        data: 'abertoEm',  col: 'aberto_em' },
        rnc:             { chave: 'aw_rnc',              tabela: 'rnc',              global: 'rncData',             data: 'data',      col: 'data_em' },
        expedicao:       { chave: 'aw_expedicao',        tabela: 'expedicoes',       global: 'expedicaoData',       data: 'previsao',  col: 'previsao' },
        unidades:        { chave: 'aw_unidades',         tabela: 'unidades',         global: 'unidadesData' },
        centrosCusto:    { chave: 'aw_centros_custo',    tabela: 'centros_custo',    global: 'centrosCustoData' },
        estoqueLocais:   { chave: 'aw_estoque_locais',   tabela: 'estoque_locais',   global: 'estoqueLocaisData' }
    };
    // Colunas de busca por texto em cada tabela
    const BUSCA = {
        caminhoes: ['placa', 'motorista', 'fornecedor'], mapas_cegos: ['placa', 'fornecedor', 'nf_numero', 'numero'],
        parceiros: ['nome', 'apelido', 'cnpj'], motoristas: ['nome', 'documento'], veiculos: ['placa'],
        produtos: ['nome', 'codigo', 'ean'], produto_parceiro: ['codigo_parceiro', 'produto_id'],
        notas_fiscais: ['numero', 'chave', 'emitente_nome'], pedidos: ['numero', 'fornecedor_nome'],
        requisicoes: ['numero', 'solicitante', 'setor'], compras: ['numero', 'solicitante'],
        chamados: ['numero', 'responsavel', 'area'], rnc: ['numero', 'fornecedor'], expedicoes: ['numero', 'cliente'],
        unidades: ['nome'], centros_custo: ['codigo', 'nome'], estoque_locais: ['codigo', 'nome']
    };
    const colecoes = {};
    Object.keys(CATALOGO).forEach(n => { colecoes[n] = { chave: CATALOGO[n].chave, tabela: CATALOGO[n].tabela, global: CATALOGO[n].global }; });

    // ---------------------------------------------------------------------
    // Erros
    // ---------------------------------------------------------------------
    class Erro extends Error {
        constructor(codigo, mensagem, extra) {
            super(mensagem || codigo);
            this.name = 'AWDadosErro';
            this.codigo = codigo;          // 'conflito' | 'sem_permissao' | 'somente_leitura' | 'rede' | 'indisponivel'
            if (extra) Object.assign(this, extra);
        }
    }
    const semFuncao = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || e.status === 404
        || /could not find the function|function .* does not exist/i.test(String(e.message || '')));
    const semTabela = (e) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST200'
        || /relation .* does not exist|could not find the table/i.test(String(e.message || '')));
    function traduzir(e) {
        if (e instanceof Erro) return e;
        const msg = String((e && (e.message || e.details || e.hint)) || e || '');
        if (e && (e.code === 'P0409' || /conflito_versao/.test(msg))) {
            let atual = null;
            try { atual = JSON.parse(e.details || 'null'); } catch (x) { atual = null; }
            return new Erro('conflito', 'Outra pessoa alterou este registro. Abra de novo para ver a versão atual.',
                { versaoAtual: atual && atual.versao, registroAtual: atual && atual.item });
        }
        if (/somente leitura|somente_leitura/i.test(msg) || (e && e.hint === 'somente_leitura')) return new Erro('somente_leitura', 'A conta da empresa está somente para leitura.');
        if ((e && e.code === '42501') || /acesso negado|permission denied|row-level security/i.test(msg)) return new Erro('sem_permissao', msg.replace(/^Acesso negado:\s*/i, '') || 'Sem permissão.');
        if (semFuncao(e) || semTabela(e)) return new Erro('indisponivel', 'Recurso disponível depois da atualização do servidor.');
        if (!e || !e.code || /fetch|network|tempo esgotado|Failed/i.test(msg)) return new Erro('rede', 'Sem conexão com o servidor. Tente de novo.');
        return new Erro('rede', msg);
    }

    // ---------------------------------------------------------------------
    // Ambiente
    // ---------------------------------------------------------------------
    const cliente = () => window.supabaseClient || null;
    function isDemo() {
        try {
            if (window.AWDemo && window.AWDemo.active) return true;
            if (new URLSearchParams(location.search).get('demo') === '1') return true;
            return localStorage.getItem('aw_demo_mode') === '1';
        } catch (e) { return false; }
    }
    const isPrevia = () => { try { return String(location.port) === '5181'; } catch (e) { return false; } };
    const comDataSync = () => window.isDataLoadedFromServer === true && typeof window.saveToServer === 'function';
    function podeGravar() {
        const T = window.AWTenant;
        if (isDemo()) return true;
        if (!T || typeof T.podeGravar !== 'function') return true;
        try { return T.podeGravar() !== false; } catch (e) { return true; }
    }
    function comTempo(p, ms) {
        let t;
        return Promise.race([Promise.resolve(p), new Promise((_, rej) => { t = setTimeout(() => rej(new Error('tempo esgotado')), ms); })])
            .finally(() => clearTimeout(t));
    }
    const novoId = (nome) => String(nome || 'REG').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12) + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    const norm = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const copia = (o) => { try { return JSON.parse(JSON.stringify(o)); } catch (e) { return Object.assign({}, o); } };

    // ---------------------------------------------------------------------
    // Coleções: catálogo, AW.store e registradas
    // ---------------------------------------------------------------------
    function info(colecao) {
        if (!colecao) return null;
        if (colecoes[colecao]) return Object.assign({ nome: colecao }, CATALOGO[colecao] || {}, colecoes[colecao]);
        const porChave = Object.keys(colecoes).find(n => colecoes[n].chave === colecao);
        if (porChave) return info(porChave);
        try {
            const C = AW.store && AW.store.collections;
            if (C && C[colecao]) return { nome: colecao, chave: C[colecao].key, global: C[colecao].global, tabela: null };
            const n = C && Object.keys(C).find(k => C[k] && C[k].key === colecao);
            if (n) return { nome: n, chave: C[n].key, global: C[n].global, tabela: null };
        } catch (e) { /* sem AW.store */ }
        if (/^(aw_|mapas_cegos|mapa_cego_)/.test(colecao)) return { nome: colecao, chave: colecao, global: null, tabela: null };
        return null;
    }
    function exigir(colecao) {
        const c = info(colecao);
        if (!c) throw new Erro('indisponivel', 'Coleção desconhecida: ' + colecao);
        return c;
    }
    function registrarColecao(nome, opts) {
        const o = opts || {};
        if (!nome || !o.chave) throw new Error('registrarColecao: nome e chave são obrigatórios');
        colecoes[nome] = { chave: o.chave, global: o.global || null, tabela: o.tabela || null };
        return colecoes[nome];
    }

    // ---------------------------------------------------------------------
    // Detecção do modo (uma vez por sessão; erro -> legado, sem aviso)
    // ---------------------------------------------------------------------
    let resolverPronto;
    const estado = { modo: 'legado', versao: null, detectado: false, tentativas: 0 };
    const pronto = new Promise(r => { resolverPronto = r; });
    function definir(modo, versao) {
        const mudou = estado.modo !== modo || estado.versao !== versao || !estado.detectado;
        estado.modo = modo; estado.versao = versao; estado.detectado = true;
        resolverPronto();
        if (mudou) { try { document.dispatchEvent(new CustomEvent('aw:dados-modo', { detail: { modo, versao } })); } catch (e) { /* sem DOM */ } }
    }
    async function detectar() {
        const c = cliente();
        if (isDemo() || isPrevia() || !c || typeof c.rpc !== 'function') { definir('legado', null); return; }
        try {
            const r = await comTempo(c.rpc('aw_dados_versao'), 4000);
            if (r && r.error) {
                definir('legado', null);
                // função existe mas a sessão ainda não chegou (ou rede): tenta de novo mais tarde
                if (!semFuncao(r.error) && estado.tentativas++ < 3) setTimeout(detectar, 15000);
                return;
            }
            const d = (r && r.data) || {};
            const modo = d.modo === 'espelho' || d.modo === 'tabelas' ? 'espelho' : 'legado';
            definir(isDemo() ? 'legado' : modo, Number(d.versao) || 9);
        } catch (e) {
            definir('legado', null);
            if (estado.tentativas++ < 3) setTimeout(detectar, 15000);
        }
    }
    // Espera o fim do carregamento do script atual (o erp-demo e o config podem vir logo depois)
    setTimeout(detectar, 0);
    const espelho = () => estado.modo === 'espelho' && !isDemo();

    // ---------------------------------------------------------------------
    // Listas em memória e cache do app_data (páginas sem data-sync)
    // ---------------------------------------------------------------------
    const cache = {};   // chave -> { lista, updated_at }
    function memoria(c) {
        if (c.global && Array.isArray(window[c.global])) return window[c.global];
        return null;
    }
    async function lerAppData(c) {
        const cl = cliente();
        if (!cl || typeof cl.from !== 'function') {
            if (!cache[c.chave]) {
                let l = [];
                try { l = JSON.parse(localStorage.getItem(c.chave) || '[]'); } catch (e) { l = []; }
                cache[c.chave] = { lista: Array.isArray(l) ? l : [], updated_at: null };
            }
            return cache[c.chave];
        }
        const r = await comTempo(cl.from('app_data').select('key,value,updated_at').eq('key', c.chave).maybeSingle(), 15000);
        if (r && r.error) throw traduzir(r.error);
        const v = r && r.data;
        cache[c.chave] = { lista: v && Array.isArray(v.value) ? v.value : [], updated_at: (v && v.updated_at) || null };
        return cache[c.chave];
    }
    async function listaLegado(c) {
        const m = memoria(c);
        if (m && (comDataSync() || isDemo() || !cliente())) return { lista: m, fonte: 'memoria' };
        if (!comDataSync() && !isDemo()) {
            try { return { lista: (await lerAppData(c)).lista, fonte: 'app_data' }; }
            catch (e) { if (m) return { lista: m, fonte: 'memoria' }; throw e; }
        }
        return { lista: m || [], fonte: 'memoria' };
    }

    // Status do registro como a tabela guarda (mapas: derivado)
    function statusDe(c, r) {
        if (c.nome === 'mapas') return r.launched === true ? 'lancado' : (r.signatures && r.signatures.conf ? 'conferido' : 'aberto');
        return r.status;
    }
    function dataDe(c, r) {
        const f = c.data;
        return String((f && r[f]) || r.atualizadoEm || r.updatedAt || r.criadoEm || r.data || r.date || '');
    }
    function textoBusca(r) {
        let s = '';
        Object.keys(r || {}).forEach(k => {
            const v = r[k];
            if (v == null) return;
            if (typeof v === 'string') { if (v.length < 300) s += ' ' + v; }
            else if (typeof v === 'number') s += ' ' + v;
            else if (typeof v === 'object' && !Array.isArray(v)) Object.keys(v).forEach(k2 => { if (typeof v[k2] === 'string' && v[k2].length < 300) s += ' ' + v[k2]; });
        });
        return norm(s);
    }
    function fimDoDia(ate) { return ate && /^\d{4}-\d{2}-\d{2}$/.test(ate) ? ate + 'T23:59:59.999' : ate; }

    function filtrarMemoria(c, lista, f) {
        const o = f || {};
        let r = lista.filter(x => x && typeof x === 'object');
        if (c.tipo === undefined && o.incluirExcluidos !== true) r = r.filter(x => !x.__deleted);
        if (o.status != null && o.status !== '') {
            const st = Array.isArray(o.status) ? o.status : [o.status];
            r = r.filter(x => st.includes(statusDe(c, x)));
        }
        if (o.desde) r = r.filter(x => dataDe(c, x) >= String(o.desde));
        if (o.ate) { const a = fimDoDia(String(o.ate)); r = r.filter(x => dataDe(c, x) <= a); }
        if (o.unidade) r = r.filter(x => (x.unidadeId || x.unidade_id) === o.unidade);
        if (o.busca) { const q = norm(o.busca).trim(); if (q) r = r.filter(x => textoBusca(x).includes(q)); }
        const ordem = String(o.ordem || '-atualizado_em');
        const desc = ordem.startsWith('-');
        const campo = ordem.replace(/^-/, '');
        const valor = (x) => {
            if (campo === 'atualizado_em') return dataDe({}, x) || dataDe(c, x);
            if (campo === 'criado_em') return String(x.criadoEm || x.data || x.date || '');
            const cam = campo.replace(/_([a-z])/g, (m, l) => l.toUpperCase());
            const v = x[campo] != null ? x[campo] : x[cam];
            return v == null ? '' : v;
        };
        r = r.slice().sort((a, b) => {
            const va = valor(a), vb = valor(b);
            const cmp = (typeof va === 'number' && typeof vb === 'number') ? va - vb : String(va).localeCompare(String(vb), 'pt-BR', { numeric: true });
            return desc ? -cmp : cmp;
        });
        return r;
    }
    function paginar(r, pagina, tamanho) {
        const p = Math.max(1, Number(pagina) || 1), t = Math.max(1, Math.min(1000, Number(tamanho) || 50));
        return { linhas: r.slice((p - 1) * t, p * t), total: r.length, pagina: p, tamanho: t };
    }
    const doBanco = (row) => Object.assign({}, row.dados || {}, { _v: row.versao });

    // ---------------------------------------------------------------------
    // Leitura
    // ---------------------------------------------------------------------
    function consulta(c, f, colunas, opcoes) {
        const o = f || {};
        let q = cliente().from(c.tabela).select(colunas, opcoes);
        if (c.tipo) q = q.eq('tipo', c.tipo);
        if (o.incluirExcluidos !== true) q = q.is('excluido_em', null);
        if (o.status != null && o.status !== '') q = Array.isArray(o.status) ? q.in('status', o.status) : q.eq('status', o.status);
        const col = c.col || 'atualizado_em';
        if (o.desde) q = q.gte(col, String(o.desde));
        if (o.ate) q = q.lte(col, /_em$|emissao/.test(col) ? fimDoDia(String(o.ate)) : String(o.ate));
        if (o.unidade) q = q.eq('unidade_id', o.unidade);
        if (o.busca) {
            const termo = String(o.busca).replace(/[,()%*\\:"']/g, ' ').trim();
            const cols = BUSCA[c.tabela] || [];
            if (termo && cols.length) q = q.or(cols.map(k => `${k}.ilike.%${termo}%`).join(','));
        }
        return q;
    }
    async function listar(colecao, filtros) {
        const c = exigir(colecao);
        const f = Object.assign({ pagina: 1, tamanho: 50, ordem: '-atualizado_em', incluirExcluidos: false }, filtros || {});
        await pronto;
        if (espelho() && c.tabela && cliente()) {
            const ordem = String(f.ordem || '-atualizado_em');
            const campo = /^-?[a-z_]+$/.test(ordem) ? ordem.replace(/^-/, '') : 'atualizado_em';
            const p = Math.max(1, Number(f.pagina) || 1), t = Math.max(1, Math.min(1000, Number(f.tamanho) || 50));
            try {
                const r = await comTempo(consulta(c, f, 'id,versao,dados,atualizado_em', { count: 'exact' })
                    .order(campo, { ascending: !ordem.startsWith('-') }).range((p - 1) * t, p * t - 1), 20000);
                if (r.error) throw r.error;
                return { linhas: (r.data || []).map(doBanco), total: typeof r.count === 'number' ? r.count : null, pagina: p, tamanho: t, fonte: 'tabela' };
            } catch (e) {
                if (!semTabela(e) && !semFuncao(e)) throw traduzir(e);
                // tabela sumiu (009 desfeita): volta ao caminho antigo
            }
        }
        const { lista, fonte } = await listaLegado(c);
        return Object.assign(paginar(filtrarMemoria(c, lista, f), f.pagina, f.tamanho), { fonte });
    }
    async function obter(colecao, id) {
        const c = exigir(colecao);
        if (id == null || id === '') return null;
        await pronto;
        if (espelho() && c.tabela && cliente()) {
            try {
                let q = cliente().from(c.tabela).select('id,versao,dados').eq('id', String(id));
                if (c.tipo) q = q.eq('tipo', c.tipo);
                const r = await comTempo(q.is('excluido_em', null).maybeSingle(), 15000);
                if (r.error) throw r.error;
                if (r.data) return doBanco(r.data);
                return null;
            } catch (e) {
                if (!semTabela(e) && !semFuncao(e)) throw traduzir(e);
            }
        }
        const { lista } = await listaLegado(c);
        const x = lista.find(r => r && String(r.id) === String(id));
        return x ? copia(x) : null;
    }
    async function contar(colecao, filtros) {
        const c = exigir(colecao);
        await pronto;
        if (espelho() && c.tabela && cliente()) {
            try {
                const r = await comTempo(consulta(c, filtros, 'id', { count: 'exact', head: true }), 15000);
                if (r.error) throw r.error;
                return r.count || 0;
            } catch (e) {
                if (!semTabela(e) && !semFuncao(e)) throw traduzir(e);
            }
        }
        const { lista } = await listaLegado(c);
        return filtrarMemoria(c, lista, filtros).length;
    }

    // ---------------------------------------------------------------------
    // Gravação
    // ---------------------------------------------------------------------
    const assinantes = {};   // colecao (ou '*') -> Set(fn)
    function avisar(tipo, c, registro) {
        const ev = { tipo, colecao: c.nome, registro };
        [assinantes[c.nome], assinantes['*']].forEach(s => s && s.forEach(fn => { try { fn(ev); } catch (e) { console.error('[AW.dados]', e); } }));
        try {
            if (AW.store && typeof AW.store.emitir === 'function' && AW.store.collections && AW.store.collections[c.nome]) AW.store.emitir(c.nome);
        } catch (e) { /* sem AW.store */ }
    }
    function assinar(colecao, fn) {
        const k = colecao || '*';
        (assinantes[k] = assinantes[k] || new Set()).add(fn);
        return () => assinantes[k] && assinantes[k].delete(fn);
    }
    function trocarNaLista(lista, reg) {
        const i = lista.findIndex(x => x && String(x.id) === String(reg.id));
        if (i > -1) { if (lista[i] && typeof lista[i] === 'object') { Object.keys(lista[i]).forEach(k => { if (!(k in reg)) delete lista[i][k]; }); Object.assign(lista[i], reg); } else lista[i] = reg; return lista[i]; }
        lista.push(reg);
        return reg;
    }
    function guardarLocal(c, lista) {
        try { localStorage.setItem(c.chave, JSON.stringify(lista)); } catch (e) { /* sem espaço */ }
    }
    // Depois de gravar um registro no servidor: a lista em memória e o
    // erp-futuro passam a conhecer a versão nova (sem conflito falso depois).
    function aposServidor(c, info0, lista) {
        let json = null;
        try { json = JSON.stringify(lista); } catch (e) { json = null; }
        try { if (json && window.lastSyncedData) window.lastSyncedData[c.chave] = json; } catch (e) { /* ignora */ }
        if (cache[c.chave]) cache[c.chave] = { lista, updated_at: info0.updated_at || cache[c.chave].updated_at };
        try {
            if (AW.futuro && typeof AW.futuro.registrarVersao === 'function') {
                AW.futuro.registrarVersao(c.chave, { updated_at: info0.updated_at, anterior: info0.anterior, json });
            }
        } catch (e) { /* sem erp-futuro */ }
    }
    // Uma gravação por vez em cada lista (a ordem é a do clique)
    const filas = {};
    function emFila(chave, fn) {
        const ant = filas[chave] || Promise.resolve();
        const p = ant.catch(() => null).then(fn);
        filas[chave] = p.catch(() => null);
        return p;
    }

    async function salvarLegado(c, reg) {
        const m = memoria(c);
        if (comDataSync() || isDemo() || !cliente()) {
            const lista = m || (c.global ? (window[c.global] = []) : (cache[c.chave] = cache[c.chave] || { lista: [] }).lista);
            const final = trocarNaLista(lista, reg);
            guardarLocal(c, lista);
            if (typeof window.saveToServer === 'function' && (comDataSync() || isDemo())) window.saveToServer(c.chave, lista);
            return final;
        }
        // Página sem data-sync: lê e grava a lista com versão (003); em conflito, relê e junta uma vez
        const cl = cliente();
        for (let tentativa = 0; tentativa < 2; tentativa++) {
            const atual = await lerAppData(c);
            const lista = copia(atual.lista);
            trocarNaLista(lista, reg);
            const r = await comTempo(cl.rpc('app_data_save', { p_key: c.chave, p_value: lista, p_expected: atual.updated_at || null }), 15000);
            if (r && r.error) {
                if (semFuncao(r.error)) {
                    const u = await comTempo(cl.from('app_data').upsert({ key: c.chave, value: lista }), 15000);
                    if (u && u.error) throw traduzir(u.error);
                    cache[c.chave] = { lista, updated_at: null };
                    if (m) trocarNaLista(m, reg);
                    return reg;
                }
                throw traduzir(r.error);
            }
            const r0 = Array.isArray(r.data) ? r.data[0] : r.data;
            if (r0 && r0.ok === false) continue;    // outra pessoa gravou no meio: relê e junta
            cache[c.chave] = { lista, updated_at: (r0 && r0.updated_at) || null };
            if (m) trocarNaLista(m, reg);
            return reg;
        }
        throw new Erro('conflito', 'A lista mudou enquanto gravava. Tente de novo.');
    }

    async function salvar(colecao, registro, opcoes) {
        const c = exigir(colecao);
        if (!registro || typeof registro !== 'object') throw new Erro('indisponivel', 'Registro inválido.');
        if (!podeGravar()) {
            try { if (window.AWTenant && window.AWTenant.avisarSomenteLeitura) window.AWTenant.avisarSomenteLeitura(); } catch (e) { /* sem aviso */ }
            throw new Erro('somente_leitura', 'A conta da empresa está somente para leitura.');
        }
        const versaoEsperada = opcoes && opcoes.versaoEsperada != null ? Number(opcoes.versaoEsperada) : null;
        const reg = Object.assign({}, registro);
        if (!reg.id) reg.id = novoId(c.nome);
        if (!reg.atualizadoEm || !(opcoes && opcoes.manterData)) reg.atualizadoEm = new Date().toISOString();
        await pronto;
        return emFila(c.chave, async () => {
            if (espelho() && cliente()) {
                let r;
                try {
                    r = await comTempo(cliente().rpc('app_data_item_salvar', { p_key: c.chave, p_item: reg, p_versao_esperada: versaoEsperada }), 20000);
                } catch (e) { throw traduzir(e); }
                if (r && r.error && !semFuncao(r.error)) throw traduzir(r.error);
                if (r && !r.error && r.data) {
                    const d = r.data;
                    const item = d.item || reg;
                    let final = item;
                    const m = memoria(c);
                    if (m) { final = trocarNaLista(m, item); guardarLocal(c, m); aposServidor(c, d, m); }
                    else if (cache[c.chave]) { trocarNaLista(cache[c.chave].lista, item); aposServidor(c, d, cache[c.chave].lista); }
                    avisar('salvo', c, final);
                    return { ok: true, registro: final, versao: d.versao };
                }
                // a função sumiu (009 desfeita): volta ao legado
                definir('legado', null);
            }
            const final = await salvarLegado(c, reg);
            avisar('salvo', c, final);
            return { ok: true, registro: final, versao: final && final._v != null ? final._v : null };
        });
    }

    async function excluir(colecao, id) {
        const c = exigir(colecao);
        if (id == null || id === '') throw new Erro('indisponivel', 'Registro sem id.');
        if (!podeGravar()) throw new Erro('somente_leitura', 'A conta da empresa está somente para leitura.');
        await pronto;
        return emFila(c.chave, async () => {
            const tirar = (lista) => lista.filter(x => !(x && String(x.id) === String(id)));
            if (espelho() && cliente()) {
                let r;
                try { r = await comTempo(cliente().rpc('app_data_item_excluir', { p_key: c.chave, p_id: String(id) }), 20000); }
                catch (e) { throw traduzir(e); }
                if (r && r.error && !semFuncao(r.error)) throw traduzir(r.error);
                if (r && !r.error) {
                    const m = memoria(c);
                    if (m) { window[c.global] = tirar(m); guardarLocal(c, window[c.global]); aposServidor(c, r.data || {}, window[c.global]); }
                    else if (cache[c.chave]) { cache[c.chave].lista = tirar(cache[c.chave].lista); aposServidor(c, r.data || {}, cache[c.chave].lista); }
                    avisar('excluido', c, { id });
                    return { ok: true };
                }
                definir('legado', null);
            }
            const m = memoria(c);
            if (comDataSync() || isDemo() || !cliente()) {
                const nova = tirar(m || []);
                if (c.global) window[c.global] = nova;
                guardarLocal(c, nova);
                if (typeof window.saveToServer === 'function' && (comDataSync() || isDemo())) window.saveToServer(c.chave, nova);
            } else {
                const cl = cliente();
                let ok = false;
                for (let t = 0; t < 2 && !ok; t++) {
                    const atual = await lerAppData(c);
                    const nova = tirar(atual.lista);
                    const r = await comTempo(cl.rpc('app_data_save', { p_key: c.chave, p_value: nova, p_expected: atual.updated_at || null }), 15000);
                    if (r && r.error) {
                        if (!semFuncao(r.error)) throw traduzir(r.error);
                        const u = await comTempo(cl.from('app_data').upsert({ key: c.chave, value: nova }), 15000);
                        if (u && u.error) throw traduzir(u.error);
                        ok = true; cache[c.chave] = { lista: nova, updated_at: null };
                    } else {
                        const r0 = Array.isArray(r.data) ? r.data[0] : r.data;
                        if (r0 && r0.ok === false) continue;
                        ok = true; cache[c.chave] = { lista: nova, updated_at: (r0 && r0.updated_at) || null };
                    }
                }
                if (!ok) throw new Erro('conflito', 'A lista mudou enquanto excluía. Tente de novo.');
                if (m && c.global) window[c.global] = tirar(m);
            }
            avisar('excluido', c, { id });
            return { ok: true };
        });
    }

    // ---------------------------------------------------------------------
    // Estoque (tabelas da 009; movimentos gravados pela 011)
    // ---------------------------------------------------------------------
    function disponivel(recurso) {
        if (!espelho() || !cliente()) return false;
        return ['tabelas', 'estoque', 'inventario'].includes(recurso);
    }
    async function saldoEstoque(f) {
        await pronto;
        if (!disponivel('estoque')) return [];
        const o = f || {};
        try {
            let q = cliente().from('estoque_saldos').select('produto_id,local_id,saldo');
            if (o.produtoId) q = q.eq('produto_id', String(o.produtoId));
            if (o.localId) q = q.eq('local_id', String(o.localId));
            const r = await comTempo(q.limit(5000), 20000);
            if (r.error) throw r.error;
            return (r.data || []).map(x => ({ produto_id: x.produto_id, local_id: x.local_id, saldo: Number(x.saldo) || 0 }));
        } catch (e) {
            if (semTabela(e)) return [];
            throw traduzir(e);
        }
    }
    async function movimentosEstoque(f) {
        const o = Object.assign({ pagina: 1, tamanho: 50 }, f || {});
        const p = Math.max(1, Number(o.pagina) || 1), t = Math.max(1, Math.min(1000, Number(o.tamanho) || 50));
        await pronto;
        if (!disponivel('estoque')) return { linhas: [], total: 0, pagina: p, tamanho: t, fonte: 'memoria' };
        try {
            let q = cliente().from('estoque_movimentos').select('*', { count: 'exact' });
            if (o.produtoId) q = q.eq('produto_id', String(o.produtoId));
            if (o.localId) q = q.eq('local_id', String(o.localId));
            if (o.tipo) q = q.eq('tipo', o.tipo);
            if (o.origem) q = q.eq('origem', o.origem);
            if (o.desde) q = q.gte('quando', String(o.desde));
            if (o.ate) q = q.lte('quando', fimDoDia(String(o.ate)));
            const r = await comTempo(q.order('quando', { ascending: false }).range((p - 1) * t, p * t - 1), 20000);
            if (r.error) throw r.error;
            return { linhas: r.data || [], total: typeof r.count === 'number' ? r.count : null, pagina: p, tamanho: t, fonte: 'tabela' };
        } catch (e) {
            if (semTabela(e)) return { linhas: [], total: 0, pagina: p, tamanho: t, fonte: 'memoria' };
            throw traduzir(e);
        }
    }

    // Sair da sessão / trocar de empresa: nada do cache fica
    try { document.addEventListener('aw:sair', () => { Object.keys(cache).forEach(k => delete cache[k]); }); } catch (e) { /* sem DOM */ }

    AW.dados = {
        pronto,
        get modo() { return estado.modo; },
        get versao() { return estado.versao; },
        colecoes,
        registrarColecao,
        disponivel,
        listar,
        obter,
        contar,
        salvar,
        excluir,
        saldoEstoque,
        movimentosEstoque,
        assinar,
        Erro,
        // uso interno (AW.store, testes)
        _info: info,
        _redetectar: () => { estado.tentativas = 0; return detectar(); }
    };
})();
