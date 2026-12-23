// =========================================================================
// CONTROLADORIA AW — EXPERIÊNCIA INSPIRADA NA APPLE (v1.0)
//
//   Atividade ao vivo   -> acompanha a etapa de um caminhão numa pílula fixa
//                          (fila, chamado, doca, conferência, pesagem, saída),
//                          como as Live Activities / Dynamic Island do iPhone
//   Desfazer universal  -> aviso "Desfazer" depois de mudar o status ou excluir
//                          um veículo, e Ctrl+Z (padrão Undo e Redo da HIG)
//   Pré-visualização    -> barra de espaço numa linha da grade ou num cartão do
//                          pátio abre a ficha rápida, como o Quick Look do Mac
//   Atalhos do teclado  -> tecla ? mostra a folha de atalhos (como segurar a
//                          tecla Command no iPad)
//
// Script clássico: integra por fora (changeStatus, executeDeleteTruck,
// openTruckContextMenu, saveAll) com marcas __awApple, sem alterar os demais.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};
    if (AW.apple) return;

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const nowBR = () => (typeof window.getBrazilTime === 'function' ? window.getBrazilTime() : new Date().toISOString());
    const hm = (s) => (s ? String(s).slice(11, 16) : '');
    const fmtDate = (s) => { if (!s) return ''; const d = String(s).slice(0, 10).split('-'); return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : s; };
    const fmtDT = (s) => (s ? fmtDate(s) + ' ' + hm(s) : '---');
    // getBrazilTime() devolve a hora local com um Z no fim: compara sempre como hora local
    const pt = (s) => Date.parse(String(s || '').replace(/(Z|[+-]\d\d:?\d\d)$/, ''));
    const mins = (a, b) => { const x = pt(a), y = pt(b); return isNaN(x) || isNaN(y) ? null : Math.round((y - x) / 60000); };
    const fmtMin = (m) => { if (m == null || isNaN(m)) return ''; m = Math.max(0, m); if (m >= 1440) return Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h'; const h = Math.floor(m / 60); return h ? `${h}h ${String(m % 60).padStart(2, '0')}min` : `${m} min`; };
    const arr = (name) => (Array.isArray(window[name]) ? window[name] : []);
    const toast = (m, t) => (AW.toast ? AW.toast(m, t) : console.log(m));
    const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
    const canRelease = () => { const p = window.userPermissions; return p ? !!p.canReleaseTruck : !!(window.isRecebimento || window.isAdmin); };
    const isTyping = (el) => !!(el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
    function modalOpen() {
        const sk = $('skModal'); if (sk && !sk.hidden) return true;
        const tv = $('awxTv'); if (tv && !tv.hidden) return true;
        return [...document.querySelectorAll('.modal-overlay')].some(m => m.offsetParent !== null || getComputedStyle(m).display !== 'none');
    }
    function refreshViews() {
        try { if (typeof window.renderPatio === 'function') window.renderPatio(); } catch (e) { /* tela ausente */ }
        const vm = $('view-mapas'); if (vm && vm.classList.contains('active') && typeof window.renderMapList === 'function') { try { window.renderMapList(); } catch (e) { /* nada */ } }
        if (typeof window.refreshCurrentView === 'function') { try { window.refreshCurrentView(); } catch (e) { /* nada */ } }
    }
    const save = () => { if (typeof window.saveAll === 'function') window.saveAll(); };

    // ---------------------------------------------------------------------
    // Dados do veículo
    // ---------------------------------------------------------------------
    const truckById = (id) => arr('patioData').find(t => String(t.id) === String(id));
    function supplierOf(t) {
        const m = arr('mapData').find(x => x.id === t.id);
        if (m && m.rows && m.rows[0] && m.rows[0].forn) return m.rows[0].forn;
        if (t.supplierId) { const s = arr('suppliersData').find(x => x.id === t.supplierId); if (s) return s.nome; }
        if (t.linkedRequestId) { const r = arr('requests').find(x => x.id === t.linkedRequestId); if (r && r.data && r.data.fornecedor) return r.data.fornecedor.nome; }
        return t.empresa || '';
    }
    const ST_TXT = { FILA: 'Na fila', LIBERADO: 'Chamado', ENTROU: 'Na doca', SAIU: 'Saiu' };

    // Etapas da carga (a "atividade ao vivo")
    function stagesOf(t) {
        const map = arr('mapData').find(x => x.id === t.id);
        const mp = arr('mpData').find(x => x.id === t.id);
        const st = t.status;
        const after = (s) => ['FILA', 'LIBERADO', 'ENTROU', 'SAIU'].indexOf(st) >= ['FILA', 'LIBERADO', 'ENTROU', 'SAIU'].indexOf(s);
        // "reached": o evento já aconteceu; a etapa atual é onde o caminhão está agora
        const steps = [
            { k: 'fila', t: 'Fila', at: t.chegada, reached: true, now: 'Na fila' },
            { k: 'chamado', t: 'Chamado', at: t.chamadoEm, reached: after('LIBERADO'), now: 'Chamado para a doca' },
            { k: 'doca', t: 'Doca', at: t.entrada, reached: after('ENTROU'), now: 'Em descarga' }
        ];
        // conferência e pesagem acontecem com o caminhão na doca
        if (map) steps.push({ k: 'conf', t: 'Conferência', at: map.launchedAt || null, reached: !!map.launched, inDock: true, now: 'Em conferência' });
        if (mp) steps.push({ k: 'peso', t: 'Pesagem', at: null, reached: Number(mp.bruto) > 0 && Number(mp.tara) > 0, inDock: true, now: 'Aguardando pesagem' });
        steps.push({ k: 'saida', t: 'Saída', at: t.saida, reached: st === 'SAIU', inDock: true, now: 'Pronto para sair' });
        let cur;
        if (st === 'SAIU') cur = -1;
        else if (st === 'ENTROU') { cur = (map || mp) ? steps.findIndex(s => s.inDock && !s.reached) : 2; }
        else cur = st === 'LIBERADO' ? 1 : 0;
        steps.forEach((s, i) => { s.cur = i === cur; s.done = st === 'SAIU' || (cur > -1 && i < cur) || (s.reached && i !== cur); });
        const text = cur > -1 ? steps[cur].now : 'Saiu do pátio';
        const end = st === 'SAIU' ? t.saida : nowBR();
        return { steps, cur, text, total: mins(t.chegada, end), done: st === 'SAIU', map, mp };
    }

    function stepperHtml(info) {
        return `<ol class="ap-steps">${info.steps.map(s => `<li class="${s.done ? 'done' : ''}${s.cur ? ' cur' : ''}"><span class="ap-dot"><i class="fas ${s.done ? 'fa-check' : s.cur ? 'fa-circle' : 'fa-minus'}"></i></span><b>${esc(s.t)}</b><small>${s.at ? esc(hm(s.at)) : '&nbsp;'}</small></li>`).join('')}</ol>`;
    }
    const NEXT = { FILA: ['LIBERADO', 'Chamar', 'fa-bullhorn'], LIBERADO: ['ENTROU', 'Registrar entrada', 'fa-right-to-bracket'], ENTROU: ['SAIU', 'Registrar saída', 'fa-right-from-bracket'] };

    // ---------------------------------------------------------------------
    // 1. Atividade ao vivo
    // ---------------------------------------------------------------------
    const FKEY = 'aw_ap_follow_v1';
    const FMAX = 3;
    const KEEP_AFTER_EXIT = 15; // minutos que a atividade fica visível depois da saída
    let follow = (() => { try { const v = JSON.parse(localStorage.getItem(FKEY) || '[]'); return Array.isArray(v) ? v.filter(x => x && x.id) : []; } catch (e) { return []; } })();
    const saveFollow = () => { try { localStorage.setItem(FKEY, JSON.stringify(follow)); } catch (e) { /* sem espaço */ } };
    const isFollowing = (id) => follow.some(f => String(f.id) === String(id));
    let liveIdx = 0, liveOpen = false;
    const bootAt = Date.now();
    const lastSeen = {};

    function followTruck(id) {
        if (isFollowing(id)) return;
        const t = truckById(id); if (!t) return;
        if (follow.length >= FMAX) { const gone = follow.shift(); toast(`Atividade de ${(truckById(gone.id) || {}).placa || 'outro veículo'} encerrada para abrir esta (máximo ${FMAX}).`, 'warn'); }
        follow.push({ id: t.id, since: nowBR() });
        liveIdx = follow.length - 1;
        saveFollow(); renderLive(true);
        toast(`Acompanhando ${t.placa || 'o veículo'} ao vivo.`, 'ok');
    }
    function unfollow(id) {
        follow = follow.filter(f => String(f.id) !== String(id));
        if (liveIdx >= follow.length) liveIdx = 0;
        saveFollow(); renderLive();
    }

    function mountLive() {
        if ($('apLive') || !document.body) return;
        const el = document.createElement('div');
        el.id = 'apLive';
        el.className = 'ap-live';
        el.hidden = true;
        el.innerHTML = '<button type="button" class="ap-live-pill" id="apLivePill" aria-expanded="false" title="Atividade ao vivo: clique para ver as etapas"></button><div class="ap-live-panel" id="apLivePanel" hidden role="dialog" aria-label="Atividades ao vivo"></div>';
        document.body.appendChild(el);
        $('apLivePill').addEventListener('click', () => { liveOpen = !liveOpen; renderLive(); });
        $('apLivePanel').addEventListener('click', (e) => {
            const b = e.target.closest('[data-ap]'); if (!b) return;
            const id = b.dataset.id;
            if (b.dataset.ap === 'close') unfollow(id);
            else if (b.dataset.ap === 'min') { liveOpen = false; renderLive(); }
            else if (b.dataset.ap === 'patio') { liveOpen = false; renderLive(); if (window.navTo) window.navTo('patio'); }
            else if (b.dataset.ap === 'look') openTruckLook(id);
            else if (b.dataset.ap === 'next') {
                const t = truckById(id); const n = t && NEXT[t.status];
                if (n && typeof window.changeStatus === 'function') window.changeStatus(t.id, n[0]);
            }
        });
        document.addEventListener('mousedown', (e) => { if (liveOpen && !e.target.closest('#apLive') && !e.target.closest('.ap-ql')) { liveOpen = false; renderLive(); } });
    }

    function renderLive(pulse) {
        mountLive();
        const box = $('apLive'); if (!box) return;
        // limpa veículos que sumiram ou que já saíram há tempo
        const before = follow.length;
        // (só depois que os dados chegaram do servidor, senão some tudo ao abrir a página)
        const loaded = arr('patioData').length > 0 && Date.now() - bootAt > 10000;
        follow = follow.filter(f => { const t = truckById(f.id); if (!t) return !loaded; if (t.status === 'SAIU' && t.saida) { const m = mins(t.saida, nowBR()); if (m != null && m > KEEP_AFTER_EXIT) return false; } return true; });
        if (follow.length !== before) { saveFollow(); if (liveIdx >= follow.length) liveIdx = 0; }
        const items = follow.map(f => truckById(f.id)).filter(Boolean).map(t => ({ t, i: stagesOf(t) }));
        if (!items.length) { box.hidden = true; liveOpen = false; return; }
        box.hidden = false;
        if (liveIdx >= items.length) liveIdx = 0;
        // destaca quando a etapa de um veículo acompanhado muda (como a ilha que se expande)
        items.forEach(({ t, i }, k) => {
            const sig = t.status + '|' + i.cur;
            if (lastSeen[t.id] && lastSeen[t.id] !== sig) { pulse = true; liveIdx = k; }
            lastSeen[t.id] = sig;
        });
        const cur = items[liveIdx] || items[0];
        const pill = $('apLivePill');
        const segs = cur.i.steps.map(s => `<span class="${s.done ? 'on' : ''}${s.cur ? ' cur' : ''}"></span>`).join('');
        pill.innerHTML = `<span class="ap-live-rec${cur.i.done ? ' end' : ''}"></span><b>${esc(cur.t.placa || '---')}</b><span class="ap-live-txt">${esc(cur.i.text)}</span><span class="ap-live-segs">${segs}</span><span class="ap-live-time">${esc(fmtMin(cur.i.total))}</span>${items.length > 1 ? `<span class="ap-live-count">${liveIdx + 1}/${items.length}</span>` : ''}<i class="fas fa-chevron-${liveOpen ? 'down' : 'up'} ap-live-chev"></i>`;
        pill.setAttribute('aria-expanded', liveOpen ? 'true' : 'false');
        pill.setAttribute('aria-label', `Atividade ao vivo: ${cur.t.placa || ''}, ${cur.i.text}, ${fmtMin(cur.i.total)} no pátio`);
        if (pulse) { pill.classList.remove('ap-pulse'); void pill.offsetWidth; pill.classList.add('ap-pulse'); }
        const panel = $('apLivePanel');
        panel.hidden = !liveOpen;
        if (liveOpen) {
            const rel = canRelease();
            panel.innerHTML = `<div class="ap-live-head"><b><i class="fas fa-satellite-dish"></i> Atividades ao vivo</b><button type="button" class="ap-icon" data-ap="min" title="Recolher"><i class="fas fa-chevron-down"></i></button></div>` +
                items.map(({ t, i }) => {
                    const n = NEXT[t.status];
                    return `<section class="ap-live-item${i.done ? ' end' : ''}">
                        <header><div><b>${esc(t.placa || '---')}</b> <span>${esc(supplierOf(t))}</span><small>${esc(t.localSpec || '')}${t.motorista ? ' · ' + esc(t.motorista) : ''}</small></div>
                        <div class="ap-live-st"><span class="ap-chip${i.done ? ' ok' : ''}">${esc(i.text)}</span><small>${esc(fmtMin(i.total))} no pátio</small></div></header>
                        ${stepperHtml(i)}
                        <div class="ap-live-act">
                            ${n && rel ? `<button type="button" class="sk-btn sm ap-primary" data-ap="next" data-id="${esc(t.id)}"><i class="fas ${n[2]}"></i> ${n[1]}</button>` : ''}
                            <button type="button" class="sk-btn sm" data-ap="look" data-id="${esc(t.id)}"><i class="fas fa-eye"></i> Ficha</button>
                            <button type="button" class="sk-btn sm" data-ap="patio" data-id="${esc(t.id)}"><i class="fas fa-truck"></i> Ver no pátio</button>
                            <button type="button" class="sk-btn sm ap-end" data-ap="close" data-id="${esc(t.id)}" title="Parar de acompanhar"><i class="fas fa-xmark"></i> Encerrar</button>
                        </div></section>`;
                }).join('');
        }
    }
    // com mais de um veículo, a pílula alterna entre eles
    setInterval(() => { if (!liveOpen && follow.length > 1 && !document.hidden) { liveIdx = (liveIdx + 1) % follow.length; renderLive(); } }, 7000);
    setInterval(() => { if (follow.length && !document.hidden) renderLive(); }, 30000);
    let liveTimer = null;
    const scheduleLive = () => { clearTimeout(liveTimer); liveTimer = setTimeout(() => { renderLive(); if (ql.open && ql.kind === 'truck') paintQL(); }, 120); };

    // ---------------------------------------------------------------------
    // 2. Desfazer universal
    // ---------------------------------------------------------------------
    const UNDO_TTL = 2 * 60 * 1000; // Ctrl+Z vale por 2 minutos
    const undoStack = [];
    let undoing = false;

    function pushUndo(label, fn) {
        undoStack.push({ label, fn, at: Date.now() });
        if (undoStack.length > 15) undoStack.shift();
        showUndoToast(label);
    }
    function runUndo() {
        while (undoStack.length && Date.now() - undoStack[undoStack.length - 1].at > UNDO_TTL) undoStack.pop();
        // remove os antigos do fundo também
        for (let i = undoStack.length - 1; i >= 0; i--) if (Date.now() - undoStack[i].at > UNDO_TTL) undoStack.splice(i, 1);
        const u = undoStack.pop();
        if (!u) { toast('Nada para desfazer.', 'warn'); return; }
        undoing = true;
        try { u.fn(); toast('Desfeito: ' + u.label, 'ok'); }
        catch (e) { console.error('[Apple] desfazer', e); toast('Não foi possível desfazer.', 'danger'); }
        finally { undoing = false; }
        document.querySelectorAll('.ap-undo').forEach(t => t.remove());
        scheduleLive();
    }
    function showUndoToast(label) {
        let box = $('skToasts');
        if (!box) { box = document.createElement('div'); box.id = 'skToasts'; box.className = 'sk-toasts'; document.body.appendChild(box); }
        box.querySelectorAll('.ap-undo').forEach(t => t.remove());
        const t = document.createElement('div');
        t.className = 'sk-toast ap-undo';
        t.setAttribute('role', 'status');
        t.innerHTML = `<i class="fas fa-rotate-left"></i><span>${esc(label)}</span><button type="button" class="ap-undo-btn">Desfazer</button><kbd>Ctrl+Z</kbd>`;
        t.querySelector('button').onclick = () => runUndo();
        box.appendChild(t);
        setTimeout(() => t.classList.add('out'), 7500);
        setTimeout(() => t.remove(), 8000);
    }

    const TRUCK_FIELDS = ['status', 'entrada', 'saida', 'releasedBy', 'recebimentoNotified', 'saidaNotified', 'chamadoEm', 'chamadoPor'];
    function hookChangeStatus() {
        const orig = window.changeStatus;
        if (typeof orig !== 'function' || orig.__awApple) return;
        const wrapped = function (id, st) {
            const t = truckById(id);
            const snap = t ? {} : null;
            if (t) TRUCK_FIELDS.forEach(k => { snap[k] = Object.prototype.hasOwnProperty.call(t, k) ? clone(t[k]) : undefined; });
            const mp = arr('mpData').find(x => x.id === id);
            const mpSnap = mp ? { entrada: mp.entrada, saida: mp.saida } : null;
            // doca do Painel de Docas (erp-mercado): a saída libera a doca
            const dockSnap = (AW.mercado && typeof AW.mercado.snapshotDock === 'function') ? AW.mercado.snapshotDock(id) : null;
            const r = orig.apply(this, arguments);
            const t2 = truckById(id);
            if (!undoing && t && t2 && snap.status !== t2.status) {
                pushUndo(`${t2.placa || 'Veículo'}: ${ST_TXT[snap.status] || snap.status} para ${ST_TXT[t2.status] || t2.status}`, () => {
                    const x = truckById(id); if (!x) throw new Error('veículo não existe mais');
                    TRUCK_FIELDS.forEach(k => { if (snap[k] === undefined) delete x[k]; else x[k] = snap[k]; });
                    const m2 = arr('mpData').find(z => z.id === id);
                    if (m2 && mpSnap) { m2.entrada = mpSnap.entrada; m2.saida = mpSnap.saida; }
                    if (dockSnap && AW.mercado && typeof AW.mercado.restoreDock === 'function') { try { AW.mercado.restoreDock(dockSnap); } catch (e) { /* doca ocupada por outro */ } }
                    save(); refreshViews();
                });
            }
            scheduleLive();
            return r;
        };
        Object.keys(orig).forEach(k => { try { wrapped[k] = orig[k]; } catch (e) { /* só leitura */ } });
        wrapped.__awApple = true;
        window.changeStatus = wrapped;
    }

    function hookDelete() {
        const orig = window.executeDeleteTruck;
        if (typeof orig !== 'function' || orig.__awApple) return;
        const wrapped = function () {
            const id = window.contextTruckId;
            const opt = window.deleteOptionSelected;
            const list = arr('patioData');
            const idx = list.findIndex(x => x.id === id);
            const truck = idx > -1 ? clone(list[idx]) : null;
            const map = clone(arr('mapData').find(x => x.id === id) || null);
            const mp = clone(arr('mpData').find(x => x.id === id) || null);
            const st = AW.store;
            const nfes = st && typeof st.filter === 'function' ? clone(st.filter('nfe', n => n.truckId === id)) : [];
            const dockSnap = (AW.mercado && typeof AW.mercado.snapshotDock === 'function') ? AW.mercado.snapshotDock(id) : null;
            const r = orig.apply(this, arguments);
            if (truck && !truckById(id)) {
                const general = opt === 'general';
                pushUndo(`Veículo ${truck.placa || ''} excluído${general ? ' (com mapa e pesagem)' : ' da fila'}`, () => {
                    if (!truckById(id)) { const p = arr('patioData').slice(); p.splice(Math.min(idx, p.length), 0, truck); window.patioData = p; }
                    if (general) {
                        if (map && !arr('mapData').some(x => x.id === id)) window.mapData = arr('mapData').concat([map]);
                        if (mp && !arr('mpData').some(x => x.id === id)) window.mpData = arr('mpData').concat([mp]);
                        if (st && nfes.length) nfes.forEach(n => st.upsert('nfe', n));
                    }
                    if (dockSnap && AW.mercado && typeof AW.mercado.restoreDock === 'function') { try { AW.mercado.restoreDock(dockSnap); } catch (e) { /* doca ocupada por outro */ } }
                    save(); refreshViews();
                });
            }
            return r;
        };
        Object.keys(orig).forEach(k => { try { wrapped[k] = orig[k]; } catch (e) { /* só leitura */ } });
        wrapped.__awApple = true;
        window.executeDeleteTruck = wrapped;
    }

    function hookSave() {
        const orig = window.saveAll;
        if (typeof orig !== 'function' || orig.__awApple) return;
        const wrapped = function () { const r = orig.apply(this, arguments); scheduleLive(); return r; };
        Object.keys(orig).forEach(k => { try { wrapped[k] = orig[k]; } catch (e) { /* só leitura */ } });
        wrapped.__awApple = true;
        window.saveAll = wrapped;
    }

    // ---------------------------------------------------------------------
    // 3. Pré-visualização rápida (Quick Look)
    // ---------------------------------------------------------------------
    const ql = { open: false, kind: null, row: null, card: null, id: null };
    let hoverRow = null, hoverCard = null;

    function cardTruckId(card) {
        if (!card) return null;
        if (card.dataset.apId && truckById(card.dataset.apId)) return card.dataset.apId;
        const small = card.querySelector('.card-basic small');
        const comp = card.querySelector('.card-company span');
        const placa = small ? small.textContent.split('•')[0].trim() : '';
        const seq = comp ? comp.textContent.replace('#', '').trim() : '';
        const done = !!card.closest('#list-SAIU');
        const cands = arr('patioData').filter(t => (t.placa || '') === placa && (t.status === 'SAIU') === done);
        const t = cands.find(x => String(x.sequencia || '') === seq) || cands[0];
        if (t) card.dataset.apId = t.id;
        return t ? t.id : null;
    }

    function mountQL() {
        if ($('apQL')) return;
        const el = document.createElement('div');
        el.id = 'apQL';
        el.className = 'ap-ql';
        el.hidden = true;
        el.innerHTML = '<div class="ap-ql-box" role="dialog" aria-modal="true" aria-labelledby="apQLTitle"><header class="ap-ql-head"><div><b id="apQLTitle"></b><small id="apQLSub"></small></div><span class="ap-ql-nav"><button type="button" class="ap-icon" data-ql="prev" title="Anterior (seta para cima)"><i class="fas fa-chevron-up"></i></button><button type="button" class="ap-icon" data-ql="next" title="Próximo (seta para baixo)"><i class="fas fa-chevron-down"></i></button><button type="button" class="ap-icon" data-ql="close" title="Fechar (Espaço ou Esc)"><i class="fas fa-xmark"></i></button></span></header><div class="ap-ql-body" id="apQLBody"></div><footer class="ap-ql-foot" id="apQLFoot"></footer></div>';
        document.body.appendChild(el);
        el.addEventListener('mousedown', (e) => { if (e.target === el) closeQL(); });
        el.addEventListener('click', (e) => {
            const b = e.target.closest('[data-ql]'); if (!b) return;
            const a = b.dataset.ql;
            if (a === 'close') closeQL();
            else if (a === 'prev') moveQL(-1);
            else if (a === 'next') moveQL(1);
            else if (a === 'follow') { isFollowing(ql.id) ? unfollow(ql.id) : followTruck(ql.id); paintQL(); }
            else if (a === 'step') { const t = truckById(ql.id); const n = t && NEXT[t.status]; if (n && window.changeStatus) { window.changeStatus(t.id, n[0]); paintQL(); } }
            else if (a === 'open') { const row = ql.row; closeQL(); if (row) row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); }
        });
    }

    function headersOf(table) {
        const head = table.tHead && table.tHead.rows[table.tHead.rows.length - 1];
        if (!head) return [];
        const out = [];
        [...head.cells].forEach(c => { const n = c.colSpan || 1; for (let i = 0; i < n; i++) out.push(c.textContent.replace(/\s+/g, ' ').trim()); });
        return out;
    }
    function cellText(td) {
        const inp = td.querySelector('input:not([type=checkbox]):not([type=hidden]), select, textarea');
        if (inp) return inp.tagName === 'SELECT' ? (inp.options[inp.selectedIndex] || {}).text || '' : inp.value;
        return td.textContent.replace(/\s+/g, ' ').trim();
    }

    function paintQL() {
        const body = $('apQLBody'), foot = $('apQLFoot');
        if (!body) return;
        if (ql.kind === 'row') {
            const tr = ql.row;
            const table = tr.closest('table');
            const heads = headersOf(table);
            let col = 0;
            const pairs = [];
            [...tr.cells].forEach(td => {
                const label = heads[col] || '';
                col += td.colSpan || 1;
                if (td.querySelector('input[type=checkbox]') && !label) return;
                const v = cellText(td);
                if (!label && !v) return;
                pairs.push([label || 'Campo', v || '---']);
            });
            const title = $('pageTitle') ? $('pageTitle').textContent : 'Registro';
            const rows = [...tr.parentNode.rows].filter(r => r.cells.length > 1);
            const pos = rows.indexOf(tr) + 1;
            // título: o campo que melhor identifica o registro (fornecedor, nome, placa...)
            const ok = (p) => p[1] && p[1] !== '---' && p[1].length > 2;
            const named = ['fornecedor|empresa|parceiro|emitente|cliente', 'nome|descri|produto', 'placa', 'n[uú]mero|nota|nf|pedido'].map(rx => pairs.find(p => ok(p) && new RegExp(rx, 'i').test(p[0]))).find(Boolean);
            $('apQLTitle').textContent = (named || pairs.find(ok) || ['', 'Registro'])[1].slice(0, 80);
            $('apQLSub').textContent = `${title} · linha ${pos} de ${rows.length}`;
            body.innerHTML = `<dl class="ap-ql-dl">${pairs.map(p => `<dt>${esc(p[0])}</dt><dd>${esc(p[1])}</dd>`).join('')}</dl>`;
            foot.innerHTML = '<span class="ap-hint"><kbd>Espaço</kbd> fecha · <kbd>&uarr;</kbd><kbd>&darr;</kbd> navega · <kbd>Enter</kbd> abre</span><button type="button" class="sk-btn sm" data-ql="open"><i class="fas fa-up-right-from-square"></i> Abrir</button>';
            return;
        }
        const t = truckById(ql.id);
        if (!t) { closeQL(); return; }
        const i = stagesOf(t);
        $('apQLTitle').textContent = `${t.placa || '---'} · ${supplierOf(t)}`;
        $('apQLSub').textContent = `Pátio · ${t.localSpec || ''} · #${t.sequencia || ''}`;
        const prods = [];
        (t.cargas || []).forEach(c => (c.produtos || []).forEach(p => prods.push(p)));
        const mp = i.mp, map = i.map;
        const dl = [
            ['Situação', i.text], ['Tempo no pátio', fmtMin(i.total) || '---'],
            ['Motorista', t.motorista || '---'], ['Transportadora', t.transportadora || '---'],
            ['Chegada', fmtDT(t.chegada)], ['Chamado', t.chamadoEm ? fmtDT(t.chamadoEm) + (t.chamadoPor ? ' por ' + t.chamadoPor : '') : (t.releasedBy ? 'por ' + t.releasedBy : '---')],
            ['Entrada', fmtDT(t.entrada)], ['Saída', fmtDT(t.saida)],
            ['Laudo', t.comLaudo ? 'Com laudo' : 'Sem laudo'],
            ['Mapa cego', map ? (map.launched ? 'Lançado' : 'Em conferência') + (map.divergence ? ' · com divergência' : '') : 'Sem mapa'],
            ['Pesagem', mp ? (Number(mp.bruto) > 0 ? `Bruto ${mp.bruto} kg · Tara ${mp.tara} kg · Líquido ${mp.liq} kg` : 'Aguardando') : 'Não pesa']
        ];
        body.innerHTML = stepperHtml(i) + `<dl class="ap-ql-dl">${dl.map(p => `<dt>${esc(p[0])}</dt><dd>${esc(p[1])}</dd>`).join('')}</dl>` +
            (prods.length ? `<table class="ap-ql-tb"><thead><tr><th>Produto</th><th>NF</th><th>Qtd.</th></tr></thead><tbody>${prods.map(p => `<tr><td>${esc(p.nome)}</td><td>${esc(p.nf || '---')}</td><td>${esc(p.qtd || '-')}</td></tr>`).join('')}</tbody></table>` : '');
        const n = NEXT[t.status];
        const f = isFollowing(t.id);
        foot.innerHTML = `<span class="ap-hint"><kbd>Espaço</kbd> fecha · <kbd>&uarr;</kbd><kbd>&darr;</kbd> navega</span>
            ${n && canRelease() ? `<button type="button" class="sk-btn sm" data-ql="step"><i class="fas ${n[2]}"></i> ${n[1]}</button>` : ''}
            ${t.status !== 'SAIU' || f ? `<button type="button" class="sk-btn sm ap-primary" data-ql="follow"><i class="fas ${f ? 'fa-eye-slash' : 'fa-satellite-dish'}"></i> ${f ? 'Parar de acompanhar' : 'Acompanhar ao vivo'}</button>` : ''}`;
    }

    function showQL() {
        mountQL();
        document.querySelectorAll('.ap-ql-cur').forEach(e => e.classList.remove('ap-ql-cur'));
        const src = ql.kind === 'row' ? ql.row : ql.card;
        if (src) { src.classList.add('ap-ql-cur'); if (src.scrollIntoView) src.scrollIntoView({ block: 'nearest' }); }
        paintQL();
        const el = $('apQL');
        if (!ql.open) { el.hidden = false; el.classList.remove('in'); void el.offsetWidth; el.classList.add('in'); }
        ql.open = true;
    }
    function openTruckLook(id, card) {
        if (!truckById(id)) return;
        Object.assign(ql, { kind: 'truck', id, card: card || null, row: null });
        showQL();
    }
    function closeQL() {
        if (!ql.open) return;
        ql.open = false;
        const el = $('apQL'); if (el) el.hidden = true;
        document.querySelectorAll('.ap-ql-cur').forEach(e => e.classList.remove('ap-ql-cur'));
    }
    function moveQL(d) {
        if (ql.kind === 'row' && ql.row) {
            let r = ql.row;
            do { r = d > 0 ? r.nextElementSibling : r.previousElementSibling; } while (r && (r.cells.length < 2 || r.offsetParent === null));
            if (r) { ql.row = r; showQL(); }
        } else if (ql.kind === 'truck') {
            let c = ql.card;
            if (!c) return;
            do { c = d > 0 ? c.nextElementSibling : c.previousElementSibling; } while (c && !c.classList.contains('truck-card'));
            const id = cardTruckId(c);
            if (c && id) { ql.card = c; ql.id = id; showQL(); }
        }
    }
    function sourceForLook() {
        const act = document.querySelector('.view-section.active');
        if (act) {
            const sel = act.querySelector('table tbody tr.sel');
            if (sel && sel.offsetParent !== null) return { kind: 'row', row: sel };
        }
        if (hoverCard && document.body.contains(hoverCard) && hoverCard.offsetParent !== null) { const id = cardTruckId(hoverCard); if (id) return { kind: 'truck', card: hoverCard, id }; }
        if (hoverRow && document.body.contains(hoverRow) && hoverRow.offsetParent !== null && hoverRow.cells.length > 1) return { kind: 'row', row: hoverRow };
        return null;
    }

    // ---------------------------------------------------------------------
    // 4. Folha de atalhos (tecla ?)
    // ---------------------------------------------------------------------
    const KEYS = [
        ['Ctrl + K', 'Buscar telas, veículos e notas'],
        ['Espaço', 'Pré-visualizar a linha selecionada ou o cartão sob o mouse'],
        ['Setas para cima e para baixo', 'Navegar na pré-visualização'],
        ['Ctrl + Z', 'Desfazer a última mudança de status ou exclusão de veículo'],
        ['Ctrl + Shift + W', 'Fechar todas as abas'],
        ['Esc', 'Fechar janela, pré-visualização ou painel'],
        ['?', 'Mostrar ou esconder esta lista']
    ];
    function toggleKeys(force) {
        let el = $('apKeys');
        if (!el) {
            el = document.createElement('div');
            el.id = 'apKeys';
            el.className = 'ap-keys';
            el.hidden = true;
            el.innerHTML = `<div class="ap-keys-box" role="dialog" aria-label="Atalhos do teclado"><header><b><i class="fas fa-keyboard"></i> Atalhos do teclado</b><button type="button" class="ap-icon" data-k="x" title="Fechar"><i class="fas fa-xmark"></i></button></header><dl>${KEYS.map(k => `<dt>${k[0].split(' + ').map(x => `<kbd>${esc(x)}</kbd>`).join(' + ')}</dt><dd>${esc(k[1])}</dd>`).join('')}</dl><p>No pátio, clique com o botão direito num cartão e escolha <b>Acompanhar ao vivo</b> para ver as etapas do caminhão na pílula de baixo.</p></div>`;
            document.body.appendChild(el);
            el.addEventListener('mousedown', (e) => { if (e.target === el || e.target.closest('[data-k]')) toggleKeys(false); });
        }
        el.hidden = force === undefined ? !el.hidden : !force;
    }

    // ---------------------------------------------------------------------
    // Menu do botão direito do pátio
    // ---------------------------------------------------------------------
    function hookContext() {
        const orig = window.openTruckContextMenu;
        if (typeof orig !== 'function' || orig.__awApple) return;
        const wrapped = function (x, y, id) {
            const r = orig.apply(this, arguments);
            const m = $('ctxMenuTruck');
            const t = truckById(id);
            if (m && t && m.style.display !== 'none') {
                m.querySelectorAll('.ctx-item').forEach(el => { if (/Sem ações/.test(el.textContent)) el.remove(); });
                const add = (icon, text, fn) => { const d = document.createElement('div'); d.className = 'ctx-item ap-ctx'; d.innerHTML = `<i class="fas ${icon}"></i> ${text}`; d.onclick = () => { m.style.display = 'none'; fn(); }; m.insertBefore(d, m.firstChild); };
                if (isFollowing(id)) add('fa-eye-slash', 'Parar de acompanhar', () => unfollow(id));
                else if (t.status !== 'SAIU') add('fa-satellite-dish', 'Acompanhar ao vivo', () => followTruck(id));
                add('fa-eye', 'Pré-visualizar <small class="ap-ctx-k">Espaço</small>', () => openTruckLook(id, hoverCard));
            }
            return r;
        };
        Object.keys(orig).forEach(k => { try { wrapped[k] = orig[k]; } catch (e) { /* só leitura */ } });
        wrapped.__awApple = true;
        window.openTruckContextMenu = wrapped;
    }

    // ---------------------------------------------------------------------
    // Teclado e mouse
    // ---------------------------------------------------------------------
    function bindInput() {
        document.addEventListener('mouseover', (e) => {
            const c = e.target.closest && e.target.closest('.truck-card');
            if (c) { hoverCard = c; hoverRow = null; return; }
            const tr = e.target.closest && e.target.closest('.view-section table tbody tr');
            if (tr) { hoverRow = tr; hoverCard = null; }
        }, { passive: true });
        document.addEventListener('keydown', (e) => {
            const typing = isTyping(e.target);
            // pré-visualização aberta: ela recebe o teclado
            if (ql.open) {
                if (e.key === ' ' || e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeQL(); return; }
                if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); moveQL(1); return; }
                if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); moveQL(-1); return; }
                if (e.key === 'Enter' && ql.kind === 'row') { e.preventDefault(); const row = ql.row; closeQL(); row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return; }
                return;
            }
            const kp = $('apKeys');
            if (kp && !kp.hidden && (e.key === 'Escape' || e.key === '?')) { e.preventDefault(); toggleKeys(false); return; }
            if (e.key === 'Escape' && liveOpen) { liveOpen = false; renderLive(); return; }
            if (typing || e.ctrlKey && e.key !== 'z' && e.key !== 'Z' || e.altKey || e.metaKey) return;
            if ((e.key === 'z' || e.key === 'Z') && e.ctrlKey && !e.shiftKey) {
                if (modalOpen()) return;
                e.preventDefault(); runUndo(); return;
            }
            if (e.ctrlKey) return;
            if (e.key === '?' && !modalOpen()) { e.preventDefault(); toggleKeys(); return; }
            if (e.key === ' ' && !modalOpen()) {
                const tg = e.target;
                if (tg && tg !== document.body && /^(BUTTON|A)$/.test(tg.tagName) && !tg.closest('table')) return;
                const s = sourceForLook();
                if (!s) return;
                e.preventDefault(); e.stopImmediatePropagation();
                Object.assign(ql, { kind: s.kind, row: s.row || null, card: s.card || null, id: s.id || null });
                showQL();
            }
        }, true);
    }

    function hookAll() {
        hookChangeStatus();
        hookDelete();
        hookSave();
        hookContext();
    }

    AW.apple = { follow: followTruck, unfollow, undo: runUndo, pushUndo, look: openTruckLook, keys: toggleKeys, render: renderLive };

    function init() {
        mountLive();
        mountQL();
        bindInput();
        hookAll();
        if (AW.store && typeof AW.store.onChange === 'function') AW.store.onChange(() => scheduleLive());
        renderLive();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
    // os módulos (pátio, pesagem) carregam depois; as camadas de cima também se reaplicam
    window.addEventListener('load', () => { hookAll(); renderLive(); setTimeout(() => { hookAll(); renderLive(); }, 1800); });
})();
