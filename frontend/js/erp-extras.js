// =========================================================================
// CONTROLADORIA AW — FUNCIONALIDADES EXTRAS DO RECEBIMENTO (v1.0)
//
//   Painel do Pátio (TV)        -> fila e chamadas em tela cheia, "chamar próximo"
//   Agenda de Recebimento       -> docas x horários, a partir dos pedidos de compra
//   Indicadores de Recebimento  -> espera, tempo em doca, divergências e ranking
//   Qualidade no Recebimento    -> checklist do veículo e ocorrências (não conformidades)
//   Comprovante de entrada      -> impressão pelo botão direito no cartão do pátio
//
// Script clássico: integra por fora (navTo, busca Ctrl+K, página inicial,
// menu do pátio) sem alterar os outros arquivos. Dados novos ficam no
// app_data pelas coleções do AW.store (aw_agendamentos, aw_ocorrencias,
// aw_checklists) e a configuração da agenda em aw_agenda_cfg.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};
    if (AW.extras) return;

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // Marca da empresa (erp-marca.js); sem ela, texto neutro
    const MARCA = () => (window.AW && window.AW.marca) || null;
    const nowBR = () => (typeof window.getBrazilTime === 'function' ? window.getBrazilTime() : new Date().toISOString());
    const today = () => nowBR().slice(0, 10);
    const fmtDate = (s) => { if (!s) return '---'; const d = String(s).slice(0, 10).split('-'); return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : s; };
    const hm = (s) => (s ? String(s).slice(11, 16) : '--:--');
    const fmtDT = (s) => (s ? fmtDate(s) + ' ' + hm(s) : '---');
    const mins = (a, b) => { const x = Date.parse(a), y = Date.parse(b); return isNaN(x) || isNaN(y) ? null : Math.round((y - x) / 60000); };
    const fmtMin = (m) => { if (m == null || isNaN(m)) return '---'; m = Math.max(0, Math.round(m)); if (m >= 1440) return Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h'; const h = Math.floor(m / 60); return h ? `${h}h ${String(m % 60).padStart(2, '0')}min` : `${m} min`; };
    const avg = (arr) => { const v = arr.filter(x => x != null && !isNaN(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const plateKey = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    const user = () => (window.loggedUser && (window.loggedUser.username || window.loggedUser.fullname)) || 'sistema';
    const toast = (m, t) => (AW.toast ? AW.toast(m, t) : alert(m));
    const canManage = () => !!(window.isAdmin || window.isRecebimento || window.isEncarregado);
    const arr = (name) => (Array.isArray(window[name]) ? window[name] : []);
    const newId = (p) => p + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);

    function modal(title, body, foot, wide) {
        if (AW.openModal && $('skModal')) { AW.openModal(title, body, foot, wide); return true; }
        toast('A janela de edição ainda não carregou. Tente de novo.', 'warn');
        return false;
    }
    const closeModal = () => { if (AW.closeModal) AW.closeModal(); };

    // ---------------------------------------------------------------------
    // Coleções novas (salvas no app_data como o resto do sistema)
    // ---------------------------------------------------------------------
    function registerCollections() {
        if (!AW.store || !AW.store.collections) return false;
        const C = AW.store.collections;
        if (!C.agenda) C.agenda = { key: 'aw_agendamentos', global: 'agendaData', route: 'agendamentos' };
        if (!C.ocorrencias) C.ocorrencias = { key: 'aw_ocorrencias', global: 'ocorrenciasData', route: 'ocorrencias' };
        if (!C.checklists) C.checklists = { key: 'aw_checklists', global: 'checklistsData', route: 'checklists' };
        return true;
    }
    const hasStore = registerCollections();
    const all = (name) => (hasStore ? AW.store.all(name) : arr(name + 'Data'));
    const upsert = (name, item) => (hasStore ? AW.store.upsert(name, item) : item);
    const removeItem = (name, id) => { if (hasStore) AW.store.remove(name, id); };

    // Configuração da agenda (docas e horário), também no app_data
    const CFG_KEY = 'aw_agenda_cfg';
    const CFG_DEF = { docas: ['DOCA 1', 'DOCA 2', 'DOCA 3', 'GAVA', 'OUTROS'], inicio: 6, fim: 18, passo: 60 };
    let agendaCfg = (() => { try { return Object.assign({}, CFG_DEF, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); } catch (e) { return Object.assign({}, CFG_DEF); } })();
    function setAgendaCfg(cfg, fromServer) {
        agendaCfg = Object.assign({}, CFG_DEF, cfg || {});
        try { localStorage.setItem(CFG_KEY, JSON.stringify(agendaCfg)); } catch (e) { /* sem espaço */ }
        if (fromServer) { if (window.lastSyncedData) window.lastSyncedData[CFG_KEY] = JSON.stringify(cfg); return; }
        if (typeof window.saveToServer === 'function') window.saveToServer(CFG_KEY, agendaCfg);
    }
    function hookStore() {
        if (!hasStore || AW.store.hydrate.__awx) return;
        const h = AW.store.hydrate;
        AW.store.hydrate = function (data) {
            if (data && data[CFG_KEY] && typeof data[CFG_KEY] === 'object') setAgendaCfg(data[CFG_KEY], true);
            return h.apply(this, arguments);
        };
        AW.store.hydrate.__awx = true;
        const ar = AW.store.applyRemote;
        AW.store.applyRemote = function (key, value) {
            if (key === CFG_KEY) { setAgendaCfg(value, true); rerender(); return true; }
            return ar.apply(this, arguments);
        };
    }
    hookStore();

    // ---------------------------------------------------------------------
    // Dados de apoio
    // ---------------------------------------------------------------------
    function supplierOf(t) {
        if (!t) return '';
        if (t.supplierId) { const s = arr('suppliersData').find(x => x.id === t.supplierId); if (s) return s.nome; }
        if (t.fornecedor) return typeof t.fornecedor === 'object' ? t.fornecedor.nome : t.fornecedor;
        if (t.linkedRequestId) {
            const r = arr('requests').find(x => x.id === t.linkedRequestId);
            if (r && r.data && r.data.fornecedor) return r.data.fornecedor.nome;
        }
        return t.empresa || '';
    }
    function truckNfs(t) {
        const s = new Set();
        (t.cargas || []).forEach(c => (c.produtos || []).forEach(p => { if (p.nf) s.add(String(p.nf)); }));
        return [...s];
    }
    function truckProducts(t) {
        const s = [];
        (t.cargas || []).forEach(c => (c.produtos || []).forEach(p => { if (p.nome) s.push(p.nome); }));
        return s;
    }
    function queueOrder(a, b) {
        const oa = a.sortIndex !== undefined ? a.sortIndex : Date.parse(a.chegada) || 0;
        const ob = b.sortIndex !== undefined ? b.sortIndex : Date.parse(b.chegada) || 0;
        return oa - ob;
    }
    const callTime = (t) => t.chamadoEm || t.entrada || t.chegada;
    function recentTrucks(days) {
        const lim = addDays(today(), -(days || 3));
        return arr('patioData').filter(t => t.status !== 'SAIU' || String(t.chegada || '').slice(0, 10) >= lim)
            .slice().sort((a, b) => String(b.chegada || '').localeCompare(String(a.chegada || '')));
    }
    function truckOptions(sel) {
        return '<option value="">Sem vínculo com o pátio</option>' + recentTrucks(5).map(t =>
            `<option value="${esc(t.id)}"${t.id === sel ? ' selected' : ''}>${esc(t.placa)} · ${esc(supplierOf(t))} · ${fmtDate(t.chegada)} ${hm(t.chegada)}</option>`).join('');
    }
    function datalist(id, values) {
        const uniq = [...new Set(values.filter(Boolean).map(String))].slice(0, 800);
        return `<datalist id="${id}">${uniq.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
    }

    // Impressão por um quadro escondido (não abre janela nova)
    function printHtml(title, inner) {
        const f = document.createElement('iframe');
        f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
        document.body.appendChild(f);
        const d = f.contentDocument;
        d.open();
        d.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
            body{font-family:Inter,Arial,sans-serif;color:#111;margin:18mm 14mm;font-size:12px}
            h1{font-size:18px;margin:0 0 2px} h2{font-size:13px;margin:16px 0 6px;border-bottom:1px solid #999;padding-bottom:3px}
            .sub{color:#555;margin-bottom:12px} table{width:100%;border-collapse:collapse;margin-top:4px}
            td,th{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top} th{background:#f1f1f1;width:32%}
            .big{font-size:34px;font-weight:800;letter-spacing:2px} .box{border:2px solid #111;padding:10px 14px;display:inline-block;margin:6px 0}
            .sign{display:flex;gap:30px;margin-top:40px} .sign div{flex:1;border-top:1px solid #111;padding-top:4px;text-align:center}
            .ok{color:#15803d;font-weight:700} .bad{color:#b91c1c;font-weight:700} img{max-width:48%;margin:4px;border:1px solid #ccc}
            .foot{margin-top:24px;color:#777;font-size:10px}
        </style></head><body>${MARCA() ? MARCA().cabecalhoImpressaoHtml({}) : ''}${inner}<div class="foot">${esc(MARCA() ? MARCA().rodapeImpressao() : 'Controladoria')} · impresso em ${fmtDT(nowBR())} por ${esc(user())}</div></body></html>`);
        d.close();
        setTimeout(() => {
            try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Não foi possível imprimir.', 'danger'); }
            setTimeout(() => f.remove(), 1500);
        }, 250);
    }

    // =====================================================================
    // 1. PAINEL DO PÁTIO (TV)
    // =====================================================================
    const tv = { open: false, timer: null, setor: '', sound: localStorage.getItem('aw_tv_som') !== '0', lastCall: null };

    function canRelease() {
        const p = window.userPermissions || { canReleaseTruck: window.isRecebimento || window.isAdmin };
        return !!p.canReleaseTruck;
    }
    function tvTrucks() {
        // Registros esquecidos sem saída (dias atrás) não entram no painel:
        // só o que chegou nas últimas 48 h (um caminhão pode pernoitar no pátio)
        const now = nowBR();
        const recent = (t) => { const m = mins(t.chegada || t.entrada, now); return m == null || m <= 2880; };
        return arr('patioData').filter(t => t.status !== 'SAIU' && recent(t) && (!tv.setor || t.local === tv.setor));
    }
    function tvLastCalled() {
        const list = arr('patioData').filter(t => (t.status === 'LIBERADO' || t.status === 'ENTROU') && (!tv.setor || t.local === tv.setor) && String(callTime(t) || '').slice(0, 10) === today());
        return list.sort((a, b) => String(callTime(b)).localeCompare(String(callTime(a))));
    }

    function mountTv() {
        if ($('awxTv')) return;
        const el = document.createElement('div');
        el.id = 'awxTv';
        el.className = 'awx-tv';
        el.hidden = true;
        el.innerHTML = `
            <header class="awx-tv-head">
                <div class="awx-tv-brand"><b>${esc(MARCA() ? MARCA().nome() : '')}</b><span>Recebimento · Painel do pátio</span></div>
                <div class="awx-tv-clock"><b id="awxTvClock">--:--</b><span id="awxTvDate"></span></div>
                <div class="awx-tv-act">
                    <select id="awxTvSetor" class="sx-in" title="Setor mostrado no painel">
                        <option value="">Todos os setores</option><option value="ALM">Doca (ALM)</option><option value="GAVA">Gava</option><option value="OUT">Outros setores</option>
                    </select>
                    <button class="sk-btn primary" id="awxTvNext"><i class="fas fa-bullhorn"></i> Chamar próximo</button>
                    <button class="sk-btn" id="awxTvRepeat" title="Repetir a última chamada"><i class="fas fa-rotate-left"></i></button>
                    <button class="sk-btn" id="awxTvSound" title="Som e voz da chamada"><i class="fas fa-volume-high"></i></button>
                    <button class="sk-btn" id="awxTvFull" title="Tela cheia"><i class="fas fa-expand"></i></button>
                    <button class="sk-btn" id="awxTvClose" title="Fechar (Esc)"><i class="fas fa-xmark"></i></button>
                </div>
            </header>
            <div class="awx-tv-body">
                <section class="awx-tv-call" id="awxTvCall"></section>
                <section class="awx-tv-side">
                    <div class="awx-tv-block"><h3><i class="fas fa-hourglass-half"></i> Fila de espera <span id="awxTvQn">0</span></h3><div id="awxTvQueue"></div></div>
                    <div class="awx-tv-block"><h3><i class="fas fa-truck-ramp-box"></i> Em descarga <span id="awxTvDn">0</span></h3><div id="awxTvDock"></div></div>
                </section>
            </div>`;
        document.body.appendChild(el);
        $('awxTvClose').onclick = closeTv;
        $('awxTvFull').onclick = () => {
            if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
            else if (el.requestFullscreen) el.requestFullscreen().catch(() => toast('O navegador não deixou abrir em tela cheia.', 'warn'));
        };
        $('awxTvSetor').onchange = (e) => { tv.setor = e.target.value; renderTv(); };
        $('awxTvSound').onclick = () => { tv.sound = !tv.sound; localStorage.setItem('aw_tv_som', tv.sound ? '1' : '0'); renderTv(); };
        $('awxTvNext').onclick = callNext;
        $('awxTvRepeat').onclick = () => { const t = tvLastCalled()[0]; if (t) announce(t); };
    }

    function openTv() {
        mountTv();
        const el = $('awxTv');
        el.hidden = false;
        tv.open = true;
        const last = tvLastCalled()[0];
        tv.lastCall = last ? last.id + '|' + callTime(last) : null;
        renderTv();
        clearInterval(tv.timer);
        tv.timer = setInterval(() => { if (!document.hidden) renderTv(); }, 3000);
    }
    function closeTv() {
        const el = $('awxTv');
        if (el) el.hidden = true;
        tv.open = false;
        clearInterval(tv.timer);
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
    AW.openPainelTv = openTv;

    function renderTv() {
        if (!tv.open) return;
        const now = nowBR();
        $('awxTvClock').textContent = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        const d = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
        $('awxTvDate').textContent = d.charAt(0).toUpperCase() + d.slice(1);
        $('awxTvSound').innerHTML = `<i class="fas ${tv.sound ? 'fa-volume-high' : 'fa-volume-xmark'}"></i>`;
        $('awxTvNext').hidden = !canRelease();

        const trucks = tvTrucks();
        const fila = trucks.filter(t => t.status === 'FILA').sort(queueOrder);
        const doca = trucks.filter(t => t.status === 'ENTROU').sort((a, b) => String(a.entrada || '').localeCompare(String(b.entrada || '')));
        const called = tvLastCalled();
        const cur = called[0];

        // Chamada nova vinda de outro computador: toca o aviso
        const key = cur ? cur.id + '|' + callTime(cur) : null;
        if (key && key !== tv.lastCall) { tv.lastCall = key; flashCall(); announce(cur); }

        $('awxTvCall').innerHTML = cur ? `
            <div class="awx-tv-label">Chamada atual</div>
            <div class="awx-tv-plate" id="awxTvPlate">${esc(cur.placa || '---')}</div>
            <div class="awx-tv-who">${esc(supplierOf(cur))}</div>
            <div class="awx-tv-go"><i class="fas fa-arrow-right"></i> Dirija-se a: <b>${esc(cur.localSpec || cur.local || 'RECEBIMENTO')}</b></div>
            <div class="awx-tv-meta">Chamado às ${hm(callTime(cur))}${cur.sequencia ? ' · senha #' + esc(cur.sequencia) : ''}</div>
            ${called.length > 1 ? `<div class="awx-tv-prev"><div class="awx-tv-label">Chamadas anteriores</div>${called.slice(1, 6).map(t => `<div class="awx-tv-prow"><b>${esc(t.placa)}</b><span>${esc(t.localSpec || t.local || '')}</span><small>${hm(callTime(t))}</small></div>`).join('')}</div>` : ''}`
            : `<div class="awx-tv-empty"><i class="fas fa-truck"></i><p>Nenhuma chamada hoje.</p><small>Aguarde: o seu veículo será chamado por aqui.</small></div>`;

        $('awxTvQn').textContent = fila.length;
        $('awxTvQueue').innerHTML = fila.length ? `<table class="awx-tv-table"><thead><tr><th>#</th><th>Placa</th><th>Fornecedor</th><th>Setor</th><th class="num">Espera</th></tr></thead><tbody>${fila.slice(0, 14).map((t, i) => {
            const w = mins(t.chegada, now);
            return `<tr class="${w >= 120 ? 'late' : ''}"><td>${i + 1}</td><td><b>${esc(t.placa)}</b></td><td>${esc(supplierOf(t))}</td><td>${esc(t.localSpec || t.local || '')}</td><td class="num">${fmtMin(w)}</td></tr>`;
        }).join('')}</tbody></table>${fila.length > 14 ? `<div class="awx-tv-more">+ ${fila.length - 14} na fila</div>` : ''}` : '<div class="awx-tv-none">Fila vazia</div>';

        $('awxTvDn').textContent = doca.length;
        $('awxTvDock').innerHTML = doca.length ? `<table class="awx-tv-table"><thead><tr><th>Placa</th><th>Fornecedor</th><th>Setor</th><th class="num">Na doca</th></tr></thead><tbody>${doca.slice(0, 8).map(t =>
            `<tr><td><b>${esc(t.placa)}</b></td><td>${esc(supplierOf(t))}</td><td>${esc(t.localSpec || t.local || '')}</td><td class="num">${fmtMin(mins(t.entrada, now))}</td></tr>`).join('')}</tbody></table>` : '<div class="awx-tv-none">Nenhum veículo descarregando</div>';
    }

    function flashCall() {
        const p = $('awxTvCall');
        if (!p) return;
        p.classList.remove('flash');
        void p.offsetWidth;
        p.classList.add('flash');
    }

    function announce(t) {
        if (!tv.sound || !t) return;
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (Ctx) {
                const ctx = new Ctx();
                [0, 0.32].forEach((at, i) => {
                    const o = ctx.createOscillator(), g = ctx.createGain();
                    o.type = 'sine'; o.frequency.value = i ? 660 : 880;
                    g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
                    g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + at + 0.03);
                    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.28);
                    o.connect(g); g.connect(ctx.destination);
                    o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 0.3);
                });
                setTimeout(() => ctx.close && ctx.close(), 1200);
            }
        } catch (e) { /* sem áudio */ }
        try {
            if (!window.speechSynthesis) return;
            const placa = String(t.placa || '').replace(/[^A-Za-z0-9]/g, '').split('').join(' ');
            const u = new SpeechSynthesisUtterance(`Placa ${placa}. Dirija-se a ${String(t.localSpec || t.local || 'recebimento').toLowerCase()}.`);
            u.lang = 'pt-BR'; u.rate = 0.95;
            window.speechSynthesis.cancel();
            setTimeout(() => window.speechSynthesis.speak(u), 650);
        } catch (e) { /* sem voz */ }
    }

    function callNext() {
        if (!canRelease()) return toast('Você não tem permissão para chamar veículos.', 'danger');
        const next = tvTrucks().filter(t => t.status === 'FILA').sort(queueOrder)[0];
        if (!next) return toast('Não há veículos na fila' + (tv.setor ? ' deste setor.' : '.'), 'warn');
        if (typeof window.changeStatus !== 'function') return toast('O controle do pátio ainda não carregou.', 'warn');
        window.changeStatus(next.id, 'LIBERADO');
        renderTv();
    }

    // =====================================================================
    // 2. AGENDA DE RECEBIMENTO
    // =====================================================================
    const AG_STATUS = {
        PREVISTO:  { t: 'Previsto',  cls: 'info' },
        CHEGOU:    { t: 'Chegou',    cls: 'ok' },
        ATRASADO:  { t: 'Atrasado',  cls: 'warn' },
        FALTOU:    { t: 'Não veio',  cls: 'danger' },
        CANCELADO: { t: 'Cancelado', cls: 'muted' }
    };
    const ag = { date: null, doca: '', sel: null };

    // Liga o agendamento ao caminhão que chegou (placa ou fornecedor no mesmo dia)
    function agArrival(a) {
        const day = (t) => String(t.chegada || '').slice(0, 10) === a.data;
        const trucks = arr('patioData').filter(day);
        if (a.patioId) { const t = arr('patioData').find(x => x.id === a.patioId); if (t) return t; }
        if (a.placa) { const t = trucks.find(x => plateKey(x.placa) === plateKey(a.placa)); if (t) return t; }
        if (a.fornecedor) { const f = norm(a.fornecedor); const t = trucks.find(x => norm(supplierOf(x)) === f || norm(x.empresa) === f); if (t) return t; }
        return null;
    }
    function agState(a) {
        if (a.status === 'CANCELADO' || a.status === 'FALTOU') return { st: a.status };
        const t = agArrival(a);
        if (t) {
            const late = mins(a.data + 'T' + (a.hora || '00:00') + ':00.000Z', t.chegada);
            return { st: 'CHEGOU', truck: t, late };
        }
        const limite = a.data + 'T' + (a.hora || '23:59');
        if (nowBR().slice(0, 16) > addMinutes(limite, 30)) return { st: 'ATRASADO' };
        return { st: 'PREVISTO' };
    }
    function addMinutes(isoMin, n) {
        const d = new Date(isoMin + ':00.000Z');
        d.setUTCMinutes(d.getUTCMinutes() + n);
        return d.toISOString().slice(0, 16);
    }
    const slotOf = (hora) => { const [h, m] = String(hora || '00:00').split(':').map(Number); const p = agendaCfg.passo || 60; const t = h * 60 + (m || 0); return Math.floor(t / p) * p; };
    const slotLabel = (t) => String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');

    function pedidosDoDia(d) {
        const ags = all('agenda');
        const aberto = (p) => p.status === 'ABERTO' || p.status === 'PARCIAL';
        return arr('pedidosData').filter(p => aberto(p) && p.previsao && String(p.previsao).slice(0, 10) <= d)
            .filter(p => !ags.some(a => a.status !== 'CANCELADO' && String(a.pedido || '') === String(p.numero)))
            .sort((a, b) => String(a.previsao).localeCompare(String(b.previsao)));
    }

    function agendaHtml() {
        return `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout" id="agLayout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" id="agApply">Aplicar</button>
                        </div>
                        <div class="sx-filter-head"><b>Filtros rápidos</b><a href="#" id="agClear">Hoje</a></div>
                        <div class="sx-fbody">
                            <label>Data</label>
                            <input type="date" id="agDate" class="sx-in">
                            <label>Doca</label>
                            <select id="agDoca" class="sx-in"></select>
                            <label>Pedidos previstos sem agenda</label>
                            <div class="awx-pend" id="agPend"></div>
                        </div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder filtros"><i class="fas fa-table-list"></i></button>
                            <button class="sx-tb green" id="agNew" title="Novo agendamento"><i class="fas fa-plus"></i></button>
                            <span class="sx-tbgroup">
                                <button class="sx-tb" id="agPrev" title="Dia anterior"><i class="fas fa-angle-left"></i></button>
                                <button class="sx-tb" id="agToday" title="Hoje"><i class="fas fa-calendar-day"></i></button>
                                <button class="sx-tb" id="agNext" title="Próximo dia"><i class="fas fa-angle-right"></i></button>
                            </span>
                            <button class="sx-tb" id="agExport" title="Exportar a agenda do dia (CSV)"><i class="fas fa-file-export"></i></button>
                            <button class="sx-tb" id="agExportX" data-awxlsx="agExport" title="Exportar a agenda do dia (Excel)"><i class="fas fa-file-excel"></i></button>
                            <button class="sx-tb" id="agRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <button class="sx-tbtxt" id="agOpen">Abrir agendamento</button>
                            <button class="sx-tbtxt" id="agCfg">Docas e horários</button>
                            <span class="sx-count" id="agCount">0</span>
                            <span class="awx-daytitle" id="agTitle"></span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input id="agBusca" placeholder="Pesquisar placa ou fornecedor"></div>
                        </div>
                        <div class="sx-gridwrap"><table class="sx-grid awx-agenda" id="agGrid"></table></div>
                        <div class="sx-foot" id="agFoot"></div>
                    </section>
                </div>
            </div>
        </div>`;
    }

    function renderAgenda() {
        const g = $('agGrid');
        if (!g) return;
        if (!ag.date) ag.date = today();
        $('agDate').value = ag.date;
        const docas = agendaCfg.docas.length ? agendaCfg.docas : CFG_DEF.docas;
        const dsel = $('agDoca');
        dsel.innerHTML = '<option value="">Todas</option>' + docas.map(d => `<option${d === ag.doca ? ' selected' : ''}>${esc(d)}</option>`).join('');
        const cols = ag.doca ? [ag.doca] : docas;
        const q = norm(($('agBusca') || {}).value);
        const list = all('agenda').filter(a => a.data === ag.date && (!q || norm([a.placa, a.fornecedor, a.pedido, a.motorista].join(' ')).includes(q)));
        const p = agendaCfg.passo || 60;
        const slots = [];
        let start = (agendaCfg.inicio || 6) * 60, end = (agendaCfg.fim || 18) * 60;
        list.forEach(a => { const s = slotOf(a.hora); if (s < start) start = s; if (s > end) end = s; });
        for (let t = start; t <= end; t += p) slots.push(t);
        const nowSlot = ag.date === today() ? slotOf(nowBR().slice(11, 16)) : -1;

        g.innerHTML = `<thead><tr><th class="awx-hcol">Horário</th>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${slots.map(s => `<tr class="${s === nowSlot ? 'now' : ''}"><td class="awx-hcol">${slotLabel(s)}</td>${cols.map(c => {
            const here = list.filter(a => slotOf(a.hora) === s && (docas.includes(a.doca) ? a.doca : docas[0]) === c);
            return `<td class="awx-slot" data-doca="${esc(c)}" data-hora="${slotLabel(s)}">${here.map(a => {
                const st = agState(a);
                const m = AG_STATUS[st.st];
                return `<div class="awx-ag ${m.cls}${a.id === ag.sel ? ' sel' : ''}" data-id="${esc(a.id)}" title="${esc(m.t)}${st.truck ? ' às ' + hm(st.truck.chegada) : ''}">
                    <b>${esc(a.hora)} ${esc(a.placa || '')}</b><span>${esc(a.fornecedor || 'Sem fornecedor')}</span>
                    <small>${a.pedido ? 'Ped. ' + esc(a.pedido) + ' · ' : ''}${esc(m.t)}${st.st === 'CHEGOU' && st.late != null ? (st.late > 15 ? ' · ' + fmtMin(st.late) + ' de atraso' : ' · no horário') : ''}</small></div>`;
            }).join('')}</td>`;
        }).join('')}</tr>`).join('')}</tbody>`;

        const d = new Date(ag.date + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', timeZone: 'UTC' });
        $('agTitle').textContent = d.charAt(0).toUpperCase() + d.slice(1);
        $('agCount').textContent = list.length;
        const sts = list.map(a => agState(a).st);
        const c = (k) => sts.filter(x => x === k).length;
        $('agFoot').innerHTML = `<span>${list.length} agendamento(s)</span><span>Chegaram: <b>${c('CHEGOU')}</b></span><span>Previstos: <b>${c('PREVISTO')}</b></span><span>Atrasados: <b>${c('ATRASADO')}</b></span><span>Não vieram: <b>${c('FALTOU')}</b></span><span class="awx-legend"><i class="info"></i>Previsto <i class="ok"></i>Chegou <i class="warn"></i>Atrasado <i class="danger"></i>Não veio</span>`;
        $('agOpen').disabled = !ag.sel || !list.some(a => a.id === ag.sel);

        const pend = pedidosDoDia(ag.date);
        $('agPend').innerHTML = pend.length ? pend.slice(0, 40).map(p => `<div class="awx-pend-item">
            <div><b>Ped. ${esc(p.numero)}</b>${String(p.previsao).slice(0, 10) < ag.date ? ' <span class="sx-st danger">(atrasado)</span>' : ''}<small>${esc((p.fornecedor && p.fornecedor.nome) || '---')} · prev. ${fmtDate(p.previsao)}</small></div>
            <button class="sk-btn sm" data-agped="${esc(p.id)}" title="Agendar este pedido">Agendar</button></div>`).join('')
            : '<div class="awx-muted">Nenhum pedido previsto até esta data sem agendamento.</div>';
    }

    function agendaForm(a, preset) {
        const isNew = !a;
        a = a ? Object.assign({}, a) : Object.assign({ id: '', data: ag.date || today(), hora: '08:00', duracao: 60, doca: agendaCfg.docas[0] || 'DOCA 1', fornecedor: '', pedido: '', placa: '', motorista: '', obs: '', status: 'PREVISTO' }, preset || {});
        const st = a.id ? agState(a) : { st: 'PREVISTO' };
        const pedidos = arr('pedidosData').filter(p => p.status === 'ABERTO' || p.status === 'PARCIAL');
        const ok = modal(isNew ? 'Novo agendamento de recebimento' : 'Agendamento de recebimento', `
            <div class="sk-form">
                <label class="sk-field"><span>Data</span><input type="date" id="afData" value="${esc(a.data)}"></label>
                <label class="sk-field"><span>Horário</span><input type="time" id="afHora" value="${esc(a.hora)}"></label>
                <label class="sk-field"><span>Doca</span><select id="afDoca">${agendaCfg.docas.map(d => `<option${d === a.doca ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
                <label class="sk-field"><span>Duração prevista (min)</span><input type="number" min="10" step="10" id="afDur" value="${esc(a.duracao || 60)}"></label>
                <label class="sk-field sk-span2"><span>Fornecedor</span><input id="afForn" list="afFornList" value="${esc(a.fornecedor)}" autocomplete="off">${datalist('afFornList', arr('suppliersData').map(s => s.nome).concat(pedidos.map(p => p.fornecedor && p.fornecedor.nome)))}</label>
                <label class="sk-field"><span>Pedido de compra</span><input id="afPed" list="afPedList" value="${esc(a.pedido)}" autocomplete="off">${datalist('afPedList', pedidos.map(p => p.numero))}</label>
                <label class="sk-field"><span>Placa</span><input id="afPlaca" value="${esc(a.placa)}" maxlength="8" autocomplete="off"></label>
                <label class="sk-field"><span>Motorista</span><input id="afMot" list="afMotList" value="${esc(a.motorista)}" autocomplete="off">${datalist('afMotList', arr('driversData').map(d => d.nome))}</label>
                <label class="sk-field"><span>Situação</span><select id="afSt">
                    <option value="PREVISTO"${a.status === 'PREVISTO' || !a.status ? ' selected' : ''}>Automática (previsto / chegou / atrasado)</option>
                    <option value="FALTOU"${a.status === 'FALTOU' ? ' selected' : ''}>Não veio</option>
                    <option value="CANCELADO"${a.status === 'CANCELADO' ? ' selected' : ''}>Cancelado</option></select></label>
                <label class="sk-field sk-span2"><span>Observação</span><input id="afObs" value="${esc(a.obs)}"></label>
                ${a.id ? `<div class="sk-span2 sk-note">Situação agora: <b>${esc(AG_STATUS[st.st].t)}</b>${st.truck ? ` · chegou às ${hm(st.truck.chegada)} (placa ${esc(st.truck.placa)}, ${esc(st.truck.status)})` : ''}${a.criadoPor ? ` · agendado por ${esc(a.criadoPor)}` : ''}</div>` : ''}
            </div>`,
            `${!isNew ? '<button class="sk-btn danger" id="afDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="afCancel">Cancelar</button><button class="sk-btn primary" id="afSave"><i class="fas fa-floppy-disk"></i> Salvar</button>`);
        if (!ok) return;
        $('afCancel').onclick = closeModal;
        $('afPed').addEventListener('change', () => {
            const p = arr('pedidosData').find(x => String(x.numero) === $('afPed').value.trim());
            if (p && p.fornecedor && !$('afForn').value) $('afForn').value = p.fornecedor.nome || '';
        });
        $('afPlaca').addEventListener('input', (e) => {
            let v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (v.length > 3) v = v.slice(0, 3) + '-' + v.slice(3);
            e.target.value = v.slice(0, 8);
        });
        if ($('afDel')) $('afDel').onclick = () => {
            if (!confirm('Excluir este agendamento?')) return;
            removeItem('agenda', a.id); ag.sel = null; closeModal(); renderAgenda(); toast('Agendamento excluído.', 'ok');
        };
        $('afSave').onclick = () => {
            const item = {
                id: a.id || newId('AG'), data: $('afData').value, hora: $('afHora').value, doca: $('afDoca').value,
                duracao: Number($('afDur').value) || 60, fornecedor: $('afForn').value.trim().toUpperCase(), pedido: $('afPed').value.trim(),
                placa: $('afPlaca').value.trim().toUpperCase(), motorista: $('afMot').value.trim().toUpperCase(), obs: $('afObs').value.trim(),
                status: $('afSt').value, criadoPor: a.criadoPor || user(), criadoEm: a.criadoEm || nowBR()
            };
            if (!item.data || !item.hora) return toast('Informe a data e o horário.', 'warn');
            if (!item.fornecedor && !item.placa && !item.pedido) return toast('Informe ao menos o fornecedor, a placa ou o pedido.', 'warn');
            const conflito = all('agenda').find(x => x.id !== item.id && x.data === item.data && x.doca === item.doca && x.status !== 'CANCELADO' && slotOf(x.hora) === slotOf(item.hora));
            if (conflito && !confirm(`A ${item.doca} já tem ${conflito.fornecedor || conflito.placa} às ${conflito.hora}. Agendar mesmo assim?`)) return;
            upsert('agenda', item);
            ag.sel = item.id; ag.date = item.data;
            closeModal(); renderAgenda(); toast('Agendamento salvo.', 'ok');
        };
    }

    function agendaCfgForm() {
        if (!canManage()) return toast('Só o recebimento ou a administração ajusta as docas.', 'warn');
        const ok = modal('Docas e horários da agenda', `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Docas (uma por linha)</span><textarea id="acDocas" rows="6" class="awx-ta">${esc(agendaCfg.docas.join('\n'))}</textarea></label>
                <label class="sk-field"><span>Início do expediente (hora)</span><input type="number" min="0" max="23" id="acIni" value="${agendaCfg.inicio}"></label>
                <label class="sk-field"><span>Fim do expediente (hora)</span><input type="number" min="1" max="23" id="acFim" value="${agendaCfg.fim}"></label>
                <label class="sk-field"><span>Tamanho da janela</span><select id="acPasso">${[30, 60, 120].map(n => `<option value="${n}"${n === agendaCfg.passo ? ' selected' : ''}>${n} min</option>`).join('')}</select></label>
            </div>`, '<span style="flex:1"></span><button class="sk-btn" id="acCancel">Cancelar</button><button class="sk-btn primary" id="acSave"><i class="fas fa-floppy-disk"></i> Salvar</button>');
        if (!ok) return;
        $('acCancel').onclick = closeModal;
        $('acSave').onclick = () => {
            const docas = $('acDocas').value.split(/\n+/).map(s => s.trim().toUpperCase()).filter(Boolean);
            const ini = Math.max(0, Math.min(23, parseInt($('acIni').value, 10) || 6));
            const fim = Math.max(ini, Math.min(23, parseInt($('acFim').value, 10) || 18));
            if (!docas.length) return toast('Informe ao menos uma doca.', 'warn');
            setAgendaCfg({ docas: [...new Set(docas)], inicio: ini, fim, passo: Number($('acPasso').value) || 60 });
            if (ag.doca && !agendaCfg.docas.includes(ag.doca)) ag.doca = '';
            closeModal(); renderAgenda(); toast('Agenda ajustada.', 'ok');
        };
    }

    function bindAgenda(v) {
        v.addEventListener('click', (e) => {
            const chip = e.target.closest('.awx-ag');
            if (chip) {
                const a = all('agenda').find(x => x.id === chip.dataset.id);
                if (ag.sel === chip.dataset.id && a) { agendaForm(a); return; }
                ag.sel = chip.dataset.id; renderAgenda(); return;
            }
            const slot = e.target.closest('.awx-slot');
            if (slot) { agendaForm(null, { doca: slot.dataset.doca, hora: slot.dataset.hora, data: ag.date }); return; }
            const pb = e.target.closest('[data-agped]');
            if (pb) {
                const p = arr('pedidosData').find(x => x.id === pb.dataset.agped);
                if (p) agendaForm(null, { pedido: String(p.numero), fornecedor: String((p.fornecedor && p.fornecedor.nome) || '').toUpperCase(), data: ag.date });
            }
        });
        v.addEventListener('dblclick', (e) => {
            const chip = e.target.closest('.awx-ag');
            if (chip) { const a = all('agenda').find(x => x.id === chip.dataset.id); if (a) agendaForm(a); }
        });
        $('agDate').onchange = () => { ag.date = $('agDate').value || today(); renderAgenda(); };
        $('agDoca').onchange = () => { ag.doca = $('agDoca').value; renderAgenda(); };
        $('agApply').onclick = () => { ag.date = $('agDate').value || today(); ag.doca = $('agDoca').value; renderAgenda(); };
        $('agClear').onclick = (e) => { e.preventDefault(); ag.date = today(); ag.doca = ''; renderAgenda(); };
        $('agPrev').onclick = () => { ag.date = addDays(ag.date, -1); renderAgenda(); };
        $('agNext').onclick = () => { ag.date = addDays(ag.date, 1); renderAgenda(); };
        $('agToday').onclick = () => { ag.date = today(); renderAgenda(); };
        $('agRefresh').onclick = renderAgenda;
        $('agNew').onclick = () => agendaForm(null, { data: ag.date, doca: ag.doca || agendaCfg.docas[0] });
        $('agOpen').onclick = () => { const a = all('agenda').find(x => x.id === ag.sel); if (a) agendaForm(a); };
        $('agCfg').onclick = agendaCfgForm;
        $('agBusca').oninput = renderAgenda;
        $('agExport').onclick = () => {
            const rows = all('agenda').filter(a => a.data === ag.date).sort((a, b) => String(a.hora).localeCompare(String(b.hora)));
            csv('agenda-' + ag.date, ['Data', 'Hora', 'Doca', 'Fornecedor', 'Pedido', 'Placa', 'Motorista', 'Situação', 'Chegada', 'Obs.'],
                rows.map(a => { const s = agState(a); return [fmtDate(a.data), a.hora, a.doca, a.fornecedor, a.pedido, a.placa, a.motorista, AG_STATUS[s.st].t, s.truck ? hm(s.truck.chegada) : '', a.obs]; }));
        };
    }

    // Exportar em Excel: o mesmo botão de CSV, com a saída trocada para .xlsx
    // (AW.relatorio.excel, de erp-relatorio.js; sem ele, AW.setores.xlsx; sem os dois, CSV).
    let saidaExcel = false;
    function excelDe(name, head, rows) {
        const R = AW.relatorio;
        if (R && typeof R.excel === 'function') {
            const tipo = (i) => (rows.length && rows.every(r => r[i] == null || r[i] === '' || typeof r[i] === 'number') ? 'numero' : 'texto');
            R.excel({ titulo: name, colunas: head.map((h, i) => ({ id: 'c' + i, titulo: h, tipo: tipo(i) })), linhas: rows.map(r => { const o = {}; head.forEach((h, i) => { o['c' + i] = r[i]; }); return o; }) }, name);
            return true;
        }
        if (AW.setores && typeof AW.setores.xlsx === 'function') { AW.setores.xlsx(name, head, rows); return true; }
        return false;
    }
    document.addEventListener('click', (e) => {
        const b = e.target.closest && e.target.closest('[data-awxlsx]');
        if (!b) return;
        const alvo = $(b.dataset.awxlsx);
        if (!alvo || typeof alvo.onclick !== 'function') return;
        saidaExcel = true;
        try { alvo.onclick(); } finally { saidaExcel = false; }
    });
    function csv(name, head, rows) {
        if (saidaExcel) { try { if (excelDe(name, head, rows)) return; } catch (e) { console.error('[Extras] Excel', e); } }
        const q = (x) => { const s = String(x == null ? '' : x); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
        const txt = '\ufeff' + [head].concat(rows).map(r => r.map(q).join(';')).join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
        a.download = name + '.csv';
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }

    // =====================================================================
    // 3. INDICADORES DE RECEBIMENTO
    // =====================================================================
    // tol null = usa as regras da tela Tolerâncias de Peso (erp-mercado), quando existir
    const ind = { de: null, ate: null, setor: '', forn: '', tol: null, sort: 'score', dir: 1 };
    const tolRules = () => ind.tol == null && !!(window.AW && AW.mercado && typeof AW.mercado.tolCheck === 'function');
    const tolTol = () => (ind.tol == null ? 0.5 : ind.tol);
    function pesFora(m) {
        if (tolRules()) { try { const c = AW.mercado.tolCheck(m.produto, m.empresa, m.liq, m.pesoNF); return !!(c.valido && c.fora); } catch (e) { /* cai no % fixo */ } }
        return Math.abs(pesDif(m)) > tolTol();
    }

    function indicadoresHtml() {
        return `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout" id="inLayout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" id="inApply">Aplicar</button>
                        </div>
                        <div class="sx-filter-head"><b>Filtros rápidos</b><a href="#" id="inClear">Limpar</a></div>
                        <div class="sx-fbody">
                            <label>Período de chegada</label>
                            <div class="sx-range"><input type="date" id="inDe" class="sx-in"><span>a</span><input type="date" id="inAte" class="sx-in"></div>
                            <div class="awx-presets"><button data-indays="0">Hoje</button><button data-indays="7">7 dias</button><button data-indays="30">30 dias</button><button data-indays="90">90 dias</button></div>
                            <label>Setor</label>
                            <select id="inSetor" class="sx-in"><option value="">Todos</option><option value="ALM">Doca (ALM)</option><option value="GAVA">Gava</option><option value="OUT">Outros setores</option></select>
                            <label>Fornecedor</label>
                            <input id="inForn" class="sx-in">
                            <label>Tolerância de peso (%)</label>
                            <input id="inTol" class="sx-in" type="number" step="0.1" min="0" placeholder="regras de tolerância">
                        </div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder filtros"><i class="fas fa-table-list"></i></button>
                            <button class="sx-tb" id="inRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <button class="sx-tb" id="inExport" title="Exportar o ranking (CSV)"><i class="fas fa-file-export"></i></button>
                            <button class="sx-tb" id="inExportX" data-awxlsx="inExport" title="Exportar o ranking (Excel)"><i class="fas fa-file-excel"></i></button>
                            <button class="sx-tb" id="inPrint" title="Imprimir"><i class="fas fa-print"></i></button>
                            <span class="awx-daytitle" id="inTitle"></span>
                            <span class="sx-grow"></span>
                        </div>
                        <div class="awx-scroll" id="inBody"></div>
                    </section>
                </div>
            </div>
        </div>`;
    }

    function indData() {
        const de = ind.de, ate = ind.ate;
        const inP = (s) => { const d = String(s || '').slice(0, 10); return d && d >= de && d <= ate; };
        const fq = norm(ind.forn);
        const fOk = (name) => !fq || norm(name).includes(fq);
        const trucks = arr('patioData').filter(t => inP(t.chegada) && (!ind.setor || t.local === ind.setor) && fOk(supplierOf(t)));
        const maps = arr('mapData').filter(m => inP(m.date) && fOk((m.rows || []).map(r => r.forn).join(' ')));
        const pes = arr('mpData').filter(m => inP(m.date || m.chegada) && fOk(m.empresa) && (Number(m.pesoNF) > 0 && Number(m.liq) > 0));
        const ocs = all('ocorrencias').filter(o => inP(o.data) && fOk(o.fornecedor));
        const cks = all('checklists').filter(c => inP(c.data) && fOk(c.fornecedor));
        const ags = all('agenda').filter(a => a.data >= de && a.data <= ate && a.status !== 'CANCELADO' && fOk(a.fornecedor) && a.data <= today());
        return { trucks, maps, pes, ocs, cks, ags };
    }
    function mapDiv(m) {
        if (m.divergence) return true;
        return (m.rows || []).some(r => r.desc && r.qty !== undefined && r.qty !== '' && r.qty_nf !== undefined && r.qty_nf !== '' && (parseFloat(r.qty) || 0) !== (parseFloat(r.qty_nf) || 0));
    }
    const pesDif = (m) => { const nf = Number(m.pesoNF) || 0; return nf ? (Number(m.liq) - nf) / nf * 100 : 0; };

    function renderIndicadores() {
        const body = $('inBody');
        if (!body) return;
        if (!ind.de) { ind.ate = today(); ind.de = addDays(ind.ate, -29); }
        $('inDe').value = ind.de; $('inAte').value = ind.ate; $('inSetor').value = ind.setor; $('inForn').value = ind.forn; $('inTol').value = ind.tol == null ? (tolRules() ? '' : 0.5) : ind.tol;
        $('inTitle').textContent = `${fmtDate(ind.de)} a ${fmtDate(ind.ate)}`;
        const D = indData();
        const espera = D.trucks.map(t => (t.entrada ? mins(t.chegada, t.entrada) : null)).filter(x => x != null && x >= 0);
        const docaT = D.trucks.map(t => t.entrada && t.saida ? mins(t.entrada, t.saida) : null).filter(x => x != null && x >= 0);
        const perm = D.trucks.map(t => t.saida ? mins(t.chegada, t.saida) : null).filter(x => x != null && x >= 0);
        const fila = D.trucks.filter(t => t.status === 'FILA' || t.status === 'LIBERADO');
        const mapsDiv = D.maps.filter(mapDiv).length;
        const pesForaN = D.pes.filter(pesFora).length;
        const ocAb = D.ocs.filter(o => o.status !== 'ENCERRADA').length;
        const ckRep = D.cks.filter(c => c.resultado === 'REPROVADO').length;
        const agSt = D.ags.map(agState);
        const agCheg = agSt.filter(s => s.st === 'CHEGOU');
        const agPont = agCheg.filter(s => s.late == null || s.late <= 15).length;
        const agFalt = agSt.filter(s => s.st === 'FALTOU' || (s.st === 'ATRASADO')).length;
        const pct = (a, b) => (b ? Math.round(a / b * 1000) / 10 + '%' : '---');

        const kpis = [
            { l: 'Veículos no período', v: D.trucks.length, s: `${fila.length} aguardando agora`, i: 'fa-truck' },
            { l: 'Espera média na fila', v: fmtMin(avg(espera)), s: `chegada até a entrada · ${espera.length} veíc.`, i: 'fa-hourglass-half', tone: avg(espera) > 120 ? 'warn' : '' },
            { l: 'Tempo médio na doca', v: fmtMin(avg(docaT)), s: `entrada até a saída · ${docaT.length} veíc.`, i: 'fa-truck-ramp-box' },
            { l: 'Permanência média', v: fmtMin(avg(perm)), s: 'chegada até a saída', i: 'fa-clock' },
            { l: 'Mapas com divergência', v: pct(mapsDiv, D.maps.length), s: `${mapsDiv} de ${D.maps.length} mapas`, i: 'fa-clipboard-check', tone: mapsDiv ? 'danger' : '' },
            { l: 'Pesagens fora da tolerância', v: pct(pesForaN, D.pes.length), s: `${pesForaN} de ${D.pes.length} ${tolRules() ? 'fora das regras de tolerância' : 'acima de ' + String(tolTol()).replace('.', ',') + '%'}`, i: 'fa-weight-hanging', tone: pesForaN ? 'warn' : '' },
            { l: 'Ocorrências', v: D.ocs.length, s: `${ocAb} em aberto · ${ckRep} checklist(s) reprovado(s)`, i: 'fa-triangle-exclamation', tone: ocAb ? 'danger' : '' },
            { l: 'Pontualidade da agenda', v: pct(agPont, D.ags.length), s: `${agCheg.length} chegaram · ${agFalt} faltaram ou atrasados`, i: 'fa-calendar-check' }
        ];

        // Chegadas por hora e espera média por dia
        const byHour = Array.from({ length: 24 }, () => 0);
        D.trucks.forEach(t => { const h = parseInt(String(t.chegada || '').slice(11, 13), 10); if (!isNaN(h)) byHour[h]++; });
        const h0 = Math.min(6, ...byHour.map((n, i) => (n ? i : 99))), h1 = Math.max(18, ...byHour.map((n, i) => (n ? i : -1)));
        const hours = byHour.slice(h0, h1 + 1).map((n, i) => ({ l: String(h0 + i).padStart(2, '0') + 'h', v: n }));
        const days = [];
        const nd = Math.min(31, Math.round((Date.parse(ind.ate) - Date.parse(ind.de)) / 86400000) + 1);
        for (let i = nd - 1; i >= 0; i--) {
            const d = addDays(ind.ate, -i);
            const ts = D.trucks.filter(t => String(t.chegada).slice(0, 10) === d);
            days.push({ l: d.slice(8, 10) + '/' + d.slice(5, 7), v: ts.length, w: avg(ts.map(t => (t.entrada ? mins(t.chegada, t.entrada) : null)).filter(x => x != null && x >= 0)) });
        }
        const bars = (list, fmt, tip) => {
            const max = Math.max(1, ...list.map(x => x.v || 0));
            const every = list.length > 16 ? Math.ceil(list.length / 12) : 1;
            return `<div class="awx-bars">${list.map((x, i) => `<div class="awx-bar" title="${esc(tip(x))}"><i style="height:${Math.round((x.v || 0) / max * 100)}%"></i><b>${x.v ? fmt(x) : ''}</b><span>${(list.length - 1 - i) % every === 0 ? esc(x.l) : '&nbsp;'}</span></div>`).join('')}</div>`;
        };

        // Ranking de fornecedores
        const F = {};
        const get = (n) => { const k = String(n || 'SEM FORNECEDOR').toUpperCase().trim() || 'SEM FORNECEDOR'; return F[k] || (F[k] = { nome: k, ent: 0, esp: [], doc: [], maps: 0, mdiv: 0, pes: [], pfora: 0, oc: 0, ck: 0, ckrep: 0, ag: 0, atraso: 0 }); };
        D.trucks.forEach(t => { const f = get(supplierOf(t)); f.ent++; if (t.entrada) f.esp.push(mins(t.chegada, t.entrada)); if (t.entrada && t.saida) f.doc.push(mins(t.entrada, t.saida)); });
        D.maps.forEach(m => { const f = get(((m.rows || []).find(r => r.forn) || {}).forn); f.maps++; if (mapDiv(m)) f.mdiv++; });
        D.pes.forEach(m => { const f = get(m.empresa); const d = pesDif(m); f.pes.push(Math.abs(d)); if (pesFora(m)) f.pfora++; });
        D.ocs.forEach(o => { get(o.fornecedor).oc++; });
        D.cks.forEach(c => { const f = get(c.fornecedor); f.ck++; if (c.resultado === 'REPROVADO') f.ckrep++; });
        D.ags.forEach((a, i) => { const f = get(a.fornecedor); f.ag++; const s = agSt[i]; if (s.st === 'FALTOU' || s.st === 'ATRASADO' || (s.st === 'CHEGOU' && s.late > 15)) f.atraso++; });
        const rank = Object.values(F).filter(f => f.ent || f.maps || f.oc || f.ag).map(f => {
            const base = Math.max(1, f.ent, f.maps);
            const score = Math.max(0, Math.round(100 - (f.mdiv / Math.max(1, f.maps)) * 35 - (f.pfora / Math.max(1, f.pes.length)) * 20 - Math.min(1, f.oc / base) * 25 - (f.ckrep / Math.max(1, f.ck)) * 10 - (f.atraso / Math.max(1, f.ag)) * 10));
            return Object.assign(f, { espM: avg(f.esp), docM: avg(f.doc), pesM: avg(f.pes), score });
        });
        const S = ind.sort, dir = ind.dir;
        rank.sort((a, b) => { const x = a[S], y = b[S]; if (typeof x === 'string') return dir * x.localeCompare(y); return dir * ((x == null ? -1 : x) - (y == null ? -1 : y)); });
        indRank = rank;
        const th = (k, t, num) => `<th class="${num ? 'num ' : ''}awx-sort${S === k ? ' on' : ''}" data-sort="${k}">${t}${S === k ? ` <i class="fas fa-caret-${dir > 0 ? 'up' : 'down'}"></i>` : ''}</th>`;

        body.innerHTML = `
            <div class="awx-kpis">${kpis.map(k => `<div class="awx-kpi ${k.tone || ''}"><i class="fas ${k.i}"></i><div><span>${esc(k.l)}</span><b>${esc(k.v)}</b><small>${esc(k.s)}</small></div></div>`).join('')}</div>
            <div class="awx-charts">
                <div class="awx-panel"><div class="awx-panel-head">Chegadas por hora</div>${D.trucks.length ? bars(hours, x => x.v, x => `${x.l}: ${x.v} veículo(s)`) : '<div class="awx-muted pad">Sem chegadas no período.</div>'}</div>
                <div class="awx-panel"><div class="awx-panel-head">Veículos por dia <small>(passe o mouse para ver a espera média)</small></div>${D.trucks.length ? bars(days, x => x.v, x => `${x.l}: ${x.v} veículo(s), espera média ${fmtMin(x.w)}`) : '<div class="awx-muted pad">Sem chegadas no período.</div>'}</div>
            </div>
            <div class="awx-panel">
                <div class="awx-panel-head">Ranking de fornecedores <small>nota de 0 a 100: divergência no mapa, peso fora da tolerância, ocorrências, checklist reprovado e atraso na agenda</small></div>
                <div class="awx-gridscroll"><table class="sx-grid" id="inRank"><thead><tr>
                    ${th('nome', 'Fornecedor')}${th('score', 'Nota', 1)}${th('ent', 'Entregas', 1)}${th('espM', 'Espera média', 1)}${th('docM', 'Tempo na doca', 1)}${th('mdiv', 'Mapas c/ divergência', 1)}${th('pesM', 'Dif. peso média', 1)}${th('oc', 'Ocorrências', 1)}${th('ckrep', 'Checklist reprovado', 1)}${th('atraso', 'Atrasos / faltas', 1)}
                </tr></thead><tbody>${rank.length ? rank.map(f => `<tr>
                    <td>${esc(f.nome)}</td>
                    <td class="num"><span class="sx-st ${f.score >= 85 ? 'ok' : f.score >= 65 ? 'warn' : 'danger'}">${f.score}</span></td>
                    <td class="num">${f.ent}</td><td class="num">${fmtMin(f.espM)}</td><td class="num">${fmtMin(f.docM)}</td>
                    <td class="num">${f.mdiv} / ${f.maps}</td><td class="num">${f.pesM == null ? '---' : (Math.round(f.pesM * 100) / 100).toLocaleString('pt-BR') + '%'}</td>
                    <td class="num">${f.oc}</td><td class="num">${f.ckrep} / ${f.ck}</td><td class="num">${f.atraso} / ${f.ag}</td></tr>`).join('')
                    : '<tr class="empty"><td colspan="10">Nenhum recebimento no período.</td></tr>'}</tbody></table></div>
            </div>`;
    }
    let indRank = [];

    function bindIndicadores(v) {
        const apply = () => {
            ind.de = $('inDe').value || addDays(today(), -29); ind.ate = $('inAte').value || today();
            if (ind.de > ind.ate) { const x = ind.de; ind.de = ind.ate; ind.ate = x; }
            ind.setor = $('inSetor').value; ind.forn = $('inForn').value.trim();
            { const tv0 = String($('inTol').value).trim(); ind.tol = tv0 === '' ? null : Math.max(0, parseFloat(tv0.replace(',', '.')) || 0); }
            renderIndicadores();
        };
        $('inApply').onclick = apply;
        ['inDe', 'inAte', 'inSetor', 'inTol'].forEach(id => { $(id).onchange = apply; });
        $('inForn').onkeydown = (e) => { if (e.key === 'Enter') apply(); };
        $('inClear').onclick = (e) => { e.preventDefault(); ind.de = null; ind.setor = ''; ind.forn = ''; ind.tol = null; renderIndicadores(); };
        $('inRefresh').onclick = renderIndicadores;
        v.addEventListener('click', (e) => {
            const p = e.target.closest('[data-indays]');
            if (p) { ind.ate = today(); ind.de = addDays(ind.ate, -Math.max(0, Number(p.dataset.indays) - (p.dataset.indays === '0' ? 0 : 1))); renderIndicadores(); return; }
            const th = e.target.closest('th[data-sort]');
            if (th) { const k = th.dataset.sort; if (ind.sort === k) ind.dir = -ind.dir; else { ind.sort = k; ind.dir = k === 'nome' || k === 'score' ? 1 : -1; } renderIndicadores(); }
        });
        $('inExport').onclick = () => csv('indicadores-fornecedores-' + ind.de + '-a-' + ind.ate,
            ['Fornecedor', 'Nota', 'Entregas', 'Espera média (min)', 'Tempo na doca (min)', 'Mapas', 'Mapas com divergência', 'Dif. peso média %', 'Ocorrências', 'Checklists', 'Checklists reprovados', 'Agendamentos', 'Atrasos/faltas'],
            indRank.map(f => [f.nome, f.score, f.ent, f.espM == null ? '' : Math.round(f.espM), f.docM == null ? '' : Math.round(f.docM), f.maps, f.mdiv, f.pesM == null ? '' : String(Math.round(f.pesM * 100) / 100).replace('.', ','), f.oc, f.ck, f.ckrep, f.ag, f.atraso]));
        $('inPrint').onclick = () => {
            const kp = [...$('inBody').querySelectorAll('.awx-kpi')].map(k => `<tr><th>${esc(k.querySelector('span').textContent)}</th><td><b>${esc(k.querySelector('b').textContent)}</b> · ${esc(k.querySelector('small').textContent)}</td></tr>`).join('');
            const tb = $('inRank') ? $('inRank').outerHTML.replace(/class="[^"]*"/g, '') : '';
            printHtml('Indicadores de recebimento', `<h1>Indicadores de recebimento</h1><div class="sub">${fmtDate(ind.de)} a ${fmtDate(ind.ate)}${ind.setor ? ' · setor ' + esc(ind.setor) : ''}${ind.forn ? ' · fornecedor ' + esc(ind.forn) : ''}</div><h2>Resumo</h2><table>${kp}</table><h2>Ranking de fornecedores</h2>${tb}`);
        };
    }

    // =====================================================================
    // 4. QUALIDADE NO RECEBIMENTO (checklist do veículo e ocorrências)
    // =====================================================================
    const OC_TIPOS = {
        AVARIA: 'Avaria / embalagem danificada', FALTA: 'Falta de mercadoria', SOBRA: 'Sobra de mercadoria',
        TEMPERATURA: 'Temperatura fora da faixa', VALIDADE: 'Validade vencida ou curta', LOTE: 'Lote ou rotulagem incorreta',
        HIGIENE: 'Higiene do veículo / pragas', DOCUMENTO: 'Documento / laudo ausente ou errado', QUALIDADE: 'Qualidade do produto (cor, odor, umidade)',
        OUTRO: 'Outro'
    };
    const OC_GRAV = { BAIXA: { t: 'Baixa', cls: 'muted' }, MEDIA: { t: 'Média', cls: 'info' }, ALTA: { t: 'Alta', cls: 'warn' }, CRITICA: { t: 'Crítica', cls: 'danger' } };
    const OC_ST = { ABERTA: { t: 'Aberta', cls: 'danger' }, TRATATIVA: { t: 'Em tratativa', cls: 'warn' }, ENCERRADA: { t: 'Encerrada', cls: 'ok' } };
    const OC_ACAO = ['Aceito', 'Aceito com restrição', 'Retido para análise', 'Recusado / devolvido', 'Descartado', 'Cobrar do fornecedor'];
    const CK_ITENS = [
        { k: 'lacre', t: 'Lacre íntegro e igual ao da nota', crit: true },
        { k: 'bau', t: 'Baú limpo, seco e sem odor estranho', crit: true },
        { k: 'pragas', t: 'Sem sinais de pragas ou contaminação', crit: true },
        { k: 'estrutura', t: 'Baú sem furos, infiltração ou avarias', crit: false },
        { k: 'mistura', t: 'Carga sem produtos químicos ou incompatíveis junto', crit: true },
        { k: 'acond', t: 'Carga bem arrumada e sem avaria aparente', crit: false },
        { k: 'paletes', t: 'Paletes em bom estado', crit: false },
        { k: 'docs', t: 'Nota, laudo ou certificado de análise conferidos', crit: false },
        { k: 'motorista', t: 'Motorista com vestimenta e EPI adequados', crit: false }
    ];
    const CK_CARGA = { SECA: { t: 'Seca (ambiente)' }, REFRIGERADA: { t: 'Refrigerada (0 a 7 °C)', min: 0, max: 7 }, CONGELADA: { t: 'Congelada (até -12 °C)', max: -12 } };
    const CK_RES = { APROVADO: { t: 'Aprovado', cls: 'ok' }, RESSALVA: { t: 'Aprovado com ressalva', cls: 'warn' }, REPROVADO: { t: 'Reprovado', cls: 'danger' } };
    const qa = { mode: 'oc', de: null, ate: null, tipo: '', st: '', forn: '', q: '', sel: null };

    function qualidadeHtml() {
        return `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout" id="qaLayout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" id="qaApply">Aplicar</button>
                        </div>
                        <div class="sx-filter-head"><b>Filtros rápidos</b><a href="#" id="qaClear">Limpar</a></div>
                        <div class="sx-fbody">
                            <label>Período</label>
                            <div class="sx-range"><input type="date" id="qaDe" class="sx-in"><span>a</span><input type="date" id="qaAte" class="sx-in"></div>
                            <label id="qaTipoL">Tipo de ocorrência</label>
                            <select id="qaTipo" class="sx-in"></select>
                            <label>Situação</label>
                            <select id="qaSt" class="sx-in"></select>
                            <label>Fornecedor</label>
                            <input id="qaForn" class="sx-in">
                        </div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder filtros"><i class="fas fa-table-list"></i></button>
                            <span class="awx-seg"><button class="sx-tbtxt" data-qamode="oc">Ocorrências</button><button class="sx-tbtxt" data-qamode="ck">Checklists do veículo</button></span>
                            <button class="sx-tb green" id="qaNew" title="Novo registro"><i class="fas fa-plus"></i></button>
                            <button class="sx-tb" id="qaDel" title="Excluir o registro selecionado"><i class="fas fa-trash-can"></i></button>
                            <button class="sx-tb" id="qaExport" title="Exportar a grade (CSV)"><i class="fas fa-file-export"></i></button>
                            <button class="sx-tb" id="qaExportX" data-awxlsx="qaExport" title="Exportar a grade (Excel)"><i class="fas fa-file-excel"></i></button>
                            <button class="sx-tb" id="qaPrint" title="Imprimir o registro selecionado"><i class="fas fa-print"></i></button>
                            <button class="sx-tb" id="qaRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <button class="sx-tbtxt" id="qaOpen">Abrir</button>
                            <span class="sx-count" id="qaCount">0</span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input id="qaBusca" placeholder="Pesquisar na grade"></div>
                        </div>
                        <div class="sx-gridwrap"><table class="sx-grid" id="qaGrid"><thead></thead><tbody></tbody></table></div>
                        <div class="sx-foot" id="qaFoot"></div>
                    </section>
                </div>
            </div>
        </div>`;
    }

    function qaRows() {
        const inP = (d) => (!qa.de || String(d).slice(0, 10) >= qa.de) && (!qa.ate || String(d).slice(0, 10) <= qa.ate);
        const fq = norm(qa.forn), q = norm(qa.q);
        if (qa.mode === 'oc') {
            return all('ocorrencias').filter(o => inP(o.data) && (!qa.tipo || o.tipo === qa.tipo) && (!qa.st || o.status === qa.st) && (!fq || norm(o.fornecedor).includes(fq))
                && (!q || norm([o.numero, o.placa, o.fornecedor, o.nf, o.produto, o.descricao, o.lote].join(' ')).includes(q)))
                .sort((a, b) => String(b.data).localeCompare(String(a.data)));
        }
        return all('checklists').filter(c => inP(c.data) && (!qa.st || c.resultado === qa.st) && (!qa.tipo || c.carga === qa.tipo) && (!fq || norm(c.fornecedor).includes(fq))
            && (!q || norm([c.placa, c.fornecedor, c.lacreNum, c.obs].join(' ')).includes(q)))
            .sort((a, b) => String(b.data).localeCompare(String(a.data)));
    }

    function renderQualidade() {
        const g = $('qaGrid');
        if (!g) return;
        $('qaDe').value = qa.de || ''; $('qaAte').value = qa.ate || ''; $('qaForn').value = qa.forn;
        document.querySelectorAll('[data-qamode]').forEach(b => b.classList.toggle('on', b.dataset.qamode === qa.mode));
        const oc = qa.mode === 'oc';
        $('qaTipoL').textContent = oc ? 'Tipo de ocorrência' : 'Tipo de carga';
        $('qaTipo').innerHTML = '<option value="">Todos</option>' + Object.entries(oc ? OC_TIPOS : CK_CARGA).map(([k, v]) => `<option value="${k}"${k === qa.tipo ? ' selected' : ''}>${esc(oc ? v : v.t)}</option>`).join('');
        $('qaSt').innerHTML = '<option value="">Todas</option>' + Object.entries(oc ? OC_ST : CK_RES).map(([k, v]) => `<option value="${k}"${k === qa.st ? ' selected' : ''}>${esc(v.t)}</option>`).join('');
        const rows = qaRows();
        if (qa.sel && !rows.some(r => r.id === qa.sel)) qa.sel = null;
        if (!qa.sel && rows.length) qa.sel = rows[0].id;
        const thead = g.querySelector('thead'), tb = g.querySelector('tbody');
        if (oc) {
            thead.innerHTML = '<tr><th class="num">Nº</th><th>Data</th><th>Situação</th><th>Gravidade</th><th>Tipo</th><th>Fornecedor</th><th>Placa</th><th>NF</th><th>Produto</th><th class="num">Qtd.</th><th>Ação</th><th>Descrição</th><th>Fotos</th><th>Usuário</th></tr>';
            tb.innerHTML = rows.length ? rows.map(o => `<tr data-id="${esc(o.id)}" class="${o.id === qa.sel ? 'sel' : ''}">
                <td class="num">${esc(o.numero || '')}</td><td>${fmtDT(o.data)}</td>
                <td><span class="sx-st ${(OC_ST[o.status] || {}).cls || ''}">${esc((OC_ST[o.status] || {}).t || o.status)}</span></td>
                <td><span class="sx-st ${(OC_GRAV[o.gravidade] || {}).cls || ''}">${esc((OC_GRAV[o.gravidade] || {}).t || '')}</span></td>
                <td>${esc(OC_TIPOS[o.tipo] || o.tipo)}</td><td>${esc(o.fornecedor || '')}</td><td>${esc(o.placa || '')}</td><td>${esc(o.nf || '')}</td>
                <td>${esc(o.produto || '')}</td><td class="num">${o.qtd ? esc(o.qtd) + ' ' + esc(o.unidade || '') : ''}</td><td>${esc(o.acao || '')}</td>
                <td class="awx-clip">${esc(o.descricao || '')}</td><td>${(o.fotos || []).length ? '<i class="fas fa-camera"></i> ' + o.fotos.length : ''}</td><td>${esc(String(o.criadoPor || '').toUpperCase())}</td></tr>`).join('')
                : `<tr class="empty"><td colspan="14">${all('ocorrencias').length ? 'Nenhum registro com esses filtros.' : 'Nenhuma ocorrência registrada. Use o + ou o botão direito no cartão do pátio.'}</td></tr>`;
            const ab = rows.filter(o => o.status !== 'ENCERRADA').length;
            $('qaFoot').innerHTML = `<span>${rows.length} registro(s)</span><span>Em aberto: <b>${ab}</b></span><span>Críticas: <b>${rows.filter(o => o.gravidade === 'CRITICA').length}</b></span>`;
        } else {
            thead.innerHTML = '<tr><th>Data</th><th>Resultado</th><th>Placa</th><th>Fornecedor</th><th>Carga</th><th class="num">Temp. (°C)</th><th>Lacre</th><th>Itens com problema</th><th>Ocorrência</th><th>Usuário</th></tr>';
            tb.innerHTML = rows.length ? rows.map(c => {
                const nao = CK_ITENS.filter(i => (c.itens || {})[i.k] === 'N').map(i => i.t);
                return `<tr data-id="${esc(c.id)}" class="${c.id === qa.sel ? 'sel' : ''}"><td>${fmtDT(c.data)}</td>
                <td><span class="sx-st ${(CK_RES[c.resultado] || {}).cls || ''}">${esc((CK_RES[c.resultado] || {}).t || '')}</span></td>
                <td>${esc(c.placa || '')}</td><td>${esc(c.fornecedor || '')}</td><td>${esc((CK_CARGA[c.carga] || {}).t || '')}</td>
                <td class="num">${c.temperatura === '' || c.temperatura == null ? '' : esc(String(c.temperatura).replace('.', ','))}</td><td>${esc(c.lacreNum || '')}</td>
                <td class="awx-clip">${esc(nao.join('; ') || (c.tempFora ? 'Temperatura fora da faixa' : ''))}</td>
                <td>${c.ocorrenciaId ? '<i class="fas fa-link"></i> ' + esc((all('ocorrencias').find(o => o.id === c.ocorrenciaId) || {}).numero || 'sim') : ''}</td>
                <td>${esc(String(c.criadoPor || '').toUpperCase())}</td></tr>`;
            }).join('') : `<tr class="empty"><td colspan="10">${all('checklists').length ? 'Nenhum registro com esses filtros.' : 'Nenhum checklist feito. Use o + ou o botão direito no cartão do pátio.'}</td></tr>`;
            $('qaFoot').innerHTML = `<span>${rows.length} registro(s)</span><span>Aprovados: <b>${rows.filter(c => c.resultado === 'APROVADO').length}</b></span><span>Com ressalva: <b>${rows.filter(c => c.resultado === 'RESSALVA').length}</b></span><span>Reprovados: <b>${rows.filter(c => c.resultado === 'REPROVADO').length}</b></span>`;
        }
        $('qaCount').textContent = rows.length;
        $('qaOpen').disabled = !qa.sel; $('qaPrint').disabled = !qa.sel; $('qaDel').disabled = !qa.sel || !canManage();
    }

    function fillFromTruck(id, prefix) {
        const t = arr('patioData').find(x => x.id === id);
        if (!t) return;
        const set = (k, v) => { const el = $(prefix + k); if (el && v != null && !el.value) el.value = v; };
        set('Placa', t.placa); set('Forn', String(supplierOf(t)).toUpperCase());
        set('Nf', truckNfs(t).join(', ')); set('Prod', truckProducts(t)[0]);
    }

    // Fotos ficam em base64 dentro da linha aw_ocorrencias do app_data (a coleção
    // inteira vai em cada salvamento, no tempo real e no localStorage). Por isso:
    // no máximo 2 fotos de 600 px (JPEG ~0,6) por ocorrência e um teto para a coleção.
    const FOTO_MAX = 2, FOTO_PX = 600, FOTO_Q = 0.6;
    const OC_ITEM_MAX = 300 * 1024;          // uma ocorrência (texto + fotos)
    const OC_TOTAL_MAX = 2.5 * 1024 * 1024;  // a coleção inteira
    // Só aceita imagem gerada pelo próprio sistema (evita HTML injetado por dado adulterado)
    const safeImg = (s) => (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(s || '')) || (AW.anexos && AW.anexos.isStorageUrl(s)) ? s : '');

    function readPhoto(file) {
        return new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onerror = reject;
            r.onload = () => {
                const img = new Image();
                img.onerror = reject;
                img.onload = () => {
                    const k = Math.min(1, FOTO_PX / Math.max(img.width, img.height));
                    const c = document.createElement('canvas');
                    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
                    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                    resolve(c.toDataURL('image/jpeg', FOTO_Q));
                };
                img.src = r.result;
            };
            r.readAsDataURL(file);
        });
    }

    function nextOcNumber() {
        const n = all('ocorrencias').reduce((m, o) => Math.max(m, Number(o.numero) || 0), 0);
        return n + 1;
    }

    function ocorrenciaForm(o, preset) {
        const isNew = !o;
        o = o ? JSON.parse(JSON.stringify(o)) : Object.assign({ id: '', data: nowBR(), tipo: 'AVARIA', gravidade: 'MEDIA', status: 'ABERTA', patioId: '', placa: '', fornecedor: '', nf: '', produto: '', lote: '', validade: '', qtd: '', unidade: 'UN', temperatura: '', descricao: '', acao: '', responsavel: '', tratativa: '', fotos: [] }, preset || {});
        let fotos = (o.fotos || []).map(safeImg).filter(Boolean);
        const ok = modal(isNew ? 'Registrar ocorrência no recebimento' : `Ocorrência nº ${o.numero || ''}`, `
            <div class="sk-form">
                <label class="sk-field"><span>Tipo</span><select id="ofTipo">${Object.entries(OC_TIPOS).map(([k, v]) => `<option value="${k}"${k === o.tipo ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
                <label class="sk-field"><span>Gravidade</span><select id="ofGrav">${Object.entries(OC_GRAV).map(([k, v]) => `<option value="${k}"${k === o.gravidade ? ' selected' : ''}>${esc(v.t)}</option>`).join('')}</select></label>
                <label class="sk-field sk-span2"><span>Veículo no pátio</span><select id="ofTruck">${truckOptions(o.patioId)}</select></label>
                <label class="sk-field"><span>Placa</span><input id="ofPlaca" value="${esc(o.placa)}" maxlength="8"></label>
                <label class="sk-field"><span>Nota fiscal</span><input id="ofNf" value="${esc(o.nf)}"></label>
                <label class="sk-field sk-span2"><span>Fornecedor</span><input id="ofForn" list="ofFornList" value="${esc(o.fornecedor)}" autocomplete="off">${datalist('ofFornList', arr('suppliersData').map(s => s.nome))}</label>
                <label class="sk-field sk-span2"><span>Produto</span><input id="ofProd" list="ofProdList" value="${esc(o.produto)}" autocomplete="off">${datalist('ofProdList', arr('productsData').map(p => p.nome || p.descricao || p.desc))}</label>
                <label class="sk-field"><span>Lote</span><input id="ofLote" value="${esc(o.lote)}"></label>
                <label class="sk-field"><span>Validade</span><input type="date" id="ofVal" value="${esc(o.validade)}"></label>
                <label class="sk-field"><span>Quantidade afetada</span><div class="awx-inline"><input id="ofQtd" inputmode="decimal" value="${esc(o.qtd)}"><select id="ofUn">${['UN', 'CX', 'KG', 'SC', 'FD', 'PCT', 'L', 'PLT'].map(u => `<option${u === o.unidade ? ' selected' : ''}>${u}</option>`).join('')}</select></div></label>
                <label class="sk-field"><span>Temperatura medida (°C)</span><input id="ofTemp" inputmode="decimal" value="${esc(o.temperatura)}"></label>
                <label class="sk-field sk-span2"><span>O que aconteceu</span><textarea id="ofDesc" rows="3" class="awx-ta" placeholder="Descreva o problema encontrado">${esc(o.descricao)}</textarea></label>
                <label class="sk-field"><span>Ação imediata</span><select id="ofAcao"><option value="">---</option>${OC_ACAO.map(a => `<option${a === o.acao ? ' selected' : ''}>${esc(a)}</option>`).join('')}</select></label>
                <label class="sk-field"><span>Situação</span><select id="ofSt">${Object.entries(OC_ST).map(([k, v]) => `<option value="${k}"${k === o.status ? ' selected' : ''}>${esc(v.t)}</option>`).join('')}</select></label>
                <label class="sk-field"><span>Responsável pela tratativa</span><input id="ofResp" value="${esc(o.responsavel)}"></label>
                <label class="sk-field"><span>Fotos (até ${FOTO_MAX})</span><input type="file" id="ofFotos" accept="image/*" capture="environment" multiple></label>
                <div class="sk-span2 awx-photos" id="ofThumbs"></div>
                <label class="sk-field sk-span2"><span>Tratativa / retorno do fornecedor</span><textarea id="ofTrat" rows="2" class="awx-ta">${esc(o.tratativa)}</textarea></label>
                ${o.id ? `<div class="sk-span2 sk-note">Registrada em ${fmtDT(o.data)} por ${esc(o.criadoPor || '---')}${o.encerradaEm ? ` · encerrada em ${fmtDT(o.encerradaEm)} por ${esc(o.encerradaPor || '')}` : ''}</div>` : ''}
            </div>`,
            `${!isNew && canManage() ? '<button class="sk-btn danger" id="ofDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}${!isNew ? '<button class="sk-btn" id="ofPrint"><i class="fas fa-print"></i> Imprimir</button>' : ''}<span style="flex:1"></span><button class="sk-btn" id="ofCancel">Cancelar</button><button class="sk-btn primary" id="ofSave"><i class="fas fa-floppy-disk"></i> Salvar</button>`, true);
        if (!ok) return;
        const thumbs = () => {
            $('ofThumbs').innerHTML = fotos.map((f, i) => `<div class="awx-photo"><img src="${safeImg(f)}" alt="Foto ${i + 1}"><button type="button" class="sk-icon" data-rmfoto="${i}" title="Remover foto"><i class="fas fa-xmark"></i></button></div>`).join('');
        };
        thumbs();
        $('ofThumbs').onclick = (e) => { const b = e.target.closest('[data-rmfoto]'); if (b) { fotos.splice(Number(b.dataset.rmfoto), 1); thumbs(); } };
        $('ofFotos').onchange = async (e) => {
            const picked = [...e.target.files];
            const files = picked.slice(0, Math.max(0, FOTO_MAX - fotos.length));
            if (picked.length > files.length) toast(`Cada ocorrência guarda no máximo ${FOTO_MAX} fotos.`, 'warn');
            for (const f of files) { try { const p = safeImg(await readPhoto(f)); if (p) fotos.push(p); } catch (err) { toast('Não foi possível ler a foto ' + f.name, 'warn'); } }
            e.target.value = '';
            thumbs();
        };
        $('ofTruck').onchange = () => fillFromTruck($('ofTruck').value, 'of');
        if (isNew && o.patioId) fillFromTruck(o.patioId, 'of');
        $('ofCancel').onclick = closeModal;
        if ($('ofPrint')) $('ofPrint').onclick = () => printOcorrencia(o);
        if ($('ofDel')) $('ofDel').onclick = () => {
            if (!confirm('Excluir esta ocorrência? Não dá para desfazer.')) return;
            removeItem('ocorrencias', o.id); qa.sel = null; closeModal(); rerender(); toast('Ocorrência excluída.', 'ok');
        };
        $('ofSave').onclick = () => {
            const desc = $('ofDesc').value.trim();
            if (!desc) return toast('Descreva o que aconteceu.', 'warn');
            const st = $('ofSt').value;
            const item = Object.assign(o, {
                id: o.id || newId('OC'), numero: o.numero || nextOcNumber(), data: o.data || nowBR(),
                tipo: $('ofTipo').value, gravidade: $('ofGrav').value, patioId: $('ofTruck').value,
                placa: $('ofPlaca').value.trim().toUpperCase(), nf: $('ofNf').value.trim(), fornecedor: $('ofForn').value.trim().toUpperCase(),
                produto: $('ofProd').value.trim().toUpperCase(), lote: $('ofLote').value.trim(), validade: $('ofVal').value,
                qtd: $('ofQtd').value.trim(), unidade: $('ofUn').value, temperatura: $('ofTemp').value.trim(),
                descricao: desc, acao: $('ofAcao').value, status: st, responsavel: $('ofResp').value.trim(), tratativa: $('ofTrat').value.trim(),
                fotos, criadoPor: o.criadoPor || user()
            });
            if (st === 'ENCERRADA' && !item.encerradaEm) { item.encerradaEm = nowBR(); item.encerradaPor = user(); }
            if (st !== 'ENCERRADA') { delete item.encerradaEm; delete item.encerradaPor; }
            const size = JSON.stringify(item).length;
            if (size > OC_ITEM_MAX) return toast('As fotos ficaram grandes demais. Remova alguma.', 'warn');
            if (fotos.length) {
                const outras = JSON.stringify(all('ocorrencias').filter(x => x.id !== item.id)).length;
                if (outras + size > OC_TOTAL_MAX) return toast('O espaço de fotos das ocorrências acabou. Salve sem fotos ou remova fotos de ocorrências encerradas.', 'warn');
            }
            upsert('ocorrencias', item);
            if (preset && preset.checklistId) {
                const c = all('checklists').find(x => x.id === preset.checklistId);
                if (c) upsert('checklists', Object.assign(c, { ocorrenciaId: item.id }));
            }
            qa.sel = item.id; closeModal(); rerender();
            toast(`Ocorrência nº ${item.numero} salva.`, 'ok');
        };
    }

    function checklistForm(c, preset) {
        const isNew = !c;
        c = c ? JSON.parse(JSON.stringify(c)) : Object.assign({ id: '', data: nowBR(), patioId: '', placa: '', fornecedor: '', carga: 'SECA', temperatura: '', lacreNum: '', itens: {}, obs: '' }, preset || {});
        const ok = modal(isNew ? 'Checklist de recebimento do veículo' : 'Checklist do veículo ' + (c.placa || ''), `
            <div class="sk-form">
                <label class="sk-field sk-span2"><span>Veículo no pátio</span><select id="cfTruck">${truckOptions(c.patioId)}</select></label>
                <label class="sk-field"><span>Placa</span><input id="cfPlaca" value="${esc(c.placa)}" maxlength="8"></label>
                <label class="sk-field"><span>Fornecedor</span><input id="cfForn" list="cfFornList" value="${esc(c.fornecedor)}" autocomplete="off">${datalist('cfFornList', arr('suppliersData').map(s => s.nome))}</label>
                <label class="sk-field"><span>Tipo de carga</span><select id="cfCarga">${Object.entries(CK_CARGA).map(([k, v]) => `<option value="${k}"${k === c.carga ? ' selected' : ''}>${esc(v.t)}</option>`).join('')}</select></label>
                <label class="sk-field"><span>Temperatura do baú (°C)</span><input id="cfTemp" inputmode="decimal" value="${esc(c.temperatura)}"></label>
                <label class="sk-field"><span>Nº do lacre</span><input id="cfLacre" value="${esc(c.lacreNum)}"></label>
                <div class="sk-field"><span>Resultado</span><div id="cfRes" class="awx-res"></div></div>
                <div class="sk-span2 awx-ck">
                    <div class="awx-ck-head"><span>Item verificado</span><span>Sim</span><span>Não</span><span>N/A</span></div>
                    ${CK_ITENS.map(i => { const v = (c.itens || {})[i.k] || ''; return `<div class="awx-ck-row"><span>${esc(i.t)}${i.crit ? ' <em>crítico</em>' : ''}</span>${['S', 'N', 'NA'].map(o => `<label><input type="radio" name="ck_${i.k}" value="${o}"${v === o ? ' checked' : ''}></label>`).join('')}</div>`; }).join('')}
                </div>
                <label class="sk-field sk-span2"><span>Observação</span><textarea id="cfObs" rows="2" class="awx-ta">${esc(c.obs)}</textarea></label>
                ${c.id ? `<div class="sk-span2 sk-note">Feito em ${fmtDT(c.data)} por ${esc(c.criadoPor || '---')}</div>` : ''}
            </div>`,
            `${!isNew && canManage() ? '<button class="sk-btn danger" id="cfDel"><i class="fas fa-trash"></i> Excluir</button>' : ''}${!isNew ? '<button class="sk-btn" id="cfPrint"><i class="fas fa-print"></i> Imprimir</button>' : ''}<button class="sk-btn" id="cfAllOk" title="Marca Sim em todos os itens ainda vazios">Tudo conforme</button><span style="flex:1"></span><button class="sk-btn" id="cfCancel">Cancelar</button><button class="sk-btn primary" id="cfSave"><i class="fas fa-floppy-disk"></i> Salvar</button>`, true);
        if (!ok) return;
        const read = () => {
            const itens = {};
            CK_ITENS.forEach(i => { const r = document.querySelector(`input[name="ck_${i.k}"]:checked`); itens[i.k] = r ? r.value : ''; });
            const carga = $('cfCarga').value, faixa = CK_CARGA[carga];
            const tRaw = $('cfTemp').value.trim().replace(',', '.');
            const temp = tRaw === '' ? null : parseFloat(tRaw);
            const tempFora = temp != null && !isNaN(temp) && ((faixa.min != null && temp < faixa.min) || (faixa.max != null && temp > faixa.max));
            const naoCrit = CK_ITENS.some(i => i.crit && itens[i.k] === 'N');
            const nao = CK_ITENS.some(i => itens[i.k] === 'N');
            const faltando = CK_ITENS.filter(i => !itens[i.k]).length;
            const resultado = naoCrit || tempFora ? 'REPROVADO' : nao ? 'RESSALVA' : 'APROVADO';
            return { itens, carga, temperatura: tRaw, tempFora, resultado, faltando, semTemp: carga !== 'SECA' && temp == null };
        };
        const showRes = () => {
            const r = read();
            const m = CK_RES[r.resultado];
            $('cfRes').innerHTML = `<span class="sk-chip ${m.cls}">${esc(m.t)}</span>${r.tempFora ? ' <small class="danger">temperatura fora da faixa</small>' : ''}${r.faltando ? ` <small>${r.faltando} item(ns) sem resposta</small>` : ''}`;
        };
        document.querySelectorAll('#skModalBody input, #skModalBody select').forEach(el => el.addEventListener('change', showRes));
        $('cfTemp').addEventListener('input', showRes);
        showRes();
        $('cfTruck').onchange = () => fillFromTruck($('cfTruck').value, 'cf');
        if (isNew && c.patioId) fillFromTruck(c.patioId, 'cf');
        $('cfAllOk').onclick = () => { CK_ITENS.forEach(i => { if (!document.querySelector(`input[name="ck_${i.k}"]:checked`)) { const r = document.querySelector(`input[name="ck_${i.k}"][value="S"]`); if (r) r.checked = true; } }); showRes(); };
        $('cfCancel').onclick = closeModal;
        if ($('cfPrint')) $('cfPrint').onclick = () => printChecklist(c);
        if ($('cfDel')) $('cfDel').onclick = () => {
            if (!confirm('Excluir este checklist? Não dá para desfazer.')) return;
            removeItem('checklists', c.id); qa.sel = null; closeModal(); rerender(); toast('Checklist excluído.', 'ok');
        };
        $('cfSave').onclick = () => {
            const r = read();
            if (r.faltando) return toast(`Responda todos os itens (faltam ${r.faltando}).`, 'warn');
            if (r.semTemp) return toast('Para carga refrigerada ou congelada, informe a temperatura do baú.', 'warn');
            const item = Object.assign(c, {
                id: c.id || newId('CK'), data: c.data || nowBR(), patioId: $('cfTruck').value,
                placa: $('cfPlaca').value.trim().toUpperCase(), fornecedor: $('cfForn').value.trim().toUpperCase(),
                carga: r.carga, temperatura: r.temperatura, tempFora: r.tempFora, lacreNum: $('cfLacre').value.trim(),
                itens: r.itens, resultado: r.resultado, obs: $('cfObs').value.trim(), criadoPor: c.criadoPor || user()
            });
            upsert('checklists', item);
            qa.sel = item.id; closeModal(); rerender();
            toast(`Checklist salvo: ${CK_RES[item.resultado].t}.`, item.resultado === 'APROVADO' ? 'ok' : item.resultado === 'RESSALVA' ? 'warn' : 'danger');
            if (item.resultado !== 'APROVADO' && !item.ocorrenciaId && confirm('O veículo teve problema no checklist. Registrar uma ocorrência agora?')) {
                const probs = [];
                const naoOk = CK_ITENS.filter(i => item.itens[i.k] === 'N').map(i => i.t.toLowerCase());
                if (item.tempFora) probs.push(`temperatura do baú ${String(item.temperatura).replace('.', ',')} °C, fora da faixa (${CK_CARGA[item.carga].t})`);
                if (naoOk.length) probs.push('itens não conformes: ' + naoOk.join('; '));
                ocorrenciaForm(null, {
                    checklistId: item.id, patioId: item.patioId, placa: item.placa, fornecedor: item.fornecedor,
                    tipo: item.tempFora ? 'TEMPERATURA' : 'HIGIENE', gravidade: item.resultado === 'REPROVADO' ? 'ALTA' : 'MEDIA',
                    temperatura: item.temperatura, descricao: 'Checklist do veículo reprovado ou com ressalva. ' + probs.map(x => x.charAt(0).toUpperCase() + x.slice(1)).join('. ') + '.'
                });
            }
        };
    }

    function printOcorrencia(o) {
        const row = (k, v) => `<tr><th>${k}</th><td>${v || '---'}</td></tr>`;
        printHtml('Ocorrência ' + (o.numero || ''), `<h1>Registro de não conformidade no recebimento nº ${esc(o.numero || '')}</h1>
            <div class="sub">${fmtDT(o.data)} · registrada por ${esc(o.criadoPor || '')}</div>
            <table>${row('Tipo', esc(OC_TIPOS[o.tipo] || o.tipo))}${row('Gravidade', esc((OC_GRAV[o.gravidade] || {}).t))}${row('Situação', esc((OC_ST[o.status] || {}).t))}
            ${row('Fornecedor', esc(o.fornecedor))}${row('Placa', esc(o.placa))}${row('Nota fiscal', esc(o.nf))}${row('Produto', esc(o.produto))}
            ${row('Lote / validade', esc(o.lote) + (o.validade ? ' · ' + fmtDate(o.validade) : ''))}${row('Quantidade afetada', o.qtd ? esc(o.qtd + ' ' + (o.unidade || '')) : '')}
            ${row('Temperatura medida', o.temperatura ? esc(o.temperatura) + ' °C' : '')}${row('Descrição', esc(o.descricao).replace(/\n/g, '<br>'))}
            ${row('Ação imediata', esc(o.acao))}${row('Responsável', esc(o.responsavel))}${row('Tratativa', esc(o.tratativa).replace(/\n/g, '<br>'))}</table>
            ${(o.fotos || []).map(safeImg).filter(Boolean).length ? `<h2>Fotos</h2>${o.fotos.map(safeImg).filter(Boolean).map(f => `<img src="${f}">`).join('')}` : ''}
            <div class="sign"><div>Conferente / recebimento</div><div>Qualidade</div><div>Motorista / transportadora</div></div>`);
    }
    function printChecklist(c) {
        printHtml('Checklist ' + (c.placa || ''), `<h1>Checklist de recebimento do veículo</h1>
            <div class="sub">${fmtDT(c.data)} · feito por ${esc(c.criadoPor || '')}</div>
            <table><tr><th>Placa</th><td>${esc(c.placa)}</td></tr><tr><th>Fornecedor</th><td>${esc(c.fornecedor)}</td></tr>
            <tr><th>Tipo de carga</th><td>${esc((CK_CARGA[c.carga] || {}).t)}</td></tr><tr><th>Temperatura do baú</th><td>${c.temperatura ? esc(c.temperatura) + ' °C' : '---'}${c.tempFora ? ' <span class="bad">fora da faixa</span>' : ''}</td></tr>
            <tr><th>Nº do lacre</th><td>${esc(c.lacreNum || '---')}</td></tr><tr><th>Resultado</th><td class="${c.resultado === 'REPROVADO' ? 'bad' : 'ok'}">${esc((CK_RES[c.resultado] || {}).t)}</td></tr></table>
            <h2>Itens verificados</h2><table>${CK_ITENS.map(i => { const v = (c.itens || {})[i.k]; return `<tr><th>${esc(i.t)}</th><td class="${v === 'N' ? 'bad' : ''}">${v === 'S' ? 'Sim' : v === 'N' ? 'Não' : v === 'NA' ? 'Não se aplica' : '---'}</td></tr>`; }).join('')}</table>
            ${c.obs ? `<h2>Observação</h2><p>${esc(c.obs)}</p>` : ''}
            <div class="sign"><div>Conferente</div><div>Motorista</div></div>`);
    }

    function printComprovante(id) {
        const t = arr('patioData').find(x => x.id === id);
        if (!t) return;
        const ck = all('checklists').filter(c => c.patioId === id).sort((a, b) => String(b.data).localeCompare(String(a.data)))[0];
        const ocs = all('ocorrencias').filter(o => o.patioId === id);
        const map = arr('mapData').find(m => m.id === id || String(m.id).startsWith(id + '_')) || arr('mapData').find(m => plateKey(m.placa) === plateKey(t.placa) && m.date === String(t.chegada).slice(0, 10));
        const pes = arr('mpData').find(m => m.id === id);
        const row = (k, v) => `<tr><th>${k}</th><td>${v || '---'}</td></tr>`;
        printHtml('Comprovante de entrada ' + (t.placa || ''), `<h1>Comprovante de entrada de veículo</h1>
            <div class="sub">${esc(MARCA() ? MARCA().nome() : '')} · Recebimento</div>
            <div class="box"><div>Senha</div><div class="big">${esc(t.sequencia || '-')}</div></div>
            <div class="box"><div>Placa</div><div class="big">${esc(t.placa || '-')}</div></div>
            <table>${row('Fornecedor', esc(supplierOf(t)))}${row('Transportadora / empresa', esc(t.empresa))}${row('Destino', esc(t.localSpec || t.local))}
            ${row('Situação', esc(t.status))}${row('Chegada', fmtDT(t.chegada))}${row('Chamado', t.chamadoEm ? fmtDT(t.chamadoEm) : '')}${row('Entrada', t.entrada ? fmtDT(t.entrada) : '')}${row('Saída', t.saida ? fmtDT(t.saida) : '')}
            ${row('Tempo de espera', t.entrada ? fmtMin(mins(t.chegada, t.entrada)) : '')}${row('Tempo na doca', t.entrada && t.saida ? fmtMin(mins(t.entrada, t.saida)) : '')}
            ${row('Notas fiscais', esc(truckNfs(t).join(', ')))}${row('Produtos', esc(truckProducts(t).join('; ')))}${row('Laudo', t.comLaudo ? 'Com laudo' : 'Sem laudo')}
            ${row('Liberado por', esc(t.releasedBy))}${row('Checklist do veículo', ck ? esc((CK_RES[ck.resultado] || {}).t) + ' em ' + fmtDT(ck.data) : 'Não feito')}
            ${row('Mapa cego', map ? (map.launched ? 'Lançado' : 'Em conferência') + (map.divergence ? ' · com divergência' : '') : '')}
            ${row('Pesagem', pes && pes.liq ? `Líquido ${Number(pes.liq).toLocaleString('pt-BR')} kg · NF ${Number(pes.pesoNF || 0).toLocaleString('pt-BR')} kg` : '')}
            ${row('Ocorrências', ocs.length ? ocs.map(o => 'nº ' + esc(o.numero) + ' ' + esc(OC_TIPOS[o.tipo] || o.tipo)).join('; ') : 'Nenhuma')}</table>
            <div class="sign"><div>Portaria / recebimento</div><div>Motorista</div></div>`);
    }
    AW.printComprovanteEntrada = printComprovante;

    function bindQualidade(v) {
        const apply = () => { qa.de = $('qaDe').value; qa.ate = $('qaAte').value; qa.tipo = $('qaTipo').value; qa.st = $('qaSt').value; qa.forn = $('qaForn').value.trim(); renderQualidade(); };
        $('qaApply').onclick = apply;
        ['qaDe', 'qaAte', 'qaTipo', 'qaSt'].forEach(id => { $(id).onchange = apply; });
        $('qaForn').onkeydown = (e) => { if (e.key === 'Enter') apply(); };
        $('qaClear').onclick = (e) => { e.preventDefault(); Object.assign(qa, { de: '', ate: '', tipo: '', st: '', forn: '' }); renderQualidade(); };
        $('qaBusca').oninput = () => { qa.q = $('qaBusca').value; renderQualidade(); };
        $('qaRefresh').onclick = renderQualidade;
        const cur = () => (qa.mode === 'oc' ? all('ocorrencias') : all('checklists')).find(x => x.id === qa.sel);
        const open = () => { const x = cur(); if (!x) return; if (qa.mode === 'oc') ocorrenciaForm(x); else checklistForm(x); };
        $('qaOpen').onclick = open;
        $('qaNew').onclick = () => (qa.mode === 'oc' ? ocorrenciaForm() : checklistForm());
        $('qaPrint').onclick = () => { const x = cur(); if (!x) return; if (qa.mode === 'oc') printOcorrencia(x); else printChecklist(x); };
        $('qaDel').onclick = () => {
            const x = cur(); if (!x || !canManage()) return;
            if (!confirm('Excluir o registro selecionado? Não dá para desfazer.')) return;
            removeItem(qa.mode === 'oc' ? 'ocorrencias' : 'checklists', x.id); qa.sel = null; renderQualidade();
        };
        $('qaExport').onclick = () => {
            const rows = qaRows();
            if (qa.mode === 'oc') csv('ocorrencias', ['Nº', 'Data', 'Situação', 'Gravidade', 'Tipo', 'Fornecedor', 'Placa', 'NF', 'Produto', 'Lote', 'Validade', 'Qtd.', 'Un.', 'Temp.', 'Ação', 'Descrição', 'Tratativa', 'Usuário'],
                rows.map(o => [o.numero, fmtDT(o.data), (OC_ST[o.status] || {}).t, (OC_GRAV[o.gravidade] || {}).t, OC_TIPOS[o.tipo], o.fornecedor, o.placa, o.nf, o.produto, o.lote, o.validade ? fmtDate(o.validade) : '', o.qtd, o.unidade, o.temperatura, o.acao, o.descricao, o.tratativa, o.criadoPor]));
            else csv('checklists-veiculo', ['Data', 'Resultado', 'Placa', 'Fornecedor', 'Carga', 'Temp.', 'Lacre'].concat(CK_ITENS.map(i => i.t), ['Obs.', 'Usuário']),
                rows.map(c => [fmtDT(c.data), (CK_RES[c.resultado] || {}).t, c.placa, c.fornecedor, (CK_CARGA[c.carga] || {}).t, c.temperatura, c.lacreNum].concat(CK_ITENS.map(i => ({ S: 'Sim', N: 'Não', NA: 'N/A' }[(c.itens || {})[i.k]] || '')), [c.obs, c.criadoPor])));
        };
        v.addEventListener('click', (e) => {
            const m = e.target.closest('[data-qamode]');
            if (m) { qa.mode = m.dataset.qamode; qa.sel = null; qa.tipo = ''; qa.st = ''; renderQualidade(); return; }
            const tr = e.target.closest('#qaGrid tbody tr[data-id]');
            if (tr) { qa.sel = tr.dataset.id; v.querySelectorAll('#qaGrid tbody tr.sel').forEach(r => r.classList.remove('sel')); tr.classList.add('sel'); $('qaOpen').disabled = false; $('qaPrint').disabled = false; $('qaDel').disabled = !canManage(); }
        });
        v.addEventListener('dblclick', (e) => { if (e.target.closest('#qaGrid tbody tr[data-id]')) open(); });
    }

    // =====================================================================
    // TELAS: registro, abas, busca, página inicial e permissões
    // =====================================================================
    const EXTRA = {
        'agenda':      { title: 'Agenda de Recebimento',      group: 'Recebimento', icon: 'fa-calendar-days',    desc: 'Docas e horários previstos pelos pedidos', base: ['patio', 'pedidos'], html: agendaHtml, bind: bindAgenda, render: renderAgenda },
        'qualidade':   { title: 'Qualidade no Recebimento',   group: 'Conferência', icon: 'fa-clipboard-list',   desc: 'Checklist do veículo e ocorrências', base: ['patio', 'mapas'], html: qualidadeHtml, bind: bindQualidade, render: renderQualidade },
        'indicadores': { title: 'Indicadores de Recebimento', group: 'Gestão',      icon: 'fa-gauge-high',       desc: 'Espera, doca, divergências e fornecedores', base: ['relatorios', 'dashboard'], html: indicadoresHtml, bind: bindIndicadores, render: renderIndicadores },
        'painel-tv':   { title: 'Painel do Pátio (TV)',       group: 'Logística',   icon: 'fa-tv',               desc: 'Fila e chamadas em tela cheia', base: ['patio'], action: openTv }
    };
    AW.extras = { views: EXTRA, openTv, printComprovante };

    let origAllowed = null;
    function allowed(view) {
        const m = EXTRA[view];
        if (!m) return true;
        // Plano da empresa (AWTenant.modulos); sem erp-permissoes/empresa = liberado
        const P = window.AW && window.AW.perm;
        if (P && typeof P.telaNoPlano === 'function' && P.telaNoPlano(view) === false) return false;
        const f = origAllowed || window.isViewAllowed;
        if (typeof f !== 'function') return true;
        return m.base.some(b => { try { return f.call(window, b); } catch (e) { return true; } });
    }

    function ensureSection(view) {
        let sec = $('view-' + view);
        if (sec) return sec;
        const m = EXTRA[view];
        const anchor = $('view-patio');
        if (!anchor || !m.html) return null;
        sec = document.createElement('div');
        sec.id = 'view-' + view;
        sec.className = 'view-section sk-view awx-view';
        sec.innerHTML = m.html();
        anchor.parentNode.appendChild(sec);
        sec.addEventListener('click', (e) => {
            if (e.target.closest('[data-ftoggle]')) { const l = sec.querySelector('.sx-layout'); if (l) l.classList.toggle('nofilter'); }
        });
        m.bind(sec);
        sectionObserver.observe(sec, { attributes: true, attributeFilter: ['class'] });
        return sec;
    }

    // ---- Abas das telas novas (ao lado das abas da casca) ----
    const XT_KEY = 'aw_extra_tabs_v1';
    let xTabs = [];
    let xActive = null;
    try { const s = JSON.parse(sessionStorage.getItem(XT_KEY) || 'null'); if (s) { xTabs = (s.tabs || []).filter(v => EXTRA[v] && !EXTRA[v].action); xActive = s.active || null; } } catch (e) { /* nada salvo */ }
    const saveX = () => { try { sessionStorage.setItem(XT_KEY, JSON.stringify({ tabs: xTabs, active: xActive })); } catch (e) { /* sem espaço */ } };

    const sectionObserver = new MutationObserver(() => {
        if (xActive) {
            const s = $('view-' + xActive);
            if (!s || !s.classList.contains('active')) { xActive = null; saveX(); renderXTabs(); }
        }
    });

    let painting = false;
    function renderXTabs() {
        const bar = $('erpTabs');
        if (!bar) return;
        painting = true;
        bar.querySelectorAll('.awx-tab').forEach(t => t.remove());
        xTabs.forEach(v => {
            const m = EXTRA[v];
            const el = document.createElement('div');
            el.className = 'awx-tab' + (v === xActive ? ' active' : '');
            el.dataset.xview = v;
            el.setAttribute('role', 'tab');
            el.title = m.group + ' / ' + m.title;
            el.innerHTML = `<i class="fas ${m.icon} tab-ico"></i><span>${esc(m.title)}</span><span class="tab-close" data-xclose="${v}" title="Fechar"><i class="fas fa-xmark"></i></span>`;
            bar.appendChild(el);
        });
        if (xActive) {
            bar.querySelectorAll('.erp-tab.active').forEach(t => t.classList.remove('active'));
            const h = $('erpTabHome'); if (h) h.classList.remove('active');
            const a = bar.querySelector('.awx-tab.active'); if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        const all2 = $('erpCloseAll'); if (all2 && xTabs.length) all2.disabled = false;
        painting = false;
    }

    function openExtra(view) {
        const m = EXTRA[view];
        if (!allowed(view)) { toast('Acesso negado: você não tem permissão para esta tela.', 'danger'); return; }
        if (m.action) { m.action(); return; }
        const sec = ensureSection(view);
        if (!sec) return;
        document.querySelectorAll('.view-section.active').forEach(s => { if (s !== sec) s.classList.remove('active'); });
        document.querySelectorAll('.menu-item.active, .user-footer.active').forEach(a => a.classList.remove('active'));
        const link = $('awxMenu-' + view); if (link) link.classList.add('active');
        const home = $('erpHome'); if (home) home.hidden = true;
        document.body.classList.remove('erp-at-home');
        const side = document.querySelector('.main-sidebar'); if (side) side.classList.remove('show-mobile');
        // Botões flutuantes globais (pesagem, carregamento) são das telas da casca
        document.querySelectorAll('.fab-global').forEach(f => { f.style.display = 'none'; });
        xActive = view;
        if (!xTabs.includes(view)) xTabs.push(view);
        sec.classList.add('active');
        saveX();
        renderXTabs();
        if ($('bcModule')) $('bcModule').textContent = m.group;
        if ($('pageTitle')) $('pageTitle').textContent = m.title;
        document.title = `${m.title} · ${MARCA() ? MARCA().sistema() : 'Controladoria'}`;
        try { m.render(); } catch (e) { console.error('[Extras] tela ' + view, e); }
    }

    function closeXTab(view) {
        const i = xTabs.indexOf(view);
        if (i < 0) return;
        xTabs.splice(i, 1);
        const wasActive = xActive === view;
        if (wasActive) {
            xActive = null;
            saveX();
            if (xTabs.length) { openExtra(xTabs[Math.min(i, xTabs.length - 1)]); return; }
            const shellTabs = [...document.querySelectorAll('#erpTabs .erp-tab')];
            if (shellTabs.length) window.navTo(shellTabs[shellTabs.length - 1].dataset.view);
            else if (window.erpShowHome) window.erpShowHome();
        }
        saveX();
        renderXTabs();
    }

    function wrapNav() {
        if (typeof window.navTo !== 'function' || window.navTo.__awx) return;
        const prev = window.navTo;
        const wrapped = function (view) {
            if (EXTRA[view]) return openExtra(view);
            const r = prev.apply(this, arguments);
            if (xActive && document.querySelector('.view-section.active:not(.awx-view)')) { xActive = null; saveX(); }
            renderXTabs();
            return r;
        };
        wrapped.__awx = true;
        // mantém as marcas das camadas anteriores
        Object.keys(prev).forEach(k => { try { wrapped[k] = prev[k]; } catch (e) { /* só leitura */ } });
        wrapped.__awx = true;
        window.navTo = wrapped;
    }

    function hookPerms() {
        if (typeof window.isViewAllowed !== 'function' || window.isViewAllowed.__awx) return;
        const orig = window.isViewAllowed;
        origAllowed = orig;
        window.isViewAllowed = function (view) {
            if (EXTRA[view]) return allowed(view);
            return orig.apply(this, arguments);
        };
        Object.keys(orig).forEach(k => { try { window.isViewAllowed[k] = orig[k]; } catch (e) { /* só leitura */ } });
        window.isViewAllowed.__awx = true;
    }

    function bindTabs() {
        const bar = $('erpTabs');
        if (!bar || bar.__awx) return;
        bar.__awx = true;
        new MutationObserver(() => { if (!painting && xTabs.length && !bar.querySelector('.awx-tab')) renderXTabs(); else if (!painting && xActive && bar.querySelector('.erp-tab.active')) renderXTabs(); })
            .observe(bar, { childList: true });
        bar.addEventListener('click', (e) => {
            const close = e.target.closest('[data-xclose]');
            if (close) { e.stopPropagation(); closeXTab(close.dataset.xclose); return; }
            const xt = e.target.closest('.awx-tab');
            if (xt) { e.stopPropagation(); if (xt.dataset.xview !== xActive) openExtra(xt.dataset.xview); return; }
            // Com uma tela nova aberta, a aba da casca que ela acha ativa precisa abrir também
            const t = e.target.closest('.erp-tab');
            if (t && xActive && !e.target.closest('[data-close]')) { e.stopPropagation(); window.navTo(t.dataset.view); }
        }, true);
        bar.addEventListener('auxclick', (e) => { const xt = e.target.closest('.awx-tab'); if (xt && e.button === 1) { e.preventDefault(); closeXTab(xt.dataset.xview); } });
        bar.addEventListener('pointerdown', (e) => { if (e.target.closest('.awx-tab')) e.stopPropagation(); }, true);
        bar.addEventListener('contextmenu', (e) => { if (e.target.closest('.awx-tab')) { e.preventDefault(); e.stopPropagation(); } }, true);
        const closeAllX = () => { xTabs = []; const was = xActive; xActive = null; saveX(); renderXTabs(); if (was && window.erpShowHome) window.erpShowHome(); };
        const ca = $('erpCloseAll'); if (ca) ca.addEventListener('click', closeAllX, true);
        const tm = $('erpTabMenu'); if (tm) tm.addEventListener('click', (e) => { const b = e.target.closest('button[data-act="all"]'); if (b) closeAllX(); }, true);
        document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.shiftKey && (e.key === 'W' || e.key === 'w')) closeAllX(); }, true);
    }

    // ---- Busca Ctrl+K ----
    function bindSearch() {
        const box = $('erpSearchResults'), input = $('erpSearch');
        if (!box || !input || box.__awx) return;
        box.__awx = true;
        const paint = () => {
            if (box.querySelector('.awx-sr, [data-awshell]')) return;
            const q = norm(input.value);
            const hits = Object.keys(EXTRA).filter(v => allowed(v)).filter(v => { const m = EXTRA[v]; return !q || norm(m.title).includes(q) || norm(m.group).includes(q) || norm(m.desc).includes(q) || norm(v).includes(q); });
            if (!hits.length) return;
            const empty = box.querySelector('.sr-empty'); if (empty) empty.remove();
            box.insertAdjacentHTML('beforeend', hits.map(v => `<div class="sr-item awx-sr" data-view="${v}"><i class="fas ${EXTRA[v].icon}"></i>${esc(EXTRA[v].title)}<small>${esc(EXTRA[v].group)}</small></div>`).join(''));
        };
        new MutationObserver(paint).observe(box, { childList: true });
        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            const own = box.querySelector('.sr-item:not(.awx-sr)');
            const mine = box.querySelector('.awx-sr');
            if (!own && mine) { e.preventDefault(); e.stopImmediatePropagation(); input.value = ''; input.blur(); box.classList.remove('open'); window.navTo(mine.dataset.view); }
        }, true);
    }

    // ---- Página inicial: atalhos e números ----
    function bindHome() {
        const grid = $('erpHomeGrid'), kp = $('erpHomeKpis');
        if (grid && !grid.__awx) {
            grid.__awx = true;
            const paint = () => {
                if (grid.querySelector('.awx-card') || !grid.children.length) return;
                grid.insertAdjacentHTML('beforeend', Object.keys(EXTRA).filter(allowed).map(v => `<button type="button" class="erp-home-card awx-card" data-view="${v}"><span class="ic"><i class="fas ${EXTRA[v].icon}"></i></span><span class="tx"><b>${esc(EXTRA[v].title)}</b><small>${esc(EXTRA[v].desc)}</small></span></button>`).join(''));
            };
            new MutationObserver(paint).observe(grid, { childList: true });
            paint();
        }
        if (kp && !kp.__awx) {
            kp.__awx = true;
            const paint = () => {
                if (kp.querySelector('.awx-kpi-home') || !kp.children.length) return;
                const items = [];
                if (allowed('qualidade')) items.push({ v: 'qualidade', l: 'Ocorrências abertas', n: all('ocorrencias').filter(o => o.status !== 'ENCERRADA').length, i: 'fa-triangle-exclamation' });
                if (allowed('agenda')) items.push({ v: 'agenda', l: 'Agendados hoje', n: all('agenda').filter(a => a.data === today() && a.status !== 'CANCELADO').length, i: 'fa-calendar-days' });
                kp.insertAdjacentHTML('beforeend', items.map(k => `<button type="button" class="erp-home-kpi awx-kpi-home" data-view="${k.v}"><i class="fas ${k.i}"></i><span class="v">${k.n}</span><span class="l">${esc(k.l)}</span></button>`).join(''));
            };
            new MutationObserver(paint).observe(kp, { childList: true });
            paint();
        }
    }

    // ---- Menu lateral (links ocultos, como as outras telas novas) ----
    const MENU_AFTER = { 'agenda': ['menuPedidos', 'menuPortalXml', 'menuMapas'], 'qualidade': ['menuMapas'], 'indicadores': ['menuRelatorios'], 'painel-tv': ['menuCarregamento', 'menuPatio'] };
    function addMenuLinks() {
        Object.keys(EXTRA).forEach(v => {
            let a = $('awxMenu-' + v);
            if (!a) {
                const ref = (MENU_AFTER[v] || []).map(id => $(id)).find(Boolean);
                if (!ref) return;
                a = document.createElement('a');
                a.className = 'menu-item awx-menu';
                a.id = 'awxMenu-' + v;
                a.dataset.title = EXTRA[v].title;
                a.setAttribute('onclick', `window.navTo('${v}', this)`);
                a.innerHTML = `<i class="fas ${EXTRA[v].icon}"></i> <span>${esc(EXTRA[v].title)}</span>`;
                ref.parentNode.insertBefore(a, ref.nextSibling);
            }
            a.style.display = allowed(v) ? '' : 'none';
        });
    }

    // ---- Pátio: botão do painel e itens no botão direito ----
    function hookPatio() {
        const flt = $('patioDateFilter');
        if (flt && !$('awxTvBtn')) {
            const b = document.createElement('button');
            b.type = 'button'; b.id = 'awxTvBtn'; b.className = 'sk-btn sm awx-tvbtn';
            b.title = 'Abrir o painel de chamadas para a TV da portaria';
            b.innerHTML = '<i class="fas fa-tv"></i> Painel TV';
            b.onclick = openTv;
            const wrap = flt.parentNode;
            const holder = document.createElement('div');
            holder.className = 'awx-patio-act';
            wrap.insertBefore(holder, flt);
            holder.appendChild(b);
            const b2 = document.createElement('button');
            b2.type = 'button'; b2.className = 'sk-btn sm'; b2.innerHTML = '<i class="fas fa-calendar-days"></i> Agenda';
            b2.onclick = () => window.navTo('agenda');
            holder.appendChild(b2);
            holder.appendChild(flt);
        }
        if (typeof window.openTruckContextMenu === 'function' && !window.openTruckContextMenu.__awx) {
            const orig = window.openTruckContextMenu;
            window.openTruckContextMenu = function (x, y, id) {
                const r = orig.apply(this, arguments);
                const m = $('ctxMenuTruck');
                const t = arr('patioData').find(c => c.id === id);
                if (m && t && m.style.display !== 'none') {
                    m.querySelectorAll('.ctx-item').forEach(el => { if (/Sem ações/.test(el.textContent)) el.remove(); });
                    const ck = all('checklists').some(c => c.patioId === id);
                    const add = (icon, text, fn) => { const d = document.createElement('div'); d.className = 'ctx-item awx-ctx'; d.innerHTML = `<i class="fas ${icon}"></i> ${text}`; d.onclick = () => { m.style.display = 'none'; fn(); }; m.appendChild(d); };
                    if (allowed('qualidade')) {
                        add('fa-list-check', ck ? 'Checklist do veículo (feito)' : 'Checklist do veículo', () => { const c = all('checklists').filter(z => z.patioId === id).sort((a, b) => String(b.data).localeCompare(String(a.data)))[0]; checklistForm(c || null, c ? null : { patioId: id }); });
                        add('fa-triangle-exclamation', 'Registrar ocorrência', () => ocorrenciaForm(null, { patioId: id }));
                    }
                    add('fa-print', 'Comprovante de entrada', () => printComprovante(id));
                }
                return r;
            };
            window.openTruckContextMenu.__awx = true;
        }
        // Guarda a hora em que o veículo foi chamado (painel e indicadores)
        if (typeof window.changeStatus === 'function' && !window.changeStatus.__awx) {
            const orig = window.changeStatus;
            window.changeStatus = function (id, st) {
                if (st === 'LIBERADO' && canRelease()) {
                    const t = arr('patioData').find(c => c.id === id);
                    if (t) { t.chamadoEm = nowBR(); t.chamadoPor = user(); }
                }
                const r = orig.apply(this, arguments);
                if (tv.open) setTimeout(renderTv, 50);
                return r;
            };
            Object.keys(orig).forEach(k => { try { window.changeStatus[k] = orig[k]; } catch (e) { /* só leitura */ } });
            window.changeStatus.__awx = true;
        }
    }

    function rerender() {
        if (!xActive) return;
        const m = EXTRA[xActive];
        if (m && m.render && !($('skModal') && !$('skModal').hidden)) { try { m.render(); } catch (e) { console.error('[Extras]', e); } }
    }

    function hookRefresh() {
        if (typeof window.refreshCurrentView === 'function' && !window.refreshCurrentView.__awx) {
            const orig = window.refreshCurrentView;
            window.refreshCurrentView = function () { const r = orig.apply(this, arguments); rerender(); return r; };
            Object.keys(orig).forEach(k => { try { window.refreshCurrentView[k] = orig[k]; } catch (e) { /* só leitura */ } });
            window.refreshCurrentView.__awx = true;
        }
    }

    function hookAll() {
        hookStore();
        hookPerms();
        wrapNav();
        hookRefresh();
        hookPatio();
        bindTabs();
        bindSearch();
        bindHome();
        addMenuLinks();
    }

    function init() {
        hookAll();
        if (hasStore) AW.store.onChange((name) => { if (name === 'agenda' || name === 'ocorrencias' || name === 'checklists' || name === 'pedidos') rerender(); });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && tv.open && !($('skModal') && !$('skModal').hidden)) closeTv();
            if (e.key === ' ' && tv.open && e.target === document.body) { e.preventDefault(); callNext(); }
        });
        // Volta para a tela nova em que o usuário estava (a casca abre a página inicial)
        if (xActive && EXTRA[xActive] && !EXTRA[xActive].action) {
            const v = xActive;
            // a última tela vista era uma das novas (ao abrir outra tela xActive é limpo)
            // Os dados e as permissões chegam depois (alguns segundos com o servidor
            // real) e a casca/permissões podem trocar a tela ou mostrar o início.
            // Enquanto a pessoa não mexer, volta para a tela em que ela estava.
            let touched = false;
            const mark = () => { touched = true; };
            ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, mark, { capture: true, once: true }));
            const t0 = Date.now();
            const restore = () => {
                if (touched || Date.now() - t0 > 20000 || !EXTRA[v]) return;
                const sec = $('view-' + v);
                if (sec && sec.classList.contains('active')) return;
                if (allowed(v)) openExtra(v);
            };
            setTimeout(restore, 0);
            [1500, 3500, 6000, 9000, 14000].forEach(ms => setTimeout(restore, ms));
            if (typeof window.refreshCurrentView === 'function') {
                const prevR = window.refreshCurrentView;
                const wR = function () { const r = prevR.apply(this, arguments); setTimeout(restore, 50); return r; };
                Object.keys(prevR).forEach(k => { try { wR[k] = prevR[k]; } catch (e) { /* só leitura */ } });
                window.refreshCurrentView = wR;
            }
        } else renderXTabs();
        // Indicadores e agenda se atualizam sozinhos (atrasos, fila)
        setInterval(() => { if (!document.hidden && (xActive === 'agenda' || xActive === 'indicadores')) rerender(); }, 60000);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
    window.addEventListener('load', () => { hookAll(); setTimeout(() => { hookAll(); renderXTabs(); }, 1600); });
})();
