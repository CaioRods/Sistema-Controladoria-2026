// =========================================================================
// CONTROLADORIA AW — CENTRAL DE NOTIFICAÇÕES, MAPA CEGO E RELATÓRIOS (v1)
//
//   - Sino do topo abre um painel (popup) com as pendências e avisos;
//   - Mapa cego: cabeçalho com nº único, NF e progresso, leitor de código
//     de barras do produto para contar, busca e filtros na lista, impressão;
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
    // =====================================================================
    let mapFilter = { q: '', st: '' };

    function rowStats(m) {
        const rows = (m.rows || []).filter(r => r.desc && String(r.desc).trim());
        const counted = rows.filter(r => r.qty !== undefined && r.qty !== null && String(r.qty).trim() !== '');
        let falta = 0, sobra = 0, ok = 0;
        counted.forEach(r => {
            if (r.qty_nf === '' || r.qty_nf === undefined) return;
            const d = (parseFloat(r.qty) || 0) - (parseFloat(r.qty_nf) || 0);
            if (d < 0) falta++; else if (d > 0) sobra++; else ok++;
        });
        return { total: rows.length, counted: counted.length, falta, sobra, ok, pct: rows.length ? Math.round(counted.length / rows.length * 100) : 0 };
    }

    function openMap(id) {
        const m = (window.mapData || []).find(x => x.id === id);
        if (!m) return;
        window.navTo('mapas');
        const f = $('mapListDateFilter'); if (f) f.value = m.date;
        if (window.loadMap) window.loadMap(id);
    }
    AW.openMap = openMap;

    function enhanceMapLayout() {
        const sheet = $('mapSheet');
        if (!sheet || sheet.__aw) return;
        sheet.__aw = true;

        // Lista: busca e filtro por situação
        const head = document.querySelector('#view-mapas .mc-sidebar-header');
        if (head && !$('mcListSearch')) {
            const box = document.createElement('div');
            box.className = 'mc-list-tools';
            box.innerHTML = `<div class="sk-search"><i class="fas fa-magnifying-glass"></i><input id="mcListSearch" placeholder="Placa, fornecedor, NF, nº único..."></div>
                <div class="mc-chips" id="mcListChips">
                    <button data-st="" class="active">Todos</button><button data-st="aberto">Em aberto</button><button data-st="lancado">Lançados</button><button data-st="div">Divergência</button>
                </div>`;
            head.appendChild(box);
            $('mcListSearch').addEventListener('input', (e) => { mapFilter.q = e.target.value.toUpperCase().trim(); window.renderMapList(); });
            $('mcListChips').addEventListener('click', (e) => {
                const b = e.target.closest('[data-st]'); if (!b) return;
                mapFilter.st = b.dataset.st;
                $('mcListChips').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
                window.renderMapList();
            });
            const dateWrap = head.querySelector('.mc-filter-wrap');
            if (dateWrap && !$('mcAllDates')) {
                const all = document.createElement('label');
                all.className = 'mc-alldates';
                all.innerHTML = '<input type="checkbox" id="mcAllDates"> Todas as datas';
                dateWrap.after(all);
                $('mcAllDates').addEventListener('change', () => window.renderMapList());
            }
        }

        // Faixa de informações + leitor de produto
        const header = sheet.querySelector('.mc-sheet-header');
        if (header && !$('mcInfo')) {
            const info = document.createElement('div');
            info.id = 'mcInfo';
            info.className = 'mc-info';
            header.after(info);
            const scan = document.createElement('div');
            scan.id = 'mcScan';
            scan.className = 'mc-scan';
            scan.innerHTML = `<i class="fas fa-barcode"></i>
                <input id="mcScanQty" type="number" min="0" step="any" value="1" title="Quantidade por leitura">
                <span class="mc-scan-x">×</span>
                <input id="mcScanCode" placeholder="Bipe o código de barras do produto (EAN) ou digite o código" autocomplete="off">
                <button class="sk-btn sm" id="mcScanBtn"><i class="fas fa-plus"></i> Contar</button>
                <span class="mc-scan-msg" id="mcScanMsg"></span>`;
            info.after(scan);
            $('mcScanCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); scanProduct(); } });
            $('mcScanBtn').onclick = scanProduct;
        }

        // Botões: controles sobem para cima da tabela; novos botões
        const controls = sheet.querySelector('.mc-controls');
        const table = sheet.querySelector('.table-responsive-wrapper');
        if (controls && table && controls.nextElementSibling !== table) {
            table.before(controls);
            controls.classList.add('mc-controls-top');
        }
        const left = sheet.querySelector('.mc-controls-left');
        if (left && !$('btnMapAddRow')) {
            const add = document.createElement('button');
            add.className = 'mc-btn'; add.id = 'btnMapAddRow';
            add.innerHTML = '<i class="fas fa-plus"></i> Linha';
            add.onclick = addRow;
            left.appendChild(add);
            const pr = document.createElement('button');
            pr.className = 'mc-btn'; pr.id = 'btnMapPrint';
            pr.innerHTML = '<i class="fas fa-print"></i> Imprimir';
            pr.onclick = printMap;
            left.appendChild(pr);
            const sk = document.createElement('button');
            sk.className = 'mc-btn'; sk.id = 'btnMapSankhya'; sk.style.display = 'none';
            sk.innerHTML = '<i class="fas fa-cloud-arrow-up"></i> Enviar ao Sankhya';
            sk.onclick = sendMapToSankhya;
            left.appendChild(sk);
        }
    }

    function currentMap() { return (window.mapData || []).find(x => x.id === window.currentMapId) || null; }

    function renderMapInfo(m) {
        const info = $('mcInfo');
        if (!info || !m) return;
        const st = rowStats(m);
        const nfs = Array.from(new Set((m.rows || []).map(r => r.nf).filter(Boolean)));
        const forns = Array.from(new Set((m.rows || []).map(r => r.forn).filter(Boolean)));
        const blind = isBlind();
        info.innerHTML = `
            <div class="mc-info-cell"><span>Nº único</span><b class="mono">${esc(m.NUNICO || '---')}</b>${m.NUNOTA ? `<small>NUNOTA Sankhya ${esc(m.NUNOTA)}</small>` : ''}</div>
            <div class="mc-info-cell wide"><span>Fornecedor</span><b>${esc(forns[0] || 'Diversos')}</b>${forns.length > 1 ? `<small>+${forns.length - 1} fornecedor(es)</small>` : (m.CODPARC ? `<small>CODPARC ${esc(m.CODPARC)}</small>` : '')}</div>
            <div class="mc-info-cell"><span>Nota(s)</span><b>${esc(nfs.join(', ') || '---')}</b>${m.origem === 'NFE' ? '<small><i class="fas fa-file-code"></i> pelo XML</small>' : '<small>manual</small>'}</div>
            <div class="mc-info-cell"><span>Placa</span><b class="mono">${esc(m.placa || '---')}</b>${m.motorista ? `<small>${esc(m.motorista)}</small>` : ''}</div>
            <div class="mc-info-cell grow"><span>Contagem</span>
                <div class="mc-prog"><div class="sk-progress"><i style="width:${st.pct}%"></i></div><b>${st.counted}/${st.total}</b></div>
                <small>${st.total - st.counted ? `${st.total - st.counted} item(ns) sem contagem` : 'todos os itens contados'}${!blind && st.counted ? ` · <span class="ok">${st.ok} ok</span> · <span class="danger">${st.falta} falta</span> · <span class="info">${st.sobra} sobra</span>` : ''}</small>
            </div>`;
        const scan = $('mcScan');
        if (scan) {
            const editable = window.isMapEditableForUser && window.isMapEditableForUser(m);
            const canCount = window.isAdmin || window.isConferente;
            scan.hidden = !(editable && canCount && (m.rows || []).some(r => r.desc));
        }
        const add = $('btnMapAddRow');
        if (add) add.style.display = window.isMapEditableForUser && window.isMapEditableForUser(m) ? '' : 'none';
        const sk = $('btnMapSankhya');
        if (sk) {
            const c = AW.sankhya && AW.sankhya.cfg.get();
            sk.style.display = c && c.ativo && m.launched && !m.NUNOTA && (window.isAdmin || window.isRecebimento) ? '' : 'none';
        }
    }

    function scanProduct() {
        const m = currentMap();
        const inp = $('mcScanCode'), msg = $('mcScanMsg');
        if (!m || !inp) return;
        const raw = inp.value.trim();
        if (!raw) return;
        const code = raw.toUpperCase();
        const dig = raw.replace(/\D+/g, '');
        const qty = parseFloat($('mcScanQty').value) || 1;
        const prodCat = AW.sankhya && dig ? AW.sankhya.find.produtoPorBarras(dig) : null;
        const hits = (m.rows || []).filter(r => r.desc && (
            (dig && r.ean && r.ean === dig) ||
            (r.cod && String(r.cod).toUpperCase() === code) ||
            (r.CODPROD && String(r.CODPROD) === code) ||
            (prodCat && r.CODPROD && parseInt(r.CODPROD, 10) === parseInt(prodCat.CODPROD, 10))
        ));
        if (!hits.length) {
            msg.className = 'mc-scan-msg danger';
            msg.innerHTML = `<i class="fas fa-circle-xmark"></i> ${esc(raw)} não está neste mapa`;
            if (window.playBeep) try { window.playBeep(); } catch (e) { /* sem som */ }
            inp.select();
            return;
        }
        // Vários itens com o mesmo código: soma no primeiro que ainda não foi contado
        const row = hits.find(r => r.qty === '' || r.qty === undefined) || hits[0];
        const novo = Math.round(((parseFloat(row.qty) || 0) + qty) * 1000) / 1000;
        row.qty = String(novo);
        if (typeof window.saveAll === 'function') window.saveAll();
        window.renderRows(m);
        msg.className = 'mc-scan-msg ok';
        msg.innerHTML = `<i class="fas fa-circle-check"></i> ${esc(row.desc)}: <b>${nf2(novo, null)}</b>`;
        const tr = document.querySelector(`#mapBody tr[data-row="${CSS.escape(row.id)}"]`);
        if (tr) { tr.classList.add('flash'); tr.scrollIntoView({ block: 'nearest' }); setTimeout(() => tr.classList.remove('flash'), 900); }
        inp.value = '';
        inp.focus();
    }

    function addRow() {
        const m = currentMap();
        if (!m || !(window.isMapEditableForUser && window.isMapEditableForUser(m))) return;
        m.rows.push({ id: m.id + '_n_' + Date.now(), desc: '', qty: '', qty_nf: '', nf: (m.rows[0] || {}).nf || '', forn: (m.rows[0] || {}).forn || '', owners: {} });
        if (typeof window.saveAll === 'function') window.saveAll();
        window.renderRows(m);
        const last = document.querySelector('#mapBody tr:last-child input[data-f="desc"]');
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

    function printMap() {
        const m = currentMap();
        if (!m) return;
        const blind = isBlind() || confirm('Imprimir como mapa cego (sem a quantidade da nota)?\n\nOK = cego, para o conferente.\nCancelar = completo, com a quantidade da NF.');
        const rows = (m.rows || []).filter(r => r.desc);
        const st = rowStats(m);
        const sig = (s) => !s ? '' : (String(s).startsWith('data:image/') ? `<img src="${s}" style="max-height:40px">` : esc(s));
        const w = window.open('', '_blank', 'width=900,height=700');
        if (!w) { toast('O navegador bloqueou a janela de impressão.', 'warn'); return; }
        w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Mapa cego ${esc(m.NUNICO || '')}</title>
        <style>
            body{font-family:Inter,Arial,sans-serif;color:#111;margin:24px;font-size:12px}
            header{display:flex;align-items:center;gap:16px;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:12px}
            header img{height:44px} h1{font-size:18px;margin:0} small{color:#555}
            .meta{display:grid;grid-template-columns:repeat(4,1fr);gap:6px 16px;margin-bottom:12px}
            .meta div span{display:block;font-size:10px;color:#666;text-transform:uppercase}
            table{width:100%;border-collapse:collapse} th,td{border:1px solid #999;padding:6px 8px;text-align:left}
            th{background:#eee;font-size:10px;text-transform:uppercase} td.n{text-align:right} td.blank{height:22px}
            .sigs{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:40px}
            .sigs div{border-top:1px solid #111;padding-top:4px;text-align:center;min-height:50px}
            @media print{body{margin:10mm}}
        </style></head><body>
        <header><img src="${location.origin}/Imgs/wilson/logo-wilson.png" onerror="this.remove()"><div><h1>Mapa cego ${blind ? '' : '(completo)'} · Nº ${esc(m.NUNICO || '---')}</h1><small>Conferência de recebimento · impresso em ${new Date().toLocaleString('pt-BR')}</small></div></header>
        <div class="meta">
            <div><span>Data</span>${fmtDate(m.date)}</div><div><span>Placa</span>${esc(m.placa || '')}</div><div><span>Setor</span>${esc(m.setor || '')}</div><div><span>Itens</span>${st.total}</div>
            <div><span>Fornecedor</span>${esc((rows[0] || {}).forn || '')}</div><div><span>Nota(s)</span>${esc(Array.from(new Set(rows.map(r => r.nf).filter(Boolean))).join(', '))}</div>
            <div><span>Motorista</span>${esc(m.motorista || '')}</div><div><span>Situação</span>${m.launched ? 'Lançado' : 'Rascunho'}</div>
        </div>
        <table><thead><tr><th>#</th><th>Código</th><th>Descrição</th><th>Un.</th>${blind ? '' : '<th>Qtd. NF</th>'}<th>Qtd. contada</th><th>NF</th></tr></thead><tbody>
        ${rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.CODPROD || r.cod || '')}</td><td>${esc(r.desc)}</td><td>${esc(r.un || '')}</td>${blind ? '' : `<td class="n">${esc(r.qty_nf)}</td>`}<td class="n ${r.qty ? '' : 'blank'}">${blind && !m.launched ? '' : esc(r.qty || '')}</td><td>${esc(r.nf || '')}</td></tr>`).join('')}
        </tbody></table>
        <div class="sigs"><div>${sig(m.signatures && m.signatures.receb)}<br>Recebimento</div><div>${sig(m.signatures && m.signatures.conf)}<br>Conferente</div></div>
        <script>window.onload=function(){setTimeout(function(){window.print()},300)}<\/script>
        </body></html>`);
        w.document.close();
    }

    // Linhas do mapa com código, unidade e situação por linha
    function renderRowsPlus(m) {
        const tb = $('mapBody');
        if (!tb || !m) return;
        const table = tb.closest('table');
        const blind = isBlind();
        const hasCod = (m.rows || []).some(r => r.CODPROD || r.cod);
        const hasUn = (m.rows || []).some(r => r.un);
        const thead = table.querySelector('thead');
        thead.innerHTML = `<tr><th class="mc-c-n">#</th>${hasCod ? '<th class="mc-c-cod">Código</th>' : ''}<th>Descrição dos materiais</th>${hasUn ? '<th class="mc-c-un">Un.</th>' : ''}<th class="mc-c-q">Qtd. NF</th><th class="mc-c-q">Qtd. contada</th><th class="mc-c-nf">Nota fiscal</th><th>Fornecedor</th><th class="mc-c-st"></th></tr>`;
        const editable = window.isMapEditableForUser(m);
        tb.innerHTML = '';
        (m.rows || []).forEach((r, idx) => {
            const tr = document.createElement('tr');
            tr.dataset.row = r.id;
            const filled = r.qty !== undefined && r.qty !== null && String(r.qty).trim() !== '';
            const hasNf = r.qty_nf !== undefined && r.qty_nf !== '' && r.qty_nf !== null;
            let state = 'empty', diff = 0;
            if (r.desc) {
                state = filled ? 'counted' : 'pending';
                if (filled && hasNf && !blind) {
                    diff = (parseFloat(r.qty) || 0) - (parseFloat(r.qty_nf) || 0);
                    state = diff < 0 ? 'falta' : diff > 0 ? 'sobra' : 'ok';
                }
            }
            tr.className = 'mc-row mc-' + state;
            const ro = (role) => {
                let v = !editable;
                if (editable && !window.isAdmin) {
                    if (role === 'conf' && !window.isConferente) v = true;
                    if (role === 'receb' && !window.isRecebimento) v = true;
                }
                return v;
            };
            const cell = (f, role, extra) => {
                let val = r[f] !== undefined && r[f] !== null ? r[f] : '';
                let readonly = ro(role);
                if (f === 'qty_nf' && blind) { val = '---'; readonly = true; }
                // Itens do XML: descrição, NF e quantidade da nota vêm da nota fiscal
                if (r.chave && (f === 'desc' || f === 'qty_nf' || f === 'nf' || f === 'forn') && r.desc && !window.isAdmin) readonly = true;
                return `<td class="${extra || ''}"><input type="text" class="cell" data-f="${f}" value="${esc(val)}" ${readonly ? 'readonly' : ''} ${f === 'qty' || f === 'qty_nf' ? 'inputmode="decimal"' : ''}></td>`;
            };
            const stIcon = { empty: '', pending: '<i class="fas fa-circle-dot" title="Falta contar"></i>', counted: '<i class="fas fa-check" title="Contado"></i>', ok: '<i class="fas fa-circle-check" title="Igual à nota"></i>', falta: `<span title="Contou menos que a nota"><i class="fas fa-arrow-down"></i> ${nf2(diff, null)}</span>`, sobra: `<span title="Contou mais que a nota"><i class="fas fa-arrow-up"></i> +${nf2(diff, null)}</span>` }[state];
            tr.innerHTML = `<td class="mc-c-n">${r.desc ? idx + 1 : ''}</td>
                ${hasCod ? `<td class="mc-c-cod mono" title="${r.cod ? 'Cód. no fornecedor: ' + esc(r.cod) : ''}">${esc(r.CODPROD || r.cod || '')}</td>` : ''}
                ${cell('desc', 'receb', 'mc-desc')}
                ${hasUn ? `<td class="mc-c-un">${esc(r.un || '')}</td>` : ''}
                ${cell('qty_nf', 'receb', 'mc-c-q num')}
                ${cell('qty', 'conf', 'mc-c-q num mc-count')}
                ${cell('nf', 'receb', 'mc-c-nf')}
                ${cell('forn', 'receb')}
                <td class="mc-c-st">${stIcon}</td>`;
            tb.appendChild(tr);
        });
        renderMapInfo(m);
    }

    function bindMapBody() {
        const tb = $('mapBody');
        if (!tb || tb.__aw) return;
        tb.__aw = true;
        tb.addEventListener('change', (e) => {
            const inp = e.target.closest('input[data-f]');
            const tr = e.target.closest('tr[data-row]');
            if (!inp || !tr || inp.readOnly) return;
            let v = inp.value;
            if (inp.dataset.f === 'qty' || inp.dataset.f === 'qty_nf') v = v.replace(',', '.').trim();
            if (inp.dataset.f === 'desc') v = v.toUpperCase();
            window.updateRow(tr.dataset.row, inp.dataset.f, v);
            const m = currentMap();
            if (m) renderRowsPlus(m);
        });
        // Enter desce para a próxima linha na mesma coluna (como numa planilha)
        tb.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            const inp = e.target.closest('input[data-f]');
            if (!inp) return;
            e.preventDefault();
            inp.dispatchEvent(new Event('change', { bubbles: true }));
            const f = inp.dataset.f;
            const tr = $('mapBody').querySelector(`tr[data-row="${CSS.escape(inp.closest('tr').dataset.row)}"]`);
            const next = tr && tr.nextElementSibling && tr.nextElementSibling.querySelector(`input[data-f="${f}"]:not([readonly])`);
            if (next) next.focus(), next.select();
        });
        tb.addEventListener('click', (e) => {
            const inp = e.target.closest('input[data-f="desc"]');
            if (inp && inp.readOnly && inp.value && window.showProductCodePopup) window.showProductCodePopup(inp.value);
        });
    }

    function mapMatches(m) {
        if (mapFilter.st === 'aberto' && m.launched) return false;
        if (mapFilter.st === 'lancado' && !m.launched) return false;
        if (mapFilter.st === 'div' && !(m.divergence || (!isBlind() && rowStats(m).falta + rowStats(m).sobra > 0))) return false;
        if (mapFilter.q) {
            const hay = [m.placa, m.setor, m.NUNICO, m.NUNOTA, m.motorista].concat((m.rows || []).map(r => `${r.forn} ${r.nf} ${r.desc}`)).join(' ').toUpperCase();
            if (!hay.includes(mapFilter.q)) return false;
        }
        return true;
    }

    function renderMapListPlus() {
        const l = $('mapList');
        if (!l) return;
        const fd = ($('mapListDateFilter') || {}).value || today();
        const all = $('mcAllDates') && $('mcAllDates').checked;
        const maps = (window.mapData || []).filter(m => (all || mapFilter.q ? true : m.date === fd) && window.hasSectorAccess(m.setor) && mapMatches(m))
            .slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id))).slice(0, 300);
        if (!maps.length) {
            l.innerHTML = `<div class="sk-empty sm"><i class="fas fa-clipboard"></i><p>${mapFilter.q || mapFilter.st ? 'Nenhum mapa com esse filtro.' : 'Nenhum mapa para esta data.'}</p></div>`;
            return;
        }
        const blind = isBlind();
        l.innerHTML = maps.map(m => {
            const st = rowStats(m);
            const nfs = Array.from(new Set((m.rows || []).map(r => r.nf).filter(Boolean)));
            const div = !blind && (st.falta || st.sobra);
            const tone = m.divergence && m.divergence.status === 'PENDENTE' ? 'danger' : div ? 'warn' : m.launched ? 'ok' : 'muted';
            return `<div class="mc-item mc-card ${window.currentMapId === m.id ? 'selected' : ''} tone-${tone}" data-id="${esc(m.id)}">
                <div class="mc-card-top"><b>${esc((m.rows || [])[0] && m.rows[0].forn || 'Diversos')}</b><span class="mono">${esc(m.NUNICO || '')}</span></div>
                <small>${esc(m.placa)} · ${esc(m.setor)}${all || mapFilter.q ? ' · ' + fmtDate(m.date) : ''}${nfs.length ? ' · NF ' + esc(nfs.slice(0, 3).join(', ')) + (nfs.length > 3 ? '…' : '') : ''}</small>
                <div class="mc-card-prog"><div class="sk-progress"><i style="width:${st.pct}%"></i></div><span>${st.counted}/${st.total}</span></div>
                <div class="mc-card-tags">
                    ${m.launched ? '<span class="sk-chip ok">Lançado</span>' : '<span class="sk-chip muted">Rascunho</span>'}
                    ${m.origem === 'NFE' ? '<span class="sk-chip info">XML</span>' : ''}
                    ${m.divergence && m.divergence.status === 'PENDENTE' ? '<span class="sk-chip danger">Divergência</span>' : (div ? `<span class="sk-chip warn">${st.falta ? st.falta + ' falta' : ''}${st.falta && st.sobra ? ' / ' : ''}${st.sobra ? st.sobra + ' sobra' : ''}</span>` : '')}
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
        l.addEventListener('click', (e) => { const c = e.target.closest('.mc-card'); if (c) window.loadMap(c.dataset.id); });
        l.addEventListener('contextmenu', (e) => { const c = e.target.closest('.mc-card'); if (c) { e.preventDefault(); window.openMapContextMenu(e.pageX, e.pageY, c.dataset.id); } });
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
                if (m) renderMapInfo(m);
                const sc = $('mcScanCode');
                if (sc && !$('mcScan').hidden && window.isConferente) setTimeout(() => sc.focus(), 50);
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
