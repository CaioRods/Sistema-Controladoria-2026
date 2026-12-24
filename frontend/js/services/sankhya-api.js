// =========================================================================
// CONTROLADORIA AW — CONECTOR SANKHYA (lado do navegador) (v1)
//
// Fala com /api/sankhya (função da Vercel), que guarda as chaves do Sankhya.
//   importar.parceiros / produtos / veiculos / pedidos  (Sankhya -> sistema)
//   enviarEntrada(mapa)  mapa cego lançado vira nota de compra (CACSP.incluirNota)
//   enviarPedido(pedido) pedido criado aqui vira pedido no Sankhya
//   processarCaixaEntrada()  aplica o que chegou por /api/integracao
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};
    const SK = AW.sankhya;
    if (!SK) { console.error('[Sankhya] modelo não carregou'); return; }
    const { toNum } = SK.util;
    const LOG_KEY = 'aw_sankhya_log';

    function log(acao, ok, detalhe) {
        let l = [];
        try { l = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (e) { l = []; }
        l.unshift({ em: new Date().toISOString(), acao, ok, detalhe: String(detalhe || '').slice(0, 300), por: (window.loggedUser || {}).username || '' });
        localStorage.setItem(LOG_KEY, JSON.stringify(l.slice(0, 60)));
    }

    async function sessionToken() {
        if (!window.supabaseClient) return '';
        try { const { data } = await window.supabaseClient.auth.getSession(); return (data && data.session && data.session.access_token) || ''; }
        catch (e) { return ''; }
    }

    async function call(serviceName, requestBody) {
        const token = await sessionToken();
        const r = await fetch('/api/sankhya', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ serviceName, requestBody })
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.erro || j.statusMessage || ('HTTP ' + r.status));
        if (j.status !== undefined && String(j.status) !== '1') {
            if (j.erro) throw new Error(j.erro); // mensagem já traduzida pelo /api/sankhya
            let msg = j.statusMessage || 'Sankhya devolveu erro';
            try { if (/^[A-Za-z0-9+/=]+$/.test(msg) && msg.length > 16) msg = decodeURIComponent(escape(atob(msg))); } catch (e) { /* mensagem já é texto */ }
            throw new Error(msg);
        }
        return j.responseBody || {};
    }

    async function status() {
        try { const token = await sessionToken(); const r = await fetch('/api/sankhya', { headers: token ? { Authorization: 'Bearer ' + token } : {} }); return await r.json(); }
        catch (e) { return { configurado: false, erro: e.message }; }
    }

    // Resposta do loadRecords: entity com f0, f1... e metadata com o nome dos campos
    function decode(body) {
        const ents = body && body.entities;
        if (!ents) return { rows: [], more: false };
        let fields = ents.metadata && ents.metadata.fields && ents.metadata.fields.field;
        fields = Array.isArray(fields) ? fields : (fields ? [fields] : []);
        let list = ents.entity;
        list = Array.isArray(list) ? list : (list ? [list] : []);
        const rows = list.map(e => {
            const o = {};
            fields.forEach((f, i) => { const v = e['f' + i]; o[f.name] = v && typeof v === 'object' ? (v.$ !== undefined ? v.$ : '') : v; });
            return o;
        });
        return { rows, more: String(ents.hasMoreResult) === 'true' };
    }

    async function loadRecords(entity, fieldList, expression, params, maxPages) {
        const all = [];
        for (let page = 0; page < (maxPages || 50); page++) {
            const dataSet = {
                rootEntity: entity, includePresentationFields: 'N', offsetPage: String(page),
                entity: { fieldset: { list: fieldList.join(',') } }
            };
            if (expression) dataSet.criteria = { expression: { $: expression }, parameter: (params || []).map(p => ({ $: String(p.v), type: p.t || 'S' })) };
            const { rows, more } = decode(await call('CRUDServiceProvider.loadRecords', { dataSet }));
            all.push(...rows);
            if (!more) break;
        }
        return all;
    }

    function wrap(obj, skipAD) {
        const o = {};
        Object.keys(obj).forEach(k => {
            const v = obj[k];
            if (skipAD && k.startsWith('AD_')) return;
            if (k === 'NUNOTA' && !v) { o[k] = {}; return; }
            if (v === null || v === undefined || v === '') return;
            o[k] = { $: String(v) };
        });
        return o;
    }

    async function incluirNota(doc, skipAD) {
        const nota = {
            cabecalho: wrap(doc.cabecalho, skipAD),
            itens: { INFORMARPRECO: 'False', item: doc.itens.map(i => Object.assign({ NUNOTA: {} }, wrap(Object.assign({}, i, { SEQUENCIA: null }), skipAD))) }
        };
        const body = await call('CACSP.incluirNota', { nota });
        const pk = body.pk || {};
        return toNum(pk.NUNOTA && (pk.NUNOTA.$ !== undefined ? pk.NUNOTA.$ : pk.NUNOTA));
    }

    const digits = SK.util.digits;
    const importar = {
        async parceiros() {
            const rows = await loadRecords('Parceiro', ['CODPARC', 'NOMEPARC', 'RAZAOSOCIAL', 'CGC_CPF', 'FORNECEDOR', 'TRANSPORTADORA', 'MOTORISTA', 'ATIVO'],
                "this.ATIVO = 'S' AND (this.FORNECEDOR = 'S' OR this.TRANSPORTADORA = 'S' OR this.MOTORISTA = 'S')");
            const conv = rows.map(SK.fromSankhya.parceiro);
            const casa = (x, v) => parseInt(x.CODPARC, 10) === v.CODPARC || (digits(v.cnpj) && digits(x.cnpj) === digits(v.cnpj));
            const r1 = SK.mesclar('suppliersData', conv.filter(p => p.FORNECEDOR === 'S'), casa);
            const r2 = SK.mesclar('carriersData', conv.filter(p => p.TRANSPORTADORA === 'S'), casa);
            const r3 = SK.mesclar('driversData', conv.filter(p => p.MOTORISTA === 'S'), (x, v) => parseInt(x.CODPARC, 10) === v.CODPARC || (x.nome || '').toUpperCase() === (v.nome || '').toUpperCase());
            return { lidos: rows.length, novos: r1.novos + r2.novos + r3.novos, atualizados: r1.atualizados + r2.atualizados + r3.atualizados };
        },
        async produtos() {
            const rows = await loadRecords('Produto', ['CODPROD', 'DESCRPROD', 'REFERENCIA', 'CODVOL', 'CODBARRA', 'ATIVO'], "this.ATIVO = 'S'");
            const r = SK.mesclar('productsData', rows.map(SK.fromSankhya.produto), (x, v) => parseInt(x.CODPROD, 10) === v.CODPROD || (v.codigo && String(x.codigo) === v.codigo));
            return Object.assign({ lidos: rows.length }, r);
        },
        async veiculos() {
            const rows = await loadRecords('Veiculo', ['CODVEICULO', 'PLACA', 'ATIVO'], "this.ATIVO = 'S'");
            const r = SK.mesclar('platesData', rows.map(SK.fromSankhya.veiculo), (x, v) => parseInt(x.CODVEICULO, 10) === v.CODVEICULO || String(x.numero || '').replace(/\W/g, '') === v.numero.replace(/\W/g, ''));
            return Object.assign({ lidos: rows.length }, r);
        },
        // Pedidos de compra pendentes (TIPMOV 'O', PENDENTE 'S') da empresa configurada
        async pedidos() {
            const c = SK.cfg.get();
            const cabs = await loadRecords('CabecalhoNota', ['NUNOTA', 'NUMNOTA', 'CODEMP', 'CODPARC', 'CODTIPOPER', 'DTNEG', 'DTPREVENT', 'OBSERVACAO', 'PENDENTE'],
                "this.TIPMOV = 'O' AND this.PENDENTE = 'S' AND this.CODEMP = ?", [{ v: c.CODEMP, t: 'I' }], 20);
            let novos = 0, atualizados = 0;
            for (let i = 0; i < cabs.length; i += 40) {
                const bloco = cabs.slice(i, i + 40);
                const itens = await loadRecords('ItemNota', ['NUNOTA', 'SEQUENCIA', 'CODPROD', 'QTDNEG', 'QTDENTREGUE', 'CODVOL', 'VLRUNIT', 'PENDENTE'],
                    `this.NUNOTA IN (${bloco.map(b => parseInt(b.NUNOTA, 10)).filter(n => !isNaN(n)).join(',') || 0})`);
                bloco.forEach(cab => {
                    const p = SK.fromSankhya.pedido(cab, itens.filter(it => String(it.NUNOTA) === String(cab.NUNOTA)));
                    const ex = AW.store.find('pedidos', x => toNum(x.NUNOTA) === p.NUNOTA);
                    if (ex) { p.id = ex.id; p.NUNICO = ex.NUNICO; atualizados++; } else { p.NUNICO = SK.seq.NUNICO(); novos++; }
                    AW.store.upsert('pedidos', p);
                });
            }
            return { lidos: cabs.length, novos, atualizados };
        }
    };

    // Uma nota de compra por NF do mapa. Reenviar só manda as que faltam.
    async function enviarEntrada(map) {
        const docs = SK.toSankhya.entradas(map);
        if (!docs.length) throw new Error('O mapa não tem itens.');
        docs.forEach(d => {
            if (!d.cabecalho.CODPARC) throw new Error(`NF ${d.cabecalho.NUMNOTA}: o fornecedor não tem CODPARC do Sankhya. Importe os parceiros antes.`);
            const sem = d.itens.filter(i => !i.CODPROD).length;
            if (sem) throw new Error(`NF ${d.cabecalho.NUMNOTA}: ${sem} item(ns) sem CODPROD. Vincule os produtos no Portal de XML.`);
        });
        map.NUNOTAS = map.NUNOTAS || {};
        const skipAD = !SK.cfg.get().camposAD;
        for (const d of docs) {
            if (map.NUNOTAS[d.ref]) continue;
            map.NUNOTAS[d.ref] = await incluirNota(d, skipAD);
            log('Entrada enviada', true, `Mapa ${map.NUNICO}, NF ${d.cabecalho.NUMNOTA} -> NUNOTA ${map.NUNOTAS[d.ref]}`);
        }
        const lista = Object.values(map.NUNOTAS);
        map.NUNOTA = lista.join(', ');
        map.sankhyaEnviadoEm = new Date().toISOString();
        const t = (window.patioData || []).find(x => x.id === map.id);
        if (t) t.NUNOTA = map.NUNOTA;
        if (typeof window.saveAll === 'function') window.saveAll();
        return map.NUNOTA;
    }

    async function enviarPedido(p) {
        if (p.NUNOTA) return p.NUNOTA;
        const doc = SK.toSankhya.pedido(p);
        if (!doc.cabecalho.CODPARC) throw new Error('O fornecedor do pedido não tem CODPARC.');
        const nunota = await incluirNota(doc, !SK.cfg.get().camposAD);
        AW.store.upsert('pedidos', Object.assign(p, { NUNOTA: nunota }));
        log('Pedido enviado', true, `Pedido ${p.numero} -> NUNOTA ${nunota}`);
        return nunota;
    }

    // Aplica os lotes que o Sankhya mandou por /api/integracao
    function processarCaixaEntrada() {
        const lotes = AW.store.all('sankhyaInbox').slice();
        const res = { lotes: lotes.length, registros: 0 };
        lotes.forEach(l => {
            const regs = Array.isArray(l.registros) ? l.registros : [];
            res.registros += regs.length;
            if (l.entidade === 'parceiros') {
                const conv = regs.map(SK.fromSankhya.parceiro);
                const casa = (x, v) => parseInt(x.CODPARC, 10) === v.CODPARC || (digits(v.cnpj) && digits(x.cnpj) === digits(v.cnpj));
                SK.mesclar('suppliersData', conv.filter(p => p.FORNECEDOR === 'S'), casa);
                SK.mesclar('carriersData', conv.filter(p => p.TRANSPORTADORA === 'S'), casa);
                SK.mesclar('driversData', conv.filter(p => p.MOTORISTA === 'S'), casa);
            } else if (l.entidade === 'produtos') {
                SK.mesclar('productsData', regs.map(SK.fromSankhya.produto), (x, v) => parseInt(x.CODPROD, 10) === v.CODPROD);
            } else if (l.entidade === 'veiculos') {
                SK.mesclar('platesData', regs.map(SK.fromSankhya.veiculo), (x, v) => parseInt(x.CODVEICULO, 10) === v.CODVEICULO);
            } else if (l.entidade === 'pedidos') {
                regs.forEach(cab => {
                    const p = SK.fromSankhya.pedido(cab, cab.itens || []);
                    const ex = AW.store.find('pedidos', x => toNum(x.NUNOTA) === p.NUNOTA);
                    if (ex) { p.id = ex.id; p.NUNICO = ex.NUNICO; } else p.NUNICO = SK.seq.NUNICO();
                    AW.store.upsert('pedidos', p);
                });
            }
            AW.store.remove('sankhyaInbox', l.id);
        });
        if (lotes.length) {
            if (typeof window.saveAll === 'function') window.saveAll();
            log('Caixa de entrada', true, `${res.lotes} lote(s), ${res.registros} registro(s)`);
        }
        return res;
    }

    Object.assign(SK, {
        api: { call, status, loadRecords, incluirNota, decode },
        importar, enviarEntrada, enviarPedido, processarCaixaEntrada, log,
        historico() { try { return JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (e) { return []; } }
    });
})();
