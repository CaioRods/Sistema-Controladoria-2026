// =========================================================================
// CONTROLADORIA AW — IDEIAS DE MERCADO (v1.0)
//
//   Tolerâncias de Peso         -> padrão, por produto, por fornecedor ou pelos dois
//                                  (no lugar do 1% fixo da pesagem). Inspirado no
//                                  parâmetro de tolerância da balança do Senior ERP e
//                                  no "Overage %" do Infor WMS.
//   Painel de Docas             -> doca como recurso: livre, ocupada ou bloqueada,
//                                  tempo de ocupação e próximo agendamento. Inspirado
//                                  no Door Overview do SAP EWM e no Painel de Visão de
//                                  Docas do YMS da Senior.
//   Tratamento de Divergências  -> fila por item (mapa cego e pesagem) com decisão:
//                                  aceitar, devolver, cobrar, recontar, carta de
//                                  correção, quebra. Inspirado nos "receiving
//                                  discrepancy reasons / disposition codes" do IBM
//                                  Sterling WMS e na liberação com motivo do Senior WMS.
//
// Script clássico: integra por fora (renderMateriaPrima, updateMWMiniCalculations,
// changeStatus, openTruckContextMenu) com wrappers marcados __awMercado e telas
// registradas em AW.extras.views. Dados novos no app_data pelas coleções do
// AW.store: aw_mk_tolerancias, aw_mk_docas e aw_mk_tratativas.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};
    if (AW.mercado) return;

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // Marca da empresa (erp-marca.js); sem ela, texto neutro
    const MARCA = () => (window.AW && window.AW.marca) || null;
    const nowBR = () => (typeof window.getBrazilTime === 'function' ? window.getBrazilTime() : new Date().toISOString());
    const today = () => nowBR().slice(0, 10);
    const fmtDate = (s) => { if (!s) return '---'; const d = String(s).slice(0, 10).split('-'); return d.length === 3 ? esc(`${d[2]}/${d[1]}/${d[0]}`) : esc(s); }; // vai para innerHTML
    const hm = (s) => (s ? String(s).slice(11, 16) : '--:--');
    const fmtDT = (s) => (s ? fmtDate(s) + ' ' + hm(s) : '---');
    const mins = (a, b) => { const x = Date.parse(a), y = Date.parse(b); return isNaN(x) || isNaN(y) ? null : Math.round((y - x) / 60000); };
    const fmtMin = (m) => { if (m == null || isNaN(m)) return '---'; m = Math.max(0, Math.round(m)); if (m >= 1440) return Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h'; const h = Math.floor(m / 60); return h ? `${h}h ${String(m % 60).padStart(2, '0')}min` : `${m} min`; };
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isNaN(n) ? 0 : n; };
    const fmtN = (n, d) => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: d || 0, maximumFractionDigits: d == null ? 2 : d });
    const fmtPct = (n) => fmtN(n, 2).replace(/,00$/, '') + '%';
    const user = () => (window.loggedUser && (window.loggedUser.username || window.loggedUser.fullname)) || 'sistema';
    const toast = (m, t) => (AW.toast ? AW.toast(m, t) : alert(m));
    const canManage = () => !!(window.isAdmin || window.isRecebimento || window.isEncarregado);
    const arr = (name) => (Array.isArray(window[name]) ? window[name] : []);

    function modal(title, body, foot, wide) {
        if (AW.openModal && $('skModal')) { AW.openModal(title, body, foot, wide); return true; }
        toast('A janela de edição ainda não carregou. Tente de novo.', 'warn');
        return false;
    }
    const closeModal = () => { if (AW.closeModal) AW.closeModal(); };
    const modalOpen = () => !!($('skModal') && !$('skModal').hidden);

    // ---------------------------------------------------------------------
    // Coleções (app_data)
    // ---------------------------------------------------------------------
    function registerCollections() {
        if (!AW.store || !AW.store.collections) return false;
        const C = AW.store.collections;
        if (!C.mkTol) C.mkTol = { key: 'aw_mk_tolerancias', global: 'mkTolData', route: 'mk-tolerancias' };
        if (!C.mkDocas) C.mkDocas = { key: 'aw_mk_docas', global: 'mkDocasData', route: 'mk-docas' };
        if (!C.mkTrat) C.mkTrat = { key: 'aw_mk_tratativas', global: 'mkTratData', route: 'mk-tratativas' };
        // Fora do ar: usa o que ficou no navegador até o app_data chegar
        Object.keys({ mkTol: 1, mkDocas: 1, mkTrat: 1 }).forEach(n => {
            const c = C[n];
            if (!Array.isArray(window[c.global])) { try { window[c.global] = JSON.parse(localStorage.getItem(c.key) || '[]'); } catch (e) { window[c.global] = []; } }
        });
        return true;
    }
    const hasStore = registerCollections();
    const all = (name) => (hasStore ? AW.store.all(name) : arr(name + 'Data'));
    const upsert = (name, item) => (hasStore ? AW.store.upsert(name, item) : item);
    const removeItem = (name, id) => { if (hasStore) AW.store.remove(name, id); };

    // ---------------------------------------------------------------------
    // Apoio
    // ---------------------------------------------------------------------
    function supplierOf(t) {
        if (!t) return '';
        if (t.supplierId) { const s = arr('suppliersData').find(x => x.id === t.supplierId); if (s) return s.nome; }
        if (t.fornecedor) return typeof t.fornecedor === 'object' ? t.fornecedor.nome : t.fornecedor;
        return t.empresa || '';
    }
    function datalist(id, values) {
        const uniq = [...new Set(values.filter(Boolean).map(String))].slice(0, 900);
        return `<datalist id="${id}">${uniq.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
    }
    function csv(name, head, rows) {
        const q = (x) => { const s = String(x == null ? '' : x); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
        const txt = '\ufeff' + [head].concat(rows).map(r => r.map(q).join(';')).join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
        a.download = name + '.csv';
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }
    function printHtml(title, inner) {
        const f = document.createElement('iframe');
        f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
        document.body.appendChild(f);
        const d = f.contentDocument;
        d.open();
        d.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
            body{font-family:Inter,Arial,sans-serif;color:#111;margin:16mm 12mm;font-size:12px}
            h1{font-size:17px;margin:0 0 2px} .sub{color:#555;margin-bottom:12px}
            table{width:100%;border-collapse:collapse;margin-top:6px} td,th{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}
            th{background:#f1f1f1} .num{text-align:right} .sign{display:flex;gap:30px;margin-top:46px} .sign div{flex:1;border-top:1px solid #111;padding-top:4px;text-align:center}
            .foot{margin-top:24px;color:#777;font-size:10px}
        </style></head><body>${MARCA() ? MARCA().cabecalhoImpressaoHtml({}) : ''}${inner}<div class="foot">${esc(MARCA() ? MARCA().rodapeImpressao() : 'Controladoria')} · impresso em ${fmtDT(nowBR())} por ${esc(user())}</div></body></html>`);
        d.close();
        setTimeout(() => {
            try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Não foi possível imprimir.', 'danger'); }
            setTimeout(() => f.remove(), 1500);
        }, 250);
    }
    const isActive = (view) => { const s = $('view-' + view); return !!(s && s.classList.contains('active')); };

    // =====================================================================
    // 1. TOLERÂNCIAS DE PESO
    // =====================================================================
    const TOL_GLOBAL_ID = 'MK_TOL_GLOBAL';
    const TOL_DEF = 1; // o sistema usava 1% fixo; continua sendo o padrão até alguém mudar

    function tolGlobal() {
        const g = all('mkTol').find(r => r.id === TOL_GLOBAL_ID);
        return g ? { perc: num(g.perc), kg: num(g.kg) } : { perc: TOL_DEF, kg: 0 };
    }
    // Regra mais específica primeiro: produto + fornecedor > produto > fornecedor > padrão
    function tolFor(produto, fornecedor) {
        const p = norm(produto), f = norm(fornecedor);
        const rules = all('mkTol').filter(r => r.id !== TOL_GLOBAL_ID && r.ativo !== false);
        const hit = (r) => (!r.produto || norm(r.produto) === p) && (!r.fornecedor || norm(r.fornecedor) === f);
        const score = (r) => (r.produto ? 2 : 0) + (r.fornecedor ? 1 : 0);
        const best = rules.filter(hit).sort((a, b) => score(b) - score(a))[0];
        if (best) return { perc: num(best.perc), kg: num(best.kg), rule: best, origem: best.produto && best.fornecedor ? 'Produto + fornecedor' : best.produto ? 'Produto' : 'Fornecedor' };
        return Object.assign(tolGlobal(), { rule: null, origem: 'Padrão' });
    }
    // Fora quando passa do percentual; com "ignorar até X kg", diferenças pequenas não alarmam
    function tolCheck(produto, fornecedor, liq, pesoNF) {
        const t = tolFor(produto, fornecedor);
        liq = num(liq); pesoNF = num(pesoNF);
        if (!(pesoNF > 0) || !(liq > 0)) return Object.assign(t, { valido: false, fora: false, difKg: 0, difPerc: 0 });
        const difKg = liq - pesoNF, difPerc = difKg / pesoNF * 100;
        const fora = Math.abs(difPerc) > t.perc + 1e-9 && !(t.kg > 0 && Math.abs(difKg) <= t.kg);
        return Object.assign(t, { valido: true, fora, difKg, difPerc });
    }
    const tolTxt = (t) => '±' + fmtPct(t.perc) + (t.kg > 0 ? ` (ignora até ${fmtN(t.kg)} kg)` : '');

    // ---- Aplica na grade da pesagem (sem mexer no maps-weighing.js) ----
    function decorateMP() {
        const tb = $('mpBody');
        if (!tb) return;
        tb.querySelectorAll('tr').forEach(tr => {
            const inp = tr.querySelector('input[onchange*="updateWeights"]');
            if (!inp) return;
            const mm = /updateWeights\('([^']+)'/.exec(inp.getAttribute('onchange') || '');
            const m = mm && arr('mpData').find(x => String(x.id) === mm[1]);
            const tds = tr.children;
            if (!m || tds.length < 12) return;
            const cell = tds[11];
            cell.querySelectorAll('span[title*="toler"]').forEach(s => s.remove());
            cell.querySelectorAll('.mk-tol').forEach(s => s.remove());
            const c = tolCheck(m.produto, m.empresa, m.liq, m.pesoNF);
            tr.classList.toggle('mk-tol-fora', c.valido && c.fora);
            if (!c.valido) return;
            const tr2 = tratOf('PES|' + m.id);
            const b = document.createElement('span');
            b.className = 'mk-tol ' + (c.fora ? (tr2 && tr2.status === 'TRATADA' ? 'done' : 'bad') : 'ok');
            b.title = `Tolerância ${tolTxt(c)} · regra: ${c.origem}${tr2 ? ' · tratativa: ' + (DEC[tr2.decisao] || {}).t : ''}`;
            b.innerHTML = c.fora ? (tr2 && tr2.status === 'TRATADA' ? '<i class="fas fa-check"></i> Tratada' : '<i class="fas fa-triangle-exclamation"></i> Fora ' + esc('±' + fmtPct(c.perc))) : esc('±' + fmtPct(c.perc));
            if (c.fora) { b.style.cursor = 'pointer'; b.onclick = (e) => { e.stopPropagation(); tratarForm(['PES|' + m.id]); }; }
            cell.appendChild(b);
        });
    }
    function hookPesagem() {
        const f = window.renderMateriaPrima;
        if (typeof f === 'function' && !f.__awMercado) {
            const w = function () { const r = f.apply(this, arguments); try { decorateMP(); } catch (e) { console.error('[Mercado] pesagem', e); } return r; };
            Object.keys(f).forEach(k => { try { w[k] = f[k]; } catch (e) { /* só leitura */ } });
            w.__awMercado = true;
            window.renderMateriaPrima = w;
            if (isActive('materia-prima')) decorateMP();
        }
        const g = window.updateMWMiniCalculations;
        if (typeof g === 'function' && !g.__awMercado) {
            const w = function () {
                const r = g.apply(this, arguments);
                try {
                    const el = $('mwCalcDif');
                    const v = (id) => ($(id) ? $(id).value : '');
                    const liq = num(v('mwBruto')) - num(v('mwTara'));
                    const c = tolCheck(v('mwProd'), v('mwForn'), liq, v('mwPesoNF'));
                    if (el && c.valido) {
                        el.style.color = c.fora ? 'var(--tone-danger, #ef4444)' : 'var(--tone-ok, #10b981)';
                        el.title = `Tolerância ${tolTxt(c)} · regra: ${c.origem}`;
                        if (!/tol\./.test(el.textContent)) el.textContent += ` · tol. ±${fmtPct(c.perc)}`;
                    }
                } catch (e) { /* modal ainda não montado */ }
                return r;
            };
            Object.keys(g).forEach(k => { try { w[k] = g[k]; } catch (e) { /* só leitura */ } });
            w.__awMercado = true;
            window.updateMWMiniCalculations = w;
        }
    }

    // ---- Tela de tolerâncias ----
    const tl = { q: '', sel: null };
    function tolHtml() {
        return `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" id="mkTlSaveG">Salvar</button>
                        </div>
                        <div class="sx-filter-head"><b>Tolerância padrão</b></div>
                        <div class="sx-fbody">
                            <label>Percentual aceito (±%)</label>
                            <input id="mkTlPerc" class="sx-in" type="number" step="0.1" min="0">
                            <label>Ignorar diferenças até (kg)</label>
                            <input id="mkTlKg" class="sx-in" type="number" step="1" min="0" placeholder="0 = não ignora">
                            <div class="mk-note">Vale para toda pesagem sem regra própria. As regras da grade têm prioridade: <b>produto + fornecedor</b>, depois <b>produto</b>, depois <b>fornecedor</b>.</div>
                            <label>Testar uma pesagem</label>
                            <input id="mkTsProd" class="sx-in" list="mkTlProdList" placeholder="Produto">
                            <input id="mkTsForn" class="sx-in" list="mkTlFornList" placeholder="Fornecedor">
                            <div class="mk-two"><input id="mkTsNf" class="sx-in" type="number" placeholder="Peso NF (kg)"><input id="mkTsLiq" class="sx-in" type="number" placeholder="Líquido (kg)"></div>
                            <div class="mk-test" id="mkTsOut">Preencha para ver qual regra vale.</div>
                        </div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder filtros"><i class="fas fa-table-list"></i></button>
                            <button class="sx-tb green" id="mkTlNew" title="Nova regra"><i class="fas fa-plus"></i></button>
                            <button class="sx-tb" id="mkTlEdit" title="Editar a regra selecionada" disabled><i class="fas fa-pen"></i></button>
                            <button class="sx-tb" id="mkTlDel" title="Excluir a regra selecionada" disabled><i class="fas fa-trash"></i></button>
                            <button class="sx-tb" id="mkTlExport" title="Exportar (CSV)"><i class="fas fa-file-export"></i></button>
                            <button class="sx-tbtxt" id="mkTlGoPes">Ir para a pesagem</button>
                            <span class="sx-count" id="mkTlCount">0</span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input id="mkTlBusca" placeholder="Pesquisar produto ou fornecedor"></div>
                        </div>
                        <div class="sx-gridwrap"><table class="sx-grid" id="mkTlGrid"></table></div>
                        <div class="sx-foot" id="mkTlFoot"></div>
                    </section>
                </div>
            </div>
            ${datalist('mkTlProdList', arr('productsData').map(p => p.nome).concat(arr('mpData').map(m => m.produto)))}
            ${datalist('mkTlFornList', arr('suppliersData').map(s => s.nome).concat(arr('mpData').map(m => m.empresa)))}
        </div>`;
    }
    function tolUsage(r) {
        const lim = addDays(today(), -30);
        const pes = arr('mpData').filter(m => String(m.date || '') >= lim && num(m.pesoNF) > 0 && num(m.liq) > 0);
        const mine = pes.filter(m => { const t = tolFor(m.produto, m.empresa); return r ? t.rule && t.rule.id === r.id : !t.rule; });
        return { n: mine.length, fora: mine.filter(m => tolCheck(m.produto, m.empresa, m.liq, m.pesoNF).fora).length };
    }
    function renderTol() {
        const g = $('mkTlGrid');
        if (!g) return;
        const G = tolGlobal();
        if (document.activeElement !== $('mkTlPerc')) $('mkTlPerc').value = G.perc;
        if (document.activeElement !== $('mkTlKg')) $('mkTlKg').value = G.kg || '';
        const q = norm(tl.q);
        const rules = all('mkTol').filter(r => r.id !== TOL_GLOBAL_ID).filter(r => !q || norm([r.produto, r.fornecedor, r.obs].join(' ')).includes(q))
            .sort((a, b) => String(a.produto || '~').localeCompare(String(b.produto || '~')) || String(a.fornecedor || '').localeCompare(String(b.fornecedor || '')));
        const tipo = (r) => (r.produto && r.fornecedor ? 'Produto + fornecedor' : r.produto ? 'Produto' : 'Fornecedor');
        g.innerHTML = `<thead><tr><th>Tipo</th><th>Produto</th><th>Fornecedor</th><th class="num">Tolerância</th><th class="num">Ignora até</th><th class="num">Pesagens (30 dias)</th><th class="num">Fora</th><th>Situação</th><th>Observação</th><th>Alterado por</th></tr></thead><tbody>${rules.length ? rules.map(r => {
            const u = tolUsage(r);
            return `<tr data-id="${esc(r.id)}" class="${r.id === tl.sel ? 'sel' : ''}"><td>${tipo(r)}</td><td>${esc(r.produto || 'Todos')}</td><td>${esc(r.fornecedor || 'Todos')}</td>
                <td class="num"><b>±${fmtPct(num(r.perc))}</b></td><td class="num">${num(r.kg) > 0 ? fmtN(r.kg) + ' kg' : '---'}</td>
                <td class="num">${u.n}</td><td class="num">${u.fora ? `<span class="sx-st danger">${u.fora}</span>` : '0'}</td>
                <td>${r.ativo === false ? '<span class="sx-st">Inativa</span>' : '<span class="sx-st ok">Ativa</span>'}</td><td>${esc(r.obs || '')}</td><td>${esc(r.por || '')}${r.em ? ' · ' + fmtDate(r.em) : ''}</td></tr>`;
        }).join('') : `<tr class="empty"><td colspan="10">${q ? 'Nenhuma regra encontrada.' : 'Nenhuma regra própria. Todas as pesagens usam a tolerância padrão de ±' + fmtPct(G.perc) + '. Use o + para criar uma regra para um produto ou fornecedor.'}</td></tr>`}</tbody>`;
        const ug = tolUsage(null);
        $('mkTlCount').textContent = rules.length;
        $('mkTlFoot').innerHTML = `<span>${rules.length} regra(s)</span><span>Padrão: <b>${esc(tolTxt(G))}</b></span><span>Pesagens no padrão (30 dias): <b>${ug.n}</b>, fora: <b>${ug.fora}</b></span>`;
        const has = rules.some(r => r.id === tl.sel);
        $('mkTlEdit').disabled = !has; $('mkTlDel').disabled = !has || !canManage();
        tolTest();
    }
    function tolTest() {
        const out = $('mkTsOut');
        if (!out) return;
        const p = $('mkTsProd').value, f = $('mkTsForn').value, nf = num($('mkTsNf').value), lq = num($('mkTsLiq').value);
        if (!p && !f) { out.className = 'mk-test'; out.textContent = 'Preencha para ver qual regra vale.'; return; }
        const c = tolCheck(p, f, lq, nf);
        out.className = 'mk-test' + (c.valido ? (c.fora ? ' bad' : ' ok') : '');
        out.innerHTML = `Regra: <b>${esc(c.origem)}</b> · ${esc(tolTxt(c))}` + (c.valido ? `<br>Diferença ${c.difKg > 0 ? '+' : ''}${fmtN(c.difKg)} kg (${fmtPct(c.difPerc)}) · <b>${c.fora ? 'fora da tolerância' : 'dentro da tolerância'}</b>` : '');
    }
    function tolForm(r) {
        if (!canManage()) return toast('Só o recebimento ou a administração ajusta as tolerâncias.', 'warn');
        r = r ? Object.assign({}, r) : { id: '', produto: '', fornecedor: '', perc: tolGlobal().perc, kg: '', obs: '', ativo: true };
        const ok = modal(r.id ? 'Regra de tolerância' : 'Nova regra de tolerância', `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Produto (vazio = todos)</span><input id="mkTfProd" list="mkTfProdList" value="${esc(r.produto)}" autocomplete="off">${datalist('mkTfProdList', arr('productsData').map(p => p.nome).concat(arr('mpData').map(m => m.produto)))}</label>
                <label class="sk-field sk-span2"><span>Fornecedor (vazio = todos)</span><input id="mkTfForn" list="mkTfFornList" value="${esc(r.fornecedor)}" autocomplete="off">${datalist('mkTfFornList', arr('suppliersData').map(s => s.nome).concat(arr('mpData').map(m => m.empresa)))}</label>
                <label class="sk-field"><span>Tolerância (±%)</span><input id="mkTfPerc" type="number" step="0.1" min="0" value="${esc(r.perc)}"></label>
                <label class="sk-field"><span>Ignorar diferenças até (kg)</span><input id="mkTfKg" type="number" step="1" min="0" value="${esc(r.kg || '')}" placeholder="0"></label>
                <label class="sk-field sk-span2"><span>Observação (motivo da regra)</span><input id="mkTfObs" value="${esc(r.obs)}" placeholder="Ex.: produto a granel perde umidade no transporte"></label>
                <label class="sk-check sk-span2"><input type="checkbox" id="mkTfAtivo"${r.ativo === false ? '' : ' checked'}> Regra ativa</label>
            </div>`, '<span style="flex:1"></span><button class="sk-btn" id="mkTfCancel">Cancelar</button><button class="sk-btn primary" id="mkTfSave"><i class="fas fa-floppy-disk"></i> Salvar</button>');
        if (!ok) return;
        $('mkTfCancel').onclick = closeModal;
        $('mkTfSave').onclick = () => {
            const item = { id: r.id || 'MKTOL_' + Date.now(), produto: $('mkTfProd').value.trim().toUpperCase(), fornecedor: $('mkTfForn').value.trim().toUpperCase(),
                perc: Math.max(0, num($('mkTfPerc').value)), kg: Math.max(0, num($('mkTfKg').value)), obs: $('mkTfObs').value.trim(), ativo: $('mkTfAtivo').checked, por: user(), em: nowBR() };
            if (!item.produto && !item.fornecedor) return toast('Informe o produto, o fornecedor ou os dois. Para todos, use a tolerância padrão ao lado.', 'warn');
            const dup = all('mkTol').find(x => x.id !== item.id && x.id !== TOL_GLOBAL_ID && norm(x.produto) === norm(item.produto) && norm(x.fornecedor) === norm(item.fornecedor));
            if (dup) return toast('Já existe uma regra para esta combinação. Edite a existente.', 'warn');
            upsert('mkTol', item);
            tl.sel = item.id; closeModal(); renderTol(); refreshPes(); toast('Regra salva.', 'ok');
        };
    }
    function bindTol(v) {
        $('mkTlSaveG').onclick = () => {
            if (!canManage()) return toast('Só o recebimento ou a administração ajusta as tolerâncias.', 'warn');
            const perc = Math.max(0, num($('mkTlPerc').value)), kg = Math.max(0, num($('mkTlKg').value));
            upsert('mkTol', { id: TOL_GLOBAL_ID, perc, kg, por: user(), em: nowBR() });
            renderTol(); refreshPes(); toast('Tolerância padrão salva: ±' + fmtPct(perc) + '.', 'ok');
        };
        $('mkTlNew').onclick = () => tolForm(null);
        const cur = () => all('mkTol').find(r => r.id === tl.sel);
        $('mkTlEdit').onclick = () => { const r = cur(); if (r) tolForm(r); };
        $('mkTlDel').onclick = () => { const r = cur(); if (!r || !confirm('Excluir esta regra? As pesagens dela voltam para a tolerância padrão.')) return; removeItem('mkTol', r.id); tl.sel = null; renderTol(); refreshPes(); };
        $('mkTlBusca').oninput = () => { tl.q = $('mkTlBusca').value; renderTol(); };
        $('mkTlGoPes').onclick = () => window.navTo('materia-prima');
        ['mkTsProd', 'mkTsForn', 'mkTsNf', 'mkTsLiq'].forEach(id => { $(id).oninput = tolTest; });
        $('mkTlExport').onclick = () => csv('tolerancias-peso', ['Produto', 'Fornecedor', 'Tolerância %', 'Ignora até kg', 'Ativa', 'Observação'],
            [['(padrão)', '(padrão)', String(tolGlobal().perc).replace('.', ','), tolGlobal().kg || '', 'Sim', '']].concat(all('mkTol').filter(r => r.id !== TOL_GLOBAL_ID).map(r => [r.produto || 'Todos', r.fornecedor || 'Todos', String(r.perc).replace('.', ','), r.kg || '', r.ativo === false ? 'Não' : 'Sim', r.obs || ''])));
        v.addEventListener('click', (e) => {
            const tr = e.target.closest('#mkTlGrid tbody tr[data-id]');
            if (tr) { tl.sel = tr.dataset.id; renderTol(); }
        });
        v.addEventListener('dblclick', (e) => { const tr = e.target.closest('#mkTlGrid tbody tr[data-id]'); if (tr) { const r = all('mkTol').find(x => x.id === tr.dataset.id); if (r) tolForm(r); } });
    }
    function refreshPes() { if (isActive('materia-prima') && typeof window.renderMateriaPrima === 'function') window.renderMateriaPrima(); }

    // =====================================================================
    // 2. PAINEL DE DOCAS
    // =====================================================================
    const DOCK_DEF = ['DOCA 1', 'DOCA 2', 'DOCA 3', 'GAVA', 'OUTROS'];
    const DOCK_LONG = 120; // minutos: acima disso o cartão fica em alerta
    // Mesmas docas da Agenda de Recebimento (aw_agenda_cfg)
    function dockNames() {
        try { const c = JSON.parse(localStorage.getItem('aw_agenda_cfg') || '{}'); if (Array.isArray(c.docas) && c.docas.length) return c.docas; } catch (e) { /* padrão */ }
        return DOCK_DEF;
    }
    const dockRec = (name) => all('mkDocas').find(d => d.id === name) || { id: name };
    const truckById = (id) => arr('patioData').find(t => t.id === id);
    function dockState(name) {
        const d = dockRec(name);
        const t = d.patioId ? truckById(d.patioId) : null;
        if (t && t.status !== 'SAIU') return { st: 'OCUPADA', d, t };
        if (d.bloqueio) return { st: 'BLOQUEADA', d };
        // Só limpa quando sabe que o veículo saiu (ou sumiu com o pátio já carregado)
        return { st: 'LIVRE', d, stale: !!d.patioId && (t ? t.status === 'SAIU' : arr('patioData').length > 0) };
    }
    const dockOfTruck = (id) => all('mkDocas').find(d => d.patioId === id && dockNames().includes(d.id));
    function mapProgress(truckId) {
        const m = arr('mapData').find(x => x.id === truckId);
        if (!m) return null;
        const rows = (m.rows || []).filter(r => r.desc && String(r.desc).trim());
        const cnt = rows.filter(r => r.qty !== undefined && r.qty !== null && String(r.qty).trim() !== '').length;
        return { total: rows.length, cnt, pct: rows.length ? Math.round(cnt / rows.length * 100) : 0, launched: !!m.launched };
    }
    function nextAgenda(name) {
        const ag = arr('agendaData');
        const now = nowBR().slice(11, 16);
        return ag.filter(a => a.data === today() && a.doca === name && a.status !== 'CANCELADO' && a.status !== 'FALTOU' && String(a.hora || '') >= addMinutesHM(now, -30))
            .sort((a, b) => String(a.hora).localeCompare(String(b.hora)))[0] || null;
    }
    function addMinutesHM(h, n) { const [a, b] = String(h).split(':').map(Number); const t = Math.max(0, a * 60 + (b || 0) + n); return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); }
    function waitingTrucks() {
        const busy = new Set(all('mkDocas').filter(d => d.patioId).map(d => d.patioId));
        return arr('patioData').filter(t => (t.status === 'LIBERADO' || t.status === 'ENTROU' || t.status === 'FILA') && !busy.has(t.id))
            .sort((a, b) => (a.status === b.status ? String(a.chegada || '').localeCompare(String(b.chegada || '')) : (a.status === 'ENTROU' ? -1 : b.status === 'ENTROU' ? 1 : a.status === 'LIBERADO' ? -1 : 1)));
    }
    function pushHist(d, extra) {
        const h = (d.historico || []).slice(-79);
        h.push(Object.assign({ patioId: d.patioId, placa: d.placa, fornecedor: d.fornecedor, inicio: d.desde, fim: nowBR(), por: user() }, extra || {}));
        return h;
    }
    function allocDock(name, truckId, silent) {
        const t = truckById(truckId);
        if (!t) return toast('Veículo não encontrado no pátio.', 'danger');
        const prev = dockOfTruck(truckId);
        if (prev && prev.id !== name) releaseDock(prev.id, true);
        const d = Object.assign({}, dockRec(name));
        if (d.patioId && d.patioId !== truckId) { const s = dockState(name); if (s.st === 'OCUPADA') d.historico = pushHist(d, { obs: 'Trocado por ' + t.placa }); }
        Object.assign(d, { patioId: t.id, placa: t.placa, fornecedor: supplierOf(t), desde: nowBR(), por: user(), bloqueio: null });
        upsert('mkDocas', d);
        if (!silent) toast(`${t.placa} alocado na ${name}.`, 'ok');
        renderDocas();
    }
    function releaseDock(name, silent) {
        const d = Object.assign({}, dockRec(name));
        if (!d.patioId) return;
        d.historico = pushHist(d);
        Object.assign(d, { patioId: null, placa: null, fornecedor: null, desde: null });
        upsert('mkDocas', d);
        if (!silent) toast(`${name} liberada.`, 'ok');
        renderDocas();
    }

    const dk = { filtro: '', sel: null };
    function docasHtml() {
        return `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" id="mkDkApply">Aplicar</button>
                        </div>
                        <div class="sx-filter-head"><b>Filtros rápidos</b><a href="#" id="mkDkClear">Limpar</a></div>
                        <div class="sx-fbody">
                            <label>Situação da doca</label>
                            <select id="mkDkSt" class="sx-in"><option value="">Todas</option><option value="LIVRE">Livres</option><option value="OCUPADA">Ocupadas</option><option value="BLOQUEADA">Bloqueadas</option></select>
                            <label>Veículos sem doca</label>
                            <div class="mk-wait" id="mkDkWait"></div>
                        </div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder filtros"><i class="fas fa-table-list"></i></button>
                            <button class="sx-tb" id="mkDkRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <button class="sx-tb" id="mkDkExport" title="Exportar ocupações de hoje (CSV)"><i class="fas fa-file-export"></i></button>
                            <button class="sx-tbtxt" id="mkDkAgenda">Agenda</button>
                            <button class="sx-tbtxt" id="mkDkPatio">Pátio</button>
                            <span class="sx-count" id="mkDkCount">0</span>
                            <span class="awx-daytitle" id="mkDkTitle"></span>
                            <span class="sx-grow"></span>
                        </div>
                        <div class="mk-scroll">
                            <div class="mk-docks" id="mkDkGrid"></div>
                            <div class="mk-panel">
                                <div class="mk-panel-head">Ocupações encerradas hoje</div>
                                <div class="mk-gridscroll"><table class="sx-grid" id="mkDkHist"></table></div>
                            </div>
                        </div>
                        <div class="sx-foot" id="mkDkFoot"></div>
                    </section>
                </div>
            </div>
        </div>`;
    }
    const ST_TRUCK = { FILA: 'Na fila', LIBERADO: 'Chamado', ENTROU: 'Descarregando', SAIU: 'Saiu' };
    function renderDocas() {
        const g = $('mkDkGrid');
        if (!g) return;
        const now = nowBR();
        const names = dockNames();
        const states = names.map(n => Object.assign({ name: n }, dockState(n)));
        const vis = states.filter(s => !dk.filtro || s.st === dk.filtro);
        g.innerHTML = vis.length ? vis.map(s => {
            const nx = nextAgenda(s.name);
            const nxt = nx ? `<div class="mk-dk-next"><i class="fas fa-calendar-days"></i> Próximo: <b>${esc(nx.hora)}</b> ${esc(nx.fornecedor || nx.placa || '')}</div>` : '';
            if (s.st === 'OCUPADA') {
                const t = s.t, m = mins(s.d.desde, now), mp = mapProgress(t.id), long = m != null && m > DOCK_LONG;
                return `<div class="mk-dk occ${long ? ' long' : ''}" data-dock="${esc(s.name)}">
                    <div class="mk-dk-head"><b>${esc(s.name)}</b><span class="mk-dk-st">Ocupada</span></div>
                    <div class="mk-dk-plate">${esc(t.placa || '---')}</div>
                    <div class="mk-dk-who" title="${esc(supplierOf(t))}">${esc(supplierOf(t) || 'Sem fornecedor')}</div>
                    <div class="mk-dk-meta"><span><i class="fas fa-clock"></i> ${fmtMin(m)}${long ? ' · acima de ' + (DOCK_LONG / 60) + 'h' : ''}</span><span>${esc(ST_TRUCK[t.status] || t.status)}</span></div>
                    ${mp ? `<div class="mk-dk-bar" title="Conferência do mapa cego: ${mp.cnt} de ${mp.total} itens"><i style="width:${mp.pct}%"></i></div><div class="mk-dk-meta"><span>Mapa ${mp.launched ? 'lançado' : mp.pct + '% conferido'}</span><span>${mp.cnt}/${mp.total} itens</span></div>` : '<div class="mk-dk-meta"><span>Sem mapa cego</span></div>'}
                    ${nxt}
                    <div class="mk-dk-act"><button class="sk-btn sm" data-dkact="release">Liberar</button><button class="sk-btn sm" data-dkact="swap">Trocar</button>${mp ? '<button class="sk-btn sm" data-dkact="map" title="Abrir o mapa cego">Mapa</button>' : ''}</div>
                </div>`;
            }
            if (s.st === 'BLOQUEADA') {
                return `<div class="mk-dk blk" data-dock="${esc(s.name)}">
                    <div class="mk-dk-head"><b>${esc(s.name)}</b><span class="mk-dk-st">Bloqueada</span></div>
                    <div class="mk-dk-icon"><i class="fas fa-ban"></i></div>
                    <div class="mk-dk-who">${esc(s.d.bloqueio.motivo || 'Sem motivo informado')}</div>
                    <div class="mk-dk-meta"><span>desde ${fmtDT(s.d.bloqueio.em)}</span><span>${esc(s.d.bloqueio.por || '')}</span></div>
                    ${nxt}
                    <div class="mk-dk-act"><button class="sk-btn sm" data-dkact="unblock">Desbloquear</button></div>
                </div>`;
            }
            const last = (s.d.historico || []).slice(-1)[0];
            const idle = last && String(last.fim || '').slice(0, 10) === today() ? mins(last.fim, now) : null;
            return `<div class="mk-dk free" data-dock="${esc(s.name)}">
                <div class="mk-dk-head"><b>${esc(s.name)}</b><span class="mk-dk-st">Livre</span></div>
                <div class="mk-dk-icon"><i class="fas fa-truck-ramp-box"></i></div>
                <div class="mk-dk-who">${idle != null ? 'Livre há ' + fmtMin(idle) : 'Disponível'}</div>
                ${nxt}
                <div class="mk-dk-act"><button class="sk-btn sm primary" data-dkact="alloc">Alocar veículo</button><button class="sk-btn sm" data-dkact="block">Bloquear</button></div>
            </div>`;
        }).join('') : '<div class="awx-muted pad">Nenhuma doca nesta situação.</div>';

        // Limpa ocupação de veículo que já saiu (por outro computador ou antes desta tela)
        states.filter(s => s.stale).forEach(s => { const d = Object.assign({}, s.d); d.historico = pushHist(d, { obs: 'Saída do pátio' }); Object.assign(d, { patioId: null, placa: null, fornecedor: null, desde: null }); setTimeout(() => upsert('mkDocas', d), 0); });

        const wait = waitingTrucks();
        $('mkDkWait').innerHTML = wait.length ? wait.slice(0, 30).map(t => `<div class="mk-wait-item">
            <div><b>${esc(t.placa)}</b> <span class="sx-st ${t.status === 'ENTROU' ? 'danger' : t.status === 'LIBERADO' ? 'warn' : 'info'}">${esc(ST_TRUCK[t.status] || t.status)}</span><small>${esc(supplierOf(t))} · chegou ${hm(t.chegada)}</small></div>
            <button class="sk-btn sm" data-dkalloc="${esc(t.id)}" title="Escolher uma doca para este veículo">Doca</button></div>`).join('')
            : '<div class="awx-muted">Todos os veículos chamados já têm doca.</div>';

        const c = (k) => states.filter(s => s.st === k).length;
        const occ = states.filter(s => s.st === 'OCUPADA');
        const hist = [];
        all('mkDocas').forEach(d => (d.historico || []).forEach(h => { if (String(h.fim || '').slice(0, 10) === today()) hist.push(Object.assign({ doca: d.id }, h)); }));
        hist.sort((a, b) => String(b.fim).localeCompare(String(a.fim)));
        const durs = hist.map(h => mins(h.inicio, h.fim)).filter(x => x != null && x >= 0);
        const avgDur = durs.length ? durs.reduce((a, b) => a + b, 0) / durs.length : null;
        $('mkDkHist').innerHTML = `<thead><tr><th>Doca</th><th>Placa</th><th>Fornecedor</th><th>Início</th><th>Fim</th><th class="num">Tempo</th><th>Obs.</th></tr></thead><tbody>${hist.length ? hist.slice(0, 60).map(h => `<tr><td>${esc(h.doca)}</td><td><b>${esc(h.placa || '')}</b></td><td>${esc(h.fornecedor || '')}</td><td>${hm(h.inicio)}</td><td>${hm(h.fim)}</td><td class="num">${fmtMin(mins(h.inicio, h.fim))}</td><td>${esc(h.obs || '')}</td></tr>`).join('') : '<tr class="empty"><td colspan="7">Nenhuma doca foi liberada hoje.</td></tr>'}</tbody>`;
        $('mkDkCount').textContent = names.length;
        const d = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
        $('mkDkTitle').textContent = d.charAt(0).toUpperCase() + d.slice(1);
        $('mkDkFoot').innerHTML = `<span>${names.length} doca(s)</span><span>Livres: <b>${c('LIVRE')}</b></span><span>Ocupadas: <b>${c('OCUPADA')}</b></span><span>Bloqueadas: <b>${c('BLOQUEADA')}</b></span><span>Ocupação agora: <b>${names.length ? Math.round(occ.length / names.length * 100) : 0}%</b></span><span>Tempo médio hoje: <b>${fmtMin(avgDur)}</b></span><span>Sem doca: <b>${wait.length}</b></span><span class="awx-legend"><i class="ok"></i>Livre <i class="danger"></i>Ocupada <i class="warn"></i>Acima de ${DOCK_LONG / 60}h <i class="mk-muted"></i>Bloqueada</span>`;
        $('mkDkSt').value = dk.filtro;
    }
    function pickTruckForm(name) {
        const list = waitingTrucks();
        const cur = dockState(name);
        if (!list.length) return toast('Não há veículo chamado ou na fila sem doca.', 'warn');
        const ok = modal(`Alocar veículo na ${name}`, `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Veículo</span><select id="mkDkPick">${list.map(t => `<option value="${esc(t.id)}">${esc(t.placa)} · ${esc(supplierOf(t))} · ${esc(ST_TRUCK[t.status] || t.status)} · chegou ${hm(t.chegada)}</option>`).join('')}</select></label>
                ${cur.st === 'OCUPADA' ? `<div class="sk-span2 sk-note">A ${esc(name)} está com ${esc(cur.t.placa)}. Ele será tirado da doca.</div>` : ''}
                <label class="sk-check sk-span2"><input type="checkbox" id="mkDkCall"${canRelease() ? '' : ' disabled'}> Chamar o veículo para a doca (passa para "Chamado" se estiver na fila)</label>
            </div>`, '<span style="flex:1"></span><button class="sk-btn" id="mkDkCancel">Cancelar</button><button class="sk-btn primary" id="mkDkOk"><i class="fas fa-check"></i> Alocar</button>');
        if (!ok) return;
        $('mkDkCancel').onclick = closeModal;
        $('mkDkOk').onclick = () => {
            const id = $('mkDkPick').value; const t = truckById(id);
            closeModal(); allocDock(name, id);
            if ($('mkDkCall').checked && t && t.status === 'FILA' && typeof window.changeStatus === 'function') window.changeStatus(id, 'LIBERADO');
        };
    }
    function pickDockForm(truckId) {
        const t = truckById(truckId);
        if (!t) return;
        const free = dockNames().filter(n => dockState(n).st === 'LIVRE');
        if (!free.length) return toast('Nenhuma doca livre agora.', 'warn');
        const ok = modal(`Doca para ${t.placa}`, `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Doca livre</span><select id="mkDkPickD">${free.map(n => { const nx = nextAgenda(n); return `<option value="${esc(n)}">${esc(n)}${nx ? ' · próximo agendado ' + esc(nx.hora) : ''}</option>`; }).join('')}</select></label>
                <div class="sk-span2 sk-note">${esc(supplierOf(t))} · ${esc(ST_TRUCK[t.status] || t.status)} · chegou ${fmtDT(t.chegada)}</div>
            </div>`, '<span style="flex:1"></span><button class="sk-btn" id="mkDkCancel">Cancelar</button><button class="sk-btn primary" id="mkDkOk"><i class="fas fa-check"></i> Alocar</button>');
        if (!ok) return;
        $('mkDkCancel').onclick = closeModal;
        $('mkDkOk').onclick = () => { const n = $('mkDkPickD').value; closeModal(); allocDock(n, truckId); };
    }
    function blockForm(name) {
        const ok = modal(`Bloquear a ${name}`, `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Motivo</span><select id="mkDkMot"><option>Manutenção</option><option>Limpeza / higienização</option><option>Sem equipe</option><option>Equipamento quebrado (niveladora, empilhadeira)</option><option>Reservada</option><option>Outro</option></select></label>
                <label class="sk-field sk-span2"><span>Detalhe</span><input id="mkDkMotTx" placeholder="Opcional"></label>
            </div>`, '<span style="flex:1"></span><button class="sk-btn" id="mkDkCancel">Cancelar</button><button class="sk-btn primary" id="mkDkOk"><i class="fas fa-ban"></i> Bloquear</button>');
        if (!ok) return;
        $('mkDkCancel').onclick = closeModal;
        $('mkDkOk').onclick = () => {
            const tx = $('mkDkMotTx').value.trim();
            const d = Object.assign({}, dockRec(name), { bloqueio: { motivo: $('mkDkMot').value + (tx ? ' · ' + tx : ''), em: nowBR(), por: user() } });
            upsert('mkDocas', d); closeModal(); renderDocas(); toast(`${name} bloqueada.`, 'ok');
        };
    }
    function canRelease() {
        const p = window.userPermissions || { canReleaseTruck: window.isRecebimento || window.isAdmin };
        return !!p.canReleaseTruck;
    }
    function bindDocas(v) {
        const apply = () => { dk.filtro = $('mkDkSt').value; renderDocas(); };
        $('mkDkApply').onclick = apply;
        $('mkDkSt').onchange = apply;
        $('mkDkClear').onclick = (e) => { e.preventDefault(); dk.filtro = ''; renderDocas(); };
        $('mkDkRefresh').onclick = renderDocas;
        $('mkDkAgenda').onclick = () => window.navTo('agenda');
        $('mkDkPatio').onclick = () => window.navTo('patio');
        $('mkDkExport').onclick = () => {
            const rows = [];
            all('mkDocas').forEach(d => (d.historico || []).forEach(h => { if (String(h.fim || '').slice(0, 10) === today()) rows.push([d.id, h.placa, h.fornecedor, fmtDT(h.inicio), fmtDT(h.fim), mins(h.inicio, h.fim), h.obs || '', h.por || '']); }));
            dockNames().forEach(n => { const s = dockState(n); if (s.st === 'OCUPADA') rows.push([n, s.t.placa, supplierOf(s.t), fmtDT(s.d.desde), '(ocupada)', mins(s.d.desde, nowBR()), '', s.d.por || '']); });
            csv('docas-' + today(), ['Doca', 'Placa', 'Fornecedor', 'Início', 'Fim', 'Minutos', 'Obs.', 'Usuário'], rows);
        };
        v.addEventListener('click', (e) => {
            const wa = e.target.closest('[data-dkalloc]');
            if (wa) { if (!canManage() && !canRelease()) return toast('Sem permissão para alocar docas.', 'danger'); pickDockForm(wa.dataset.dkalloc); return; }
            const b = e.target.closest('[data-dkact]');
            if (!b) return;
            const name = b.closest('[data-dock]').dataset.dock;
            const act = b.dataset.dkact;
            if (act === 'map') { const s = dockState(name); if (s.t && AW.openMap) AW.openMap(s.t.id); return; }
            if (!canManage() && !canRelease()) return toast('Sem permissão para mexer nas docas.', 'danger');
            if (act === 'alloc' || act === 'swap') pickTruckForm(name);
            else if (act === 'release') { if (confirm(`Liberar a ${name}? O veículo continua no pátio, só sai da doca.`)) releaseDock(name); }
            else if (act === 'block') blockForm(name);
            else if (act === 'unblock') { upsert('mkDocas', Object.assign({}, dockRec(name), { bloqueio: null })); renderDocas(); toast(`${name} desbloqueada.`, 'ok'); }
        });
    }

    // Saída do pátio libera a doca; entrada sem doca avisa
    function hookPatio() {
        const f = window.changeStatus;
        if (typeof f === 'function' && !f.__awMercado) {
            const w = function (id, st) {
                const r = f.apply(this, arguments);
                try {
                    const t = truckById(id);
                    if (st === 'SAIU') { const d = dockOfTruck(id); if (d) releaseDock(d.id, true); }
                    else if (st === 'ENTROU' && t && t.status === 'ENTROU' && !dockOfTruck(id) && dockNames().some(n => dockState(n).st === 'LIVRE')) {
                        toast(`${t.placa} entrou sem doca definida. Escolha uma no Painel de Docas ou no botão direito do cartão.`, 'warn');
                    }
                    if (isActive('mk-docas')) renderDocas();
                } catch (e) { console.error('[Mercado] status', e); }
                return r;
            };
            Object.keys(f).forEach(k => { try { w[k] = f[k]; } catch (e) { /* só leitura */ } });
            w.__awMercado = true;
            window.changeStatus = w;
        }
        const g = window.openTruckContextMenu;
        if (typeof g === 'function' && !g.__awMercado) {
            const w = function (x, y, id) {
                const r = g.apply(this, arguments);
                try {
                    const m = $('ctxMenuTruck');
                    const t = truckById(id);
                    if (m && t && m.style.display !== 'none' && t.status !== 'SAIU' && allowed('mk-docas') && !m.querySelector('.mk-ctx')) {
                        m.querySelectorAll('.ctx-item').forEach(el => { if (/Sem ações/.test(el.textContent)) el.remove(); });
                        const d = dockOfTruck(id);
                        const add = (icon, text, fn) => { const el = document.createElement('div'); el.className = 'ctx-item mk-ctx'; el.innerHTML = `<i class="fas ${icon}"></i> ${esc(text)}`; el.onclick = () => { m.style.display = 'none'; fn(); }; m.appendChild(el); };
                        if (d) add('fa-truck-ramp-box', `Liberar a ${d.id}`, () => releaseDock(d.id));
                        else add('fa-truck-ramp-box', 'Alocar doca', () => pickDockForm(id));
                    }
                } catch (e) { /* menu da casca mudou */ }
                return r;
            };
            Object.keys(g).forEach(k => { try { w[k] = g[k]; } catch (e) { /* só leitura */ } });
            w.__awMercado = true;
            window.openTruckContextMenu = w;
        }
    }

    // =====================================================================
    // 3. TRATAMENTO DE DIVERGÊNCIAS (por item)
    // =====================================================================
    const DEC = {
        ACEITAR:  { t: 'Aceitar a diferença',            cls: 'ok' },
        COBRAR:   { t: 'Cobrar do fornecedor (débito)',  cls: 'danger' },
        DEVOLVER: { t: 'Devolver / recusar',             cls: 'danger' },
        CORRECAO: { t: 'Pedir NF complementar / carta de correção', cls: 'warn' },
        QUEBRA:   { t: 'Quebra / avaria (baixa interna)', cls: 'warn' },
        RECONTAR: { t: 'Recontar / repesar',             cls: 'info' }
    };
    const TR_ST = { PENDENTE: { t: 'Pendente', cls: 'danger' }, ANDAMENTO: { t: 'Em andamento', cls: 'warn' }, TRATADA: { t: 'Tratada', cls: 'ok' } };
    const tratOf = (key) => all('mkTrat').find(x => x.id === key) || null;

    function divItems() {
        const out = [];
        arr('mapData').forEach(m => {
            (m.rows || []).forEach((r, i) => {
                if (!r.desc || String(r.desc).trim() === '') return;
                if (r.qty === undefined || r.qty === null || String(r.qty).trim() === '' || r.qty_nf === undefined || r.qty_nf === null || String(r.qty_nf).trim() === '') return;
                const dif = num(r.qty) - num(r.qty_nf);
                if (!dif) return;
                out.push({ key: 'MAP|' + m.id + '|' + (r.id || i), origem: 'MAPA', ref: m.id, data: m.date, fornecedor: r.forn || '', produto: r.desc, nf: r.nf || '', esperado: num(r.qty_nf), recebido: num(r.qty), dif, un: 'qtd', tipo: dif < 0 ? 'FALTA' : 'SOBRA' });
            });
        });
        arr('mpData').forEach(m => {
            const c = tolCheck(m.produto, m.empresa, m.liq, m.pesoNF);
            if (!c.valido || !c.fora) return;
            out.push({ key: 'PES|' + m.id, origem: 'PESAGEM', ref: m.id, data: m.date, fornecedor: m.empresa || '', produto: m.produto || '', nf: m.nf || '', esperado: num(m.pesoNF), recebido: num(m.liq), dif: c.difKg, difPerc: c.difPerc, tol: c, un: 'kg', placa: m.placa, tipo: c.difKg < 0 ? 'FALTA' : 'SOBRA' });
        });
        out.forEach(x => { x.trat = tratOf(x.key); x.st = x.trat ? x.trat.status : 'PENDENTE'; });
        return out;
    }
    const dv = { de: null, ate: null, st: 'ABERTAS', origem: '', forn: '', q: '', sel: null, chk: new Set() };
    function divHtml() {
        return `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" id="mkDvApply">Aplicar</button>
                        </div>
                        <div class="sx-filter-head"><b>Filtros rápidos</b><a href="#" id="mkDvClear">Limpar</a></div>
                        <div class="sx-fbody">
                            <label>Período</label>
                            <div class="sx-range"><input type="date" id="mkDvDe" class="sx-in"><span>a</span><input type="date" id="mkDvAte" class="sx-in"></div>
                            <label>Situação</label>
                            <select id="mkDvSt" class="sx-in"><option value="ABERTAS">Pendentes e em andamento</option><option value="PENDENTE">Só pendentes</option><option value="ANDAMENTO">Em andamento</option><option value="TRATADA">Tratadas</option><option value="">Todas</option></select>
                            <label>Origem</label>
                            <select id="mkDvOrig" class="sx-in"><option value="">Mapa cego e pesagem</option><option value="MAPA">Mapa cego (quantidade)</option><option value="PESAGEM">Pesagem (peso fora da tolerância)</option></select>
                            <label>Fornecedor</label>
                            <input id="mkDvForn" class="sx-in" list="mkDvFornList">
                            <div class="mk-note">Cada item com diferença entre a nota e o conferido (ou peso fora da tolerância) entra aqui até alguém decidir o que fazer.</div>
                        </div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder filtros"><i class="fas fa-table-list"></i></button>
                            <button class="sx-tb" id="mkDvRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <button class="sx-tb" id="mkDvExport" title="Exportar (CSV)"><i class="fas fa-file-export"></i></button>
                            <button class="sx-tb" id="mkDvPrint" title="Imprimir aviso ao fornecedor dos itens marcados" disabled><i class="fas fa-print"></i></button>
                            <button class="sx-tbtxt" id="mkDvTreat" disabled>Tratar</button>
                            <button class="sx-tbtxt" id="mkDvOpen" disabled>Abrir origem</button>
                            <span class="sx-count" id="mkDvCount">0</span>
                            <span class="awx-daytitle" id="mkDvTitle"></span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input id="mkDvBusca" placeholder="Pesquisar produto, NF ou fornecedor"></div>
                        </div>
                        <div class="sx-gridwrap"><table class="sx-grid mk-dvgrid" id="mkDvGrid"></table></div>
                        <div class="sx-foot" id="mkDvFoot"></div>
                    </section>
                </div>
            </div>
            <div id="mkDvLists"></div>
        </div>`;
    }
    function divRows() {
        const fq = norm(dv.forn), q = norm(dv.q);
        return divItems().filter(x => {
            const d = String(x.data || '');
            if (dv.de && d < dv.de) return false;
            if (dv.ate && d > dv.ate) return false;
            if (dv.st === 'ABERTAS' ? x.st === 'TRATADA' : dv.st && x.st !== dv.st) return false;
            if (dv.origem && x.origem !== dv.origem) return false;
            if (fq && !norm(x.fornecedor).includes(fq)) return false;
            if (q && !norm([x.produto, x.nf, x.fornecedor, x.placa].join(' ')).includes(q)) return false;
            return true;
        }).sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')) || String(a.fornecedor).localeCompare(String(b.fornecedor)));
    }
    let dvCache = [];
    function renderDiv() {
        const g = $('mkDvGrid');
        if (!g) return;
        if (!dv.de) { dv.ate = today(); dv.de = addDays(dv.ate, -29); }
        $('mkDvDe').value = dv.de || ''; $('mkDvAte').value = dv.ate || ''; $('mkDvSt').value = dv.st; $('mkDvOrig').value = dv.origem;
        if (document.activeElement !== $('mkDvForn')) $('mkDvForn').value = dv.forn;
        const rows = dvCache = divRows();
        const keys = new Set(rows.map(r => r.key));
        [...dv.chk].forEach(k => { if (!keys.has(k)) dv.chk.delete(k); });
        const allChk = rows.length && rows.every(r => dv.chk.has(r.key));
        const qf = (x) => (x.un === 'kg' ? fmtN(x.recebido) + ' kg' : fmtN(x.recebido));
        const ef = (x) => (x.un === 'kg' ? fmtN(x.esperado) + ' kg' : fmtN(x.esperado));
        g.innerHTML = `<thead><tr><th class="mk-chkcol"><input type="checkbox" id="mkDvAll"${allChk ? ' checked' : ''} title="Marcar todos"></th><th>Data</th><th>Origem</th><th>Situação</th><th>Fornecedor</th><th>Produto</th><th>NF</th><th class="num">Nota</th><th class="num">Recebido</th><th class="num">Diferença</th><th>Tipo</th><th>Decisão</th><th>Responsável</th></tr></thead><tbody>${rows.length ? rows.map(x => {
            const st = TR_ST[x.st] || TR_ST.PENDENTE;
            const dec = x.trat && DEC[x.trat.decisao];
            return `<tr data-key="${esc(x.key)}" class="${x.key === dv.sel ? 'sel' : ''}">
                <td class="mk-chkcol"><input type="checkbox" data-chk="${esc(x.key)}"${dv.chk.has(x.key) ? ' checked' : ''}></td>
                <td>${fmtDate(x.data)}</td><td>${x.origem === 'MAPA' ? 'Mapa cego' : 'Pesagem'}</td>
                <td><span class="sx-st ${st.cls}">${st.t}</span></td>
                <td class="mk-clip" title="${esc(x.fornecedor)}">${esc(x.fornecedor || '---')}</td><td class="mk-clip" title="${esc(x.produto)}">${esc(x.produto)}</td><td>${esc(x.nf || 'S/N')}</td>
                <td class="num">${ef(x)}</td><td class="num">${qf(x)}</td>
                <td class="num"><b class="sx-st ${x.dif < 0 ? 'danger' : 'warn'}">${x.dif > 0 ? '+' : ''}${fmtN(x.dif)}${x.un === 'kg' ? ' kg' : ''}</b>${x.difPerc != null ? ` <small class="mk-sub">(${fmtPct(x.difPerc)} · tol. ±${fmtPct(x.tol.perc)})</small>` : ''}</td>
                <td>${x.tipo === 'FALTA' ? 'Falta' : 'Sobra'}</td>
                <td>${dec ? `<span class="sx-st ${dec.cls}">${esc(dec.t)}</span>` : '<span class="mk-sub">aguardando decisão</span>'}</td>
                <td>${x.trat ? esc(x.trat.por || '') + ' · ' + fmtDate(x.trat.em) : ''}</td></tr>`;
        }).join('') : `<tr class="empty"><td colspan="13">${dv.st === 'ABERTAS' || dv.st === 'PENDENTE' ? 'Nenhuma divergência pendente no período. Tudo tratado.' : 'Nenhuma divergência encontrada com estes filtros.'}</td></tr>`}</tbody>`;
        const sum = (tipo) => rows.filter(r => r.tipo === tipo);
        const pend = rows.filter(r => r.st === 'PENDENTE').length;
        $('mkDvCount').textContent = rows.length;
        $('mkDvTitle').textContent = `${fmtDate(dv.de)} a ${fmtDate(dv.ate)}`;
        $('mkDvFoot').innerHTML = `<span>${rows.length} item(ns)</span><span>Pendentes: <b>${pend}</b></span><span>Faltas: <b>${sum('FALTA').length}</b></span><span>Sobras: <b>${sum('SOBRA').length}</b></span><span>Peso faltante: <b>${fmtN(-sum('FALTA').filter(r => r.un === 'kg').reduce((a, r) => a + r.dif, 0))} kg</b></span><span>Marcados: <b>${dv.chk.size}</b></span><span class="awx-legend"><i class="danger"></i>Pendente <i class="warn"></i>Em andamento <i class="ok"></i>Tratada</span>`;
        const has = rows.some(r => r.key === dv.sel);
        $('mkDvTreat').disabled = !(has || dv.chk.size);
        $('mkDvTreat').textContent = dv.chk.size > 1 ? `Tratar ${dv.chk.size} itens` : 'Tratar';
        $('mkDvOpen').disabled = !has;
        $('mkDvPrint').disabled = !(dv.chk.size || has);
        if (!$('mkDvFornList')) $('mkDvLists').innerHTML = datalist('mkDvFornList', arr('suppliersData').map(s => s.nome));
    }
    function tratarForm(keys) {
        const items = divItems().filter(x => keys.includes(x.key));
        if (!items.length) return toast('Item não encontrado. Atualize a tela.', 'warn');
        if (!canManage()) return toast('Só o recebimento ou a administração trata divergências.', 'warn');
        const one = items.length === 1 ? items[0] : null;
        const t = (one && one.trat) || {};
        const sugest = one ? (one.tipo === 'SOBRA' ? 'ACEITAR' : 'COBRAR') : '';
        const ok = modal(one ? 'Tratar divergência' : `Tratar ${items.length} divergências`, `
            <div class="sk-form">
                <div class="sk-span2 sk-note">${one ? `<b>${esc(one.produto)}</b> · ${esc(one.fornecedor || '---')} · NF ${esc(one.nf || 'S/N')}<br>Nota: ${fmtN(one.esperado)}${one.un === 'kg' ? ' kg' : ''} · Recebido: ${fmtN(one.recebido)}${one.un === 'kg' ? ' kg' : ''} · <b>${one.tipo === 'FALTA' ? 'Falta' : 'Sobra'} de ${fmtN(Math.abs(one.dif))}${one.un === 'kg' ? ' kg' : ''}</b>${one.tol ? ` (tolerância ${esc(tolTxt(one.tol))}, regra ${esc(one.tol.origem)})` : ''}`
                    : `${items.filter(i => i.tipo === 'FALTA').length} falta(s) e ${items.filter(i => i.tipo === 'SOBRA').length} sobra(s) de ${new Set(items.map(i => i.fornecedor)).size} fornecedor(es). A mesma decisão vale para todos.`}</div>
                <label class="sk-field sk-span2"><span>Decisão</span><select id="mkTrDec">${Object.keys(DEC).map(k => `<option value="${k}"${k === (t.decisao || sugest) ? ' selected' : ''}>${esc(DEC[k].t)}</option>`).join('')}</select></label>
                <label class="sk-field"><span>Valor a cobrar (R$)</span><input id="mkTrVal" type="number" step="0.01" min="0" value="${esc(t.valor || '')}" placeholder="Opcional"></label>
                <label class="sk-field"><span>Protocolo / nº do contato</span><input id="mkTrProt" value="${esc(t.protocolo || '')}" placeholder="Opcional"></label>
                <label class="sk-field sk-span2"><span>Observação</span><textarea id="mkTrObs" rows="3" class="awx-ta" placeholder="O que foi combinado com o fornecedor ou o que foi feito">${esc(t.obs || '')}</textarea></label>
                ${t.por ? `<div class="sk-span2 sk-note">Última decisão por ${esc(t.por)} em ${fmtDT(t.em)}</div>` : ''}
            </div>`,
            `${one && one.trat ? '<button class="sk-btn" id="mkTrReopen"><i class="fas fa-rotate-left"></i> Reabrir</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="mkTrCancel">Cancelar</button><button class="sk-btn primary" id="mkTrSave"><i class="fas fa-floppy-disk"></i> Salvar decisão</button>`);
        if (!ok) return;
        $('mkTrCancel').onclick = closeModal;
        if ($('mkTrReopen')) $('mkTrReopen').onclick = () => { removeItem('mkTrat', one.key); closeModal(); afterTrat(); toast('Divergência reaberta.', 'ok'); };
        $('mkTrSave').onclick = () => {
            const dec = $('mkTrDec').value;
            const obs = $('mkTrObs').value.trim();
            if ((dec === 'DEVOLVER' || dec === 'QUEBRA') && !obs) return toast('Descreva o motivo na observação.', 'warn');
            items.forEach(x => upsert('mkTrat', {
                id: x.key, decisao: dec, status: dec === 'RECONTAR' || dec === 'CORRECAO' ? 'ANDAMENTO' : 'TRATADA',
                valor: num($('mkTrVal').value) || '', protocolo: $('mkTrProt').value.trim(), obs, por: user(), em: nowBR(),
                fornecedor: x.fornecedor, produto: x.produto, nf: x.nf, dif: x.dif, un: x.un, origem: x.origem, ref: x.ref, data: x.data
            }));
            dv.chk.clear();
            closeModal(); afterTrat(); toast(items.length > 1 ? `${items.length} divergências tratadas.` : 'Decisão salva.', 'ok');
        };
    }
    function afterTrat() { if (isActive('mk-divergencias')) renderDiv(); refreshPes(); paintHomeKpi(true); }
    function printAviso(list) {
        if (!list.length) return;
        const byF = {};
        list.forEach(x => { (byF[x.fornecedor || 'SEM FORNECEDOR'] = byF[x.fornecedor || 'SEM FORNECEDOR'] || []).push(x); });
        const html = Object.keys(byF).map((f, i) => `${i ? '<div style="page-break-before:always"></div>' : ''}
            <h1>Aviso de divergência no recebimento</h1>
            <div class="sub">${esc(MARCA() ? MARCA().nome() : '')} · Recebimento · ${fmtDate(today())}<br>Fornecedor: <b>${esc(f)}</b></div>
            <p>Na conferência dos itens abaixo encontramos diferença entre a nota fiscal e o que foi recebido. Pedimos a regularização conforme a decisão indicada.</p>
            <table><thead><tr><th>Data</th><th>NF</th><th>Produto</th><th class="num">Nota</th><th class="num">Recebido</th><th class="num">Diferença</th><th>Decisão</th><th>Obs.</th></tr></thead><tbody>${byF[f].map(x => `<tr><td>${fmtDate(x.data)}</td><td>${esc(x.nf || 'S/N')}</td><td>${esc(x.produto)}</td><td class="num">${fmtN(x.esperado)}${x.un === 'kg' ? ' kg' : ''}</td><td class="num">${fmtN(x.recebido)}${x.un === 'kg' ? ' kg' : ''}</td><td class="num">${x.dif > 0 ? '+' : ''}${fmtN(x.dif)}${x.un === 'kg' ? ' kg' : ''}</td><td>${esc(x.trat ? DEC[x.trat.decisao].t : 'Em análise')}</td><td>${esc((x.trat && x.trat.obs) || '')}</td></tr>`).join('')}</tbody></table>
            ${alertasFiscaisHtml(byF[f])}
            <div class="sign"><div>Recebimento · ${esc(MARCA() ? MARCA().nome() : '')}</div><div>Ciente do fornecedor / transportador</div></div>`).join('');
        printHtml('Aviso de divergência', html);
    }
    // Alertas fiscais abertos das NF citadas no aviso (só aparece se houver)
    function alertasFiscaisHtml(itens) {
        if (!AW.fiscal) return '';
        const nfs = new Set(itens.map(x => String(parseInt(x.nf, 10))).filter(n => n && n !== 'NaN'));
        if (!nfs.size) return '';
        const notas = (AW.store && AW.store.collections && AW.store.collections.nfe ? AW.store.all('nfe') : arr('nfeData'))
            .filter(n => n && nfs.has(String(parseInt(n.numero, 10))) && Array.isArray(n.fiscalAlertas));
        const linhas = [];
        notas.forEach(n => n.fiscalAlertas.filter(a => a && !a.resolvido).forEach(a => linhas.push(`<tr><td>${esc(n.numero)}</td><td>${esc(a.gravidade === 'alta' ? 'Alta' : a.gravidade === 'media' ? 'Média' : 'Baixa')}</td><td>${a.item == null ? '---' : esc(a.item)}</td><td>${esc(a.mensagem)}</td></tr>`)));
        if (!linhas.length) return '';
        return `<h2 style="font-size:13px;margin:14px 0 4px">Alertas fiscais da conferência da nota</h2>
            <p style="font-size:11px">Apontamentos para conferência; não substituem a análise fiscal.</p>
            <table><thead><tr><th>NF</th><th>Gravidade</th><th>Item</th><th>Alerta</th></tr></thead><tbody>${linhas.join('')}</tbody></table>`;
    }
    function bindDiv(v) {
        const apply = () => {
            dv.de = $('mkDvDe').value || addDays(today(), -29); dv.ate = $('mkDvAte').value || today();
            if (dv.de > dv.ate) { const x = dv.de; dv.de = dv.ate; dv.ate = x; }
            dv.st = $('mkDvSt').value; dv.origem = $('mkDvOrig').value; dv.forn = $('mkDvForn').value.trim();
            renderDiv();
        };
        $('mkDvApply').onclick = apply;
        ['mkDvDe', 'mkDvAte', 'mkDvSt', 'mkDvOrig'].forEach(id => { $(id).onchange = apply; });
        $('mkDvForn').onkeydown = (e) => { if (e.key === 'Enter') apply(); };
        $('mkDvClear').onclick = (e) => { e.preventDefault(); Object.assign(dv, { de: null, st: 'ABERTAS', origem: '', forn: '' }); dv.chk.clear(); renderDiv(); };
        $('mkDvBusca').oninput = () => { dv.q = $('mkDvBusca').value; renderDiv(); };
        $('mkDvRefresh').onclick = renderDiv;
        const chosen = () => (dv.chk.size ? [...dv.chk] : dv.sel ? [dv.sel] : []);
        $('mkDvTreat').onclick = () => { const k = chosen(); if (k.length) tratarForm(k); };
        $('mkDvOpen').onclick = () => {
            const x = dvCache.find(r => r.key === dv.sel); if (!x) return;
            if (x.origem === 'MAPA' && AW.openMap) AW.openMap(x.ref);
            else { const f = $('mpDateFilter'); window.navTo('materia-prima'); if (f && x.data) { f.value = x.data; refreshPes(); } }
        };
        $('mkDvPrint').onclick = () => { const k = new Set(chosen()); printAviso(dvCache.filter(r => k.has(r.key))); };
        $('mkDvExport').onclick = () => csv('divergencias-' + dv.de + '-a-' + dv.ate,
            ['Data', 'Origem', 'Situação', 'Fornecedor', 'Produto', 'NF', 'Nota', 'Recebido', 'Diferença', 'Unidade', 'Tipo', 'Decisão', 'Valor R$', 'Protocolo', 'Observação', 'Responsável', 'Decidido em'],
            dvCache.map(x => [fmtDate(x.data), x.origem === 'MAPA' ? 'Mapa cego' : 'Pesagem', TR_ST[x.st].t, x.fornecedor, x.produto, x.nf, String(x.esperado).replace('.', ','), String(x.recebido).replace('.', ','), String(Math.round(x.dif * 100) / 100).replace('.', ','), x.un, x.tipo === 'FALTA' ? 'Falta' : 'Sobra',
                x.trat ? DEC[x.trat.decisao].t : '', x.trat && x.trat.valor ? String(x.trat.valor).replace('.', ',') : '', x.trat ? x.trat.protocolo : '', x.trat ? x.trat.obs : '', x.trat ? x.trat.por : '', x.trat ? fmtDT(x.trat.em) : '']));
        v.addEventListener('change', (e) => {
            if (e.target.id === 'mkDvAll') { dvCache.forEach(r => { if (e.target.checked) dv.chk.add(r.key); else dv.chk.delete(r.key); }); renderDiv(); return; }
            const c = e.target.closest('[data-chk]');
            if (c) { if (c.checked) dv.chk.add(c.dataset.chk); else dv.chk.delete(c.dataset.chk); renderDiv(); }
        });
        v.addEventListener('click', (e) => {
            if (e.target.closest('[data-chk], #mkDvAll')) return;
            const tr = e.target.closest('#mkDvGrid tbody tr[data-key]');
            if (tr) { dv.sel = tr.dataset.key; renderDiv(); }
        });
        v.addEventListener('dblclick', (e) => { const tr = e.target.closest('#mkDvGrid tbody tr[data-key]'); if (tr && !e.target.closest('[data-chk]')) tratarForm([tr.dataset.key]); });
    }

    // =====================================================================
    // REGISTRO DAS TELAS (mecanismo do erp-extras.js)
    // =====================================================================
    const VIEWS = {
        'mk-docas':        { title: 'Painel de Docas',            group: 'Logística',   icon: 'fa-warehouse',          desc: 'Docas livres, ocupadas e bloqueadas', base: ['patio'], html: docasHtml, bind: bindDocas, render: renderDocas, after: 'menuPatio' },
        'mk-divergencias': { title: 'Tratamento de Divergências', group: 'Conferência', icon: 'fa-scale-unbalanced',   desc: 'Faltas, sobras e peso fora da tolerância por item', base: ['mapas', 'materia-prima'], html: divHtml, bind: bindDiv, render: renderDiv, after: 'menuMapas' },
        'mk-tolerancias':  { title: 'Tolerâncias de Peso',        group: 'Logística',   icon: 'fa-sliders',            desc: 'Padrão, por produto e por fornecedor', base: ['materia-prima', 'configuracoes'], html: tolHtml, bind: bindTol, render: renderTol, after: 'menuMateriaPrima' }
    };
    function allowed(view) {
        const m = VIEWS[view];
        const P = window.AW && window.AW.perm;
        if (m && P && typeof P.telaNoPlano === 'function' && P.telaNoPlano(view) === false) return false;
        const f = window.isViewAllowed;
        if (!m || typeof f !== 'function') return true;
        return m.base.some(b => { try { return f.call(window, b); } catch (e) { return true; } });
    }
    function registerViews() {
        if (!AW.extras || !AW.extras.views) return false;
        Object.keys(VIEWS).forEach(v => { if (!AW.extras.views[v]) AW.extras.views[v] = VIEWS[v]; });
        return true;
    }
    // O erp-extras só sabe pôr no menu as telas dele: os links das nossas já nascem aqui,
    // antes do DOMContentLoaded (o script fica no fim do body), e ele apenas mostra/esconde.
    function addMenuLinks() {
        Object.keys(VIEWS).forEach(v => {
            let a = $('awxMenu-' + v);
            if (!a) {
                const ref = $(VIEWS[v].after);
                if (!ref) return;
                a = document.createElement('a');
                a.className = 'menu-item awx-menu mk-menu';
                a.id = 'awxMenu-' + v;
                a.dataset.title = VIEWS[v].title;
                a.setAttribute('onclick', `window.navTo('${v}', this)`);
                a.innerHTML = `<i class="fas ${VIEWS[v].icon}"></i> <span>${esc(VIEWS[v].title)}</span>`;
                let at = ref;
                while (at.nextElementSibling && at.nextElementSibling.classList.contains('awx-menu')) at = at.nextElementSibling;
                at.parentNode.insertBefore(a, at.nextSibling);
            }
            a.style.display = allowed(v) ? '' : 'none';
        });
    }
    const registered = registerViews();
    addMenuLinks();

    // Número na página inicial
    function paintHomeKpi(force) {
        const kp = $('erpHomeKpis');
        if (!kp || !kp.children.length || !allowed('mk-divergencias')) return;
        const old = kp.querySelector('.mk-kpi-home');
        if (old && !force) return;
        const n = divItems().filter(x => x.st === 'PENDENTE' && String(x.data || '') >= addDays(today(), -29)).length;
        const html = `<button type="button" class="erp-home-kpi mk-kpi-home${n ? ' mk-alert' : ''}" data-view="mk-divergencias"><i class="fas fa-scale-unbalanced"></i><span class="v">${n}</span><span class="l">Divergências pendentes</span></button>`;
        if (old) old.outerHTML = html; else kp.insertAdjacentHTML('beforeend', html);
    }
    function bindHome() {
        const kp = $('erpHomeKpis');
        if (!kp || kp.__awMercado) return;
        kp.__awMercado = true;
        new MutationObserver(() => paintHomeKpi(false)).observe(kp, { childList: true });
        paintHomeKpi(false);
    }

    function rerender(name) {
        if (modalOpen()) return;
        if (isActive('mk-docas') && (!name || name === 'mkDocas' || name === 'agenda')) renderDocas();
        if (isActive('mk-divergencias') && (!name || name === 'mkTrat' || name === 'mkTol')) renderDiv();
        if (isActive('mk-tolerancias') && (!name || name === 'mkTol')) renderTol();
        if (name === 'mkTol' || name === 'mkTrat') refreshPes();
    }

    function hookAll() {
        if (!registered) registerViews();
        hookPesagem();
        hookPatio();
        bindHome();
        addMenuLinks();
    }
    function init() {
        hookAll();
        if (hasStore) AW.store.onChange((name) => { if (name === 'mkDocas' || name === 'mkTrat' || name === 'mkTol' || name === 'agenda') rerender(name); });
        // Relógio das docas e itens que mudaram em outras telas
        setInterval(() => { if (!document.hidden) rerender(); }, 30000);
    }

    // Para o desfazer (erp-apple): guarda a doca do veículo e devolve depois,
    // só se a doca continuar livre (não tira outro caminhão que entrou nela)
    function snapshotDock(truckId) {
        const d = dockOfTruck(truckId);
        if (!d) return null;
        // o upsert do AW.store mescla campos: os que a liberação mexe precisam existir no retrato
        return JSON.parse(JSON.stringify(Object.assign({ historico: [], bloqueio: null, desde: null, por: null }, d)));
    }
    function restoreDock(snap) {
        if (!snap || !snap.id) return false;
        const cur = dockRec(snap.id);
        if (cur.patioId && cur.patioId !== snap.patioId) return false;
        if (JSON.stringify(cur) === JSON.stringify(snap)) return true; // nada mudou
        upsert('mkDocas', snap);
        if (isActive('mk-docas')) renderDocas();
        return true;
    }

    AW.mercado = { tolFor, tolCheck, divItems, dockState, allocDock, releaseDock, snapshotDock, restoreDock, views: VIEWS };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
    window.addEventListener('load', () => { hookAll(); setTimeout(hookAll, 1800); });
})();
