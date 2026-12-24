// =========================================================================
// CONTROLADORIA — MODO CAMPO: ACESSO AOS DADOS (v1)
//
// Uma porta só para as telas do campo ler e gravar, qualquer que seja o
// servidor:
//   - com window.AW.dados (services/aw-dados.js, contrato 1.3 da rodada 4):
//     usa ele (legado ou espelho; ele decide).
//   - sem ele: modo legado mínimo, direto na app_data (lê a lista pela chave
//     e grava com app_data_save da 003, conferindo a versão da linha; se a
//     função não existir, cai no upsert antigo).
//   - ações (aprovar, atender, inventário): window.AW.acao (erp-acoes.js) se
//     existir; sem ele, as telas usam o caminho local (gravar o registro).
//
// API: AWCampo.dados = { pronto, modo(), colecoes, listar(colecao, filtros),
//      obter(colecao, id), salvar(colecao, registro, { versaoEsperada }),
//      excluir(colecao, id), numero(colecao), disponivel(recurso),
//      tabela(nome, consulta), acao: { disponivel(nome), executar(...) } }
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const C = window.AWCampo = window.AWCampo || {};
    if (C.dados) return;
    const F = C.filaLib;

    // Coleções que o campo usa (mesmas chaves e globais das telas da home)
    const COLECOES = {
        visitas: { chave: 'aw_visitas', global: 'visitasData' },
        pessoas: { chave: 'aw_pessoas', global: 'pessoasData' },
        requisicoes: { chave: 'aw_requisicoes', global: 'requisicoesData' },
        chamados: { chave: 'aw_chamados', global: 'chamadosData' },
        equipamentos: { chave: 'aw_equipamentos', global: 'equipamentosData' },
        setoresCfg: { chave: 'aw_setores_cfg', global: 'setoresCfgData' },
        produtos: { chave: 'aw_products', global: 'productsData' },
        estoqueLocais: { chave: 'aw_estoque_locais', global: 'estoqueLocaisData' }
    };
    // Estas não estão no catálogo fixo do AW.dados: registramos.
    const EXTRAS = ['visitas', 'pessoas', 'equipamentos', 'setoresCfg'];

    const erro = (codigo, msg) => (F ? F.erro(codigo, msg) : Object.assign(new Error(msg), { codigo }));
    const comTempo = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, ko) => setTimeout(() => ko(erro('rede', 'Tempo esgotado falando com o servidor.')), ms))]);
    const client = () => window.supabaseClient || null;
    const temDados = () => !!(window.AW && window.AW.dados && typeof window.AW.dados.listar === 'function');
    const temAcao = () => !!(window.AW && window.AW.acao && typeof window.AW.acao.executar === 'function');

    let registradas = false;
    async function esperarContratos() {
        const espera = [];
        if (temDados() && window.AW.dados.pronto) espera.push(window.AW.dados.pronto);
        if (temAcao() && window.AW.acao.pronto) espera.push(window.AW.acao.pronto);
        if (espera.length) { try { await comTempo(Promise.all(espera), 5000); } catch (e) { /* segue no que tiver */ } }
        if (temDados() && !registradas && typeof window.AW.dados.registrarColecao === 'function') {
            registradas = true;
            EXTRAS.forEach((n) => {
                const c = COLECOES[n];
                try {
                    if (!window.AW.dados.colecoes || !window.AW.dados.colecoes[n]) window.AW.dados.registrarColecao(n, { chave: c.chave, global: c.global });
                } catch (e) { /* já registrada */ }
            });
        }
    }
    const pronto = esperarContratos();

    function chave(colecao) {
        const c = COLECOES[colecao] || (temDados() && window.AW.dados.colecoes && window.AW.dados.colecoes[colecao]);
        if (!c || !c.chave) throw erro('invalido', 'Coleção desconhecida: ' + colecao);
        return c.chave;
    }

    // ---------------- modo legado mínimo (sem AW.dados) ----------------
    async function lerLinha(k) {
        const c = client();
        if (!c || typeof c.from !== 'function') throw erro('rede', 'Sem conexão com o servidor.');
        const r = await comTempo(c.from('app_data').select('value, updated_at').eq('key', k).maybeSingle(), 12000);
        if (r && r.error) throw r.error;
        const d = r && r.data;
        return { lista: d && Array.isArray(d.value) ? d.value : [], em: d ? d.updated_at || null : null, existe: !!d };
    }
    let semSaveRpc = false;
    async function gravarLinha(k, lista, em) {
        const c = client();
        if (!c) throw erro('rede', 'Sem conexão com o servidor.');
        if (!semSaveRpc) {
            const r = await comTempo(c.rpc('app_data_save', { p_key: k, p_value: lista, p_expected: em || null }), 15000);
            if (r && r.error) {
                if (F && F.codigoErro(r.error) === 'indisponivel') semSaveRpc = true;
                else throw r.error;
            } else {
                const row = Array.isArray(r && r.data) ? r.data[0] : (r && r.data);
                return !row || row.ok !== false;
            }
        }
        const u = await comTempo(c.from('app_data').upsert({ key: k, value: lista }), 15000);
        if (u && u.error) throw u.error;
        return true;
    }
    function guardarLocal(k, lista) {
        // mesma cópia que a home usa (o erp-tenant.js separa por empresa sozinho)
        try { localStorage.setItem(k, JSON.stringify(lista)); } catch (e) { /* sem espaço */ }
    }
    const legado = {
        async listar(colecao) {
            const k = chave(colecao);
            const { lista } = await lerLinha(k);
            guardarLocal(k, lista);
            return lista;
        },
        async obter(colecao, id) {
            const { lista } = await lerLinha(chave(colecao));
            return lista.find((x) => x && x.id === id) || null;
        },
        async salvar(colecao, registro) {
            const k = chave(colecao);
            for (let t = 0; t < 4; t++) {
                const { lista, em } = await lerLinha(k);
                const nova = lista.slice();
                const i = nova.findIndex((x) => x && x.id === registro.id);
                if (i > -1) nova[i] = registro; else nova.push(registro);
                if (await gravarLinha(k, nova, em)) { guardarLocal(k, nova); return { ok: true, registro }; }
                // outra pessoa gravou OUTRO item da lista no meio: relê e mescla por id
            }
            throw erro('ocupado', 'Muitas gravações ao mesmo tempo nesta lista. Tentamos de novo em seguida.');
        },
        async excluir(colecao, id) {
            const k = chave(colecao);
            for (let t = 0; t < 4; t++) {
                const { lista, em } = await lerLinha(k);
                const nova = lista.filter((x) => !(x && x.id === id));
                if (nova.length === lista.length) return { ok: true };
                if (await gravarLinha(k, nova, em)) { guardarLocal(k, nova); return { ok: true }; }
            }
            throw erro('ocupado', 'Muitas gravações ao mesmo tempo nesta lista. Tentamos de novo em seguida.');
        }
    };

    // ---------------- porta única ----------------
    async function listar(colecao, filtros) {
        await pronto;
        if (temDados()) {
            const r = await window.AW.dados.listar(colecao, Object.assign({ tamanho: 500 }, filtros || {}));
            return (r && r.linhas) || [];
        }
        return legado.listar(colecao);
    }
    async function obter(colecao, id) {
        await pronto;
        if (temDados()) return window.AW.dados.obter(colecao, id);
        return legado.obter(colecao, id);
    }
    async function salvar(colecao, registro, opts) {
        await pronto;
        if (temDados()) return window.AW.dados.salvar(colecao, registro, opts || {});
        return legado.salvar(colecao, registro);
    }
    async function excluir(colecao, id) {
        await pronto;
        if (temDados()) return window.AW.dados.excluir(colecao, id);
        return legado.excluir(colecao, id);
    }
    // Número sequencial (crachá, etc.): servidor se houver; senão maior + 1 da lista atual
    async function numero(colecao) {
        await pronto;
        // só o número do banco (011): o "maior + 1" do AW.acao olha listas da home, que o campo não carrega
        const noServidor = temAcao() && typeof window.AW.acao.disponivel === 'function' && (() => { try { return !!window.AW.acao.disponivel('requisicao.atender'); } catch (e) { return false; } })();
        if (noServidor && typeof window.AW.acao.numero === 'function') {
            try { const n = await window.AW.acao.numero(colecao); if (n != null && !isNaN(Number(n))) return Number(n); } catch (e) {
                if (F && F.codigoErro(e) === 'rede') throw e;
            }
        }
        const lista = await listar(colecao);
        return lista.reduce((m, x) => Math.max(m, Number(x && x.numero) || 0), 0) + 1;
    }
    function disponivel(recurso) {
        if (!temDados() || typeof window.AW.dados.disponivel !== 'function') return false;
        try { return !!window.AW.dados.disponivel(recurso); } catch (e) { return false; }
    }
    // Leitura de tabela só do banco (ex.: inventarios), só quando a 009 existe.
    // opts: { colunas = '*', montar(consulta) -> consulta }
    async function tabela(nome, opts) {
        const o = typeof opts === 'function' ? { montar: opts } : (opts || {});
        const colunas = o.colunas || '*';
        const montar = o.montar;
        await pronto;
        if (!disponivel('tabelas') && !disponivel('inventario')) throw erro('indisponivel', 'Disponível depois da atualização do servidor.');
        if (colunas === '*' && !montar && temDados() && typeof window.AW.dados.listar === 'function') {
            try {
                const r = await window.AW.dados.listar(nome, { tamanho: 200 });
                if (r && Array.isArray(r.linhas)) return r.linhas;
            } catch (e) { if (F && F.codigoErro(e) === 'rede') throw e; /* sem coleção: lê a tabela */ }
        }
        const c = client();
        if (!c) throw erro('rede', 'Sem conexão com o servidor.');
        let q = c.from(nome).select(colunas);
        if (typeof montar === 'function') q = montar(q) || q;
        const r = await comTempo(q, 12000);
        if (r && r.error) throw r.error;
        return r.data || [];
    }

    const acao = {
        async disponivel(nome) {
            await pronto;
            if (!temAcao() || typeof window.AW.acao.disponivel !== 'function') return false;
            try { return !!window.AW.acao.disponivel(nome); } catch (e) { return false; }
        },
        async executar(nome, params, opts) {
            await pronto;
            if (!temAcao()) throw erro('indisponivel', 'Esta ação precisa da atualização do servidor.');
            return window.AW.acao.executar(nome, params, opts || {});
        }
    };

    C.dados = {
        pronto,
        colecoes: COLECOES,
        modo: () => (temDados() ? (window.AW.dados.modo || 'legado') : 'legado'),
        contrato: () => ({ dados: temDados(), acao: temAcao() }),
        chave,
        listar, obter, salvar, excluir, numero, disponivel, tabela, acao
    };
})();
