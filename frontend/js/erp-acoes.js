// =========================================================================
// CONTROLADORIA AW — AÇÕES DE NEGÓCIO NO SERVIDOR (AW.acao, v1.0)
//
// Regras que precisam valer para todos os computadores ao mesmo tempo
// (numeração, alçada de compra, atendimento de requisição, reabertura de
// mapa, inventário) são decididas no banco pela migração 011. Sem a 011
// (ou na demonstração, ou na prévia local), cada tela continua fazendo do
// jeito antigo, pelo caminho "local" que ela registra aqui.
//
//   AW.acao.pronto                     -> Promise (detecção de aw_regras_versao)
//   AW.acao.disponivel(nome)           -> true se a função existe no banco
//   AW.acao.executar(nome, params, { op })
//        -> { ok, dados, modo: 'servidor'|'local', erro?, codigo? }
//   AW.acao.numero(colecao)            -> próximo número (banco ou maior + 1)
//   AW.acao.registrarLocal(nome, fn)   -> caminho antigo (async (params) => dados)
//   AW.acao.novaOp()                   -> id de operação (repetir = mesmo resultado)
//
// Ações: compra.aprovar, requisicao.atender, mapa.reabrir, inventario.abrir,
//        inventario.contar, inventario.aprovar.
// Carregável sozinho (só precisa de window.supabaseClient): a página de campo
// usa sem data-sync.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function (W) {
    'use strict';

    const AW = W.AW = W.AW || {};
    if (AW.acao && AW.acao.__v) return;

    const VERSAO_MINIMA = 11;
    const TEMPO_DETECCAO = 4000;

    // nome da ação -> função no banco e montagem dos parâmetros
    const RPCS = {
        'compra.aprovar': {
            rpc: 'compra_aprovar',
            args: (p, op) => ({ p_id: String(p.id || ''), p_decisao: String(p.decisao || 'aprovar'), p_obs: p.obs == null ? null : String(p.obs), p_op: op })
        },
        'requisicao.atender': {
            rpc: 'requisicao_atender',
            args: (p, op) => {
                const itens = Array.isArray(p.itens) ? p.itens : [];
                const extra = p.retiradoPor != null || p.obs != null;
                return { p_id: String(p.id || ''), p_itens: extra ? { itens, retiradoPor: p.retiradoPor || '', obs: p.obs || '' } : itens, p_op: op };
            }
        },
        'mapa.reabrir': {
            rpc: 'mapa_reabrir',
            args: (p, op) => ({ p_id: String(p.id || ''), p_motivo: String(p.motivo || ''), p_op: op })
        },
        'inventario.abrir': {
            rpc: 'inventario_abrir',
            args: (p, op) => ({ p_local_id: String(p.localId || ''), p_produtos: Array.isArray(p.produtos) && p.produtos.length ? p.produtos.map(String) : null, p_op: op })
        },
        'inventario.contar': {
            rpc: 'inventario_contar',
            args: (p, op) => ({ p_id: String(p.id || ''), p_produto_id: String(p.produtoId || ''), p_quantidade: Number(p.quantidade), p_contagem: Number(p.contagem) === 2 ? 2 : 1, p_op: op })
        },
        'inventario.aprovar': {
            rpc: 'inventario_aprovar',
            args: (p, op) => ({ p_id: String(p.id || ''), p_op: op })
        }
    };

    // coleção -> { chave em app_data, lista global } (quando o AW.dados não diz)
    const COLECOES = {
        chamados: ['aw_chamados', 'chamadosData'], requisicoes: ['aw_requisicoes', 'requisicoesData'],
        compras: ['aw_compras', 'comprasData'], expedicao: ['aw_expedicao', 'expedicaoData'],
        rnc: ['aw_rnc', 'rncData'], visitas: ['aw_visitas', 'visitasData'], laudos: ['aw_laudos', 'laudosData'],
        mapas: ['mapas_cegos_v3', 'mapData']
    };

    const locais = {};
    let estado = { modo: 'local', versao: null, motivo: 'ainda não detectado' };
    let detectando = null;

    const cliente = () => W.supabaseClient || null;
    const isDemo = () => !!(W.AWDemo && W.AWDemo.active);
    const naPrevia = () => {
        try { return W.location && /^(localhost|127\.0\.0\.1)$/.test(W.location.hostname) && String(W.location.port) === '5181'; } catch (e) { return false; }
    };
    const comTempo = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('o servidor não respondeu'), { code: 'TEMPO' })), ms))]);

    // erro de "função não existe" (migração não aplicada)
    function semFuncao(err) {
        if (!err) return false;
        const c = String(err.code || '');
        const m = String(err.message || err.details || '');
        return c === 'PGRST202' || c === '42883' || c === '404' || err.status === 404 || /could not find the function|function .* does not exist/i.test(m);
    }
    function deRede(err) {
        if (!err) return false;
        const m = String(err.message || err);
        return err.code === 'TEMPO' || /failed to fetch|networkerror|network request failed|load failed|o servidor não respondeu|fetch/i.test(m) && !err.code;
    }
    // código do erro para a tela (mesmos nomes do AW.dados.Erro)
    function codigoDe(err) {
        if (!err) return 'erro';
        const c = String(err.code || '');
        const h = String(err.hint || '');
        if (c === 'P0409' || c === '40001') return 'conflito';
        if (c === 'P0423' || h === 'somente_leitura') return 'somente_leitura';
        if (c === '42501') return 'sem_permissao';
        if (c === 'P0404' || c === 'P0002') return 'nao_encontrado';
        if (c === 'P0422') return 'invalido';
        if (deRede(err)) return 'rede';
        return 'erro';
    }
    function mensagemDe(err) {
        if (!err) return 'Não foi possível concluir a operação.';
        if (deRede(err)) return 'Sem conexão com o servidor. Tente de novo em instantes.';
        const m = String(err.message || '').split('\n')[0].trim();
        return m || 'Não foi possível concluir a operação.';
    }

    function novaOp() {
        try { if (W.crypto && typeof W.crypto.randomUUID === 'function') return W.crypto.randomUUID(); } catch (e) { /* segue */ }
        return 'op_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
    }

    function avisarModo() {
        try {
            if (typeof W.CustomEvent === 'function' && W.document && typeof W.document.dispatchEvent === 'function') {
                W.document.dispatchEvent(new W.CustomEvent('aw:acao-modo', { detail: { modo: estado.modo, versao: estado.versao } }));
            }
        } catch (e) { /* sem DOM */ }
    }

    async function detectar() {
        if (isDemo()) { estado = { modo: 'local', versao: null, motivo: 'demonstração' }; return estado; }
        if (naPrevia()) { estado = { modo: 'local', versao: null, motivo: 'prévia local' }; return estado; }
        const sb = cliente();
        if (!sb || typeof sb.rpc !== 'function') { estado = { modo: 'local', versao: null, motivo: 'sem conexão com o banco' }; return estado; }
        try {
            const r = await comTempo(sb.rpc('aw_regras_versao'), TEMPO_DETECCAO);
            if (r && r.error) {
                estado = { modo: 'local', versao: null, motivo: semFuncao(r.error) ? 'migração 011 não aplicada' : 'erro na detecção' };
            } else {
                const v = Number(r && r.data);
                estado = v >= VERSAO_MINIMA ? { modo: 'servidor', versao: v, motivo: '' } : { modo: 'local', versao: v || null, motivo: 'versão antiga' };
            }
        } catch (e) {
            estado = { modo: 'local', versao: null, motivo: 'rede' };
        }
        avisarModo();
        return estado;
    }
    // Erro passageiro na detecção (sem login ainda, rede): tenta de novo depois de 30 s
    const REPETE = ['erro na detecção', 'rede', 'sem conexão com o banco'];
    let detectadoEm = 0;
    function garantirDeteccao() {
        if (detectando && estado.modo === 'local' && REPETE.includes(estado.motivo) && Date.now() - detectadoEm > 30000) detectando = null;
        if (!detectando) { detectadoEm = Date.now(); detectando = detectar().catch(() => estado); }
        return detectando;
    }

    // ------------------------------------------------------------------
    // Depois da gravação no servidor: atualiza a lista na memória para a
    // próxima gravação da lista inteira não desfazer nem dar conflito falso.
    // ------------------------------------------------------------------
    function infoColecao(chave) {
        try {
            const C = AW.dados && AW.dados.colecoes;
            if (C) for (const n of Object.keys(C)) if (C[n] && C[n].chave === chave && C[n].global) return { nome: n, global: C[n].global };
        } catch (e) { /* segue */ }
        try {
            const S = AW.store && AW.store.collections;
            if (S) for (const n of Object.keys(S)) if (S[n] && S[n].key === chave) return { nome: n, global: S[n].global };
        } catch (e) { /* segue */ }
        for (const n of Object.keys(COLECOES)) if (COLECOES[n][0] === chave) return { nome: n, global: COLECOES[n][1] };
        return null;
    }
    function aplicarResultado(dados) {
        if (!dados || !dados.chave || !dados.item || !dados.item.id) return;
        const info = infoColecao(dados.chave);
        if (!info) return;
        const lista = Array.isArray(W[info.global]) ? W[info.global] : (W[info.global] = []);
        const i = lista.findIndex(x => x && x.id === dados.item.id);
        if (i > -1) lista[i] = Object.assign({}, lista[i], dados.item); else lista.push(dados.item);
        // nova versão da lista (quem souber receber)
        const at = dados.updated_at || null;
        try {
            if (at && AW.dados && typeof AW.dados.novaVersao === 'function') AW.dados.novaVersao(dados.chave, at);
            else if (at && AW.futuro && typeof AW.futuro.aceitarVersao === 'function') AW.futuro.aceitarVersao(dados.chave, at);
            else if (at && AW.futuro && typeof AW.futuro.status === 'function') {
                const k = AW.futuro.status().knownAt;
                if (k && typeof k === 'object') k[dados.chave] = at;
            }
        } catch (e) { /* sem conferência de versão: o erp-futuro mescla */ }
        try {
            if (AW.store && typeof AW.store.applyRemote === 'function' && AW.store.applyRemote(dados.chave, lista)) return;
        } catch (e) { /* segue */ }
        try { if (W.lastSyncedData) W.lastSyncedData[dados.chave] = JSON.stringify(lista); } catch (e) { /* segue */ }
        try { W.localStorage && W.localStorage.setItem(dados.chave, JSON.stringify(lista)); } catch (e) { /* sem espaço */ }
    }

    async function rodarLocal(nome, params) {
        const fn = locais[nome];
        if (typeof fn !== 'function') return { ok: false, modo: 'local', erro: 'Esta operação ainda não está disponível neste computador.', codigo: 'indisponivel' };
        try {
            const dados = await fn(params || {});
            if (dados && dados.ok === false) return { ok: false, modo: 'local', erro: dados.erro || 'Não foi possível concluir a operação.', codigo: dados.codigo || 'erro', dados };
            return { ok: true, modo: 'local', dados: dados == null ? null : dados };
        } catch (e) {
            return { ok: false, modo: 'local', erro: mensagemDe(e), codigo: 'erro' };
        }
    }

    async function executar(nome, params, opcoes) {
        const def = RPCS[nome];
        await garantirDeteccao();
        if (!def || estado.modo !== 'servidor') return rodarLocal(nome, params);
        const sb = cliente();
        const op = (opcoes && opcoes.op) || novaOp();
        let r;
        try {
            r = await comTempo(sb.rpc(def.rpc, def.args(params || {}, op)), 20000);
        } catch (e) {
            return { ok: false, modo: 'servidor', erro: mensagemDe(e), codigo: 'rede', op };
        }
        if (r && r.error) {
            if (semFuncao(r.error)) {
                // a função sumiu (migração desfeita): volta ao caminho antigo
                estado = { modo: 'local', versao: null, motivo: 'migração 011 não aplicada' };
                avisarModo();
                return rodarLocal(nome, params);
            }
            return { ok: false, modo: 'servidor', erro: mensagemDe(r.error), codigo: codigoDe(r.error), op };
        }
        const dados = r ? r.data : null;
        aplicarResultado(dados);
        return { ok: true, modo: 'servidor', dados, op };
    }

    // maior número da coleção + 1 (caminho antigo)
    function numeroLocal(colecao) {
        let lista = null;
        try { if (AW.setores && typeof AW.setores.all === 'function') lista = AW.setores.all(colecao); } catch (e) { lista = null; }
        if (!Array.isArray(lista) || (!lista.length && COLECOES[colecao])) {
            let g = null;
            try { g = AW.dados && AW.dados.colecoes && AW.dados.colecoes[colecao] && AW.dados.colecoes[colecao].global; } catch (e) { g = null; }
            g = g || (COLECOES[colecao] && COLECOES[colecao][1]);
            if (g && Array.isArray(W[g])) lista = W[g];
        }
        return (Array.isArray(lista) ? lista : []).reduce((m, x) => Math.max(m, Math.floor(Number(x && x.numero)) || 0), 0) + 1;
    }

    async function numero(colecao) {
        await garantirDeteccao();
        const local = numeroLocal(colecao);
        if (estado.modo !== 'servidor') return local;
        try {
            const r = await comTempo(cliente().rpc('aw_proximo_numero', { p_colecao: String(colecao) }), 8000);
            if (r && r.error) {
                if (semFuncao(r.error)) { estado = { modo: 'local', versao: null, motivo: 'migração 011 não aplicada' }; avisarModo(); }
                return local;
            }
            const n = Math.floor(Number(r && r.data));
            // nunca menor que o que este computador já vê na lista
            return n > 0 ? Math.max(n, local) : local;
        } catch (e) {
            return local;
        }
    }

    AW.acao = {
        __v: 1,
        get pronto() { return garantirDeteccao().then(() => undefined); },
        get modo() { return estado.modo; },
        estado: () => Object.assign({}, estado),
        disponivel(nome) { return estado.modo === 'servidor' && !!RPCS[nome]; },
        executar,
        numero,
        registrarLocal(nome, fn) { if (nome && typeof fn === 'function') locais[nome] = fn; },
        novaOp,
        nomes: () => Object.keys(RPCS),
        // testes e diagnóstico
        _redetectar() { detectando = null; return garantirDeteccao(); },
        _codigoDe: codigoDe
    };

    // detecção logo que houver cliente (e de novo quando a empresa carregar)
    const iniciar = () => { garantirDeteccao(); };
    try {
        if (W.document && W.document.readyState === 'loading') W.document.addEventListener('DOMContentLoaded', iniciar);
        else setTimeout(iniciar, 0);
        if (W.document) W.document.addEventListener('aw:tenant', () => { if (estado.modo !== 'servidor' && estado.motivo !== 'demonstração') { detectando = null; garantirDeteccao(); } });
    } catch (e) { /* sem DOM (teste) */ }
})(typeof window !== 'undefined' ? window : globalThis);
