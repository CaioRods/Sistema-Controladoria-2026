// =========================================================================
// CONTROLADORIA — MODO CAMPO: ALMOXARIFADO (v1)
//
// 1. Atender requisição: mesmo formato da tela "Requisições e compras"
//    (erp-requisicoes.js). Com a ação do servidor (AW.acao
//    'requisicao.atender', migração 011) a baixa de estoque acontece no banco;
//    sem ela, grava o registro como a tela do sistema grava hoje.
// 2. Inventário por local: abrir, contagem cega 1 e 2 (a pessoa nunca vê o
//    saldo do sistema), enviar. Só existe com as migrações 009 e 011.
//    A quantidade é digitada (sem leitor de código de barras).
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const C = window.AWCampo = window.AWCampo || {};
    if (!C.ui || !C.filaLib) return;
    const U = C.ui, F = C.filaLib;
    const { esc, norm, num, fmtN } = U;

    const RQ = {
        ABERTA: { t: 'Aberta', cls: 'perigo' }, SEPARACAO: { t: 'Em separação', cls: 'aviso' }, PARCIAL: { t: 'Atendida em parte', cls: 'info' },
        ATENDIDA: { t: 'Atendida', cls: 'ok' }, RECUSADA: { t: 'Recusada', cls: 'mudo' }, CANCELADA: { t: 'Cancelada', cls: 'mudo' }
    };
    const FECHADA = (s) => ['ATENDIDA', 'RECUSADA', 'CANCELADA'].includes(s);
    const limpo = (r) => { const o = Object.assign({}, r); delete o._pendente; return o; };
    const historico = (item, texto, quem) => {
        item.historico = Array.isArray(item.historico) ? item.historico.slice() : [];
        item.historico.push({ em: U.agoraBR(), por: quem, texto: String(texto || '').slice(0, 600) });
        return item;
    };
    const MSG_SEM_SERVIDOR = 'Disponível depois da atualização do servidor (migrações 009 e 011).';

    // ---------------- menu do almoxarifado ----------------
    function menu(ctx) {
        const corpo = ctx.tela({
            titulo: 'Almoxarifado', html: `<div class="cp-menu">
                <button type="button" class="cp-cartao" id="alReq"><span class="cp-cartao-t">Atender requisição</span><span class="cp-cartao-d">Separar e entregar o material pedido pelos setores.</span></button>
                <button type="button" class="cp-cartao" id="alInv"><span class="cp-cartao-t">Inventário</span><span class="cp-cartao-d">Contagem cega por local.</span></button>
            </div>`
        });
        corpo.querySelector('#alReq').onclick = () => requisicoes(ctx);
        corpo.querySelector('#alInv').onclick = () => inventarios(ctx);
    }

    // ---------------- requisições ----------------
    async function requisicoes(ctx) {
        const corpo = ctx.tela({ titulo: 'Requisições para atender', voltar: () => menu(ctx), html: '<p class="cp-carregando">Carregando...</p>' });
        const l = (await ctx.lista('requisicoes')).filter((r) => !FECHADA(r.status))
            .sort((a, b) => (a.prioridade === 'URGENTE' ? 0 : 1) - (b.prioridade === 'URGENTE' ? 0 : 1) || String(a.necessidade || '').localeCompare(String(b.necessidade || '')));
        corpo.innerHTML = l.length ? `<ul class="cp-lista">${l.map((r) => `<li><button type="button" class="cp-item cp-item-btn" data-rq="${esc(r.id)}">
                <span class="cp-item-t">Nº ${esc(r.numero != null ? r.numero : '---')} · ${esc(r.setor || '---')}${r.prioridade === 'URGENTE' ? ' <span class="cp-tag perigo">urgente</span>' : ''}${r._pendente ? ' <span class="cp-tag">não enviado</span>' : ''}</span>
                <span class="cp-item-s">${esc(String(r.solicitante || '').toUpperCase())} · precisa até ${esc(U.fmtData(r.necessidade))} · <span class="cp-st ${esc((RQ[r.status] || {}).cls || '')}">${esc((RQ[r.status] || {}).t || r.status)}</span></span>
                <span class="cp-item-s">${esc((r.itens || []).map((i) => i.desc).filter(Boolean).slice(0, 3).join(', '))}${(r.itens || []).length > 3 ? '...' : ''}</span>
            </button></li>`).join('')}</ul>` : '<div class="cp-vazio">Nenhuma requisição esperando atendimento.</div>';
        corpo.onclick = (e) => {
            const b = e.target.closest('[data-rq]');
            if (b) { const r = l.find((x) => x.id === b.dataset.rq); if (r) atender(ctx, r); }
        };
    }

    async function atender(ctx, r) {
        const locais = await ctx.lista('estoqueLocais').catch(() => []);
        const itens = (r.itens || []).map((i) => Object.assign({}, i, { entregue: i.entregue != null ? i.entregue : i.qtd }));
        const quem = String(ctx.nomeUsuario()).toUpperCase();
        const corpo = ctx.tela({
            titulo: `Requisição nº ${r.numero != null ? r.numero : '---'}`, voltar: () => requisicoes(ctx),
            sub: `Setor ${r.setor || '---'} · ${String(r.solicitante || '').toUpperCase()} · precisa até ${U.fmtData(r.necessidade)}`,
            html: `<form class="cp-form" id="atForm" novalidate>
                <div class="cp-itens">${itens.map((i, k) => `<div class="cp-linha">
                    <div class="cp-linha-t">${esc(i.desc)}<span class="cp-item-s">Pedido: ${esc(fmtN(i.qtd))} ${esc(i.un || '')}</span></div>
                    <label class="cp-campo cp-qtd"><span>Entregue</span><input data-at="${k}" inputmode="decimal" autocomplete="off" value="${esc(i.entregue)}" aria-label="Quantidade entregue de ${esc(i.desc)}"></label>
                </div>`).join('')}</div>
                ${locais.length ? `<label class="cp-campo"><span>Local de saída do estoque</span><select id="atLocal"><option value="">Não informar</option>${locais.map((x) => `<option value="${esc(x.id)}">${esc(x.nome || x.id)}</option>`).join('')}</select></label>` : ''}
                <label class="cp-campo"><span>Retirado por</span><input id="atRet" autocomplete="off" value="${esc(String(r.solicitante || '').toUpperCase())}"></label>
                <label class="cp-campo"><span>Observação</span><input id="atObs" autocomplete="off" maxlength="300"></label>
                <div class="cp-acoes">
                    <button type="submit" class="cp-btn primario grande" id="atOk">Entregar</button>
                    ${r.status !== 'SEPARACAO' ? '<button type="button" class="cp-btn" id="atSep">Em separação</button>' : ''}
                    <button type="button" class="cp-btn perigo" id="atRec">Recusar</button>
                </div>
            </form>`
        });
        const $ = U.$;
        corpo.addEventListener('input', (e) => { const el = e.target.closest('[data-at]'); if (el) itens[Number(el.dataset.at)].entregue = el.value; });
        const base = limpo(r);
        const gravar = async (novo, resumo, msg) => {
            const op = await ctx.enfileirar({ tipo: 'salvar', colecao: 'requisicoes', dados: novo, base, resumo });
            if (op) { U.toast(msg, 'ok'); requisicoes(ctx); }
        };
        if ($('atSep')) $('atSep').onclick = () => {
            const a = Object.assign({}, base, { status: 'SEPARACAO' });
            historico(a, 'Em separação por ' + quem, ctx.nomeUsuario());
            gravar(a, `Requisição nº ${r.numero}: em separação`, 'Requisição em separação.');
        };
        $('atRec').onclick = async () => {
            const m = String($('atObs').value || '').trim();
            if (!m) { U.toast('Escreva o motivo da recusa em "Observação".', 'aviso'); $('atObs').focus(); return; }
            if (!(await U.confirmar(`Recusar a requisição nº ${r.numero}?`, { titulo: 'Recusar', ok: 'Recusar', perigo: true }))) return;
            const a = Object.assign({}, base, { status: 'RECUSADA', atendidoPor: quem, atendidoEm: U.agoraBR() });
            historico(a, 'Recusada: ' + m, ctx.nomeUsuario());
            gravar(a, `Requisição nº ${r.numero}: recusada`, 'Requisição recusada.');
        };
        $('atForm').onsubmit = async (e) => {
            e.preventDefault();
            if (itens.some((i) => num(i.entregue) < 0 || num(i.entregue) > num(i.qtd) * 10)) { U.toast('Confira as quantidades entregues.', 'aviso'); return; }
            if (itens.every((i) => !num(i.entregue))) { U.toast('Nenhum item entregue. Use "Recusar" se não houver material.', 'aviso'); return; }
            const total = itens.every((i) => num(i.entregue) >= num(i.qtd));
            const obs = String($('atObs').value || '').trim();
            const ret = String($('atRet').value || '').trim().toUpperCase();
            const localId = $('atLocal') ? $('atLocal').value || null : null;
            const a = Object.assign({}, base, {
                itens: itens.map((i) => Object.assign({}, i, { entregue: num(i.entregue) })),
                status: total ? 'ATENDIDA' : 'PARCIAL', atendidoPor: quem, atendidoEm: U.agoraBR(), retiradoPor: ret
            });
            historico(a, (total ? 'Entregue' : 'Entregue em parte') + ' a ' + (ret || '---') + (obs ? ' · ' + obs : ''), ctx.nomeUsuario());
            $('atOk').disabled = true;
            const op = await ctx.enfileirar({
                tipo: 'acao', nome: 'requisicao.atender', colecao: 'requisicoes', id: r.id,
                dados: {
                    id: r.id, retiradoPor: ret, obs,
                    itens: a.itens.map((i) => ({ produtoId: i.produtoId || null, desc: i.desc, quantidade: num(i.entregue), un: i.un || null, localId }))
                },
                local: { colecao: 'requisicoes', dados: a, base },
                resumo: `Requisição nº ${r.numero}: ${total ? 'entregue' : 'entrega parcial'}`
            });
            if (!op) { $('atOk').disabled = false; return; }
            U.toast(total ? 'Requisição atendida.' : 'Entrega parcial registrada. A compra do que faltou se pede no sistema completo.', 'ok');
            requisicoes(ctx);
        };
    }

    // ---------------- inventário ----------------
    async function inventarioDisponivel(ctx) {
        if (!ctx.dados.disponivel('inventario')) return false;
        return ctx.dados.acao.disponivel('inventario.contar');
    }

    async function inventarios(ctx) {
        const corpo = ctx.tela({ titulo: 'Inventário', voltar: () => menu(ctx), html: '<p class="cp-carregando">Carregando...</p>' });
        if (!(await inventarioDisponivel(ctx))) {
            corpo.innerHTML = `<div class="cp-vazio"><p>${esc(MSG_SEM_SERVIDOR)}</p></div>`;
            return;
        }
        let lista = null;
        try {
            lista = await ctx.dados.tabela('inventarios', { montar: (q) => q.in('status', ['aberto', 'em_contagem']).order('aberto_em', { ascending: false }) });
            ctx.cache.gravar('inventarios:abertos', lista);
        } catch (e) {
            lista = await ctx.cache.ler('inventarios:abertos');
            if (!lista) { corpo.innerHTML = '<div class="cp-vazio"><p>Sem conexão para ver os inventários. Abra uma vez com sinal; depois a contagem funciona sem sinal.</p></div>'; return; }
        }
        const locais = await ctx.lista('estoqueLocais').catch(() => []);
        const nomeLocal = (id) => { const x = locais.find((l) => l.id === id); return x ? (x.nome || x.id) : (id || '---'); };
        const podeAbrir = ctx.ehGestor() || ctx.papeis.has('almox');
        corpo.innerHTML = (podeAbrir ? '<div class="cp-acoes"><button type="button" class="cp-btn primario grande" id="ivNovo">Abrir inventário</button></div>' : '')
            + (lista.length ? `<ul class="cp-lista">${lista.map((v) => `<li><button type="button" class="cp-item cp-item-btn" data-iv="${esc(v.id)}">
                <span class="cp-item-t">${esc(nomeLocal(v.local_id))}</span>
                <span class="cp-item-s">Aberto em ${esc(U.fmtDT(v.aberto_em))}${v.aberto_por ? ' por ' + esc(String(v.aberto_por).toUpperCase()) : ''} · ${esc(v.status === 'em_contagem' ? 'em contagem' : 'aberto')}</span>
            </button></li>`).join('')}</ul>` : '<div class="cp-vazio">Nenhum inventário aberto.</div>');
        corpo.onclick = (e) => {
            const b = e.target.closest('[data-iv]');
            if (b) { const v = lista.find((x) => x.id === b.dataset.iv); if (v) contar(ctx, v, nomeLocal(v.local_id), 1); }
        };
        if (U.$('ivNovo')) U.$('ivNovo').onclick = () => abrirInventario(ctx, locais);
    }

    async function abrirInventario(ctx, locais) {
        if (!locais.length) { U.toast('Cadastre os locais de estoque no sistema completo antes.', 'aviso'); return; }
        if (navigator.onLine === false) { U.toast('Abrir inventário precisa de sinal. A contagem depois funciona sem sinal.', 'aviso'); return; }
        let localId = null;
        const v = await U.dialogo({
            titulo: 'Abrir inventário',
            html: `<label class="cp-campo"><span>Local</span><select id="ivLocal">${locais.map((x) => `<option value="${esc(x.id)}">${esc(x.nome || x.id)}</option>`).join('')}</select></label>`,
            botoes: [{ texto: 'Cancelar', valor: null }, { texto: 'Abrir', tipo: 'primario', valor: 'ok', antes: (corpo) => { localId = corpo.querySelector('#ivLocal').value; } }]
        });
        if (v !== 'ok' || !localId) return;
        try {
            const r = await ctx.dados.acao.executar('inventario.abrir', { localId }, { op: F.gerarId() });
            if (!r || r.ok === false) throw new Error((r && r.erro) || 'O servidor recusou a abertura.');
            U.toast('Inventário aberto.', 'ok');
            const x = locais.find((l) => l.id === localId);
            contar(ctx, { id: r.dados && r.dados.id, local_id: localId }, x ? (x.nome || x.id) : localId, 1);
        } catch (e) {
            U.toast(F.codigoErro(e) === 'rede' ? 'Sem conexão com o servidor.' : (e.message || 'Não foi possível abrir.'), 'erro');
        }
    }

    async function contar(ctx, inv, nomeLocal, contagem) {
        if (!inv || !inv.id) { U.toast('Inventário sem código. Atualize a lista.', 'erro'); return; }
        const corpo = ctx.tela({ titulo: 'Contagem: ' + nomeLocal, voltar: () => inventarios(ctx), html: '<p class="cp-carregando">Carregando...</p>' });
        const produtos = await ctx.lista('produtos').catch(() => []);
        const nomeProd = (id) => { const p = produtos.find((x) => x.id === id || x.codigo === id); return p ? [p.codigo, p.nome].filter(Boolean).join(' · ') : String(id); };
        // itens do inventário: só o código do produto e SE já foi contado (nunca o saldo)
        let itens = null;
        const ck = 'inventario:' + inv.id + ':itens';
        try {
            itens = await ctx.dados.tabela('inventario_itens', { colunas: 'produto_id, contagem1, contagem2', montar: (q) => q.eq('inventario_id', inv.id) });
            ctx.cache.gravar(ck, itens);
        } catch (e) { itens = (await ctx.cache.ler(ck)) || []; }
        const pend = (await ctx.fila.listar()).filter((o) => o.tipo === 'acao' && o.nome === 'inventario.contar' && o.dados && o.dados.id === inv.id);
        const contadoAqui = new Map();
        pend.forEach((o) => { if (Number(o.dados.contagem) === contagem) contadoAqui.set(o.dados.produtoId, o.dados.quantidade); });
        const jaContado = (pid) => contadoAqui.has(pid) || itens.some((i) => i.produto_id === pid && i['contagem' + contagem] != null);
        const ids = [...new Set(itens.map((i) => i.produto_id).concat([...contadoAqui.keys()]))];
        corpo.innerHTML = `
            <div class="cp-seg" role="group" aria-label="Contagem">
                <button type="button" class="cp-btn${contagem === 1 ? ' primario' : ''}" data-cont="1" aria-pressed="${contagem === 1}">Contagem 1</button>
                <button type="button" class="cp-btn${contagem === 2 ? ' primario' : ''}" data-cont="2" aria-pressed="${contagem === 2}">Contagem 2</button>
            </div>
            <p class="cp-nota">Contagem cega: conte o que está no local e digite. O saldo do sistema não aparece aqui.</p>
            <form class="cp-form" id="ivForm" novalidate>
                <label class="cp-campo"><span>Produto (código ou nome)</span><input id="ivProd" list="ivProdL" autocomplete="off"></label>
                <datalist id="ivProdL">${produtos.slice(0, 1500).map((p) => `<option value="${esc([p.codigo, p.nome].filter(Boolean).join(' · '))}">`).join('')}</datalist>
                <label class="cp-campo"><span>Quantidade contada</span><input id="ivQtd" inputmode="decimal" autocomplete="off"></label>
                <div class="cp-acoes"><button type="submit" class="cp-btn primario grande">Guardar contagem</button></div>
            </form>
            <h2 class="cp-h2">Produtos deste inventário (${ids.length})</h2>
            <ul class="cp-lista" id="ivLista">${ids.length ? ids.map((pid) => `<li><button type="button" class="cp-item cp-item-btn" data-pid="${esc(pid)}">
                <span class="cp-item-t">${esc(nomeProd(pid))}</span>
                <span class="cp-item-s">${jaContado(pid) ? '<span class="cp-st ok">contado</span>' + (contadoAqui.has(pid) ? ' · neste aparelho: ' + esc(fmtN(contadoAqui.get(pid))) + (pend.some((o) => o.dados.produtoId === pid && o.estado !== 'pendente') ? ' · <b class="cp-txt-perigo">não enviado</b>' : '') : '') : '<span class="cp-st aviso">falta contar</span>'}</span>
            </button></li>`).join('') : '<li class="cp-vazio">Use o campo acima para contar cada produto do local.</li>'}</ul>`;
        corpo.querySelectorAll('[data-cont]').forEach((b) => { b.onclick = () => contar(ctx, inv, nomeLocal, Number(b.dataset.cont)); });
        const achar = (txt) => {
            const t = norm(txt);
            if (!t) return null;
            return produtos.find((p) => norm([p.codigo, p.nome].filter(Boolean).join(' · ')) === t)
                || produtos.find((p) => norm(p.codigo) === t) || produtos.find((p) => norm(p.nome) === t) || null;
        };
        U.$('ivLista').onclick = (e) => {
            const b = e.target.closest('[data-pid]');
            if (!b) return;
            const p = produtos.find((x) => x.id === b.dataset.pid);
            U.$('ivProd').value = p ? [p.codigo, p.nome].filter(Boolean).join(' · ') : b.dataset.pid;
            U.$('ivProd').dataset.pid = b.dataset.pid;
            U.$('ivQtd').focus();
        };
        U.$('ivProd').oninput = () => { delete U.$('ivProd').dataset.pid; };
        U.$('ivForm').onsubmit = async (e) => {
            e.preventDefault();
            const pid = U.$('ivProd').dataset.pid || (achar(U.$('ivProd').value) || {}).id;
            if (!pid) { U.toast('Escolha um produto da lista.', 'aviso'); U.$('ivProd').focus(); return; }
            const qtxt = String(U.$('ivQtd').value || '').trim();
            if (!qtxt || isNaN(num(qtxt)) || num(qtxt) < 0) { U.toast('Digite a quantidade contada.', 'aviso'); U.$('ivQtd').focus(); return; }
            const q = num(qtxt);
            const op = await ctx.enfileirar({
                tipo: 'acao', nome: 'inventario.contar', colecao: 'inventarios', id: inv.id + ':' + pid + ':' + contagem,
                dados: { id: inv.id, produtoId: pid, quantidade: q, contagem },
                resumo: `Inventário ${nomeLocal}, contagem ${contagem}: ${nomeProd(pid)} = ${fmtN(q)}`
            });
            if (!op) return;
            U.toast('Contagem guardada.', 'ok');
            contar(ctx, inv, nomeLocal, contagem);
        };
    }

    (C.tarefas = C.tarefas || []).push({
        id: 'almox', papel: 'almox', modulo: 'requisicoes',
        titulo: 'Almoxarifado', descricao: 'Atender requisições e contar inventário.',
        abrir: menu
    });
})();
