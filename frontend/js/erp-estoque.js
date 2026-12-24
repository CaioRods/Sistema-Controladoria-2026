// =========================================================================
// CONTROLADORIA AW — ESTOQUE E INVENTÁRIO (v1.0)
//
// Tela "Estoque" (módulo do plano: requisicoes) com três visões:
//   Saldo       -> saldo por produto e local (visão estoque_saldos, 009)
//   Movimentos  -> livro de entradas (mapa cego lançado), saídas
//                  (requisição atendida) e ajustes (inventário aprovado)
//   Inventários -> abrir por local, contagem cega 1 e 2, aprovar ajuste
//                  (funções da 011 pelo AW.acao)
// Sem as migrações 009 e 011 (ou na demonstração/prévia) a tela só avisa
// que fica disponível depois da atualização do servidor.
// Precisa de erp-setores.js, services/aw-dados.js e erp-acoes.js antes.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const AW = window.AW = window.AW || {};
    const S = AW.setores;
    if (!S || AW.estoque) return;
    const { $, esc, fmtDT, fmtN, toast, modal, closeModal, datalist, num, norm } = S;

    const AVISO = 'Disponível depois da atualização do servidor (migrações 009 e 011).';
    const INV = {
        aberto: { t: 'Aberto', cls: 'warn' }, em_contagem: { t: 'Em contagem', cls: 'info' },
        aprovado: { t: 'Aprovado', cls: 'ok' }, cancelado: { t: 'Cancelado', cls: 'muted' }
    };
    const TIPO = { entrada: { t: 'Entrada', cls: 'ok' }, saida: { t: 'Saída', cls: 'danger' }, ajuste: { t: 'Ajuste', cls: 'warn' } };
    const ORIGEM = { mapa: 'Mapa cego', requisicao: 'Requisição', inventario: 'Inventário', manual: 'Manual' };

    S.registrarPermissoes('estoque', 'Estoque e inventário', ['ver', 'inventariar', 'aprovar_ajuste']);
    // Igual ao banco (011): sem perfil com estoque.*, vale quem atende requisição
    const podeAtender = () => S.pode('requisicoes', 'atender', () => S.isGestor());
    const podeVer = () => S.pode('estoque', 'ver', () => S.isGestor()) || podeAtender();
    const podeInventariar = () => S.pode('estoque', 'inventariar', () => S.isGestor()) || podeAtender();
    const podeAprovar = () => S.pode('estoque', 'aprovar_ajuste', () => S.isAdmin());

    const disponivel = () => !!(AW.dados && typeof AW.dados.disponivel === 'function' && AW.dados.disponivel('estoque')
        && AW.acao && AW.acao.modo === 'servidor');
    const sb = () => window.supabaseClient || null;

    // ---------- nomes ----------
    const globalDe = (nome, padrao) => { try { return (AW.dados && AW.dados.colecoes && AW.dados.colecoes[nome] && AW.dados.colecoes[nome].global) || padrao; } catch (e) { return padrao; } };
    const produtos = () => (Array.isArray(window[globalDe('produtos', 'productsData')]) ? window[globalDe('produtos', 'productsData')] : []);
    const locais = () => (Array.isArray(window[globalDe('estoqueLocais', 'estoqueLocaisData')]) ? window[globalDe('estoqueLocais', 'estoqueLocaisData')] : []).filter(l => l && l.id && l.ativo !== false);
    function nomeProduto(id) {
        const p = produtos().find(x => x && String(x.id) === String(id));
        if (p) return (p.codigo ? p.codigo + ' · ' : '') + (p.nome || p.id);
        return String(id || '').replace(/^DESC:/, '');
    }
    const nomeLocal = (id) => { const l = locais().find(x => String(x.id) === String(id)); return l ? (l.nome || l.id) : (id || 'Sem local'); };
    const chipDe = (k, mapa) => { const m = mapa[k] || { t: k || '---', cls: 'muted' }; return `<span class="sx-st ${esc(m.cls)}">${esc(m.t)}</span>`; };

    // ---------- dados (carregados ao abrir; a grade lê o cache) ----------
    const cache = { saldo: [], mov: [], inv: [], erro: '', carregando: false, em: 0 };
    async function carregar(modo) {
        if (!disponivel() || cache.carregando) return;
        cache.carregando = true; cache.erro = '';
        try {
            if (modo === 'saldo') cache.saldo = await AW.dados.saldoEstoque({});
            else if (modo === 'mov') {
                const f = T.estado().f || {};
                const r = await AW.dados.movimentosEstoque({ desde: f.de || undefined, ate: f.ate || undefined, tipo: f.tipo || undefined, origem: f.origem || undefined, tamanho: 500 });
                cache.mov = r.linhas || [];
            } else if (modo === 'inv' && sb()) {
                const r = await sb().from('inventarios').select('*').order('aberto_em', { ascending: false }).limit(200);
                if (r.error) throw r.error;
                cache.inv = r.data || [];
            }
            cache.em = Date.now();
        } catch (e) {
            cache.erro = 'Não foi possível ler o estoque: ' + String((e && e.message) || e).split('\n')[0];
        } finally {
            cache.carregando = false;
            T.forcar();
        }
    }

    // ---------- ações ----------
    async function rodar(nome, params, msg) {
        if (!(AW.acao && typeof AW.acao.executar === 'function')) { toast(AVISO, 'warn'); return null; }
        const r = await AW.acao.executar(nome, params);
        if (!r.ok) { toast(r.erro || 'Não foi possível concluir.', 'danger'); return null; }
        if (msg) toast(msg, 'ok');
        return r.dados || {};
    }
    function abrirInventario() {
        if (!disponivel()) return toast(AVISO, 'warn');
        const ls = locais();
        if (!ls.length) return toast('Cadastre um local de estoque antes (Cadastros > Locais de estoque).', 'warn');
        const ok = modal('Abrir inventário', `<div class="sk-form one">
            <label class="sk-field"><span>Local</span><select id="esLocal">${ls.map(l => `<option value="${esc(l.id)}">${esc(l.nome || l.id)}</option>`).join('')}</select></label>
            <div class="sk-note">Entram na lista todos os produtos com movimento neste local. Produto que aparecer na contagem e não estiver na lista entra na hora. Um local só tem um inventário aberto por vez.</div></div>`,
            '<span style="flex:1"></span><button class="sk-btn" id="esX">Cancelar</button><button class="sk-btn primary" id="esOk"><i class="fas fa-clipboard-list"></i> Abrir</button>');
        if (!ok) return;
        $('esX').onclick = closeModal;
        $('esOk').onclick = async () => {
            $('esOk').disabled = true;
            const d = await rodar('inventario.abrir', { localId: $('esLocal').value });
            if ($('esOk')) $('esOk').disabled = false;
            if (!d) return;
            closeModal(); toast(`Inventário aberto com ${Number(d.itens) || 0} produto(s).`, 'ok');
            carregar('inv');
        };
    }
    async function itensDe(inv) {
        const r = await sb().from('inventario_itens').select('*').eq('inventario_id', inv.id).limit(5000);
        if (r.error) throw r.error;
        return r.data || [];
    }
    async function detalhe(inv) {
        if (!inv) return;
        let itens = [];
        try { itens = await itensDe(inv); } catch (e) { return toast('Não foi possível ler os itens do inventário.', 'danger'); }
        const aberto = inv.status === 'aberto' || inv.status === 'em_contagem';
        const final = (i) => (i.contagem2 != null ? Number(i.contagem2) : i.contagem1 != null ? Number(i.contagem1) : null);
        // contagem cega: quem conta não vê o saldo do sistema; quem aprova vê
        const verSaldo = podeAprovar() || !aberto;
        const linhas = itens.sort((a, b) => nomeProduto(a.produto_id).localeCompare(nomeProduto(b.produto_id))).map(i => {
            const f = final(i);
            const dif = f == null ? null : f - Number(i.saldo_sistema || 0);
            return `<tr class="${dif ? 'bad' : ''}"><td>${esc(nomeProduto(i.produto_id))}</td>${verSaldo ? `<td class="num">${esc(fmtN(i.saldo_sistema))}</td>` : ''}<td class="num">${i.contagem1 != null ? esc(fmtN(i.contagem1)) : '---'}</td><td class="num">${i.contagem2 != null ? esc(fmtN(i.contagem2)) : '---'}</td>${verSaldo ? `<td class="num">${dif == null ? '---' : esc(fmtN(dif))}</td>` : ''}</tr>`;
        }).join('');
        const prodOpts = [...new Set(itens.map(i => i.produto_id).concat(produtos().map(p => String(p.id))))];
        const ok = modal(`Inventário · ${nomeLocal(inv.local_id)}`, `<div class="sk-form one">
            <div class="sk-note">Situação: ${chipDe(inv.status, INV)} · aberto em ${fmtDT(inv.aberto_em)} por ${esc(inv.aberto_por || '---')}${inv.aprovado_em ? ` · aprovado em ${fmtDT(inv.aprovado_em)} por ${esc(inv.aprovado_por || '---')}` : ''}</div>
            <div class="st-itemswrap"><table class="st-items"><tr><th>Produto</th>${verSaldo ? '<th class="num">Sistema</th>' : ''}<th class="num">Contagem 1</th><th class="num">Contagem 2</th>${verSaldo ? '<th class="num">Ajuste</th>' : ''}</tr>${linhas || `<tr><td colspan="5" class="st-empty">Nenhum produto ainda.</td></tr>`}</table></div>
            ${aberto && podeInventariar() ? `<b class="st-sub">Registrar contagem</b>
            <label class="sk-field"><span>Produto</span><input id="esProd" list="esProdList" placeholder="Código, nome ou id">${datalist('esProdList', prodOpts.map(nomeProduto))}</label>
            <label class="sk-field"><span>Quantidade contada</span><input id="esQtd" inputmode="decimal"></label>
            <label class="sk-field"><span>Contagem</span><select id="esCont"><option value="1">1ª contagem</option><option value="2">2ª contagem (recontagem)</option></select></label>` : ''}
            </div>`,
            `<span style="flex:1"></span><button class="sk-btn" id="esX">Fechar</button>${aberto && podeInventariar() ? '<button class="sk-btn" id="esCnt"><i class="fas fa-check"></i> Registrar contagem</button>' : ''}${aberto && podeAprovar() ? '<button class="sk-btn primary" id="esApr"><i class="fas fa-scale-balanced"></i> Aprovar ajuste</button>' : ''}`, true);
        if (!ok) return;
        $('esX').onclick = closeModal;
        if ($('esCnt')) $('esCnt').onclick = async () => {
            const txt = String($('esProd').value || '').trim();
            const alvo = prodOpts.find(id => norm(nomeProduto(id)) === norm(txt) || norm(id) === norm(txt));
            if (!alvo) return toast('Escolha um produto da lista.', 'warn');
            const qv = String($('esQtd').value || '').trim();
            if (qv === '' || num(qv) < 0) return toast('Informe a quantidade contada (zero ou mais).', 'warn');
            $('esCnt').disabled = true;
            const d = await rodar('inventario.contar', { id: inv.id, produtoId: alvo, quantidade: num(qv), contagem: Number($('esCont').value) }, 'Contagem registrada.');
            if ($('esCnt')) $('esCnt').disabled = false;
            if (d) { closeModal(); detalhe(Object.assign({}, inv, { status: 'em_contagem' })); }
        };
        if ($('esApr')) $('esApr').onclick = async () => {
            const n = itens.filter(i => final(i) != null && final(i) !== Number(i.saldo_sistema || 0)).length;
            if (!confirm(`Aprovar o inventário? ${n} produto(s) terão o saldo ajustado. Não dá para desfazer.`)) return;
            $('esApr').disabled = true;
            const d = await rodar('inventario.aprovar', { id: inv.id });
            if ($('esApr')) $('esApr').disabled = false;
            if (!d) return;
            closeModal(); toast(`Inventário aprovado: ${(d.ajustes || []).length} ajuste(s).`, 'ok');
            cache.saldo = []; carregar('inv');
        };
    }

    // ---------- tela ----------
    const T = S.tela({
        id: 'estoque', modulo: 'requisicoes', title: 'Estoque', menu: 'Estoque', group: 'Setores', icon: 'fa-boxes-stacked',
        desc: 'Saldo por produto e local, movimentos e inventários', base: ['perfil'],
        modos: [{ id: 'saldo', t: 'Saldo' }, { id: 'mov', t: 'Movimentos' }, { id: 'inv', t: 'Inventários' }],
        padrao: { local: '', tipo: '', origem: '', de: '', ate: '', zerados: false },
        aoAbrir: () => carregar(T.modo()),
        antesRender: () => { if (disponivel() && !cache.carregando && Date.now() - cache.em > 60000) carregar(T.modo()); },
        filtros(modo) {
            if (!disponivel()) return `<div class="mk-note">${esc(AVISO)}</div>`;
            const lsel = `<label>Local</label><select class="sx-in" data-f="local"><option value="">Todos</option>${locais().map(l => `<option value="${esc(l.id)}">${esc(l.nome || l.id)}</option>`).join('')}</select>`;
            if (modo === 'saldo') return lsel + '<label><input type="checkbox" data-f="zerados"> Mostrar saldo zero</label>';
            if (modo === 'mov') return `${lsel}<label>Tipo</label><select class="sx-in" data-f="tipo"><option value="">Todos</option>${Object.keys(TIPO).map(k => `<option value="${k}">${esc(TIPO[k].t)}</option>`).join('')}</select>
                <label>Origem</label><select class="sx-in" data-f="origem"><option value="">Todas</option>${Object.keys(ORIGEM).map(k => `<option value="${k}">${esc(ORIGEM[k])}</option>`).join('')}</select>
                <label>Período</label><div class="sx-range"><input type="date" class="sx-in" data-f="de"><span>a</span><input type="date" class="sx-in" data-f="ate"></div>`;
            return lsel + '<div class="mk-note">Dê dois cliques no inventário para contar ou aprovar.</div>';
        },
        linhas(modo, f) {
            if (!disponivel() || !podeVer()) return [];
            const porLocal = (x) => !f.local || String(x.local_id) === String(f.local);
            if (modo === 'saldo') return cache.saldo.filter(porLocal).filter(x => f.zerados || Number(x.saldo) !== 0)
                .map(x => Object.assign({ id: x.produto_id + '|' + (x.local_id || '') }, x)).sort((a, b) => nomeProduto(a.produto_id).localeCompare(nomeProduto(b.produto_id)));
            if (modo === 'mov') return cache.mov.filter(porLocal).map(x => Object.assign({}, x, { id: String(x.id) }));
            return cache.inv.filter(porLocal);
        },
        colunas(modo) {
            if (modo === 'saldo') return [
                { h: 'Produto', v: r => esc(nomeProduto(r.produto_id)), csv: r => nomeProduto(r.produto_id) },
                { h: 'Local', v: r => esc(nomeLocal(r.local_id)), csv: r => nomeLocal(r.local_id) },
                { h: 'Saldo', num: true, v: r => `<b${Number(r.saldo) < 0 ? ' class="sx-st danger"' : ''}>${esc(fmtN(r.saldo))}</b>`, csv: r => Number(r.saldo) }
            ];
            if (modo === 'mov') return [
                { h: 'Quando', v: r => fmtDT(r.quando), csv: r => String(r.quando || '').slice(0, 19) },
                { h: 'Produto', v: r => esc(nomeProduto(r.produto_id)), csv: r => nomeProduto(r.produto_id) },
                { h: 'Local', v: r => esc(nomeLocal(r.local_id)), csv: r => nomeLocal(r.local_id) },
                { h: 'Tipo', v: r => chipDe(r.tipo, TIPO), csv: r => (TIPO[r.tipo] || {}).t || r.tipo },
                { h: 'Quantidade', num: true, v: r => esc(fmtN(r.quantidade)), csv: r => Number(r.quantidade) },
                { h: 'Origem', v: r => esc((ORIGEM[r.origem] || r.origem) + (r.origem_id ? ' · ' + r.origem_id : '')), csv: r => (ORIGEM[r.origem] || r.origem) + ' ' + (r.origem_id || '') },
                { h: 'Por', v: r => esc(r.por || '---'), csv: r => r.por }
            ];
            return [
                { h: 'Aberto em', v: r => fmtDT(r.aberto_em), csv: r => String(r.aberto_em || '').slice(0, 19) },
                { h: 'Local', v: r => esc(nomeLocal(r.local_id)), csv: r => nomeLocal(r.local_id) },
                { h: 'Aberto por', v: r => esc(r.aberto_por || '---'), csv: r => r.aberto_por },
                { h: 'Situação', v: r => chipDe(r.status, INV), csv: r => (INV[r.status] || {}).t },
                { h: 'Aprovado', v: r => (r.aprovado_em ? fmtDT(r.aprovado_em) + ' · ' + esc(r.aprovado_por || '') : '---'), csv: r => r.aprovado_em ? String(r.aprovado_em).slice(0, 19) : '' }
            ];
        },
        acoes(modo) {
            const base = [{ id: 'recarregar', icon: 'fa-cloud-arrow-down', t: 'Ler de novo do servidor', fn: () => { cache.em = 0; carregar(T.modo()); } }];
            if (modo !== 'inv') return base;
            return base.concat([
                { id: 'abrirInv', icon: 'fa-plus', t: 'Abrir inventário', cls: 'green', so: podeInventariar, fn: abrirInventario },
                { id: 'verInv', txt: 'Abrir', sel: true, fn: (r) => detalhe(r) }
            ]);
        },
        abrir: (r, modo) => { if (modo === 'inv') detalhe(r); },
        topo(rows, modo) {
            if (!disponivel()) return `<div class="st-alert warn">${esc(AVISO)}</div>`;
            if (cache.erro) return `<div class="st-alert danger">${esc(cache.erro)}</div>`;
            if (cache.carregando) return '<div class="st-alert">Lendo o estoque do servidor...</div>';
            if (modo === 'saldo') return `<div class="awx-kpis st-kpis"><div class="awx-kpi"><i class="fas fa-boxes-stacked"></i><div><span>Produtos com saldo</span><b>${rows.filter(r => Number(r.saldo) > 0).length}</b></div></div><div class="awx-kpi ${rows.some(r => Number(r.saldo) < 0) ? 'danger' : ''}"><i class="fas fa-triangle-exclamation"></i><div><span>Saldo negativo</span><b>${rows.filter(r => Number(r.saldo) < 0).length}</b></div></div></div>`;
            return '';
        },
        vazio: (modo) => (!disponivel() ? AVISO : !podeVer() ? 'Seu perfil não vê o estoque.' : modo === 'inv' ? 'Nenhum inventário. Use + para abrir.' : modo === 'mov' ? 'Nenhum movimento no período.' : 'Nenhum saldo. As entradas vêm dos mapas cegos lançados.')
    });

    // quando a detecção do servidor terminar, a tela troca o aviso pelos dados
    document.addEventListener('aw:acao-modo', () => { if (T.ativa()) carregar(T.modo()); else T.forcar(); });
    document.addEventListener('aw:dados-modo', () => T.forcar());
    document.addEventListener('aw:sair', () => { cache.saldo = []; cache.mov = []; cache.inv = []; cache.em = 0; });
    // trocar de visão carrega os dados dela
    document.addEventListener('click', (e) => { const m = e.target.closest && e.target.closest('#view-estoque [data-stmodo]'); if (m) setTimeout(() => carregar(m.dataset.stmodo), 0); });

    AW.estoque = { carregar, disponivel, abrirInventario };
})();
