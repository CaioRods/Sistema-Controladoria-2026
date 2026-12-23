// =========================================================================
// CONTROLADORIA AW — CENTRAL DE NOTIFICAÇÕES, MAPA CEGO E RELATÓRIOS (v1)
//
//   - Sino do topo abre um painel (popup) com as pendências e avisos;
//   - Mapa cego: cabeçalho com nº único, NF, doca, conferente e tempo,
//     etapas do fluxo, grade rápida de digitar (lote, validade, avaria),
//     busca e filtros na lista, folha de contagem e comprovante;
//   - Relatórios: indicadores, períodos rápidos, gráfico por dia,
//     ordenar colunas, exportar CSV, notas fiscais e pedidos.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const nowBR = () => (typeof window.getBrazilTime === 'function' ? window.getBrazilTime() : new Date().toISOString());
    const today = () => nowBR().split('T')[0];
    const nf2 = (n, d) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d || 0, maximumFractionDigits: d == null ? 2 : d });
    const toast = (m, t) => (AW.toast ? AW.toast(m, t) : alert(m));
    const fmtDate = (s) => { if (!s) return '---'; const d = String(s).slice(0, 10).split('-'); return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : s; };
    const ago = (iso) => {
        if (!iso) return '';
        const ms = new Date(nowBR()) - new Date(iso);
        if (isNaN(ms)) return '';
        const m = Math.round(ms / 60000);
        if (m < 1) return 'agora';
        if (m < 60) return `há ${m} min`;
        const h = Math.round(m / 60);
        if (h < 24) return `há ${h} h`;
        return `há ${Math.round(h / 24)} d`;
    };
    const isBlind = () => !!(window.isConferente && !window.isAdmin && !window.isRecebimento);

    // =====================================================================
    // 1. CENTRAL DE NOTIFICAÇÕES (popup do sino)
    // =====================================================================
    const SEEN_KEY = () => 'aw_notif_lidas_' + ((window.loggedUser && window.loggedUser.username) || 'anon');
    function seenSet() { try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY()) || '[]')); } catch (e) { return new Set(); } }
    function saveSeen(set) { localStorage.setItem(SEEN_KEY(), JSON.stringify(Array.from(set).slice(-800))); }

    function canApprove() {
        const p = window.userPermissions || {};
        return !!(window.isAdmin || window.isEncarregado || window.isRecebimento || p.canViewNotifications);
    }
    const sectorOk = (s) => (typeof window.hasSectorAccess === 'function' ? window.hasSectorAccess(s) : true);

    function collect() {
        const out = [];
        const dia = today();
        const reqs = Array.isArray(window.requests) ? window.requests : [];
        if (canApprove()) {
            reqs.filter(r => r.status === 'PENDENTE').forEach(r => {
                const d = r.data || {};
                const placa = (d.placa && d.placa.numero) || (d.plate && d.plate.number) || '';
                const isEdit = r.type === 'edit';
                out.push({
                    key: 'req_' + r.id, kind: 'acao', icon: isEdit ? 'fa-pen-to-square' : 'fa-user-check', tone: 'warn',
                    title: isEdit ? 'Pedido de edição de mapa' : 'Cadastro aguardando aprovação',
                    text: `${r.requester || r.user || 'Usuário'}${placa ? ' · placa ' + placa : ''}${r.justification ? ' · "' + r.justification + '"' : ''}`,
                    when: r.timestamp, act: () => { window.navTo('notificacoes'); if (window.openUnifiedApproval) window.openUnifiedApproval(r.id); }
                });
            });
        }
        (Array.isArray(window.mapData) ? window.mapData : []).forEach(m => {
            if (m.divergence && m.divergence.status === 'PENDENTE' && sectorOk(m.setor) && !isBlind()) {
                out.push({
                    key: 'div_' + m.id + '_' + (m.divergence.date || ''), kind: 'acao', icon: 'fa-triangle-exclamation', tone: 'danger',
                    title: `Divergência no mapa ${m.NUNICO ? 'nº ' + m.NUNICO : ''}`.trim(), text: `Placa ${m.placa} · ${m.setor} · ${String(m.divergence.reason || '').slice(0, 90)}`,
                    when: m.divergence.date, act: () => openMap(m.id)
                });
            }
        });
        (Array.isArray(window.patioData) ? window.patioData : []).filter(t => String(t.chegada || '').startsWith(dia)).forEach(t => {
            if (!sectorOk(t.localSpec)) return;
            if (t.status === 'FILA') {
                out.push({ key: 'fila_' + t.id, kind: 'aviso', icon: 'fa-truck', tone: 'info', title: `Na fila: ${t.empresa}`, text: `Placa ${t.placa} · ${t.localSpec || t.local}${t.sequencia ? ' · #' + t.sequencia : ''}`, when: t.chegada, act: () => window.navTo('patio') });
            } else if (t.status === 'LIBERADO') {
                out.push({ key: 'lib_' + t.id, kind: 'aviso', icon: 'fa-circle-check', tone: 'ok', title: `Liberado para descarga: ${t.empresa}`, text: `Placa ${t.placa}${t.releasedBy ? ' · por ' + t.releasedBy : ''}`, when: t.entrada || t.chegada, act: () => window.navTo('patio') });
            }
        });
        if (canApprove()) {
            (Array.isArray(window.nfeData) ? window.nfeData : []).filter(n => n.status === 'AGUARDANDO').forEach(n => {
                out.push({ key: 'nfe_' + n.chave, kind: 'aviso', icon: 'fa-file-invoice', tone: 'info', title: `NF ${n.numero} aguardando chegada`, text: (n.emitente && (n.emitente.fantasia || n.emitente.nome)) || '', when: n.importadoEm, act: () => { window.navTo('portal-xml'); if (AW.showNfe) AW.showNfe(n.id); } });
            });
            (Array.isArray(window.pedidosData) ? window.pedidosData : []).filter(p => p.previsao && p.previsao < dia && (p.status === 'ABERTO' || p.status === 'PARCIAL')).forEach(p => {
                out.push({ key: 'ped_' + p.id + '_' + p.previsao, kind: 'aviso', icon: 'fa-clock', tone: 'warn', title: `Pedido ${p.numero} atrasado`, text: `${(p.fornecedor && p.fornecedor.nome) || ''} · previsto para ${fmtDate(p.previsao)}`, when: p.previsao + 'T08:00:00', act: () => window.navTo('pedidos') });
            });
            const inbox = Array.isArray(window.sankhyaInboxData) ? window.sankhyaInboxData : [];
            if (inbox.length && window.isAdmin) out.push({ key: 'inbox_' + inbox.length + '_' + inbox[inbox.length - 1].id, kind: 'aviso', icon: 'fa-inbox', tone: 'info', title: 'Dados do Sankhya na caixa de entrada', text: `${inbox.length} lote(s) para aplicar`, when: inbox[inbox.length - 1].recebidoEm, act: () => window.navTo('portal-xml') });
        }
        return out.sort((a, b) => String(b.when || '').localeCompare(String(a.when || '')));
    }

    let notifTab = 'tudo';
    function renderPanel() {
        const panel = $('erpNotifPanel');
        if (!panel) return;
        const items = collect();
        const seen = seenSet();
        const list = items.filter(i => notifTab === 'tudo' || (notifTab === 'acao' ? i.kind === 'acao' : !seen.has(i.key)));
        const acoes = items.filter(i => i.kind === 'acao').length;
        const naoLidas = items.filter(i => !seen.has(i.key)).length;
        panel.querySelector('.np-tabs').innerHTML = [
            ['tudo', 'Tudo', items.length], ['acao', 'Pendências', acoes], ['novas', 'Não lidas', naoLidas]
        ].map(([k, t, c]) => `<button class="${notifTab === k ? 'active' : ''}" data-tab="${k}">${t}<span>${c}</span></button>`).join('');
        panel.querySelector('.np-list').innerHTML = list.length ? list.slice(0, 60).map((i, idx) => `
            <button class="np-item ${seen.has(i.key) ? '' : 'unread'}" data-idx="${items.indexOf(i)}">
                <span class="np-ico ${i.tone}"><i class="fas ${i.icon}"></i></span>
                <span class="np-tx"><b>${esc(i.title)}</b><small>${esc(i.text)}</small></span>
                <span class="np-when">${esc(ago(i.when))}</span>
            </button>`).join('') : `<div class="np-empty"><i class="fas fa-bell-slash"></i><p>${notifTab === 'acao' ? 'Nenhuma pendência para você.' : 'Nada novo por aqui.'}</p></div>`;
        panel.__items = items;
    }

    function updateBell() {
        const b = $('thBadgeNotif');
        if (!b) return;
        const seen = seenSet();
        const items = collect();
        const n = items.filter(i => !seen.has(i.key)).length;
        b.textContent = n > 99 ? '99+' : String(n);
        b.classList.toggle('show', n > 0);
        const acao = items.some(i => i.kind === 'acao' && !seen.has(i.key));
        b.classList.toggle('urgent', acao);
        if ($('erpNotifPanel') && !$('erpNotifPanel').hidden) renderPanel();
    }

    function mountPanel() {
        if ($('erpNotifPanel')) return;
        const p = document.createElement('div');
        p.id = 'erpNotifPanel';
        p.className = 'erp-notif-panel';
        p.hidden = true;
        p.setAttribute('role', 'dialog');
        p.setAttribute('aria-label', 'Notificações');
        p.innerHTML = `
            <div class="np-head"><b>Notificações</b><div class="np-head-act"><button class="np-link" data-act="read"><i class="fas fa-check-double"></i> Marcar tudo como lido</button><button class="sk-icon" data-act="close" title="Fechar"><i class="fas fa-xmark"></i></button></div></div>
            <div class="np-tabs"></div>
            <div class="np-list"></div>
            <div class="np-foot"><button class="np-link" data-act="all">Abrir central de requisições <i class="fas fa-arrow-right"></i></button><button class="np-link" data-act="perm" title="Avisos do Windows/navegador"><i class="fas fa-desktop"></i> Avisos no computador</button></div>`;
        document.body.appendChild(p);
        p.addEventListener('click', (e) => {
            e.stopPropagation();
            const tab = e.target.closest('[data-tab]');
            if (tab) { notifTab = tab.dataset.tab; renderPanel(); return; }
            const act = e.target.closest('[data-act]');
            if (act) {
                const a = act.dataset.act;
                if (a === 'close') close();
                else if (a === 'read') { const s = seenSet(); (p.__items || []).forEach(i => s.add(i.key)); saveSeen(s); updateBell(); renderPanel(); }
                else if (a === 'all') { close(); window.navTo('notificacoes'); }
                else if (a === 'perm' && window.manualRequestPermission) window.manualRequestPermission();
                return;
            }
            const it = e.target.closest('.np-item');
            if (it) {
                const item = (p.__items || [])[+it.dataset.idx];
                if (!item) return;
                const s = seenSet(); s.add(item.key); saveSeen(s);
                close();
                updateBell();
                try { item.act(); } catch (err) { console.error(err); }
            }
        });
        document.addEventListener('click', (e) => { if (!p.hidden && !e.target.closest('#erpNotifPanel') && !e.target.closest('#thNotifBtn')) close(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !p.hidden) close(); });
    }

    function position() {
        const p = $('erpNotifPanel'), btn = $('thNotifBtn');
        if (!p || !btn) return;
        const r = btn.getBoundingClientRect();
        p.style.top = (r.bottom + 8) + 'px';
        p.style.right = Math.max(8, window.innerWidth - r.right - 8) + 'px';
    }
    function open() { mountPanel(); renderPanel(); position(); $('erpNotifPanel').hidden = false; $('thNotifBtn') && $('thNotifBtn').classList.add('on'); }
    function close() { const p = $('erpNotifPanel'); if (p) p.hidden = true; $('thNotifBtn') && $('thNotifBtn').classList.remove('on'); }
    function toggle(e) { if (e) e.stopPropagation(); const p = $('erpNotifPanel'); if (p && !p.hidden) close(); else open(); }
    window.addEventListener('resize', () => { if ($('erpNotifPanel') && !$('erpNotifPanel').hidden) position(); });

    AW.notifCenter = { open, close, toggle, refresh: updateBell, collect };

    // =====================================================================
    // 2. MAPA CEGO
    //   O conferente conta a carga no chão e digita a quantidade sem ver a
    //   da nota (é "cego"). Depois o recebimento compara com a NF, trata as
    //   diferenças, os dois assinam e o mapa é lançado.
    // =====================================================================
    let mapFilter = { q: '', st: '' };
    const MAP_PREF = 'aw_mapa_pref';
    const mapPref = (() => { try { return Object.assign({ extra: true, pend: false }, JSON.parse(localStorage.getItem(MAP_PREF) || '{}')); } catch (e) { return { extra: true, pend: false }; } })();
    const saveMapPref = () => { try { localStorage.setItem(MAP_PREF, JSON.stringify(mapPref)); } catch (e) { /* sem armazenamento */ } };
    const filled = (v) => v !== undefined && v !== null && String(v).trim() !== '';
    const numOf = (v) => parseFloat(String(v == null ? '' : v).replace(',', '.')) || 0;
    const isWeightUn = (un) => /^(KG|KGS|G|GR|TON|TN|T|L|LT|LTS|ML)$/i.test(String(un || '').trim());
    const fmtHM = (iso) => (iso ? String(iso).slice(11, 16) : '');
    const fmtDH = (iso) => (iso ? `${fmtDate(iso)} ${fmtHM(iso)}` : '---');

    // Situação de um item: pendente, contado (para o cego), igual, dentro da tolerância, falta ou sobra
    function rowState(r, blind) {
        if (!r.desc || !String(r.desc).trim()) return { state: 'empty', diff: 0 };
        if (!filled(r.qty)) return { state: 'pending', diff: 0 };
        if (blind || !filled(r.qty_nf)) return { state: 'counted', diff: 0 };
        const q = numOf(r.qty), nf = numOf(r.qty_nf);
        const diff = Math.round((q - nf) * 1000) / 1000;
        if (!diff) return { state: 'ok', diff: 0 };
        // Tolerância cadastrada (Mercado > Tolerâncias) só faz sentido para peso/volume
        if (isWeightUn(r.un) && AW.mercado && typeof AW.mercado.tolCheck === 'function') {
            try {
                const t = AW.mercado.tolCheck(r.desc, r.forn, q, nf);
                if (t && t.valido && !t.fora) return { state: 'tol', diff, tol: t };
            } catch (e) { /* sem regra de tolerância */ }
        }
        return { state: diff < 0 ? 'falta' : 'sobra', diff };
    }

    function rowStats(m, blindOpt) {
        const blind = blindOpt === undefined ? isBlind() : blindOpt;
        const rows = (m.rows || []).filter(r => r.desc && String(r.desc).trim());
        const out = { total: rows.length, counted: 0, falta: 0, sobra: 0, ok: 0, tol: 0, avaria: 0 };
        rows.forEach(r => {
            const s = rowState(r, blind).state;
            if (s !== 'pending') out.counted++;
            if (s === 'falta' || s === 'sobra' || s === 'ok' || s === 'tol') out[s]++;
            if (numOf(r.avaria) > 0) out.avaria++;
        });
        out.pct = rows.length ? Math.round(out.counted / rows.length * 100) : 0;
        out.div = out.falta + out.sobra;
        return out;
    }

    function openMap(id) {
        const m = (window.mapData || []).find(x => x.id === id);
        if (!m) return;
        window.navTo('mapas');
        const f = $('mapListDateFilter'); if (f) f.value = m.date;
        if (window.loadMap) window.loadMap(id);
    }
    AW.openMap = openMap;

    function currentMap() { return (window.mapData || []).find(x => x.id === window.currentMapId) || null; }
    const truckOf = (m) => (Array.isArray(window.patioData) ? window.patioData : []).find(t => t.id === m.id) || null;
    function dockOf(m) {
        try {
            const list = AW.store && typeof AW.store.all === 'function' ? AW.store.all('mkDocas') : [];
            const d = (list || []).find(x => x && x.patioId === m.id);
            return d ? d.id : '';
        } catch (e) { return ''; }
    }
    function prodOf(r) {
        const list = Array.isArray(window.productsData) ? window.productsData : [];
        if (r.CODPROD) { const p = list.find(x => String(x.CODPROD || x.codigo || '') === String(r.CODPROD)); if (p) return p; }
        if (r.cod) { const p = list.find(x => String(x.codigo || '') === String(r.cod)); if (p) return p; }
        const n = String(r.desc || '').toUpperCase().trim();
        return n ? list.find(x => String(x.nome || '').toUpperCase() === n) || null : null;
    }
    const isMobile = () => window.matchMedia && window.matchMedia('(max-width: 900px)').matches;
    const canCount = (m) => !!(window.isMapEditableForUser && window.isMapEditableForUser(m) && (window.isAdmin || window.isConferente));

    function enhanceMapLayout() {
        const sheet = $('mapSheet');
        if (!sheet || sheet.__aw) return;
        sheet.__aw = true;
        const layout = $('mcxLayout');

        // Lista: busca, situação e todas as datas
        const filters = document.querySelector('#view-mapas .mcx-side-filters');
        if (filters && !$('mcListSearch')) {
            const box = document.createElement('div');
            box.className = 'mc-list-tools';
            box.innerHTML = `<label class="mcx-alldates"><input type="checkbox" id="mcAllDates"> Todas as datas</label>
                <label class="mcx-lbl" for="mcListSearch">Pesquisa</label>
                <div class="sx-search mcx-search"><i class="fas fa-magnifying-glass"></i><input id="mcListSearch" placeholder="Placa, fornecedor, NF, nº único, produto" autocomplete="off"></div>
                <label class="mcx-lbl">Situação</label>
                <div class="mc-chips mcx-chips" id="mcListChips">
                    <button type="button" data-st="" class="active">Todos</button><button type="button" data-st="aberto">Em conferência</button><button type="button" data-st="lancado">Lançados</button><button type="button" data-st="div">Divergência</button>
                </div>`;
            filters.appendChild(box);
            let t = null;
            $('mcListSearch').addEventListener('input', (e) => { clearTimeout(t); const v = e.target.value; t = setTimeout(() => { mapFilter.q = v.toUpperCase().trim(); window.renderMapList(); }, 150); });
            $('mcListChips').addEventListener('click', (e) => {
                const b = e.target.closest('[data-st]'); if (!b) return;
                mapFilter.st = b.dataset.st;
                $('mcListChips').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
                window.renderMapList();
            });
            $('mcAllDates').addEventListener('change', () => window.renderMapList());
            const clear = $('mcxClear');
            if (clear) clear.addEventListener('click', (e) => {
                e.preventDefault();
                mapFilter = { q: '', st: '' };
                $('mcListSearch').value = '';
                $('mcAllDates').checked = false;
                $('mapListDateFilter').value = today();
                $('mcListChips').querySelectorAll('button').forEach(x => x.classList.toggle('active', !x.dataset.st));
                window.renderMapList();
            });
        }
        // Mostrar/esconder a lista (no celular alterna entre lista e mapa)
        const toggleList = () => {
            if (!layout) return;
            if (isMobile()) layout.classList.toggle('mcx-show-list');
            else layout.classList.toggle('nofilter');
        };
        ['mcxListHide', 'mcxListShow'].forEach(id => { const b = $(id); if (b) b.addEventListener('click', toggleList); });

        // Botões extras na barra
        const left = sheet.querySelector('.mcx-tbgroup');
        if (left && !$('btnMapAddRow')) {
            const mk = (id, cls, html, title, fn) => {
                const b = document.createElement('button');
                b.type = 'button'; b.className = cls; b.id = id; b.innerHTML = html; if (title) b.title = title;
                b.onclick = fn; left.appendChild(b); return b;
            };
            mk('btnMapAddRow', 'sx-tbtxt', '<i class="fas fa-plus"></i> Linha', 'Adicionar um item que veio sem estar na nota', addRow);
            mk('btnMapPrint', 'sx-tbtxt', '<i class="fas fa-clipboard-list"></i> Folha de contagem', 'Imprimir a folha em branco para contar no papel (sem a quantidade da nota)', () => printMap('folha'));
            mk('btnMapReceipt', 'sx-tb', '<i class="fas fa-print"></i>', 'Imprimir o comprovante do mapa', () => printMap('comprovante'));
            const sk = mk('btnMapSankhya', 'sx-tbtxt', '<i class="fas fa-cloud-arrow-up"></i> Enviar ao Sankhya', '', sendMapToSankhya);
            sk.style.display = 'none';
        }

        // Barra acima da grade: progresso e opções
        const bar = $('mcxGridBar');
        if (bar && !bar.__aw) {
            bar.__aw = true;
            bar.addEventListener('click', (e) => {
                const b = e.target.closest('[data-opt]');
                if (!b) return;
                mapPref[b.dataset.opt] = !mapPref[b.dataset.opt];
                saveMapPref();
                const m = currentMap();
                if (m) renderRowsPlus(m);
            });
        }
    }

    function stepsHtml(m, st, blind) {
        const sig = m.signatures || {};
        const cDone = st.total > 0 && st.counted === st.total;
        const divPend = m.divergence && (!m.divergence.status || m.divergence.status === 'PENDENTE');
        const steps = [];
        steps.push(['Contagem', cDone ? 'done' : 'active', `${st.counted} de ${st.total}`]);
        steps.push(['Conferência', !cDone ? 'todo' : (m.launched || sig.receb ? 'done' : 'active'), !cDone ? 'com a nota' : (m.launched || sig.receb ? 'comparada' : 'recebimento')]);
        let dv;
        if (!cDone && !m.launched) dv = ['todo', 'depois da contagem'];
        else if (divPend) dv = ['warn', 'pendente'];
        else if (m.launched) dv = ['done', m.divergence ? 'tratada' : 'nenhuma'];
        else if (blind) dv = ['active', 'recebimento'];
        else if (st.div) dv = ['warn', `${st.div} item(ns)`];
        else dv = ['done', st.tol ? `${st.tol} na tolerância` : 'nenhuma'];
        steps.push(['Divergências', dv[0], dv[1]]);
        const ns = (sig.conf ? 1 : 0) + (sig.receb ? 1 : 0);
        steps.push(['Assinatura', ns === 2 ? 'done' : (cDone || ns ? 'active' : 'todo'), `${ns} de 2`]);
        steps.push(['Lançado', m.launched ? 'done' : 'todo', m.launched ? (m.lancadoEm ? fmtDH(m.lancadoEm) : 'sim') : 'não']);
        const ico = { done: 'fa-check', warn: 'fa-exclamation', active: 'fa-circle', todo: 'fa-circle' };
        return steps.map(([t, s, d], i) => `<li class="mcx-step ${s}"><span class="mcx-step-n">${s === 'done' || s === 'warn' ? `<i class="fas ${ico[s]}"></i>` : i + 1}</span><span class="mcx-step-tx"><b>${esc(t)}</b><small>${esc(d)}</small></span></li>`).join('');
    }

    function conferenceTime(m, st) {
        const t = truckOf(m);
        const ini = m.inicioContagem || (t && t.entrada) || '';
        if (!ini) return { txt: '---', sub: 'ainda não começou' };
        if (m.launched && !m.lancadoEm && !m.fimContagem) return { txt: '---', sub: 'lançado sem registro de horário' };
        const end = m.lancadoEm || m.fimContagem || nowBR();
        const ms = new Date(end) - new Date(ini);
        const txt = isNaN(ms) || ms < 0 ? '---' : dur(ms);
        const sub = `início ${fmtHM(ini)}${m.lancadoEm ? ' · lançado ' + fmtHM(m.lancadoEm) : m.fimContagem ? ' · contagem até ' + fmtHM(m.fimContagem) : ' · em andamento'}`;
        return { txt, sub };
    }

    function renderMapInfo(m) {
        const info = $('mcInfo');
        if (!info || !m) return;
        const blind = isBlind();
        const st = rowStats(m, blind);
        const nfs = Array.from(new Set((m.rows || []).map(r => r.nf).filter(Boolean)));
        const forns = Array.from(new Set((m.rows || []).map(r => r.forn).filter(Boolean)));
        const truck = truckOf(m);
        const doca = dockOf(m);
        const conf = m.conferente || (m.signatures && m.signatures.conf && !String(m.signatures.conf).startsWith('data:') ? m.signatures.conf : '');
        const tm = conferenceTime(m, st);
        const title = $('mcxTitle'), sub = $('mcxSub');
        if (title) title.textContent = `Mapa cego${m.NUNICO ? ' nº ' + m.NUNICO : ''}`;
        if (sub) sub.textContent = `${m.setor || 'Sem setor'} · ${fmtDate(m.date)}${m.origem === 'NFE' ? ' · itens pelo XML da nota' : ' · mapa manual'}`;
        const steps = $('mcxSteps'); if (steps) steps.innerHTML = stepsHtml(m, st, blind);
        info.innerHTML = `
            <div class="mcx-cell wide"><span>Fornecedor</span><b title="${esc(forns.join(' / '))}">${esc(forns[0] || 'Diversos')}</b><small>${forns.length > 1 ? `+${forns.length - 1} fornecedor(es)` : (m.CODPARC ? 'Parceiro ' + esc(m.CODPARC) : '&nbsp;')}</small></div>
            <div class="mcx-cell"><span>Nota(s)</span><b>${esc(nfs.join(', ') || '---')}</b><small>${m.NUNOTA ? 'NUNOTA ' + esc(m.NUNOTA) : nfs.length > 1 ? nfs.length + ' notas' : '&nbsp;'}</small></div>
            <div class="mcx-cell"><span>Placa</span><b class="mono">${esc(m.placa || '---')}</b><small>${esc(m.motorista || (truck && truck.motorista) || ' ')}</small></div>
            <div class="mcx-cell"><span>Doca</span><b>${esc(doca || '---')}</b><small>${esc(truck && truck.transportadora ? truck.transportadora : ' ')}</small></div>
            <div class="mcx-cell"><span>Conferente</span><b>${esc(conf || '---')}</b><small>${m.signatures && m.signatures.conf ? 'assinou' : 'sem assinatura'}</small></div>
            <div class="mcx-cell"><span>Tempo de conferência</span><b>${esc(tm.txt)}</b><small>${esc(tm.sub)}</small></div>`;

        // Barra da grade
        const bar = $('mcxGridBar');
        if (bar) {
            const legend = blind ? '' : `<span class="mcx-leg ok"><i></i>${st.ok} igual</span>${st.tol ? `<span class="mcx-leg tol"><i></i>${st.tol} na tolerância</span>` : ''}<span class="mcx-leg falta"><i></i>${st.falta} falta</span><span class="mcx-leg sobra"><i></i>${st.sobra} sobra</span>`;
            bar.innerHTML = `
                <div class="mcx-prog"><b>${st.counted} de ${st.total}</b><span>itens contados</span><div class="sk-progress"><i style="width:${st.pct}%"></i></div></div>
                <div class="mcx-legend">${legend}${st.avaria ? `<span class="mcx-leg av"><i></i>${st.avaria} com avaria</span>` : ''}</div>
                <span class="sx-grow"></span>
                <button type="button" class="sx-tbtxt ${mapPref.pend ? 'on' : ''}" data-opt="pend" title="Mostrar só os itens que faltam contar"><i class="fas fa-list-check"></i> Só pendentes</button>
                <button type="button" class="sx-tbtxt ${mapPref.extra ? 'on' : ''}" data-opt="extra" title="Mostrar as colunas de lote, validade e avaria"><i class="fas fa-tags"></i> Lote e validade</button>`;
        }

        // Assinaturas: cada um vê o próprio botão
        const editable = window.isMapEditableForUser && window.isMapEditableForUser(m);
        const bc = $('mcxSigConfBtn'), br = $('mcxSigRecebBtn');
        if (bc) bc.style.display = editable && (window.isConferente || window.isAdmin) ? '' : 'none';
        if (br) br.style.display = editable && window.isRecebimento ? '' : 'none';

        const add = $('btnMapAddRow');
        if (add) add.style.display = editable ? '' : 'none';
        const sk = $('btnMapSankhya');
        if (sk) {
            const c = AW.sankhya && AW.sankhya.cfg.get();
            sk.style.display = c && c.ativo && m.launched && !m.NUNOTA && (window.isAdmin || window.isRecebimento) ? '' : 'none';
        }
    }

    function addRow() {
        const m = currentMap();
        if (!m || !(window.isMapEditableForUser && window.isMapEditableForUser(m))) return;
        m.rows.push({ id: m.id + '_n_' + Date.now(), desc: '', qty: '', qty_nf: '', nf: (m.rows[0] || {}).nf || '', forn: (m.rows[0] || {}).forn || '', owners: {} });
        if (typeof window.saveAll === 'function') window.saveAll();
        mapPref.pend = false;
        renderRowsPlus(m);
        const last = document.querySelector('#mapBody tr:last-child input[data-f="desc"]:not([readonly])') || document.querySelector('#mapBody tr:last-child input[data-f]:not([readonly])');
        if (last) last.focus();
    }

    async function sendMapToSankhya() {
        const m = currentMap();
        if (!m || !AW.sankhya || !AW.sankhya.enviarEntrada) return;
        const b = $('btnMapSankhya');
        b.disabled = true;
        try { const nu = await AW.sankhya.enviarEntrada(m); toast('Nota de entrada criada no Sankhya: NUNOTA ' + nu, 'ok'); window.loadMap(m.id); }
        catch (e) { AW.sankhya.log('Entrada enviada', false, e.message); toast('Sankhya: ' + e.message, 'danger'); }
        b.disabled = false;
    }

    // Impressão: "folha" = papel em branco para contar; "comprovante" = mapa como está
    function printMap(kind) {
        const m = currentMap();
        if (!m) return;
        const blind = isBlind();
        const folha = kind === 'folha';
        const rows = (m.rows || []).filter(r => r.desc && String(r.desc).trim());
        const st = rowStats(m, blind);
        const truck = truckOf(m);
        const doca = dockOf(m);
        const nfs = Array.from(new Set(rows.map(r => r.nf).filter(Boolean)));
        const forns = Array.from(new Set(rows.map(r => r.forn).filter(Boolean)));
        const sigImg = (s) => !s ? '' : (String(s).startsWith('data:image/') ? `<img src="${esc(s)}" alt="">` : `<span class="sname">${esc(s)}</span>`);
        const showNf = !folha && !blind;
        const lbl = { ok: 'Igual', tol: 'Na tolerância', falta: 'Falta', sobra: 'Sobra', counted: 'Contado', pending: 'Não contado' };
        const body = rows.map((r, i) => {
            const s = rowState(r, blind);
            const p = prodOf(r);
            const fator = Number(r.fator || (p && p.fator)) || 0;
            const un = esc(r.un || (p && p.un) || '') + (fator > 1 ? `<small> x${esc(fator)}</small>` : '');
            if (folha) return `<tr><td class="c">${i + 1}</td><td>${esc(r.CODPROD || r.cod || '')}</td><td>${esc(r.desc)}</td><td class="c">${un}</td><td class="box"></td><td class="box"></td><td class="box"></td><td class="box"></td><td class="box wide"></td></tr>`;
            return `<tr><td class="c">${i + 1}</td><td>${esc(r.CODPROD || r.cod || '')}</td><td>${esc(r.desc)}${nfs.length > 1 ? `<small> NF ${esc(r.nf || '')}</small>` : ''}</td><td class="c">${un}</td>
                ${showNf ? `<td class="n">${esc(r.qty_nf)}</td>` : ''}<td class="n b">${esc(r.qty || '')}</td>
                ${showNf ? `<td class="n ${s.state}">${s.diff ? (s.diff > 0 ? '+' : '') + nf2(s.diff, null) : ''}</td><td class="${s.state}">${lbl[s.state] || ''}</td>` : ''}
                <td>${esc(r.lote || '')}</td><td>${r.validade ? fmtDate(r.validade) : ''}</td><td class="n">${esc(r.avaria || '')}</td></tr>`;
        }).join('');
        const head = folha
            ? '<th>#</th><th>Código</th><th>Descrição</th><th>Un.</th><th>Qtd. contada</th><th>Lote</th><th>Validade</th><th>Avaria</th><th>Observação</th>'
            : `<th>#</th><th>Código</th><th>Descrição</th><th>Un.</th>${showNf ? '<th>Qtd. NF</th>' : ''}<th>Qtd. contada</th>${showNf ? '<th>Diferença</th><th>Situação</th>' : ''}<th>Lote</th><th>Validade</th><th>Avaria</th>`;
        const extraRows = folha ? Array.from({ length: Math.max(0, 3) }, (_, i) => `<tr><td class="c">${rows.length + i + 1}</td><td></td><td></td><td></td><td class="box"></td><td class="box"></td><td class="box"></td><td class="box"></td><td class="box wide"></td></tr>`).join('') : '';
        const sig = m.signatures || {};
        const resumo = folha ? '' : `<div class="resumo"><span><b>${st.counted}</b> de <b>${st.total}</b> itens contados</span>${showNf ? `<span><b>${st.ok}</b> iguais</span>${st.tol ? `<span><b>${st.tol}</b> na tolerância</span>` : ''}<span class="falta"><b>${st.falta}</b> com falta</span><span class="sobra"><b>${st.sobra}</b> com sobra</span>` : ''}${st.avaria ? `<span><b>${st.avaria}</b> com avaria</span>` : ''}<span>Situação: <b>${m.launched ? 'Lançado em ' + esc(fmtDH(m.lancadoEm || '')) + (m.lancadoPor ? ' por ' + esc(m.lancadoPor) : '') : 'Em conferência'}</b></span>${showNf && m.divergence ? `<span class="falta">Divergência: <b>${esc(m.divergence.status || 'PENDENTE')}</b></span>` : ''}</div>`;
        // Marca da empresa (erp-marca.js): logo, nome e rodapé. A Wilson mantém o logo dela.
        const MK = (window.AW && window.AW.marca) || null;
        const mkAtual = MK && typeof MK.atual === 'function' ? MK.atual() : {};
        const logoImp = MK ? ((MK.ehWilson() && !mkAtual.logoProprio) ? location.origin + '/Imgs/wilson/logo-wilson.png' : MK.logoUrl('escuro')) : '';
        const empresaImp = MK ? MK.nome() : '';
        const rodapeImp = MK ? MK.rodapeImpressao() : '';
        const w = window.open('', '_blank', 'width=1000,height=760');
        if (!w) { toast('O navegador bloqueou a janela de impressão.', 'warn'); return; }
        w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${folha ? 'Folha de contagem' : 'Comprovante do mapa cego'} ${esc(m.NUNICO || '')}</title>
        <style>
            *{box-sizing:border-box} body{font-family:Inter,Arial,sans-serif;color:#111;margin:18px;font-size:11.5px}
            header{display:flex;align-items:center;gap:14px;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:10px}
            header img{height:40px} h1{font-size:17px;margin:0} header small{color:#555} header .num{margin-left:auto;text-align:right;font-size:11px;color:#555} header .num b{display:block;font-size:20px;color:#111}
            .meta{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid #999;margin-bottom:10px}
            .meta div{padding:5px 8px;border-right:1px solid #ccc;border-bottom:1px solid #ccc;min-height:34px} .meta div span{display:block;font-size:9px;color:#666;text-transform:uppercase;letter-spacing:.04em}
            .aviso{border:1px dashed #999;padding:6px 8px;margin-bottom:10px;font-size:11px;color:#333}
            table{width:100%;border-collapse:collapse} th,td{border:1px solid #888;padding:5px 6px;text-align:left;vertical-align:middle}
            th{background:#eee;font-size:9.5px;text-transform:uppercase;letter-spacing:.03em} td.n{text-align:right;font-variant-numeric:tabular-nums} td.c{text-align:center} td.b{font-weight:700}
            td.box{height:26px;min-width:70px} td.box.wide{min-width:140px} td small{color:#666}
            td.falta,.resumo .falta{color:#b42318;font-weight:700} td.sobra,.resumo .sobra{color:#1d4ed8;font-weight:700} td.tol{color:#a16207}
            .resumo{display:flex;flex-wrap:wrap;gap:6px 18px;margin:10px 0;padding:6px 8px;border:1px solid #999;background:#f6f6f6}
            .horas{display:flex;gap:30px;margin-top:14px;font-size:11px} .horas span{border-bottom:1px solid #111;min-width:120px;display:inline-block}
            .sigs{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:34px}
            .sigs div{border-top:1px solid #111;padding-top:4px;text-align:center;min-height:46px;font-size:11px} .sigs img{max-height:44px;display:block;margin:0 auto -4px} .sname{display:block;font-weight:700;margin-top:-20px;margin-bottom:4px}
            footer{margin-top:16px;font-size:9.5px;color:#777;text-align:right}
            @media print{body{margin:8mm} @page{size:A4 ${folha ? 'landscape' : 'portrait'};margin:8mm}}
        </style></head><body>
        <header>${logoImp ? `<img src="${esc(logoImp)}" onerror="this.remove()" alt="">` : ''}<div>${empresaImp ? `<small style="display:block;font-weight:700;color:#111">${esc(empresaImp)}</small>` : ''}<h1>${folha ? 'Folha de contagem · mapa cego' : 'Comprovante de conferência'}</h1><small>${folha ? 'Conte a carga e anote. A quantidade da nota não aparece nesta folha.' : 'Conferência de recebimento'}</small></div><div class="num">Nº único<b>${esc(m.NUNICO || '---')}</b></div></header>
        <div class="meta">
            <div><span>Data</span>${fmtDate(m.date)}</div><div><span>Placa</span>${esc(m.placa || '')}</div><div><span>Doca</span>${esc(doca || '')}</div><div><span>Setor</span>${esc(m.setor || '')}</div>
            <div><span>Fornecedor</span>${esc(forns.join(' / '))}</div><div><span>Nota(s)</span>${esc(nfs.join(', '))}</div><div><span>Motorista</span>${esc(m.motorista || (truck && truck.motorista) || '')}</div><div><span>Conferente</span>${esc(m.conferente || '')}</div>
        </div>
        ${folha ? '<div class="aviso">Anote a quantidade contada na unidade indicada. Em "Avaria" informe a quantidade danificada. Itens que vieram e não estão na lista: use as linhas em branco.</div>' : resumo}
        <table><thead><tr>${head}</tr></thead><tbody>${body}${extraRows}</tbody></table>
        ${folha ? '<div class="horas">Início da contagem: <span></span> Fim: <span></span></div>' : ''}
        <div class="sigs"><div>${folha ? '' : sigImg(sig.conf)}Conferente</div><div>${folha ? '' : sigImg(sig.receb)}Recebimento</div></div>
        <footer>${rodapeImp ? esc(rodapeImp) + ' · ' : ''}Impresso em ${esc(new Date().toLocaleString('pt-BR'))}${window.loggedUser && window.loggedUser.username ? ' por ' + esc(window.loggedUser.username) : ''}</footer>
        <script>window.onload=function(){setTimeout(function(){window.print()},300)}<\/script>
        </body></html>`);
        w.document.close();
    }

    // Grade do mapa: grande e rápida de digitar; o cego não vê a quantidade da nota
    function gridCtx(m) {
        const blind = isBlind();
        const rows = m.rows || [];
        const nfs = new Set(rows.map(r => r.nf).filter(Boolean));
        const forns = new Set(rows.map(r => r.forn).filter(Boolean));
        const editable = window.isMapEditableForUser(m);
        return {
            m, blind, editable,
            hasCod: rows.some(r => r.CODPROD || r.cod),
            showNfCol: nfs.size > 1 || (editable && !m.origem && (window.isRecebimento || window.isAdmin)) || rows.some(r => r.desc && !r.nf),
            showFornCol: forns.size > 1 || (editable && !m.origem && (window.isRecebimento || window.isAdmin)),
            extra: !!mapPref.extra || rows.some(r => filled(r.lote) || filled(r.validade) || filled(r.avaria))
        };
    }
    function roFor(ctx, r, f, role) {
        let v = !ctx.editable;
        if (ctx.editable && !window.isAdmin) {
            if (role === 'conf' && !window.isConferente) v = true;
            if (role === 'receb' && !window.isRecebimento) v = true;
        }
        // Itens do XML: descrição, NF, fornecedor e quantidade da nota vêm da nota fiscal
        if (r.chave && (f === 'desc' || f === 'qty_nf' || f === 'nf' || f === 'forn') && r.desc && !window.isAdmin) v = true;
        return v;
    }
    function stHtml(s) {
        return {
            empty: '', pending: '<span class="mcx-st pend" title="Falta contar"><i class="far fa-circle"></i><em>Contar</em></span>',
            counted: '<span class="mcx-st cnt" title="Contado"><i class="fas fa-check"></i><em>Contado</em></span>',
            ok: '<span class="mcx-st ok" title="Igual à nota"><i class="fas fa-circle-check"></i><em>Igual</em></span>',
            tol: `<span class="mcx-st tol" title="Diferença dentro da tolerância (${esc(s.tol ? '±' + nf2(s.tol.perc, 2) + '%' : '')})"><i class="fas fa-circle-half-stroke"></i><em>Tolerância</em></span>`,
            falta: '<span class="mcx-st falta" title="Contou menos que a nota"><i class="fas fa-arrow-down"></i><em>Falta</em></span>',
            sobra: '<span class="mcx-st sobra" title="Contou mais que a nota"><i class="fas fa-arrow-up"></i><em>Sobra</em></span>'
        }[s.state] || '';
    }
    function rowHtml(ctx, r, idx) {
        const s = rowState(r, ctx.blind);
        const p = prodOf(r);
        const fator = Number(r.fator || (p && p.fator)) || 0;
        const un = r.un || (p && p.un) || '';
        const cell = (f, role, cls, label, opts) => {
            const o = opts || {};
            const val = r[f] !== undefined && r[f] !== null ? r[f] : '';
            const ro = roFor(ctx, r, f, role);
            const type = o.type || 'text';
            const im = o.num ? ' inputmode="decimal" autocomplete="off"' : ' autocomplete="off"';
            return `<td class="${cls || ''}" data-l="${esc(label)}"><input type="${type}" class="cell" data-f="${f}" value="${esc(val)}" ${ro ? 'readonly tabindex="-1"' : ''}${im}${o.ph && !ro ? ` placeholder="${esc(o.ph)}"` : ''} aria-label="${esc(label)}"></td>`;
        };
        const dif = s.diff ? `${s.diff > 0 ? '+' : ''}${nf2(s.diff, null)}` : (s.state === 'ok' ? '0' : '');
        return `<tr class="mcx-row st-${s.state}" data-row="${esc(r.id)}">
            <td class="mcx-c-n" data-l="#">${r.desc ? idx + 1 : ''}</td>
            ${ctx.hasCod ? `<td class="mcx-c-cod mono" data-l="Código" title="${r.cod && r.CODPROD && String(r.cod) !== String(r.CODPROD) ? 'Código no fornecedor: ' + esc(r.cod) : ''}">${esc(r.CODPROD || r.cod || '')}</td>` : ''}
            ${cell('desc', 'receb', 'mcx-c-desc', 'Descrição')}
            <td class="mcx-c-un" data-l="Unidade" title="${fator > 1 ? 'Fator de conversão: 1 ' + esc(un) + ' = ' + esc(fator) + ' ' + esc((p && p.unEstoque) || 'unidades') : ''}"><b>${esc(un || '---')}</b>${fator > 1 ? `<small>x${esc(fator)}</small>` : ''}</td>
            ${ctx.blind ? '' : cell('qty_nf', 'receb', 'num mcx-c-nf', 'Qtd. NF', { num: true })}
            ${cell('qty', 'conf', 'num mcx-c-qty', 'Qtd. contada', { num: true, ph: 'contar' })}
            ${ctx.blind ? '' : `<td class="num mcx-c-dif" data-l="Diferença">${dif}</td>`}
            ${ctx.extra ? cell('lote', 'conf', 'mcx-c-lote', 'Lote', {}) + cell('validade', 'conf', 'mcx-c-val', 'Validade', { type: 'date' }) + cell('avaria', 'conf', 'num mcx-c-av', 'Avaria', { num: true, ph: '0' }) : ''}
            ${ctx.showNfCol ? cell('nf', 'receb', 'mcx-c-nfn', 'Nota fiscal') : ''}
            ${ctx.showFornCol ? cell('forn', 'receb', 'mcx-c-forn', 'Fornecedor') : ''}
            <td class="mcx-c-st" data-l="Situação">${stHtml(s)}</td>
        </tr>`;
    }

    function renderRowsPlus(m) {
        const tb = $('mapBody');
        if (!tb || !m) return;
        const table = tb.closest('table');
        const ctx = gridCtx(m);
        table.classList.toggle('mcx-blind', ctx.blind);
        table.querySelector('thead').innerHTML = `<tr><th class="mcx-c-n">#</th>${ctx.hasCod ? '<th class="mcx-c-cod">Código</th>' : ''}<th class="mcx-c-desc">Descrição dos materiais</th><th class="mcx-c-un">Un.</th>${ctx.blind ? '' : '<th class="num mcx-c-nf">Qtd. NF</th>'}<th class="num mcx-c-qty">Qtd. contada</th>${ctx.blind ? '' : '<th class="num mcx-c-dif">Diferença</th>'}${ctx.extra ? '<th class="mcx-c-lote">Lote</th><th class="mcx-c-val">Validade</th><th class="num mcx-c-av">Avaria</th>' : ''}${ctx.showNfCol ? '<th class="mcx-c-nfn">Nota fiscal</th>' : ''}${ctx.showFornCol ? '<th class="mcx-c-forn">Fornecedor</th>' : ''}<th class="mcx-c-st">Situação</th></tr>`;
        const rows = m.rows || [];
        tb.innerHTML = rows.map((r, idx) => rowHtml(ctx, r, idx)).join('') ||
            `<tr class="empty"><td colspan="12">Este mapa ainda não tem itens.${ctx.editable ? ' Use "+ Linha" para incluir.' : ''}</td></tr>`;
        applyPendFilter(m);
        renderMapInfo(m);
    }

    function applyPendFilter(m) {
        const tb = $('mapBody');
        if (!tb) return;
        const pend = !!mapPref.pend;
        let shown = 0;
        tb.querySelectorAll('tr[data-row]').forEach(tr => {
            const r = (m.rows || []).find(x => x.id === tr.dataset.row);
            const hide = pend && r && r.desc && filled(r.qty) && !tr.contains(document.activeElement);
            tr.hidden = !!hide;
            if (!hide) shown++;
        });
        let note = tb.querySelector('tr.mcx-allcounted');
        if (pend && !shown) {
            if (!note) { note = document.createElement('tr'); note.className = 'empty mcx-allcounted'; note.innerHTML = '<td colspan="12"><i class="fas fa-circle-check"></i> Todos os itens já foram contados.</td>'; tb.appendChild(note); }
        } else if (note) note.remove();
    }

    // Atualiza só a linha mexida (não redesenha a grade, para não perder o foco do Tab)
    function refreshRow(tr, m) {
        const r = (m.rows || []).find(x => x.id === tr.dataset.row);
        if (!r) return;
        const s = rowState(r, isBlind());
        tr.className = 'mcx-row st-' + s.state;
        const dif = tr.querySelector('.mcx-c-dif');
        if (dif) dif.textContent = s.diff ? `${s.diff > 0 ? '+' : ''}${nf2(s.diff, null)}` : (s.state === 'ok' ? '0' : '');
        const stc = tr.querySelector('.mcx-c-st');
        if (stc) stc.innerHTML = stHtml(s);
        const n = tr.querySelector('.mcx-c-n');
        if (n && r.desc && !n.textContent) n.textContent = (m.rows.indexOf(r) + 1);
    }

    let listTimer = null;
    function bindMapBody() {
        const tb = $('mapBody');
        if (!tb || tb.__aw) return;
        tb.__aw = true;
        tb.addEventListener('change', (e) => {
            const inp = e.target.closest('input[data-f]');
            const tr = e.target.closest('tr[data-row]');
            if (!inp || !tr || inp.readOnly) return;
            const f = inp.dataset.f;
            let v = inp.value;
            if (f === 'qty' || f === 'qty_nf' || f === 'avaria') {
                v = v.replace(/\s+/g, '').replace(',', '.');
                if (v !== '' && (isNaN(parseFloat(v)) || parseFloat(v) < 0)) {
                    toast('Digite só números (use vírgula para decimais).', 'warn');
                    const m0 = currentMap(); const r0 = m0 && m0.rows.find(x => x.id === tr.dataset.row);
                    inp.value = r0 && r0[f] != null ? r0[f] : '';
                    return;
                }
                if (v !== '') v = String(parseFloat(v));
                inp.value = v;
            }
            if (f === 'desc' || f === 'lote' || f === 'forn') v = v.toUpperCase();
            if (f === 'desc' || f === 'lote' || f === 'forn') inp.value = v;
            window.updateRow(tr.dataset.row, f, v);
            const m = currentMap();
            if (!m) return;
            refreshRow(tr, m);
            renderMapInfo(m);
            clearTimeout(listTimer);
            listTimer = setTimeout(() => window.renderMapList(), 400);
        });
        // Enter e setas descem/sobem na mesma coluna (como numa planilha)
        tb.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            const inp = e.target.closest('input[data-f]');
            if (!inp || (inp.type === 'date' && e.key !== 'Enter')) return;
            e.preventDefault();
            inp.dispatchEvent(new Event('change', { bubbles: true }));
            const f = inp.dataset.f;
            const up = e.key === 'ArrowUp';
            let tr = inp.closest('tr');
            while ((tr = up ? tr.previousElementSibling : tr.nextElementSibling)) {
                if (tr.hidden) continue;
                const next = tr.querySelector(`input[data-f="${f}"]:not([readonly])`);
                if (next) { next.focus(); next.select && next.select(); tr.scrollIntoView({ block: 'nearest' }); return; }
            }
            if (!up) { inp.blur(); const m = currentMap(); if (m) { applyPendFilter(m); const st = rowStats(m); if (st.total && st.counted === st.total) toast('Todos os itens foram contados.', 'ok'); } }
        });
        tb.addEventListener('focusin', (e) => {
            const inp = e.target.closest('input[data-f]');
            if (inp && !inp.readOnly && inp.type !== 'date') setTimeout(() => { try { inp.select(); } catch (err) { /* sem seleção */ } }, 0);
        });
        tb.addEventListener('focusout', () => { const m = currentMap(); if (m && mapPref.pend) setTimeout(() => applyPendFilter(m), 0); });
        tb.addEventListener('click', (e) => {
            const inp = e.target.closest('input[data-f="desc"]');
            if (inp && inp.readOnly && inp.value && window.showProductCodePopup) window.showProductCodePopup(inp.value);
        });
    }

    function mapMatches(m, blind) {
        if (mapFilter.st === 'aberto' && m.launched) return false;
        if (mapFilter.st === 'lancado' && !m.launched) return false;
        if (mapFilter.st === 'div' && !(m.divergence || (!blind && rowStats(m, blind).div > 0))) return false;
        if (mapFilter.q) {
            const hay = [m.placa, m.setor, m.NUNICO, m.NUNOTA, m.motorista, m.conferente, dockOf(m)].concat((m.rows || []).map(r => `${r.forn} ${r.nf} ${r.desc} ${r.CODPROD || ''} ${r.cod || ''}`)).join(' ').toUpperCase();
            if (!hay.includes(mapFilter.q)) return false;
        }
        return true;
    }

    function renderMapListPlus() {
        const l = $('mapList');
        if (!l) return;
        const fd = ($('mapListDateFilter') || {}).value || today();
        const all = $('mcAllDates') && $('mcAllDates').checked;
        const blind = isBlind();
        const base = (window.mapData || []).filter(m => (all || mapFilter.q ? true : m.date === fd) && window.hasSectorAccess(m.setor));
        const maps = base.filter(m => mapMatches(m, blind))
            .slice().sort((a, b) => (a.launched === b.launched ? 0 : a.launched ? 1 : -1) || String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id))).slice(0, 300);
        const foot = $('mcxListFoot');
        if (foot) {
            const abertos = base.filter(m => !m.launched).length;
            foot.innerHTML = `<b>${maps.length}</b> mapa(s)${maps.length !== base.length ? ` de ${base.length}` : ''} · <b>${abertos}</b> em conferência`;
        }
        if (!maps.length) {
            l.innerHTML = `<div class="sk-empty sm"><i class="fas fa-clipboard"></i><p>${mapFilter.q || mapFilter.st ? 'Nenhum mapa com esse filtro.' : 'Nenhum mapa para esta data.'}</p>${!all && !mapFilter.q ? '<small>Marque "Todas as datas" para ver os anteriores.</small>' : ''}</div>`;
            return;
        }
        l.innerHTML = maps.map(m => {
            const st = rowStats(m, blind);
            const nfs = Array.from(new Set((m.rows || []).map(r => r.nf).filter(Boolean)));
            const divPend = m.divergence && (!m.divergence.status || m.divergence.status === 'PENDENTE');
            const div = !blind && st.div;
            const tone = divPend && !blind ? 'danger' : div ? 'warn' : m.launched ? 'ok' : 'muted';
            const doca = dockOf(m);
            const sit = m.launched ? '<span class="sk-chip ok">Lançado</span>' : st.counted === st.total && st.total ? '<span class="sk-chip info">Contado</span>' : st.counted ? '<span class="sk-chip warn">Contando</span>' : '<span class="sk-chip muted">A contar</span>';
            return `<div class="mc-card mcx-card ${window.currentMapId === m.id ? 'selected' : ''} tone-${tone}" data-id="${esc(m.id)}" tabindex="0" role="button">
                <div class="mc-card-top"><b>${esc((m.rows || [])[0] && m.rows[0].forn || 'Diversos')}</b><span class="mono">${esc(m.NUNICO || '')}</span></div>
                <small><span class="mono">${esc(m.placa || '---')}</span> · ${esc(m.setor || '')}${doca ? ' · ' + esc(doca) : ''}${all || mapFilter.q ? ' · ' + fmtDate(m.date) : ''}${nfs.length ? ' · NF ' + esc(nfs.slice(0, 3).join(', ')) + (nfs.length > 3 ? '…' : '') : ''}</small>
                <div class="mc-card-prog"><div class="sk-progress"><i style="width:${st.pct}%"></i></div><span>${st.counted}/${st.total}</span></div>
                <div class="mc-card-tags">
                    ${sit}
                    ${m.origem === 'NFE' ? '<span class="sk-chip info">XML</span>' : ''}
                    ${!blind && divPend ? '<span class="sk-chip danger">Divergência</span>' : (div ? `<span class="sk-chip warn">${st.falta ? st.falta + ' falta' : ''}${st.falta && st.sobra ? ' / ' : ''}${st.sobra ? st.sobra + ' sobra' : ''}</span>` : '')}
                    ${m.changeCount ? `<span class="sk-chip info" title="Alterado depois de lançado">Alterado ${m.changeCount}x</span>` : ''}
                    ${m.manualSignature ? '<span class="sk-chip muted">Ass. manual</span>' : ''}
                    ${m.NUNOTA ? '<span class="sk-chip ok" title="Já está no Sankhya">Sankhya</span>' : ''}
                </div>
            </div>`;
        }).join('');
    }

    function bindMapList() {
        const l = $('mapList');
        if (!l || l.__aw) return;
        l.__aw = true;
        const open = (c) => { const lay = $('mcxLayout'); if (lay) lay.classList.remove('mcx-show-list'); window.loadMap(c.dataset.id); };
        l.addEventListener('click', (e) => { const c = e.target.closest('.mc-card'); if (c) open(c); });
        l.addEventListener('keydown', (e) => { if (e.key !== 'Enter' && e.key !== ' ') return; const c = e.target.closest('.mc-card'); if (c) { e.preventDefault(); open(c); } });
        l.addEventListener('contextmenu', (e) => { const c = e.target.closest('.mc-card'); if (c) { e.preventDefault(); window.openMapContextMenu(e.pageX, e.pageY, c.dataset.id); } });
    }

    // Ao abrir o mapa, o conferente já cai no primeiro item a contar (só com teclado físico)
    function focusFirstPending(m) {
        if (!canCount(m) || !(window.matchMedia && window.matchMedia('(pointer: fine)').matches)) return;
        setTimeout(() => {
            const r = (m.rows || []).find(x => x.desc && !filled(x.qty));
            const inp = r && document.querySelector(`#mapBody tr[data-row="${CSS.escape(r.id)}"] input[data-f="qty"]:not([readonly])`);
            if (inp) inp.focus({ preventScroll: false });
        }, 60);
    }

    // =====================================================================
    // 3. RELATÓRIOS
    // =====================================================================
    const REP_TYPES = [
        { t: 'patio', n: 'Fila de caminhões', i: 'fa-truck' },
        { t: 'mapas', n: 'Mapas cegos', i: 'fa-clipboard-check' },
        { t: 'divergencias', n: 'Divergências', i: 'fa-triangle-exclamation' },
        { t: 'materia-prima', n: 'Pesagem', i: 'fa-weight-hanging' },
        { t: 'carregamento', n: 'Carregamento', i: 'fa-dolly' },
        { t: 'nfe', n: 'Notas fiscais', i: 'fa-file-invoice' },
        { t: 'pedidos', n: 'Pedidos de compra', i: 'fa-cart-flatbed' }
    ];

    function mountReports() {
        const v = $('view-relatorios');
        if (!v || v.__aw) return;
        v.__aw = true;
        v.classList.add('sk-view');
        v.innerHTML = `
        <div class="sx-screen">
            <div class="sx-layout rp-sx">
                <aside class="sx-filter">
                    <div class="sx-filter-top">
                        <button class="sx-fbtn" id="repFToggle"><i class="fas fa-filter"></i> Filtro</button>
                        <button class="sx-fbtn apply" id="repRun">Aplicar</button>
                    </div>
                    <div class="sx-filter-head"><b>Relatório</b></div>
                    <div class="rp-side" id="repTabs">
                        ${REP_TYPES.map((r, i) => `<button class="rep-tab rp-type ${i === 0 ? 'active' : ''}" data-type="${r.t}"><i class="fas ${r.i}"></i><span>${r.n}</span></button>`).join('')}
                    </div>
                    <div class="sx-filter-head"><b>Filtros rápidos</b><a href="#" id="repFClear">Limpar</a></div>
                    <div class="sx-fbody">
                        <input type="hidden" id="repType" value="patio">
                        <label>Período</label>
                        <div class="rp-presets" id="repPresets">
                            <button data-p="hoje">Hoje</button><button data-p="7">7 dias</button><button data-p="30">30 dias</button><button data-p="mes" class="active">Mês</button><button data-p="tudo">Tudo</button>
                        </div>
                        <div class="sx-range"><input type="date" id="repDateStart" class="sx-in"><span>a</span><input type="date" id="repDateEnd" class="sx-in"></div>
                        <label>Pesquisa (placa, fornecedor, NF, produto)</label>
                        <input id="repSearchTerm" class="sx-in">
                    </div>
                </aside>
                <section class="sx-main">
                    <div class="sx-toolbar">
                        <button class="sx-tb" id="repFShowBtn" title="Mostrar/esconder filtros"><i class="fas fa-table-list"></i></button>
                        <button class="sx-tb" id="repCsv" title="Exportar CSV"><i class="fas fa-file-export"></i></button>
                        <button class="sx-tb" id="repPdf" title="Exportar PDF"><i class="fas fa-file-pdf"></i></button>
                        <button class="sx-tb" id="repRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                        <button class="sx-tbtxt" id="repChartToggle">Gráfico / Tabela</button>
                        <span class="sx-count" id="repTotalCount">0</span>
                        <span class="sx-grow"></span>
                        <b class="rp-title" id="repTitleTxt"></b>
                    </div>
                    <div class="rp-kpis" id="repKpis"></div>
                    <div class="rp-chart-card" id="repChartCard">
                        <div class="rp-chart-head" id="repChartTitle">Por dia</div>
                        <div class="rp-chart"><canvas id="repChart"></canvas></div>
                        <div class="rp-chart-table" id="repChartTable" hidden></div>
                    </div>
                    <div class="rp-result sx-gridwrap"><div id="repResultArea"></div></div>
                    <div id="repFooter" class="sx-foot" style="display:none;"><span>Clique numa linha para ver os detalhes. Clique no título da coluna para ordenar.</span></div>
                </section>
            </div>
        </div>`;

        const toggleF = () => v.querySelector('.sx-layout').classList.toggle('nofilter');
        $('repFToggle').onclick = toggleF;
        $('repFShowBtn').onclick = toggleF;
        $('repRefresh').onclick = () => window.generateAdvancedReport();
        $('repFClear').onclick = (e) => { e.preventDefault(); $('repSearchTerm').value = ''; applyPreset('mes'); $('repPresets').querySelectorAll('button').forEach(x => x.classList.toggle('active', x.dataset.p === 'mes')); window.generateAdvancedReport(); };
        v.querySelectorAll('.rp-type').forEach(b => b.onclick = () => window.switchRepTab(b.dataset.type));
        $('repPresets').addEventListener('click', (e) => {
            const b = e.target.closest('[data-p]'); if (!b) return;
            applyPreset(b.dataset.p);
            $('repPresets').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
            window.generateAdvancedReport();
        });
        ['repDateStart', 'repDateEnd'].forEach(id => $(id).addEventListener('change', () => { $('repPresets').querySelectorAll('button').forEach(x => x.classList.remove('active')); window.generateAdvancedReport(); }));
        let t = null;
        $('repSearchTerm').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => window.generateAdvancedReport(), 250); });
        $('repRun').onclick = () => window.generateAdvancedReport();
        $('repCsv').onclick = exportReportCsv;
        $('repPdf').onclick = () => window.exportReportToPDF && window.exportReportToPDF();
        $('repChartToggle').onclick = () => { const tb = $('repChartTable'); tb.hidden = !tb.hidden; v.querySelector('.rp-chart').hidden = !tb.hidden; };
        applyPreset('mes');
    }

    function applyPreset(p) {
        const d = today();
        const shift = (n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() - n); return x.toISOString().slice(0, 10); };
        let s = '', e = '';
        if (p === 'hoje') { s = d; e = d; }
        else if (p === '7') { s = shift(6); e = d; }
        else if (p === '30') { s = shift(29); e = d; }
        else if (p === 'mes') { s = d.slice(0, 8) + '01'; e = d; }
        $('repDateStart').value = s;
        $('repDateEnd').value = e;
    }

    const inRange = (d) => {
        const s = $('repDateStart').value, e = $('repDateEnd').value;
        if (!d) return !s && !e;
        const ds = String(d).slice(0, 10);
        return (!s || ds >= s) && (!e || ds <= e);
    };

    function renderExtraReport(t) {
        const term = ($('repSearchTerm').value || '').toUpperCase();
        const area = $('repResultArea');
        window.currentReportType = t;
        if (window.selectedReportItems && window.selectedReportItems.clear) window.selectedReportItems.clear();
        let html = '';
        if (t === 'nfe') {
            const rows = (window.nfeData || []).filter(n => inRange(n.emissao || n.importadoEm) && (!term || JSON.stringify(n).toUpperCase().includes(term)));
            window.filteredReportData = rows;
            html = `<table class="modern-table"><thead><tr><th>Emissão</th><th>Nº / Série</th><th>Fornecedor</th><th>Placa</th><th class="num">Itens</th><th class="num">Peso (kg)</th><th class="num">Valor</th><th>Status</th></tr></thead><tbody>${rows.map(n => `<tr class="interactive-row" data-nfe="${esc(n.id)}"><td>${fmtDate(n.emissao)}</td><td><b>${esc(n.numero)}</b> / ${esc(n.serie)}</td><td>${esc((n.emitente && (n.emitente.fantasia || n.emitente.nome)) || '')}</td><td><span class="badge-code">${esc(n.placa || '---')}</span></td><td class="num">${(n.itens || []).length}</td><td class="num">${nf2((n.transporte && (n.transporte.pesoLiquido || n.transporte.pesoBruto)) || 0)}</td><td class="num">${(n.totais && n.totais.nota || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</td><td>${esc(n.status)}</td></tr>`).join('')}</tbody></table>`;
        } else {
            const rows = (window.pedidosData || []).filter(p => inRange(p.emissao) && (!term || JSON.stringify(p).toUpperCase().includes(term)));
            window.filteredReportData = rows;
            html = `<table class="modern-table"><thead><tr><th>Nº único</th><th>Pedido</th><th>Fornecedor</th><th>Emissão</th><th>Previsão</th><th class="num">Itens</th><th class="num">% recebido</th><th>Status</th></tr></thead><tbody>${rows.map(p => {
                const q = (p.itens || []).reduce((a, i) => a + (Number(i.quantidade) || 0), 0), r = (p.itens || []).reduce((a, i) => a + Math.min(Number(i.recebido) || 0, Number(i.quantidade) || 0), 0);
                return `<tr class="interactive-row" data-ped="1"><td class="mono">${esc(p.NUNICO || '')}</td><td><b>${esc(p.numero)}</b></td><td>${esc(p.fornecedor && p.fornecedor.nome || '')}</td><td>${fmtDate(p.emissao)}</td><td>${fmtDate(p.previsao)}</td><td class="num">${(p.itens || []).length}</td><td class="num">${q ? Math.round(r / q * 100) : 0}%</td><td>${esc(p.status)}</td></tr>`;
            }).join('')}</tbody></table>`;
        }
        area.innerHTML = html;
        area.querySelectorAll('[data-nfe]').forEach(tr => tr.onclick = () => AW.showNfe && AW.showNfe(tr.dataset.nfe));
        area.querySelectorAll('[data-ped]').forEach(tr => tr.onclick = () => window.navTo('pedidos'));
        $('repTotalCount').textContent = window.filteredReportData.length;
        $('repFooter').style.display = 'flex';
    }

    const dur = (ms) => (typeof window.formatDuration === 'function' ? window.formatDuration(ms) : Math.round(ms / 60000) + ' min');
    function kpis(t, data) {
        const k = [];
        if (t === 'patio') {
            const now = new Date(nowBR());
            const fila = data.filter(i => i.chegada).map(i => new Date(i.entrada || i.saida || now) - new Date(i.chegada)).filter(x => x >= 0);
            const dentro = data.filter(i => i.entrada).map(i => new Date(i.saida || now) - new Date(i.entrada)).filter(x => x >= 0);
            const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
            k.push(['Veículos', data.length, 'fa-truck'], ['Já saíram', data.filter(i => i.status === 'SAIU').length, 'fa-right-from-bracket'], ['Tempo médio na fila', fila.length ? dur(avg(fila)) : '---', 'fa-hourglass-half'], ['Tempo médio dentro', dentro.length ? dur(avg(dentro)) : '---', 'fa-stopwatch']);
        } else if (t === 'mapas') {
            let lin = 0, iguais = 0;
            data.forEach(m => (m.rows || []).forEach(r => { if (r.desc && r.qty !== '' && r.qty_nf !== '' && r.qty !== undefined && r.qty_nf !== undefined) { lin++; if (parseFloat(r.qty) === parseFloat(r.qty_nf)) iguais++; } }));
            k.push(['Mapas', data.length, 'fa-clipboard-list'], ['Lançados', data.filter(m => m.launched).length, 'fa-check'], ['Com divergência', data.filter(m => m.divergence).length, 'fa-triangle-exclamation'], ['Acuracidade', lin ? Math.round(iguais / lin * 1000) / 10 + '%' : '---', 'fa-bullseye']);
        } else if (t === 'materia-prima') {
            const liq = data.reduce((a, i) => a + (Number(i.liq) || 0), 0), dif = data.reduce((a, i) => a + (Number(i.difKg) || 0), 0);
            k.push(['Pesagens', data.length, 'fa-weight-hanging'], ['Peso líquido', nf2(liq, 0) + ' kg', 'fa-scale-balanced'], ['Diferença total', (dif > 0 ? '+' : '') + nf2(dif, 0) + ' kg', 'fa-plus-minus'], ['Com peso da NF', data.filter(i => Number(i.pesoNF) > 0).length, 'fa-file-lines']);
        } else if (t === 'divergencias') {
            const falta = data.filter(i => i.diff < 0).reduce((a, i) => a + i.diff, 0), sobra = data.filter(i => i.diff > 0).reduce((a, i) => a + i.diff, 0);
            k.push(['Produtos com diferença', data.length, 'fa-boxes-stacked'], ['Faltou (soma)', nf2(falta), 'fa-arrow-down'], ['Sobrou (soma)', '+' + nf2(sobra), 'fa-arrow-up'], ['Fornecedores', new Set(data.map(i => i.forn)).size, 'fa-industry']);
        } else if (t === 'carregamento') {
            const by = {}; data.forEach(i => { by[i.status || '---'] = (by[i.status || '---'] || 0) + 1; });
            k.push(['Carregamentos', data.length, 'fa-dolly']); Object.keys(by).slice(0, 3).forEach(s => k.push([s, by[s], 'fa-tag']));
        } else if (t === 'nfe') {
            const val = data.reduce((a, n) => a + ((n.totais && n.totais.nota) || 0), 0), peso = data.reduce((a, n) => a + ((n.transporte && (n.transporte.pesoLiquido || n.transporte.pesoBruto)) || 0), 0);
            k.push(['Notas', data.length, 'fa-file-invoice'], ['Valor', val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }), 'fa-money-bill'], ['Peso', nf2(peso, 0) + ' kg', 'fa-weight-hanging'], ['Divergentes', data.filter(n => n.status === 'DIVERGENTE').length, 'fa-triangle-exclamation']);
        } else if (t === 'pedidos') {
            const d = today();
            k.push(['Pedidos', data.length, 'fa-cart-flatbed'], ['Em aberto', data.filter(p => p.status === 'ABERTO' || p.status === 'PARCIAL').length, 'fa-hourglass-half'], ['Atendidos', data.filter(p => p.status === 'ATENDIDO').length, 'fa-check'], ['Atrasados', data.filter(p => p.previsao && p.previsao < d && (p.status === 'ABERTO' || p.status === 'PARCIAL')).length, 'fa-clock']);
        }
        $('repKpis').innerHTML = k.map(([l, v, i]) => `<div class="rp-kpi"><i class="fas ${i}"></i><div><b>${esc(v)}</b><span>${esc(l)}</span></div></div>`).join('');
    }

    let chart = null;
    function drawChart(t, data) {
        const card = $('repChartCard');
        const dateOf = (i) => String(i.chegada || i.date || i.checkin || i.emissao || '').slice(0, 10);
        if (t === 'divergencias' || !data.length || !window.Chart) { card.hidden = true; return; }
        const by = {};
        data.forEach(i => { const d = dateOf(i); if (d) by[d] = (by[d] || 0) + 1; });
        let days = Object.keys(by).sort();
        if (days.length < 2) { card.hidden = true; return; }
        if (days.length > 62) days = days.slice(-62);
        card.hidden = false;
        const label = { patio: 'Veículos por dia', mapas: 'Mapas por dia', 'materia-prima': 'Pesagens por dia', carregamento: 'Carregamentos por dia', nfe: 'Notas por dia', pedidos: 'Pedidos por dia' }[t] || 'Por dia';
        $('repChartTitle').textContent = label;
        $('repChartTable').innerHTML = `<table class="sk-grid"><thead><tr><th>Dia</th><th class="num">Quantidade</th></tr></thead><tbody>${days.map(d => `<tr><td>${fmtDate(d)}</td><td class="num">${by[d]}</td></tr>`).join('')}</tbody></table>`;
        const css = getComputedStyle(document.body);
        const color = (css.getPropertyValue('--primary') || '#b91c1c').trim();
        const ink = (css.getPropertyValue('--text-muted') || '#64748b').trim();
        const grid = (css.getPropertyValue('--border-color') || '#e2e8f0').trim();
        if (chart) chart.destroy();
        chart = new window.Chart($('repChart'), {
            type: 'bar',
            data: { labels: days.map(d => d.slice(8, 10) + '/' + d.slice(5, 7)), datasets: [{ label, data: days.map(d => by[d]), backgroundColor: color, borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom', maxBarThickness: 28 }] },
            options: {
                responsive: true, maintainAspectRatio: false, animation: false,
                plugins: { legend: { display: false }, tooltip: { displayColors: false, callbacks: { title: (it) => fmtDate(days[it[0].dataIndex]), label: (it) => `${it.parsed.y} ${it.parsed.y === 1 ? 'registro' : 'registros'}` } } },
                scales: {
                    x: { grid: { display: false }, ticks: { color: ink, maxRotation: 0, autoSkip: true, font: { size: 11 } }, border: { color: grid } },
                    y: { beginAtZero: true, grid: { color: grid }, border: { display: false }, ticks: { color: ink, precision: 0, font: { size: 11 } } }
                }
            }
        });
    }

    function makeSortable() {
        const table = $('repResultArea').querySelector('table');
        if (!table) return;
        const ths = Array.from(table.querySelectorAll('thead th'));
        ths.forEach((th, idx) => {
            if (idx === 0 && th.textContent.trim() === '#') return;
            th.classList.add('sortable');
            th.onclick = () => {
                const tb = table.querySelector('tbody');
                const dir = th.dataset.dir === 'asc' ? 'desc' : 'asc';
                ths.forEach(x => delete x.dataset.dir);
                th.dataset.dir = dir;
                const parse = (s) => {
                    const t = s.trim();
                    const dm = t.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:,?\s*(\d{2}):(\d{2}))?/);
                    if (dm) return dm[3] + dm[2] + dm[1] + (dm[4] || '00') + (dm[5] || '00');
                    const n = t.replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
                    return n && !isNaN(parseFloat(n)) && /\d/.test(t) && !/[A-Za-z]{3,}/.test(t) ? parseFloat(n) : t.toUpperCase();
                };
                const rows = Array.from(tb.querySelectorAll('tr'));
                rows.sort((a, b) => {
                    const x = parse((a.children[idx] || {}).textContent || ''), y = parse((b.children[idx] || {}).textContent || '');
                    const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR');
                    return dir === 'asc' ? r : -r;
                });
                rows.forEach(r => tb.appendChild(r));
            };
        });
    }

    function exportReportCsv() {
        const table = $('repResultArea').querySelector('table');
        if (!table || !AW.exportCsv) { toast('Gere o relatório antes de exportar.', 'warn'); return; }
        const ths = Array.from(table.querySelectorAll('thead th'));
        const skip = ths[0] && ths[0].textContent.trim() === '#' ? 1 : 0;
        const header = ths.slice(skip).map(th => th.textContent.trim());
        const rows = Array.from(table.querySelectorAll('tbody tr')).map(tr => Array.from(tr.children).slice(skip).map(td => td.textContent.trim().replace(/\s+/g, ' ')));
        const t = $('repType').value;
        AW.exportCsv('relatorio_' + t, header, rows);
    }

    function hookReports() {
        if (typeof window.generateAdvancedReport === 'function' && !window.generateAdvancedReport.__aw) {
            const orig = window.generateAdvancedReport;
            window.generateAdvancedReport = function () {
                mountReports();
                const t = $('repType').value;
                if (t === 'nfe' || t === 'pedidos') renderExtraReport(t);
                else {
                    orig.apply(this, arguments);
                    const f = $('repFooter'); if (f) f.style.display = 'flex';
                }
                const data = window.filteredReportData || [];
                try { kpis(t, data); drawChart(t, data); makeSortable(); } catch (e) { console.error('[Relatórios]', e); }
            };
            window.generateAdvancedReport.__aw = true;
        }
        window.switchRepTab = function (type) {
            mountReports();
            $('repType').value = type;
            document.querySelectorAll('#repTabs .rp-type').forEach(b => b.classList.toggle('active', b.dataset.type === type));
            const rt = REP_TYPES.find(r => r.t === type); if ($('repTitleTxt')) $('repTitleTxt').textContent = rt ? rt.n : '';
            window.generateAdvancedReport();
        };
    }

    // =====================================================================
    // Ligações com o sistema
    // =====================================================================
    // =====================================================================
    // Revisão geral: grades vazias com aviso e validação de CNPJ/CPF
    // =====================================================================
    function emptyRow(tbodyId, msg, icon) {
        const tb = $(tbodyId);
        if (!tb || tb.querySelector('tr')) return;
        const table = tb.closest('table');
        const cols = table ? table.querySelectorAll('thead th').length || 1 : 1;
        tb.innerHTML = `<tr class="aw-empty"><td colspan="${cols}"><i class="fas ${icon}"></i>${esc(msg)}</td></tr>`;
    }
    function wrapEmpty(fnName, tbodyId, msg, icon) {
        const orig = window[fnName];
        if (typeof orig !== 'function' || orig.__awEmpty) return;
        window[fnName] = function () { const r = orig.apply(this, arguments); try { emptyRow(tbodyId, msg, icon); } catch (e) { /* sem grade */ } return r; };
        window[fnName].__awEmpty = true;
        Object.keys(orig).forEach(k => { if (k !== '__awEmpty') window[fnName][k] = orig[k]; });
    }

    const digits = (v) => String(v || '').replace(/\D/g, '');
    function cnpjValido(c) {
        if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
        const calc = (n) => { let sum = 0, pos = n - 7; for (let i = n; i >= 1; i--) { sum += +c[n - i] * pos--; if (pos < 2) pos = 9; } const r = sum % 11; return r < 2 ? 0 : 11 - r; };
        return calc(12) === +c[12] && calc(13) === +c[13];
    }
    function cpfValido(c) {
        if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
        const calc = (n) => { let sum = 0; for (let i = 0; i < n; i++) sum += +c[i] * (n + 1 - i); const r = (sum * 10) % 11; return r === 10 ? 0 : r; };
        return calc(9) === +c[9] && calc(10) === +c[10];
    }
    const fmtDoc = (d) => d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');

    function wrapCadastro() {
        const orig = window.saveOfficialCadastro;
        if (typeof orig !== 'function' || orig.__aw) return;
        window.saveOfficialCadastro = function () {
            const type = ($('cadFormType') || {}).value;
            const docEl = $('cadDoc');
            const editId = ($('cadFormId') || {}).value || '';
            if (docEl && docEl.value.trim() && /^(fornecedor|transportadora|motorista)$/.test(type)) {
                const d = digits(docEl.value);
                const ok = type === 'motorista' ? cpfValido(d) : (cnpjValido(d) || cpfValido(d));
                if (!ok) {
                    alert(type === 'motorista' ? 'CPF inválido. Confira os números.' : 'CNPJ (ou CPF de produtor) inválido. Confira os números.');
                    docEl.focus(); return;
                }
                const lista = { fornecedor: window.suppliersData, transportadora: window.carriersData, motorista: window.driversData }[type] || [];
                const dup = lista.find(x => x.id !== editId && digits(x.cnpj || x.cpf || x.doc) === d);
                if (dup && !confirm(`Já existe um cadastro com este documento: ${dup.nome}. Salvar mesmo assim?`)) return;
                docEl.value = fmtDoc(d);
                if ('docVal' in docEl) docEl.docVal = fmtDoc(d);
            }
            return orig.apply(this, arguments);
        };
        window.saveOfficialCadastro.__aw = true;
    }

    function hookAll() {
        wrapEmpty('renderMateriaPrima', 'mpBody', 'Nenhuma pesagem nesta data. Use o + para lançar uma pesagem.', 'fa-weight-hanging');
        wrapEmpty('renderCarregamento', 'carrBody', 'Nenhum carregamento em andamento. Use o + para registrar.', 'fa-truck-ramp-box');
        wrapCadastro();
        enhanceMapLayout();
        bindMapBody();
        bindMapList();
        mountReports();
        mountPanel();
        if (typeof window.renderRows === 'function' && !window.renderRows.__aw) {
            window.renderRows = renderRowsPlus;
            window.renderRows.__aw = true;
        }
        if (typeof window.renderMapList === 'function' && !window.renderMapList.__aw) {
            window.renderMapList = renderMapListPlus;
            window.renderMapList.__aw = true;
        }
        if (typeof window.loadMap === 'function' && !window.loadMap.__aw) {
            const orig = window.loadMap;
            window.loadMap = function (id) {
                const r = orig.apply(this, arguments);
                const m = currentMap();
                if (m && m.id === id) { renderMapInfo(m); focusFirstPending(m); }
                return r;
            };
            window.loadMap.__aw = true;
        }
        hookReports();
        // Relatórios abrem já filtrados
        if (window.AW.views) window.AW.views['relatorios'] = { render: () => window.generateAdvancedReport() };
        if (typeof window.updateBadge === 'function' && !window.updateBadge.__aw) {
            const orig = window.updateBadge;
            window.updateBadge = function () { const r = orig.apply(this, arguments); updateBell(); return r; };
            window.updateBadge.__aw = true;
        }
        updateBell();
    }

    AW.views = AW.views || {};
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hookAll);
    else hookAll();
    window.addEventListener('load', hookAll);
    if (AW.store) AW.store.onChange(() => updateBell());
    setInterval(() => { if (!document.hidden) updateBell(); }, 15000);
})();
