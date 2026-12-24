// =========================================================================
// CONTROLADORIA AW — REQUISIÇÕES E COMPRAS (v1.0)
//
//   Requisição interna ao almoxarifado: qualquer setor pede material (centro
//   de custo, necessidade, itens); o almoxarifado separa e entrega (total ou
//   parcial) e o que faltou vira solicitação de compra com um clique.
//   Solicitação de compra simples: itens, até 3 cotações, aprovação por
//   alçada de valor (ex.: Compras até R$ 5 mil, Financeiro até R$ 50 mil,
//   Diretoria acima), quem pede não aprova a própria, histórico de cada
//   decisão, pedido emitido e recebido.
//
// Coleções: aw_requisicoes, aw_compras (+ aw_setores_cfg.alcadas).
// Com a migração 011, aprovar compra e atender requisição são decididos no
// banco (AW.acao, erp-acoes.js; a entrega pode baixar do estoque). Sem ela,
// tudo como antes (caminho local registrado em AW.acao.registrarLocal).
// Módulo do plano: 'requisicoes'. Precisa de erp-setores.js antes.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const AW = window.AW = window.AW || {};
    const S = AW.setores;
    if (!S || AW.requisicoes) return;
    const { $, esc, nowBR, today, fmtDate, fmtDT, norm, addDays, user, toast, newId, all, get, upsert, remove, modal, closeModal, opts, val, chip, datalist, num, fmtN, fmtMoeda } = S;

    S.colecao('requisicoes', 'aw_requisicoes', 'requisicoesData');
    S.colecao('compras', 'aw_compras', 'comprasData');

    const RQ = {
        ABERTA: { t: 'Aberta', cls: 'danger' }, SEPARACAO: { t: 'Em separação', cls: 'warn' }, PARCIAL: { t: 'Atendida em parte', cls: 'info' },
        ATENDIDA: { t: 'Atendida', cls: 'ok' }, RECUSADA: { t: 'Recusada', cls: 'muted' }, CANCELADA: { t: 'Cancelada', cls: 'muted' }
    };
    const CP = {
        AGUARDANDO: { t: 'Aguardando aprovação', cls: 'warn' }, APROVADA: { t: 'Aprovada', cls: 'info' }, REPROVADA: { t: 'Reprovada', cls: 'danger' },
        COMPRADA: { t: 'Pedido emitido', cls: 'info' }, RECEBIDA: { t: 'Recebida', cls: 'ok' }, CANCELADA: { t: 'Cancelada', cls: 'muted' }
    };
    const PRI = { NORMAL: { t: 'Normal', cls: 'muted' }, URGENTE: { t: 'Urgente', cls: 'danger' } };
    const UNS = ['UN', 'CX', 'PCT', 'KG', 'L', 'M', 'RL', 'PAR', 'SC', 'FD', 'GL'];
    const ALC_PADRAO = [{ nivel: 1, nome: 'Compras', ate: 5000, aprovadores: [] }, { nivel: 2, nome: 'Financeiro', ate: 50000, aprovadores: [] }, { nivel: 3, nome: 'Diretoria', ate: null, aprovadores: [] }];
    const RQ_FECH = (s) => ['ATENDIDA', 'RECUSADA', 'CANCELADA'].includes(s);
    const CP_FECH = (s) => ['RECEBIDA', 'REPROVADA', 'CANCELADA'].includes(s);

    S.registrarPermissoes('requisicoes', 'Requisições e compras', ['ver', 'requisitar', 'atender', 'comprar', 'aprovar', 'configurar']);
    const podeAtender = () => S.pode('requisicoes', 'atender', () => S.isGestor() || S.subTipo() === 'ALM' || /ALMOX/i.test(S.setorUser()));
    const podeComprar = () => S.pode('requisicoes', 'comprar', () => S.isGestor() || /COMPRA/i.test(S.setorUser()));
    const podeConfig = () => S.pode('requisicoes', 'configurar', () => S.isAdmin());
    const alcadas = () => S.cfg('alcadas', ALC_PADRAO).slice().sort((a, b) => a.nivel - b.nivel);

    // Níveis necessários para um valor: do primeiro até o primeiro cujo limite cobre o valor
    function niveisPara(total) {
        const out = [];
        for (const a of alcadas()) { out.push(a); if (a.ate != null && a.ate !== '' && Number(a.ate) >= total) break; }
        return out;
    }
    function podeAprovarNivel(a, c) {
        if (!a) return false;
        if (S.isAdmin()) return true;
        if (c && norm(c.solicitante) === norm(user())) return false; // quem pede não aprova
        if (S.pode('requisicoes', 'aprovar_' + a.nivel, () => null) === true) return true;
        const cfgNivel = alcadas().find(x => Number(x.nivel) === Number(a.nivel)) || {};
        const lista = ((cfgNivel.aprovadores && cfgNivel.aprovadores.length ? cfgNivel.aprovadores : a.aprovadores) || []).map(norm);
        if (lista.length) return lista.includes(norm(user()));
        return a.nivel === 1 ? podeComprar() : norm(S.setorUser()).includes(norm(a.nome));
    }
    // ---------- ações no servidor (011) com o caminho antigo ----------
    const servidor = () => !!(AW.acao && AW.acao.modo === 'servidor');
    const locaisEstoque = () => {
        let g = 'estoqueLocaisData';
        try { g = (AW.dados && AW.dados.colecoes && AW.dados.colecoes.estoqueLocais && AW.dados.colecoes.estoqueLocais.global) || g; } catch (e) { /* padrão */ }
        return (Array.isArray(window[g]) ? window[g] : []).filter(l => l && l.id && l.ativo !== false);
    };
    async function acao(nome, params) {
        if (AW.acao && typeof AW.acao.executar === 'function') return AW.acao.executar(nome, params);
        const fn = LOCAL[nome];
        try { return { ok: true, modo: 'local', dados: await fn(params) }; } catch (e) { return { ok: false, modo: 'local', erro: e.message }; }
    }
    // Exatamente o que a tela fazia antes da 011 (grava a lista pelo AW.store)
    const LOCAL = {
        'compra.aprovar': (p) => {
            const a = JSON.parse(JSON.stringify(get('compras', p.id) || {}));
            const n = nivelAtual(a);
            if (!a.id || a.status !== 'AGUARDANDO' || !n) throw new Error('Esta solicitação não está aguardando aprovação.');
            if (!podeAprovarNivel(n, a)) throw new Error('Você não está na alçada deste nível.');
            const aprovar = p.decisao !== 'reprovar';
            const obs = p.obs || '';
            Object.assign(n, { decisao: aprovar ? 'APROVADO' : 'REPROVADO', por: String(user()).toUpperCase(), em: nowBR(), obs });
            S.historico(a, `${n.nome}: ${aprovar ? 'aprovado' : 'reprovado'}${obs ? ' · ' + obs : ''}`);
            if (!aprovar) a.status = 'REPROVADA';
            else if (!nivelAtual(a)) { a.status = 'APROVADA'; a.aprovadaEm = nowBR(); }
            if (!upsert('compras', a)) throw new Error('A gravação não foi feita.');
            return { item: a, status: a.status };
        },
        'requisicao.atender': (p) => {
            const r = get('requisicoes', p.id);
            if (!r) throw new Error('Requisição não encontrada.');
            const ent = (k) => { const x = (p.itens || []).find(i => Number(i.idx) === k) || (p.itens || [])[k]; return x ? num(x.quantidade) : 0; };
            const itens = (r.itens || []).map((i, k) => Object.assign({}, i, { entregue: ent(k) }));
            const total = itens.every(i => num(i.entregue) >= num(i.qtd));
            const a = Object.assign({}, r, { itens, status: total ? 'ATENDIDA' : 'PARCIAL', atendidoPor: String(user()).toUpperCase(), atendidoEm: nowBR(), retiradoPor: String(p.retiradoPor || '').toUpperCase() });
            S.historico(a, (total ? 'Entregue' : 'Entregue em parte') + ' a ' + (a.retiradoPor || '---') + (p.obs ? ' · ' + p.obs : ''));
            if (!upsert('requisicoes', a)) throw new Error('A gravação não foi feita.');
            return { item: a, status: a.status };
        }
    };
    if (AW.acao && typeof AW.acao.registrarLocal === 'function') Object.keys(LOCAL).forEach(k => AW.acao.registrarLocal(k, LOCAL[k]));
    else document.addEventListener('DOMContentLoaded', () => { if (AW.acao && typeof AW.acao.registrarLocal === 'function') Object.keys(LOCAL).forEach(k => AW.acao.registrarLocal(k, LOCAL[k])); });

    const totalCompra = (c) => { const esc2 = (c.cotacoes || []).find(x => x.escolhida); return esc2 && num(esc2.valor) ? num(esc2.valor) : (c.itens || []).reduce((s, i) => s + num(i.qtd) * num(i.valorUnit), 0); };
    const nivelAtual = (c) => (c.niveis || []).find(n => !n.decisao) || null;

    // ---------- itens (tabela editável) ----------
    function itensEditor(id, itens, comValor) {
        const prods = S.produtos();
        return {
            html: `<div class="sk-span2"><b class="st-sub">Itens</b><div class="st-itemswrap"><table class="st-items" id="${id}"></table></div><button type="button" class="sk-btn sm st-addrow" id="${id}Add"><i class="fas fa-plus"></i> Item</button>${datalist(id + 'Prod', prods)}</div>`,
            paint() {
                $(id).innerHTML = `<tr><th>Material / serviço</th><th class="num" style="width:90px">Qtd.</th><th style="width:80px">Un.</th>${comValor ? '<th class="num" style="width:110px">Valor unit.</th><th class="num" style="width:110px">Total</th>' : ''}<th></th></tr>`
                    + (itens.length ? itens.map((it, i) => `<tr><td><input data-it="desc" data-i="${i}" list="${id}Prod" value="${esc(it.desc)}"></td><td><input data-it="qtd" data-i="${i}" inputmode="decimal" value="${esc(it.qtd)}"></td><td><select data-it="un" data-i="${i}">${UNS.map(u => `<option${u === it.un ? ' selected' : ''}>${u}</option>`).join('')}</select></td>${comValor ? `<td><input data-it="valorUnit" data-i="${i}" inputmode="decimal" value="${esc(it.valorUnit || '')}"></td><td class="num">${esc(fmtMoeda(num(it.qtd) * num(it.valorUnit)))}</td>` : ''}<td><button type="button" class="sk-icon" data-rmit="${i}" title="Remover"><i class="fas fa-xmark"></i></button></td></tr>`).join('')
                        : `<tr><td colspan="${comValor ? 6 : 4}" class="st-empty">Adicione os itens.</td></tr>`);
            },
            bind(onChange) {
                this.paint();
                $(id).addEventListener('change', (e) => { const el = e.target.closest('[data-it]'); if (el) { itens[Number(el.dataset.i)][el.dataset.it] = el.value; if (comValor) this.paint(); if (onChange) onChange(); } });
                $(id).addEventListener('click', (e) => { const b = e.target.closest('[data-rmit]'); if (b) { itens.splice(Number(b.dataset.rmit), 1); this.paint(); if (onChange) onChange(); } });
                $(id + 'Add').onclick = () => { itens.push({ desc: '', qtd: '1', un: 'UN', valorUnit: '' }); this.paint(); const ins = $(id).querySelectorAll('input[data-it="desc"]'); if (ins.length) ins[ins.length - 1].focus(); };
            },
            validos() { return itens.filter(i => String(i.desc || '').trim()).map(i => Object.assign({}, i, { desc: String(i.desc).trim().toUpperCase(), qtd: num(i.qtd) })); }
        };
    }

    // ---------- requisição ----------
    function reqForm(r) {
        const isNew = !r;
        r = r ? JSON.parse(JSON.stringify(r)) : { id: '', setor: S.setorUser() || '', centroCusto: '', necessidade: addDays(today(), 1), prioridade: 'NORMAL', itens: [{ desc: '', qtd: '1', un: 'UN' }], obs: '', status: 'ABERTA', historico: [] };
        const itens = (r.itens || []).map(i => Object.assign({}, i));
        const ed = itensEditor('rqItens', itens, false);
        const dono = isNew || norm(r.solicitante) === norm(user());
        const editavel = isNew || (dono && r.status === 'ABERTA');
        const ok = modal(isNew ? 'Requisição ao almoxarifado' : `Requisição nº ${r.numero}`, `
            <div class="sk-form">
                <label class="sk-field"><span>Setor</span><input id="rqSetor" list="rqSetorList" value="${esc(r.setor)}"${editavel ? '' : ' disabled'}>${datalist('rqSetorList', S.SETORES)}</label>
                <label class="sk-field"><span>Centro de custo</span><input id="rqCC" value="${esc(r.centroCusto)}"${editavel ? '' : ' disabled'}></label>
                <label class="sk-field"><span>Preciso até</span><input type="date" id="rqNec" value="${esc(r.necessidade)}"${editavel ? '' : ' disabled'}></label>
                <label class="sk-field"><span>Prioridade</span><select id="rqPri"${editavel ? '' : ' disabled'}>${opts(PRI, r.prioridade)}</select></label>
                ${editavel ? ed.html : `<div class="sk-span2"><b class="st-sub">Itens</b><table class="st-items"><tr><th>Material</th><th class="num">Pedido</th><th class="num">Entregue</th><th>Un.</th></tr>${itens.map(i => `<tr><td>${esc(i.desc)}</td><td class="num">${esc(fmtN(i.qtd))}</td><td class="num">${i.entregue != null ? esc(fmtN(i.entregue)) : '---'}</td><td>${esc(i.un)}</td></tr>`).join('')}</table></div>`}
                <label class="sk-field sk-span2"><span>Observação / aplicação</span><input id="rqObs" value="${esc(r.obs)}"${editavel ? '' : ' disabled'}></label>
                ${!isNew ? `<div class="sk-span2 sk-note">Situação: ${chip(r.status, RQ)} · pedida em ${fmtDT(r.data)} por ${esc(String(r.solicitante || '').toUpperCase())}${r.atendidoPor ? ` · atendida por ${esc(r.atendidoPor)} em ${fmtDT(r.atendidoEm)}` : ''}</div><div class="sk-span2"><b class="st-sub">Histórico</b>${S.histHtml(r)}</div>` : ''}
            </div>`,
            `${!isNew && dono && !RQ_FECH(r.status) ? '<button class="sk-btn danger" id="rqCancel"><i class="fas fa-ban"></i> Cancelar requisição</button>' : ''}${!isNew ? '<button class="sk-btn" id="rqPrint"><i class="fas fa-print"></i> Imprimir</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="rqX">Fechar</button>${editavel ? `<button class="sk-btn primary" id="rqOk"><i class="fas fa-paper-plane"></i> ${isNew ? 'Enviar requisição' : 'Salvar'}</button>` : ''}`, true);
        if (!ok) return;
        if (editavel) ed.bind();
        $('rqX').onclick = closeModal;
        if ($('rqPrint')) $('rqPrint').onclick = () => imprimirReq(get('requisicoes', r.id) || r);
        if ($('rqCancel')) $('rqCancel').onclick = () => { if (!confirm('Cancelar esta requisição?')) return; const a = Object.assign({}, get('requisicoes', r.id), { status: 'CANCELADA' }); S.historico(a, 'Cancelada pelo solicitante'); if (upsert('requisicoes', a)) { closeModal(); T.forcar(); } };
        if ($('rqOk')) $('rqOk').onclick = async () => {
            if ($('rqOk').disabled) return;
            const its = ed.validos();
            if (!its.length) return toast('Inclua pelo menos um item.', 'warn');
            if (its.some(i => !(i.qtd > 0))) return toast('Informe a quantidade de cada item.', 'warn');
            const a = isNew ? r : Object.assign({}, get('requisicoes', r.id) || r);
            Object.assign(a, { setor: val('rqSetor').toUpperCase(), centroCusto: val('rqCC'), necessidade: val('rqNec'), prioridade: val('rqPri'), itens: its, obs: val('rqObs') });
            if (isNew) {
                $('rqOk').disabled = true;
                let n = null;
                try { n = await S.numero('requisicoes'); } finally { if ($('rqOk')) $('rqOk').disabled = false; }
                Object.assign(a, { id: newId('RQ'), numero: n || S.proximoNumero('requisicoes'), data: nowBR(), solicitante: user(), status: 'ABERTA' }); S.historico(a, 'Requisição enviada');
            }
            else S.historico(a, 'Requisição alterada');
            if (!upsert('requisicoes', a)) return;
            closeModal(); T.forcar(); toast(isNew ? `Requisição nº ${a.numero} enviada ao almoxarifado.` : 'Requisição salva.', 'ok');
        };
    }
    function atender(r) {
        if (!r) return;
        const itens = (r.itens || []).map(i => Object.assign({}, i, { entregue: i.entregue != null ? i.entregue : i.qtd }));
        const ok = modal(`Atender requisição nº ${r.numero}`, `
            <div class="sk-form one">
                <div class="sk-note">Setor ${esc(r.setor || '---')} · ${esc(String(r.solicitante || '').toUpperCase())} · precisa até ${fmtDate(r.necessidade)}</div>
                <table class="st-items" id="atItens"><tr><th>Material</th><th class="num">Pedido</th><th class="num" style="width:120px">Entregue</th><th>Un.</th></tr>
                ${itens.map((i, k) => `<tr><td>${esc(i.desc)}</td><td class="num">${esc(fmtN(i.qtd))}</td><td><input data-at="${k}" inputmode="decimal" value="${esc(i.entregue)}"></td><td>${esc(i.un)}</td></tr>`).join('')}</table>
                <label class="sk-field"><span>Retirado por</span><input id="atRet" value="${esc(String(r.solicitante || '').toUpperCase())}"></label>
                ${locaisEstoque().length && servidor() ? `<label class="sk-field"><span>Sai do estoque</span><select id="atLocal"><option value="">Não baixar do estoque</option>${locaisEstoque().map(l => `<option value="${esc(l.id)}"${l.padrao ? ' selected' : ''}>${esc(l.nome || l.id)}</option>`).join('')}</select></label>` : ''}
                <label class="sk-field"><span>Observação</span><input id="atObs"></label>
            </div>`,
            '<button class="sk-btn danger" id="atRec"><i class="fas fa-ban"></i> Recusar</button><button class="sk-btn" id="atSep"><i class="fas fa-dolly"></i> Em separação</button><span style="flex:1"></span><button class="sk-btn" id="atX">Cancelar</button><button class="sk-btn primary" id="atOk"><i class="fas fa-check"></i> Entregar</button>', true);
        if (!ok) return;
        $('atX').onclick = closeModal;
        $('atItens').addEventListener('change', (e) => { const el = e.target.closest('[data-at]'); if (el) itens[Number(el.dataset.at)].entregue = num(el.value); });
        const salvar = (a, msg) => { if (upsert('requisicoes', a)) { closeModal(); T.forcar(); toast(msg, 'ok'); } };
        $('atSep').onclick = () => { const a = Object.assign({}, r, { status: 'SEPARACAO' }); S.historico(a, 'Em separação por ' + String(user()).toUpperCase()); salvar(a, 'Requisição em separação.'); };
        $('atRec').onclick = () => { const m = val('atObs'); if (!m) return toast('Escreva o motivo da recusa em "Observação".', 'warn'); const a = Object.assign({}, r, { status: 'RECUSADA', atendidoPor: String(user()).toUpperCase(), atendidoEm: nowBR() }); S.historico(a, 'Recusada: ' + m); salvar(a, 'Requisição recusada.'); };
        $('atOk').onclick = async () => {
            if (itens.some(i => num(i.entregue) < 0 || num(i.entregue) > num(i.qtd) * 10)) return toast('Confira as quantidades entregues.', 'warn');
            const nada = itens.every(i => !num(i.entregue));
            if (nada) return toast('Nenhum item entregue. Use "Recusar" se não houver material.', 'warn');
            const btn = $('atOk');
            if (btn.disabled) return;
            const localId = $('atLocal') ? $('atLocal').value : '';
            btn.disabled = true;
            const res = await acao('requisicao.atender', {
                id: r.id, retiradoPor: val('atRet').toUpperCase(), obs: val('atObs'),
                itens: itens.map((i, k) => Object.assign({ idx: k, quantidade: num(i.entregue) }, localId ? { localId } : {}))
            });
            if ($('atOk')) btn.disabled = false;
            if (!res.ok) return toast(res.erro || 'Não foi possível registrar a entrega.', 'danger');
            const a = (res.dados && res.dados.item) || get('requisicoes', r.id) || r;
            const total = a.status === 'ATENDIDA';
            closeModal(); T.forcar();
            toast(total ? 'Requisição atendida.' : 'Entrega parcial registrada.', 'ok');
            if (!total && confirm('Gerar solicitação de compra do que faltou?')) setTimeout(() => compraForm(null, { origemReq: a.id, setor: a.setor, centroCusto: a.centroCusto, justificativa: `Falta no almoxarifado (requisição nº ${a.numero})`, itens: a.itens.filter(i => num(i.entregue) < num(i.qtd)).map(i => ({ desc: i.desc, qtd: String(num(i.qtd) - num(i.entregue)), un: i.un, valorUnit: '' })) }), 80);
        };
    }
    function imprimirReq(r) {
        S.imprimir(`Requisição de material nº ${r.numero}`, S.tpl(`<div class="kv"><div><b>Setor</b>{{setor}}</div><div><b>Centro de custo</b>{{cc}}</div><div><b>Solicitante</b>{{sol}}</div><div><b>Data</b>{{data}}</div><div><b>Necessidade</b>{{nec}}</div><div><b>Situação</b>{{st}}</div></div>
            <table><tr><th>Material</th><th class="num">Pedido</th><th class="num">Entregue</th><th>Un.</th></tr>{{#each itens}}<tr><td>{{desc}}</td><td class="num">{{qtd}}</td><td class="num">{{entregue}}</td><td>{{un}}</td></tr>{{/each}}</table>
            {{#if obs}}<div class="box">{{obs}}</div>{{/if}}<div class="sign"><div>Almoxarifado</div><div>Recebido por {{ret}}</div></div>`, {
            setor: r.setor || '---', cc: r.centroCusto || '---', sol: String(r.solicitante || '').toUpperCase(), data: S.fmtDT(r.data), nec: S.fmtDate(r.necessidade), st: (RQ[r.status] || {}).t,
            itens: (r.itens || []).map(i => ({ desc: i.desc, qtd: fmtN(i.qtd), entregue: i.entregue != null ? fmtN(i.entregue) : '', un: i.un })), obs: r.obs, ret: r.retiradoPor || ''
        }));
    }

    // ---------- compra ----------
    function compraForm(c, preset) {
        const isNew = !c;
        c = c ? JSON.parse(JSON.stringify(c)) : Object.assign({ id: '', setor: S.setorUser() || '', centroCusto: '', necessidade: addDays(today(), 7), itens: [{ desc: '', qtd: '1', un: 'UN', valorUnit: '' }], cotacoes: [], justificativa: '', status: 'AGUARDANDO', historico: [], niveis: [] }, preset || {});
        const itens = (c.itens || []).map(i => Object.assign({}, i));
        let cot = (c.cotacoes || []).map(x => Object.assign({}, x));
        const editavel = isNew || (norm(c.solicitante) === norm(user()) && c.status === 'AGUARDANDO' && !(c.niveis || []).some(n => n.decisao)) || (podeComprar() && c.status === 'AGUARDANDO' && !(c.niveis || []).some(n => n.decisao));
        const ed = itensEditor('cpItens', itens, true);
        const nv = nivelAtual(c);
        const ok = modal(isNew ? 'Solicitação de compra' : `Solicitação de compra nº ${c.numero}`, `
            <div class="sk-form">
                <label class="sk-field"><span>Setor</span><input id="cpSetor" list="cpSetorList" value="${esc(c.setor)}"${editavel ? '' : ' disabled'}>${datalist('cpSetorList', S.SETORES)}</label>
                <label class="sk-field"><span>Centro de custo</span><input id="cpCC" value="${esc(c.centroCusto)}"${editavel ? '' : ' disabled'}></label>
                <label class="sk-field"><span>Preciso até</span><input type="date" id="cpNec" value="${esc(c.necessidade)}"${editavel ? '' : ' disabled'}></label>
                <label class="sk-field"><span>Fornecedor sugerido</span><input id="cpForn" list="cpFornList" value="${esc(c.fornecedorSugerido || '')}"${editavel ? '' : ' disabled'}>${datalist('cpFornList', S.fornecedores())}</label>
                ${editavel ? ed.html : `<div class="sk-span2"><b class="st-sub">Itens</b><table class="st-items"><tr><th>Item</th><th class="num">Qtd.</th><th>Un.</th><th class="num">Valor unit.</th><th class="num">Total</th></tr>${itens.map(i => `<tr><td>${esc(i.desc)}</td><td class="num">${esc(fmtN(i.qtd))}</td><td>${esc(i.un)}</td><td class="num">${esc(fmtMoeda(num(i.valorUnit)))}</td><td class="num">${esc(fmtMoeda(num(i.qtd) * num(i.valorUnit)))}</td></tr>`).join('')}</table></div>`}
                <div class="sk-span2"><b class="st-sub">Cotações (até 3)</b><table class="st-items" id="cpCot"></table>${editavel ? '<button type="button" class="sk-btn sm st-addrow" id="cpCotAdd"><i class="fas fa-plus"></i> Cotação</button>' : ''}</div>
                <label class="sk-field sk-span2"><span>Justificativa</span><textarea id="cpJust" rows="2" class="awx-ta"${editavel ? '' : ' disabled'}>${esc(c.justificativa)}</textarea></label>
                <div class="sk-span2" id="cpAlc"></div>
                ${!isNew ? `<div class="sk-span2"><b class="st-sub">Histórico</b>${S.histHtml(c)}</div>` : ''}
            </div>`,
            `${!isNew && !CP_FECH(c.status) && (norm(c.solicitante) === norm(user()) || podeComprar()) ? '<button class="sk-btn danger" id="cpCancel"><i class="fas fa-ban"></i> Cancelar</button>' : ''}${!isNew ? '<button class="sk-btn" id="cpPrint"><i class="fas fa-print"></i> Imprimir</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="cpX">Fechar</button>${!isNew && c.status === 'AGUARDANDO' && podeAprovarNivel(nv, c) ? '<button class="sk-btn danger" id="cpRep"><i class="fas fa-xmark"></i> Reprovar</button><button class="sk-btn primary" id="cpApr"><i class="fas fa-check"></i> Aprovar ' + esc(nv ? nv.nome : '') + '</button>' : ''}${!isNew && c.status === 'APROVADA' && podeComprar() ? '<button class="sk-btn primary" id="cpPed"><i class="fas fa-file-invoice"></i> Registrar pedido</button>' : ''}${!isNew && c.status === 'COMPRADA' ? '<button class="sk-btn primary" id="cpRec"><i class="fas fa-box-open"></i> Marcar recebida</button>' : ''}${editavel ? `<button class="sk-btn primary" id="cpOk"><i class="fas fa-paper-plane"></i> ${isNew ? 'Enviar para aprovação' : 'Salvar'}</button>` : ''}`, true);
        if (!ok) return;
        const resumo = () => {
            const tmp = { itens: editavel ? ed.validos() : itens, cotacoes: cot };
            const tot = totalCompra(tmp);
            const nivs = isNew || editavel ? niveisPara(tot).map(a => ({ nivel: a.nivel, nome: a.nome })) : (c.niveis || []);
            $('cpAlc').innerHTML = `<div class="st-alert ${c.status === 'REPROVADA' ? 'danger' : c.status === 'AGUARDANDO' ? 'warn' : 'ok'}"><b>Total: ${esc(fmtMoeda(tot))}</b> · aprovação: ${nivs.map(n => `${esc(n.nome)}${n.decisao ? ` (${n.decisao === 'APROVADO' ? 'aprovado' : 'reprovado'} por ${esc(n.por)} em ${fmtDT(n.em)})` : ''}`).join(' &gt; ') || '---'}</div>`;
        };
        const paintCot = () => {
            $('cpCot').innerHTML = '<tr><th>Fornecedor</th><th class="num" style="width:120px">Valor total</th><th style="width:110px">Prazo (dias)</th><th>Condição / obs.</th><th style="width:80px">Escolhida</th>' + (editavel ? '<th></th>' : '') + '</tr>'
                + (cot.length ? cot.map((x, i) => editavel
                    ? `<tr class="${x.escolhida ? 'good' : ''}"><td><input data-ct="fornecedor" data-i="${i}" list="cpFornList" value="${esc(x.fornecedor || '')}"></td><td><input data-ct="valor" data-i="${i}" inputmode="decimal" value="${esc(x.valor || '')}"></td><td><input data-ct="prazo" data-i="${i}" inputmode="numeric" value="${esc(x.prazo || '')}"></td><td><input data-ct="obs" data-i="${i}" value="${esc(x.obs || '')}"></td><td><input type="radio" name="cpEsc" data-esc="${i}"${x.escolhida ? ' checked' : ''}></td><td><button type="button" class="sk-icon" data-rmct="${i}" title="Remover"><i class="fas fa-xmark"></i></button></td></tr>`
                    : `<tr class="${x.escolhida ? 'good' : ''}"><td>${esc(x.fornecedor)}</td><td class="num">${esc(fmtMoeda(num(x.valor)))}</td><td>${esc(x.prazo || '')}</td><td>${esc(x.obs || '')}</td><td>${x.escolhida ? 'Sim' : ''}</td></tr>`).join('')
                    : `<tr><td colspan="${editavel ? 6 : 5}" class="st-empty">Sem cotação. O valor considerado é o dos itens.</td></tr>`);
            resumo();
        };
        if (editavel) ed.bind(resumo);
        paintCot();
        $('cpCot').addEventListener('change', (e) => {
            const el = e.target.closest('[data-ct]'); if (el) { cot[Number(el.dataset.i)][el.dataset.ct] = el.value; resumo(); }
            const r = e.target.closest('[data-esc]'); if (r) { cot.forEach((x, i) => { x.escolhida = i === Number(r.dataset.esc); }); paintCot(); }
        });
        $('cpCot').addEventListener('click', (e) => { const b = e.target.closest('[data-rmct]'); if (b) { cot.splice(Number(b.dataset.rmct), 1); paintCot(); } });
        if ($('cpCotAdd')) $('cpCotAdd').onclick = () => { if (cot.length >= 3) return toast('No máximo 3 cotações.', 'warn'); cot.push({ fornecedor: '', valor: '', prazo: '', obs: '', escolhida: !cot.length }); paintCot(); };
        $('cpX').onclick = closeModal;
        if ($('cpPrint')) $('cpPrint').onclick = () => imprimirCompra(get('compras', c.id) || c);
        const salvar = (a, msg) => { if (upsert('compras', a)) { closeModal(); T.forcar(); toast(msg, 'ok'); } };
        if ($('cpCancel')) $('cpCancel').onclick = () => { const m = prompt('Motivo do cancelamento:'); if (!m) return; const a = Object.assign({}, get('compras', c.id), { status: 'CANCELADA' }); S.historico(a, 'Cancelada: ' + m); salvar(a, 'Solicitação cancelada.'); };
        const decidir = async (aprovar) => {
            const a = get('compras', c.id) || c;
            if (!podeAprovarNivel(nivelAtual(a), a)) return toast('Você não está na alçada deste nível.', 'warn');
            let obs = '';
            if (!aprovar) { obs = prompt('Motivo da reprovação:') || ''; if (!obs) return; }
            const res = await acao('compra.aprovar', { id: c.id, decisao: aprovar ? 'aprovar' : 'reprovar', obs });
            if (!res.ok) return toast(res.erro || 'Não foi possível registrar a decisão.', 'danger');
            const novo = (res.dados && res.dados.item) || get('compras', c.id) || a;
            closeModal(); T.forcar();
            toast(novo.status === 'REPROVADA' ? 'Solicitação reprovada.' : novo.status === 'APROVADA' ? 'Aprovação concluída.' : 'Aprovado. Segue para ' + ((nivelAtual(novo) || {}).nome || 'o próximo nível') + '.', 'ok');
        };
        if ($('cpApr')) $('cpApr').onclick = () => decidir(true);
        if ($('cpRep')) $('cpRep').onclick = () => decidir(false);
        if ($('cpPed')) $('cpPed').onclick = () => {
            const ped = prompt('Número do pedido de compra (no ERP):', ''); if (ped == null) return;
            const a = Object.assign({}, get('compras', c.id), { status: 'COMPRADA', pedidoNumero: ped.trim(), compradoEm: nowBR(), compradoPor: String(user()).toUpperCase() });
            S.historico(a, 'Pedido emitido' + (ped ? ' nº ' + ped : '')); salvar(a, 'Pedido registrado.');
        };
        if ($('cpRec')) $('cpRec').onclick = () => { const a = Object.assign({}, get('compras', c.id), { status: 'RECEBIDA', recebidaEm: nowBR() }); S.historico(a, 'Material recebido'); salvar(a, 'Compra marcada como recebida.'); };
        if ($('cpOk')) $('cpOk').onclick = async () => {
            if ($('cpOk').disabled) return;
            const its = ed.validos();
            if (!its.length) return toast('Inclua pelo menos um item.', 'warn');
            if (its.some(i => !(i.qtd > 0))) return toast('Informe a quantidade de cada item.', 'warn');
            const cots = cot.filter(x => String(x.fornecedor || '').trim()).map(x => Object.assign({}, x, { fornecedor: String(x.fornecedor).toUpperCase() }));
            if (cots.length && !cots.some(x => x.escolhida)) cots[0].escolhida = true;
            const tmp = { itens: its, cotacoes: cots };
            const tot = totalCompra(tmp);
            if (!(tot > 0)) return toast('Informe os valores (nos itens ou numa cotação).', 'warn');
            if (!val('cpJust')) return toast('Escreva a justificativa.', 'warn');
            const a = isNew ? c : Object.assign({}, get('compras', c.id) || c);
            Object.assign(a, { setor: val('cpSetor').toUpperCase(), centroCusto: val('cpCC'), necessidade: val('cpNec'), fornecedorSugerido: val('cpForn').toUpperCase(), itens: its, cotacoes: cots, justificativa: val('cpJust'), total: tot, niveis: niveisPara(tot).map(n => ({ nivel: n.nivel, nome: n.nome })), status: 'AGUARDANDO' });
            if (isNew) {
                $('cpOk').disabled = true;
                let n = null;
                try { n = await S.numero('compras'); } finally { if ($('cpOk')) $('cpOk').disabled = false; }
                Object.assign(a, { id: newId('CP'), numero: n || S.proximoNumero('compras'), data: nowBR(), solicitante: user() }); S.historico(a, 'Enviada para aprovação: ' + fmtMoeda(tot));
            }
            else S.historico(a, 'Solicitação alterada: ' + fmtMoeda(tot));
            salvar(a, isNew ? `Solicitação nº ${a.numero} enviada para ${a.niveis.map(n => n.nome).join(' > ')}.` : 'Solicitação salva.');
        };
    }
    function imprimirCompra(c) {
        S.imprimir(`Solicitação de compra nº ${c.numero}`, S.tpl(`<div class="kv"><div><b>Setor</b>{{setor}}</div><div><b>Centro de custo</b>{{cc}}</div><div><b>Solicitante</b>{{sol}}</div><div><b>Data</b>{{data}}</div><div><b>Necessidade</b>{{nec}}</div><div><b>Situação</b>{{st}}</div>{{#if ped}}<div><b>Pedido no ERP</b>{{ped}}</div>{{/if}}</div>
            <h2>Itens</h2><table><tr><th>Item</th><th class="num">Qtd.</th><th>Un.</th><th class="num">Valor unit.</th><th class="num">Total</th></tr>{{#each itens}}<tr><td>{{desc}}</td><td class="num">{{qtd}}</td><td>{{un}}</td><td class="num">{{vu}}</td><td class="num">{{vt}}</td></tr>{{/each}}</table>
            {{#if cot}}<h2>Cotações</h2><table><tr><th>Fornecedor</th><th class="num">Valor</th><th>Prazo</th><th>Obs.</th><th>Escolhida</th></tr>{{#each cot}}<tr><td>{{fornecedor}}</td><td class="num">{{v}}</td><td>{{prazo}}</td><td>{{obs}}</td><td>{{e}}</td></tr>{{/each}}</table>{{/if}}
            <h2>Justificativa</h2><div class="box">{{just}}</div>
            <h2>Aprovações (total {{total}})</h2><table><tr><th>Alçada</th><th>Decisão</th><th>Por</th><th>Quando</th><th>Obs.</th></tr>{{#each niveis}}<tr><td>{{nome}}</td><td>{{dec}}</td><td>{{por}}</td><td>{{em}}</td><td>{{obs}}</td></tr>{{/each}}</table>`, {
            setor: c.setor || '---', cc: c.centroCusto || '---', sol: String(c.solicitante || '').toUpperCase(), data: S.fmtDT(c.data), nec: S.fmtDate(c.necessidade), st: (CP[c.status] || {}).t, ped: c.pedidoNumero,
            itens: (c.itens || []).map(i => ({ desc: i.desc, qtd: fmtN(i.qtd), un: i.un, vu: fmtMoeda(num(i.valorUnit)), vt: fmtMoeda(num(i.qtd) * num(i.valorUnit)) })),
            cot: (c.cotacoes || []).map(x => ({ fornecedor: x.fornecedor, v: fmtMoeda(num(x.valor)), prazo: x.prazo, obs: x.obs, e: x.escolhida ? 'Sim' : '' })),
            just: c.justificativa, total: fmtMoeda(totalCompra(c)),
            niveis: (c.niveis || []).map(n => ({ nome: n.nome, dec: n.decisao === 'APROVADO' ? 'Aprovado' : n.decisao === 'REPROVADO' ? 'Reprovado' : 'Pendente', por: n.por || '', em: n.em ? S.fmtDT(n.em) : '', obs: n.obs || '' }))
        }));
    }

    // ---------- alçadas ----------
    function alcadaForm() {
        let al = alcadas().map(a => Object.assign({}, a, { aprovadores: (a.aprovadores || []).join(', ') }));
        const ok = modal('Alçadas de aprovação de compra', `<div class="sk-form one">
            <table class="st-items" id="alT"></table><button type="button" class="sk-btn sm st-addrow" id="alAdd"><i class="fas fa-plus"></i> Nível</button>
            <div class="sk-note">A compra passa por todos os níveis até o primeiro cujo limite cobre o valor. Deixe o limite vazio no último (sem limite). Aprovadores: nomes de usuário separados por vírgula; vazio = o setor com o mesmo nome (nível 1: Compras). O administrador aprova qualquer nível; quem pediu não aprova a própria.</div>
            ${datalist('alUsers', S.usuarios())}</div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="alX">Cancelar</button><button class="sk-btn primary" id="alOk">Salvar</button>', true);
        if (!ok) return;
        const paint = () => { $('alT').innerHTML = '<tr><th style="width:60px">Nível</th><th>Nome</th><th class="num" style="width:140px">Até (R$)</th><th>Aprovadores</th><th></th></tr>' + al.map((a, i) => `<tr><td>${i + 1}</td><td><input data-al="nome" data-i="${i}" value="${esc(a.nome)}"></td><td><input data-al="ate" data-i="${i}" inputmode="decimal" value="${esc(a.ate == null ? '' : a.ate)}" placeholder="sem limite"></td><td><input data-al="aprovadores" data-i="${i}" list="alUsers" value="${esc(a.aprovadores)}"></td><td><button type="button" class="sk-icon" data-rmal="${i}" title="Remover"><i class="fas fa-xmark"></i></button></td></tr>`).join(''); };
        paint();
        $('alT').addEventListener('change', (e) => { const el = e.target.closest('[data-al]'); if (el) al[Number(el.dataset.i)][el.dataset.al] = el.value; });
        $('alT').addEventListener('click', (e) => { const b = e.target.closest('[data-rmal]'); if (b && al.length > 1) { al.splice(Number(b.dataset.rmal), 1); paint(); } });
        $('alAdd').onclick = () => { al.push({ nome: '', ate: '', aprovadores: '' }); paint(); };
        $('alX').onclick = closeModal;
        $('alOk').onclick = () => {
            const out = al.filter(a => String(a.nome || '').trim()).map((a, i) => ({ nivel: i + 1, nome: String(a.nome).trim(), ate: String(a.ate == null ? '' : a.ate).trim() === '' ? null : num(a.ate), aprovadores: String(a.aprovadores || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean) }));
            if (!out.length) return toast('Informe pelo menos um nível.', 'warn');
            for (let i = 1; i < out.length; i++) if (out[i - 1].ate == null || (out[i].ate != null && out[i].ate <= out[i - 1].ate)) return toast('Os limites precisam crescer de um nível para o outro (só o último pode ficar sem limite).', 'warn');
            if (S.setCfg('alcadas', out)) { closeModal(); T.forcar(); toast('Alçadas salvas.', 'ok'); }
        };
    }

    // ---------- visibilidade ----------
    function minhas(name) {
        const list = all(name);
        if (name === 'requisicoes' ? podeAtender() : (podeComprar() || S.isAdmin())) return list;
        const u = norm(user()), setor = norm(S.setorUser());
        return list.filter(x => norm(x.solicitante) === u || (setor && norm(x.setor) === setor) || (name === 'compras' && x.status === 'AGUARDANDO' && podeAprovarNivel(nivelAtual(x), x)));
    }
    const paraMim = () => all('compras').filter(c => c.status === 'AGUARDANDO' && podeAprovarNivel(nivelAtual(c), c));

    // ---------- tela ----------
    const T = S.tela({
        id: 'requisicoes', modulo: 'requisicoes', title: 'Requisições e Compras', menu: 'Requisições e Compras', group: 'Setores', icon: 'fa-cart-flatbed',
        desc: 'Pedido de material ao almoxarifado e compras com aprovação por alçada', base: ['perfil'],
        colecoes: ['requisicoes', 'compras', 'setoresCfg'],
        modos: [{ id: 'req', t: 'Requisições' }, { id: 'cp', t: 'Compras' }, { id: 'apr', t: 'Para eu aprovar' }],
        padrao: { st: 'ABERTAS', setor: '', de: '', ate: '' },
        filtros(modo) {
            if (modo === 'apr') return '<div class="mk-note">Solicitações de compra que estão no seu nível de alçada. Dê dois cliques para aprovar ou reprovar.</div>';
            const stm = modo === 'req' ? RQ : CP;
            return `<label>Situação</label><select class="sx-in" data-f="st"><option value="ABERTAS">Em aberto</option>${opts(stm, '')}<option value="">Todas</option></select>
                <label>Setor</label><input class="sx-in" data-f="setor" list="stSetorF">${datalist('stSetorF', S.SETORES)}
                <label>Período</label><div class="sx-range"><input type="date" class="sx-in" data-f="de"><span>a</span><input type="date" class="sx-in" data-f="ate"></div>
                ${modo === 'cp' ? `<div class="mk-note">Alçadas: ${alcadas().map(a => `${esc(a.nome)} ${a.ate == null ? 'acima' : 'até ' + esc(fmtMoeda(a.ate))}`).join(' · ')}</div>` : ''}`;
        },
        linhas(modo, f) {
            if (modo === 'apr') return paraMim().sort((a, b) => String(a.data).localeCompare(String(b.data)));
            const name = modo === 'req' ? 'requisicoes' : 'compras';
            const fech = modo === 'req' ? RQ_FECH : CP_FECH;
            const sq = norm(f.setor);
            return minhas(name).filter(x => {
                if (f.st === 'ABERTAS' ? fech(x.status) : f.st && x.status !== f.st) return false;
                if (sq && !norm(x.setor).includes(sq)) return false;
                const d = String(x.data || '').slice(0, 10);
                return (!f.de || d >= f.de) && (!f.ate || d <= f.ate);
            }).sort((a, b) => (modo === 'req' ? (a.prioridade === 'URGENTE' ? 0 : 1) - (b.prioridade === 'URGENTE' ? 0 : 1) : 0) || String(b.data).localeCompare(String(a.data)));
        },
        colunas(modo) {
            if (modo === 'req') return [
                { h: 'Nº', num: true, w: '56px', v: r => `<b>${esc(r.numero)}</b>`, csv: r => Number(r.numero) },
                { h: 'Data', v: r => fmtDT(r.data), csv: r => String(r.data || '').slice(0, 10) },
                { h: 'Solicitante', v: r => esc(String(r.solicitante || '').toUpperCase()), csv: r => r.solicitante },
                { h: 'Setor', v: r => esc(r.setor || '---'), csv: r => r.setor },
                { h: 'Itens', cls: 'mk-clip', v: r => esc((r.itens || []).map(i => `${fmtN(i.qtd)} ${i.un} ${i.desc}`).join('; ')), csv: r => (r.itens || []).map(i => `${i.qtd} ${i.un} ${i.desc}`).join('; ') },
                { h: 'Preciso até', v: r => (r.necessidade && r.necessidade < today() && !RQ_FECH(r.status) ? `<span class="sx-st danger">${fmtDate(r.necessidade)}</span>` : fmtDate(r.necessidade)), csv: r => r.necessidade },
                { h: 'Prioridade', v: r => chip(r.prioridade, PRI), csv: r => (PRI[r.prioridade] || {}).t },
                { h: 'Situação', v: r => chip(r.status, RQ), csv: r => (RQ[r.status] || {}).t }
            ];
            return [
                { h: 'Nº', num: true, w: '56px', v: c => `<b>${esc(c.numero)}</b>`, csv: c => Number(c.numero) },
                { h: 'Data', v: c => fmtDT(c.data), csv: c => String(c.data || '').slice(0, 10) },
                { h: 'Solicitante', v: c => esc(String(c.solicitante || '').toUpperCase()), csv: c => c.solicitante },
                { h: 'Setor', v: c => esc(c.setor || '---'), csv: c => c.setor },
                { h: 'Itens', cls: 'mk-clip', v: c => esc((c.itens || []).map(i => i.desc).join('; ')), csv: c => (c.itens || []).map(i => `${i.qtd} ${i.un} ${i.desc}`).join('; ') },
                { h: 'Total', num: true, v: c => esc(fmtMoeda(totalCompra(c))), csv: c => Math.round(totalCompra(c) * 100) / 100 },
                { h: 'Cotações', num: true, v: c => (c.cotacoes || []).length, csv: c => (c.cotacoes || []).length },
                { h: 'Alçada', v: c => { const n = nivelAtual(c); return c.status === 'AGUARDANDO' && n ? `<span class="sx-st warn">${esc(n.nome)}</span> <small class="mk-sub">${(c.niveis || []).filter(x => x.decisao).length}/${(c.niveis || []).length}</small>` : esc((c.niveis || []).map(x => x.nome).join(' > ')); }, csv: c => (c.niveis || []).map(x => x.nome + (x.decisao ? ' ' + x.decisao : '')).join(' > ') },
                { h: 'Situação', v: c => chip(c.status, CP), csv: c => (CP[c.status] || {}).t }
            ];
        },
        rowCls: (r, modo) => (modo === 'req' && r.prioridade === 'URGENTE' && !RQ_FECH(r.status) ? 'st-row-late' : ''),
        acoes(modo) {
            if (modo === 'req') return [
                { id: 'novo', icon: 'fa-plus', t: 'Nova requisição', cls: 'green', fn: () => reqForm(null) },
                { id: 'abrir', txt: 'Abrir', sel: true, fn: (r) => reqForm(get('requisicoes', r.id)) },
                { id: 'atender', txt: 'Atender', icon: 'fa-dolly', sel: true, so: podeAtender, ativo: (r) => r && !RQ_FECH(r.status), fn: (r) => atender(get('requisicoes', r.id)) },
                { id: 'print', icon: 'fa-print', t: 'Imprimir', sel: true, fn: (r) => imprimirReq(get('requisicoes', r.id)) }
            ];
            return [
                { id: 'novo', icon: 'fa-plus', t: 'Nova solicitação de compra', cls: 'green', fn: () => compraForm(null) },
                { id: 'abrir', txt: modo === 'apr' ? 'Abrir para decidir' : 'Abrir', sel: true, fn: (r) => compraForm(get('compras', r.id)) },
                { id: 'print', icon: 'fa-print', t: 'Imprimir', sel: true, fn: (r) => imprimirCompra(get('compras', r.id)) },
                { id: 'alc', icon: 'fa-sitemap', t: 'Alçadas de aprovação', so: podeConfig, fn: alcadaForm }
            ];
        },
        abrir: (r, modo) => (modo === 'req' ? (podeAtender() && !RQ_FECH(r.status) && norm(r.solicitante) !== norm(user()) ? atender(get('requisicoes', r.id)) : reqForm(get('requisicoes', r.id))) : compraForm(get('compras', r.id))),
        topo(rows, modo) {
            const k = (cls, ic, l, v, s) => `<div class="awx-kpi ${cls}"><i class="fas ${ic}"></i><div><span>${l}</span><b>${v}</b>${s ? `<small>${s}</small>` : ''}</div></div>`;
            if (modo === 'req') {
                const ab = minhas('requisicoes').filter(r => !RQ_FECH(r.status));
                return `<div class="awx-kpis st-kpis">${k(ab.length ? 'warn' : '', 'fa-inbox', 'Requisições em aberto', ab.length)}${k(ab.some(r => r.prioridade === 'URGENTE') ? 'danger' : '', 'fa-bolt', 'Urgentes', ab.filter(r => r.prioridade === 'URGENTE').length)}${k(ab.some(r => r.necessidade && r.necessidade < today()) ? 'danger' : '', 'fa-calendar-xmark', 'Atrasadas', ab.filter(r => r.necessidade && r.necessidade < today()).length)}</div>`;
            }
            const ag = minhas('compras').filter(c => c.status === 'AGUARDANDO');
            const mes = today().slice(0, 7);
            const apr = all('compras').filter(c => ['APROVADA', 'COMPRADA', 'RECEBIDA'].includes(c.status) && String(c.aprovadaEm || c.data || '').slice(0, 7) === mes);
            return `<div class="awx-kpis st-kpis">${k(paraMim().length ? 'danger' : '', 'fa-user-check', 'Esperando minha aprovação', paraMim().length)}${k(ag.length ? 'warn' : '', 'fa-hourglass-half', 'Aguardando aprovação', ag.length, fmtMoeda(ag.reduce((s, c) => s + totalCompra(c), 0)))}${k('', 'fa-sack-dollar', 'Aprovado no mês', fmtMoeda(apr.reduce((s, c) => s + totalCompra(c), 0)), apr.length + ' solicitação(ões)')}</div>`;
        },
        vazio: (modo) => (modo === 'apr' ? 'Nada esperando a sua aprovação.' : modo === 'req' ? 'Nenhuma requisição. Use + para pedir material.' : 'Nenhuma solicitação de compra.')
    });

    // ---------- demonstração ----------
    function demo() {
        if (!S.isDemo() || all('requisicoes').length || localStorage.getItem('aw_setores_demo_rq')) return;
        localStorage.setItem('aw_setores_demo_rq', '1');
        const back = (h) => new Date(Date.parse(nowBR()) - h * 3600e3).toISOString();
        [['PRODUÇÃO', 'URGENTE', 'ABERTA', [['LUVA NITRÍLICA', 10, 'CX'], ['TOUCA DESCARTÁVEL', 5, 'PCT']], 3],
            ['MANUTENÇÃO', 'NORMAL', 'SEPARACAO', [['ROLAMENTO 6205', 4, 'UN'], ['GRAXA AZUL', 1, 'KG']], 20],
            ['ADMINISTRATIVO', 'NORMAL', 'ATENDIDA', [['PAPEL A4', 5, 'PCT']], 50],
            ['EXPEDIÇÃO', 'NORMAL', 'PARCIAL', [['FITA ADESIVA 48MM', 20, 'RL'], ['FILME STRETCH', 6, 'RL']], 30]]
            .forEach((x, i) => {
                const it = x[3].map(y => ({ desc: y[0], qtd: y[1], un: y[2], entregue: x[2] === 'ATENDIDA' ? y[1] : x[2] === 'PARCIAL' ? Math.floor(y[1] / 2) : undefined }));
                upsert('requisicoes', { id: 'DEMO_RQ' + (i + 1), numero: i + 1, data: back(x[4]), solicitante: 'CONFERENTE DEMO ' + (i % 2 + 1), setor: x[0], centroCusto: '', necessidade: addDays(today(), i === 0 ? 0 : 2), prioridade: x[1], status: x[2], itens: it, obs: '', historico: [{ em: back(x[4]), por: 'DEMO', texto: 'Requisição enviada' }], atendidoPor: ['ATENDIDA', 'PARCIAL'].includes(x[2]) ? 'ALMOXARIFADO DEMO' : '', atendidoEm: ['ATENDIDA', 'PARCIAL'].includes(x[2]) ? back(x[4] - 4) : '' });
            });
        const mk = (id, n, setor, itens, cot, niveis, status, h) => upsert('compras', { id, numero: n, data: back(h), solicitante: 'CONFERENTE DEMO 1', setor, centroCusto: '', necessidade: addDays(today(), 5), itens, cotacoes: cot, justificativa: 'Reposição de material de uso contínuo.', niveis, status, total: totalCompra({ itens, cotacoes: cot }), historico: [{ em: back(h), por: 'DEMO', texto: 'Enviada para aprovação' }] });
        mk('DEMO_CP1', 1, 'MANUTENÇÃO', [{ desc: 'MOTOR ELÉTRICO 5CV', qtd: 1, un: 'UN', valorUnit: 3200 }], [{ fornecedor: 'ELETRO MOTORES LTDA', valor: 3200, prazo: 5, obs: '', escolhida: true }, { fornecedor: 'WEG DISTRIBUIDOR', valor: 3480, prazo: 3, obs: '' }], [{ nivel: 1, nome: 'Compras' }], 'AGUARDANDO', 6);
        mk('DEMO_CP2', 2, 'PRODUÇÃO', [{ desc: 'EMPILHADEIRA ELÉTRICA (REFORMA)', qtd: 1, un: 'UN', valorUnit: 28500 }], [], [{ nivel: 1, nome: 'Compras', decisao: 'APROVADO', por: 'COMPRAS DEMO', em: back(20) }, { nivel: 2, nome: 'Financeiro' }], 'AGUARDANDO', 30);
        mk('DEMO_CP3', 3, 'ADMINISTRATIVO', [{ desc: 'CADEIRA DE ESCRITÓRIO', qtd: 4, un: 'UN', valorUnit: 690 }], [], [{ nivel: 1, nome: 'Compras', decisao: 'APROVADO', por: 'COMPRAS DEMO', em: back(70) }], 'COMPRADA', 90);
    }

    AW.requisicoes = { reqForm, compraForm, niveisPara, totalCompra, acaoLocal: LOCAL };

    function init() {
        let tries = 0;
        const t = setInterval(() => { tries++; if (window.isDataLoadedFromServer || tries > 20) { clearInterval(t); try { demo(); } catch (e) { console.warn('[Requisições] demo', e); } } }, 1000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
