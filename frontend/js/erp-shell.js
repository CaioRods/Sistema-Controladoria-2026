// =========================================================================
// CONTROLADORIA AW — ESTRUTURA ERP (v4.1)
// Abas das telas abertas (arrastáveis, fecha uma, as outras ou todas),
// página inicial quando nenhuma tela está aberta, busca de telas (Ctrl+K),
// caminho no topo, menu do usuário, contadores e barra de status.
// Só envolve o window.navTo existente: não muda como as telas funcionam.
// =========================================================================

// Iniciais do usuário para o avatar (substitui os antigos avatares com emoji)
window.awInitials = function (u, fallback) {
    const raw = (u && (u.fullname || u.displayName || u.username)) || fallback || '';
    const words = String(raw).trim().replace(/[._-]+/g, ' ').split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[words.length - 1][0]).toUpperCase();
};

(function () {
    'use strict';

    const VIEWS = {
        'patio':         { title: 'Controle de Pátio', group: 'Logística',   icon: 'fa-truck',            desc: 'Caminhões no pátio por setor' },
        'materia-prima': { title: 'Pesagem',           group: 'Logística',   icon: 'fa-weight-hanging',   desc: 'Entradas, saídas e diferença de peso' },
        'carregamento':  { title: 'Carregamento',      group: 'Logística',   icon: 'fa-dolly',            desc: 'Expedição e carregamentos' },
        'portal-xml':    { title: 'Portal de XML',     group: 'Recebimento', icon: 'fa-file-invoice',     desc: 'Chegada pela chave da NF-e e importação de XML' },
        'pedidos':       { title: 'Pedidos de Compra', group: 'Recebimento', icon: 'fa-cart-flatbed',     desc: 'Pedidos esperados e quanto já chegou' },
        'mapas':         { title: 'Mapas Cegos',       group: 'Conferência', icon: 'fa-clipboard-check',  desc: 'Conferência, assinatura e auditoria' },
        'cadastros':     { title: 'Cadastros Gerais',  group: 'Cadastros',   icon: 'fa-address-book',     desc: 'Fornecedores, transportadoras e motoristas' },
        'produtos':      { title: 'Produtos',          group: 'Cadastros',   icon: 'fa-boxes',            desc: 'Catálogo de produtos' },
        'dashboard':     { title: 'Dashboard',         group: 'Gestão',      icon: 'fa-chart-line',       desc: 'Painéis e indicadores' },
        'relatorios':    { title: 'Relatórios',        group: 'Gestão',      icon: 'fa-chart-pie',        desc: 'Relatórios gerenciais' },
        'notificacoes':  { title: 'Notificações',      group: 'Comunicação', icon: 'fa-bell',             desc: 'Avisos do sistema' },
        'chat':          { title: 'Chat',              group: 'Comunicação', icon: 'fa-comments',         desc: 'Mensagens da equipe' },
        'admin':         { title: 'Administração',     group: 'Sistema',     icon: 'fa-user-shield',      desc: 'Usuários e permissões' },
        'configuracoes': { title: 'Configurações',     group: 'Sistema',     icon: 'fa-cog',              desc: 'Preferências do sistema' },
        'perfil':        { title: 'Meu Perfil',        group: 'Sistema',     icon: 'fa-user',             desc: 'Seus dados e senha' }
    };

    const TABS_KEY = 'aw_open_tabs_v2';
    const MAX_TABS = 12;
    let openTabs = [];
    let activeView = null;   // null = página inicial
    let menuTarget = null;

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // Marca da empresa (erp-marca.js); sem ela, texto neutro
    const MARCA = () => (window.AW && window.AW.marca) || null;

    function currentView() {
        const sec = document.querySelector('.view-section.active');
        return sec ? sec.id.replace(/^view-/, '') : null;
    }

    function canOpen(view) {
        if (!VIEWS[view]) return false;
        if (typeof window.isViewAllowed === 'function' && !window.isViewAllowed(view)) return false;
        const link = document.querySelector(`.menu-item[onclick*="'${view}'"]`);
        if (link && link.style.display === 'none') return false;
        return true;
    }

    // ---------------- Abas ----------------
    function saveTabs() {
        try { sessionStorage.setItem(TABS_KEY, JSON.stringify({ tabs: openTabs, active: activeView })); } catch (e) { /* sem espaço */ }
    }

    function renderTabs() {
        const bar = $('erpTabs');
        if (!bar) return;
        bar.innerHTML = openTabs.map(v => {
            const m = VIEWS[v];
            return `<div class="erp-tab${v === activeView ? ' active' : ''}" role="tab" aria-selected="${v === activeView}" data-view="${esc(v)}" title="${esc(m.group)} / ${esc(m.title)} (arraste para mudar a ordem)">
                <i class="fas ${m.icon} tab-ico"></i><span>${esc(m.title)}</span>
                <span class="tab-close" data-close="${esc(v)}" title="Fechar"><i class="fas fa-xmark"></i></span>
            </div>`;
        }).join('');
        const home = $('erpTabHome');
        if (home) home.classList.toggle('active', activeView === null);
        const all = $('erpCloseAll');
        if (all) all.disabled = openTabs.length === 0;
        const act = bar.querySelector('.erp-tab.active');
        if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    function touchTab(view) {
        if (!VIEWS[view]) return;
        activeView = view;
        if (!openTabs.includes(view)) {
            openTabs.push(view);
            while (openTabs.length > MAX_TABS) {
                const idx = openTabs.findIndex(v => v !== view);
                openTabs.splice(idx, 1);
            }
        }
        hideHome();
        saveTabs();
        renderTabs();
    }

    function closeTabs(list) {
        if (!list.length) return;
        const wasActive = activeView;
        const oldIndex = openTabs.indexOf(wasActive);
        openTabs = openTabs.filter(v => !list.includes(v));
        saveTabs();
        if (wasActive && list.includes(wasActive)) {
            if (openTabs.length) {
                window.navTo(openTabs[Math.min(Math.max(oldIndex, 0), openTabs.length - 1)]);
            } else {
                showHome();
            }
        } else {
            renderTabs();
        }
    }
    const closeTab = (v) => closeTabs([v]);
    const closeAll = () => { if (openTabs.length) closeTabs(openTabs.slice()); else showHome(); };
    window.erpCloseAllTabs = closeAll;

    // Arrastar para reordenar: a aba acompanha o mouse (ou o dedo)
    let suppressClick = false;
    function initDrag(bar) {
        let st = null;
        bar.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || e.target.closest('[data-close]')) return;
            const tab = e.target.closest('.erp-tab');
            if (!tab) return;
            st = { tab, view: tab.dataset.view, x0: e.clientX, id: e.pointerId, on: false, target: null, after: false };
        });
        bar.addEventListener('pointermove', (e) => {
            if (!st || e.pointerId !== st.id) return;
            const dx = e.clientX - st.x0;
            if (!st.on) {
                if (Math.abs(dx) < 6) return;
                st.on = true;
                try { st.tab.setPointerCapture(e.pointerId); } catch (err) { /* sem captura */ }
                st.tab.classList.add('dragging');
                document.body.classList.add('erp-tab-dragging');
            }
            st.tab.style.transform = 'translateX(' + dx + 'px)';
            bar.querySelectorAll('.drop-before,.drop-after').forEach(el => el.classList.remove('drop-before', 'drop-after'));
            st.target = null;
            for (const el of bar.querySelectorAll('.erp-tab')) {
                if (el === st.tab) continue;
                const r = el.getBoundingClientRect();
                if (e.clientX >= r.left && e.clientX <= r.right) {
                    st.target = el.dataset.view;
                    st.after = e.clientX >= r.left + r.width / 2;
                    el.classList.add(st.after ? 'drop-after' : 'drop-before');
                    break;
                }
            }
        });
        const end = (e) => {
            if (!st || (e && e.pointerId !== st.id)) return;
            const s = st;
            st = null;
            document.body.classList.remove('erp-tab-dragging');
            if (!s.on) return;
            suppressClick = true;
            setTimeout(() => { suppressClick = false; }, 0);
            if (s.target) {
                openTabs.splice(openTabs.indexOf(s.view), 1);
                let to = openTabs.indexOf(s.target);
                if (s.after) to += 1;
                openTabs.splice(to, 0, s.view);
                saveTabs();
            }
            renderTabs();
        };
        bar.addEventListener('pointerup', end);
        bar.addEventListener('pointercancel', end);
    }

    // Menu do botão direito na aba
    function openTabMenu(view, x, y) {
        const m = $('erpTabMenu');
        if (!m) return;
        menuTarget = view;
        const idx = openTabs.indexOf(view);
        m.querySelector('[data-act="others"]').disabled = openTabs.length < 2;
        m.querySelector('[data-act="right"]').disabled = idx === openTabs.length - 1;
        m.hidden = false;
        const w = m.offsetWidth, h = m.offsetHeight;
        m.style.left = Math.min(x, window.innerWidth - w - 8) + 'px';
        m.style.top = Math.min(y, window.innerHeight - h - 8) + 'px';
    }
    function closeTabMenu() {
        const m = $('erpTabMenu');
        if (m) m.hidden = true;
        menuTarget = null;
    }

    // ---------------- Página inicial ----------------
    function greeting() {
        const h = new Date().getHours();
        return h < 12 ? 'Bom dia' : (h < 18 ? 'Boa tarde' : 'Boa noite');
    }

    function renderHome() {
        const u = window.loggedUser || {};
        if ($('erpHomeGreet')) $('erpHomeGreet').textContent = greeting() + ',';
        if ($('erpHomeName')) $('erpHomeName').textContent = String(u.fullname || u.username || 'usuário').split(' ')[0];
        if ($('erpHomeDate')) {
            const d = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
            $('erpHomeDate').textContent = d.charAt(0).toUpperCase() + d.slice(1);
        }

        const kp = $('erpHomeKpis');
        if (kp) {
            // Mesmo fuso das chegadas (getBrazilTime); toISOString puro vira o dia às 21h
            const today = (typeof window.getBrazilTime === 'function' ? window.getBrazilTime() : new Date().toISOString()).slice(0, 10);
            const patio = Array.isArray(window.patioData) ? window.patioData : [];
            const maps = Array.isArray(window.mapData) ? window.mapData : [];
            const kpis = [
                { label: 'No pátio agora', value: patio.filter(x => x.status !== 'SAIU').length, icon: 'fa-truck', view: 'patio' },
                { label: 'Entradas hoje', value: patio.filter(x => String(x.chegada || '').startsWith(today)).length, icon: 'fa-right-to-bracket', view: 'patio' },
                { label: 'Mapas em aberto', value: maps.filter(x => !x.launched).length, icon: 'fa-clipboard-list', view: 'mapas' },
                { label: 'Notas aguardando', value: Array.isArray(window.nfeData) ? window.nfeData.filter(n => n.status === 'AGUARDANDO').length : 0, icon: 'fa-file-invoice', view: 'portal-xml' }
            ].filter(k => canOpen(k.view));
            kp.innerHTML = kpis.map(k => `<button type="button" class="erp-home-kpi" data-view="${k.view}">
                <i class="fas ${k.icon}"></i><span class="v">${k.value}</span><span class="l">${esc(k.label)}</span></button>`).join('');
        }

        const grid = $('erpHomeGrid');
        if (grid) {
            grid.innerHTML = Object.keys(VIEWS).filter(v => v !== 'perfil' && canOpen(v)).map(v => {
                const m = VIEWS[v];
                return `<button type="button" class="erp-home-card" data-view="${v}">
                    <span class="ic"><i class="fas ${m.icon}"></i></span>
                    <span class="tx"><b>${esc(m.title)}</b><small>${esc(m.desc)}</small></span>
                </button>`;
            }).join('');
        }
    }

    function showHome() {
        activeView = null;
        document.querySelectorAll('.view-section.active').forEach(s => s.classList.remove('active'));
        document.querySelectorAll('.main-sidebar .menu-item.active').forEach(a => a.classList.remove('active'));
        const home = $('erpHome');
        if (home) {
            home.hidden = false;
            const bg = $('erpHomeBg');
            if (bg && window.WilsonPosts && !bg.dataset.wilsonTheme) window.WilsonPosts.render(bg, { variant: 'home' });
        }
        document.body.classList.add('erp-at-home');
        renderHome();
        if ($('bcModule')) $('bcModule').textContent = 'Início';
        if ($('pageTitle')) $('pageTitle').textContent = 'Página inicial';
        document.title = `Início · ${MARCA() ? MARCA().sistema() : 'Controladoria'}`;
        saveTabs();
        renderTabs();
    }
    window.erpShowHome = showHome;
    window.erpRenderHome = () => { if (activeView === null) renderHome(); };

    function hideHome() {
        const home = $('erpHome');
        if (home) home.hidden = true;
        document.body.classList.remove('erp-at-home');
    }

    // ---------------- Caminho no topo ----------------
    function updateBreadcrumb(view) {
        const m = VIEWS[view];
        const mod = $('bcModule');
        if (mod) mod.textContent = m ? m.group : 'Início';
        const pt = $('pageTitle');
        if (pt && m) pt.textContent = m.title;
        if (m) document.title = `${m.title} · ${MARCA() ? MARCA().sistema() : 'Controladoria'}`;
    }

    // ---------------- Navegação ----------------
    function wrapNav() {
        if (typeof window.navTo !== 'function' || window.navTo.__erp) return;
        const original = window.navTo;
        const wrapped = function (view) {
            const r = original.apply(this, arguments);
            const after = currentView();
            if (after && after === view) {
                // Telas novas (camada de serviços) desenham a si mesmas aqui
                const extra = window.AW && window.AW.views && window.AW.views[after];
                if (extra && typeof extra.render === 'function') {
                    try { extra.render(); } catch (e) { console.error('[ERP] tela ' + after, e); }
                }
                touchTab(after);
                updateBreadcrumb(after);
            }
            closeUserMenu();
            return r;
        };
        wrapped.__erp = true;
        window.navTo = wrapped;
    }

    // ---------------- Busca de telas (Ctrl+K) ----------------
    let results = [];
    let sel = 0;

    function norm(s) {
        return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }

    // ---------------------------------------------------------------------
    // Busca: ao abrir mostra "Mais usados" (com as telas do setor) e "Recentes";
    // ao digitar mostra os resultados. Inclui as telas novas (AW.extras.views).
    // ---------------------------------------------------------------------
    const USE_KEY = 'aw_view_usage_v1';
    const REC_KEY = 'aw_view_recent_v1';
    const userKey = () => { const u = window.loggedUser || {}; return String(u.username || u.id || 'anon').toLowerCase(); };
    const readJson = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v && typeof v === 'object' ? v : def; } catch (e) { return def; } };
    function usage() { const all = readJson(USE_KEY, {}); return all[userKey()] || {}; }
    function recent() { const all = readJson(REC_KEY, {}); return Array.isArray(all[userKey()]) ? all[userKey()] : []; }
    function trackView(view) {
        if (!view || !meta(view)) return;
        try {
            const u = readJson(USE_KEY, {}); const k = userKey();
            u[k] = u[k] || {}; u[k][view] = (u[k][view] || 0) + 1;
            localStorage.setItem(USE_KEY, JSON.stringify(u));
            const r = readJson(REC_KEY, {});
            r[k] = [view].concat((Array.isArray(r[k]) ? r[k] : []).filter(v => v !== view)).slice(0, 8);
            localStorage.setItem(REC_KEY, JSON.stringify(r));
        } catch (e) { /* sem espaço */ }
    }
    window.erpTrackView = trackView;
    // Conta cada tela aberta (por qualquer caminho: busca, menu, abas, atalhos)
    function wrapNavUsage() {
        if (typeof window.navTo !== 'function' || window.navTo.__awUsage) return;
        const prev = window.navTo;
        const w = function (view) { const r = prev.apply(this, arguments); try { trackView(view); } catch (e) { /* sem contagem */ } return r; };
        Object.keys(prev).forEach(k => { w[k] = prev[k]; });
        w.__awUsage = true;
        window.navTo = w;
    }
    window.addEventListener('load', () => { wrapNavUsage(); setTimeout(wrapNavUsage, 2500); });

    // Telas mais indicadas por setor e função (usadas até o uso real formar o ranking)
    const SECTOR_VIEWS = {
        ADMIN:       ['dashboard', 'indicadores', 'relatorios', 'patio', 'portal-xml', 'admin'],
        RECEBIMENTO: ['portal-xml', 'patio', 'pedidos', 'mapas', 'agenda', 'mk-divergencias'],
        ALM:         ['mapas', 'patio', 'qualidade', 'mk-docas', 'mk-divergencias', 'portal-xml'],
        CONFERENTE:  ['mapas', 'patio', 'qualidade', 'mk-docas'],
        GAVA:        ['patio', 'mapas', 'materia-prima', 'painel-tv', 'carregamento'],
        BALANCA:     ['materia-prima', 'mk-tolerancias', 'patio', 'carregamento'],
        COMPRAS:     ['pedidos', 'portal-xml', 'agenda', 'mk-divergencias', 'relatorios'],
        QUALIDADE:   ['qualidade', 'mapas', 'mk-divergencias', 'indicadores'],
        INFRA:       ['patio', 'mapas', 'chat'],
        MANUT:       ['patio', 'mapas', 'chat'],
        PADRAO:      ['patio', 'mapas', 'portal-xml', 'relatorios']
    };
    const SECTOR_NAME = { ADMIN: 'Administração', RECEBIMENTO: 'Recebimento', ALM: 'Almoxarifado', CONFERENTE: 'Conferência', GAVA: 'Gava', BALANCA: 'Balança', COMPRAS: 'Compras', QUALIDADE: 'Qualidade', INFRA: 'Infraestrutura', MANUT: 'Manutenção', PADRAO: '' };
    function userSector() {
        const u = window.loggedUser || {};
        const sec = norm(u.sector || u.setor || ''), role = norm(u.role || '');
        if (/receb/.test(sec)) return 'RECEBIMENTO';
        if (/alm|almox|doca/.test(sec)) return 'ALM';
        if (/gava|portaria/.test(sec)) return 'GAVA';
        if (/balanc|pesag/.test(sec)) return 'BALANCA';
        if (/compra/.test(sec)) return 'COMPRAS';
        if (/qualid|lab/.test(sec)) return 'QUALIDADE';
        if (/infra/.test(sec)) return 'INFRA';
        if (/manut/.test(sec)) return 'MANUT';
        if (role === 'admin' || window.isAdmin) return 'ADMIN';
        if (/receb/.test(role) || window.isRecebimento) return 'RECEBIMENTO';
        if (/confer/.test(role)) return 'CONFERENTE';
        return 'PADRAO';
    }

    const extras = () => (window.AW && AW.extras && AW.extras.views) || {};
    function meta(v) { return VIEWS[v] || extras()[v] || null; }
    function canOpenAny(v) {
        if (VIEWS[v]) return canOpen(v);
        const m = extras()[v];
        if (!m) return false;
        const base = Array.isArray(m.base) && m.base.length ? m.base : null;
        return !base || base.some(b => { try { return typeof window.isViewAllowed !== 'function' || window.isViewAllowed(b); } catch (e) { return true; } });
    }
    function allViews() { return Object.keys(VIEWS).concat(Object.keys(extras()).filter(v => !VIEWS[v])).filter(canOpenAny); }

    function itemHtml(v, i, note) {
        const m = meta(v);
        return `<div class="sr-item awx-sr-own${i === sel ? ' sel' : ''}" data-view="${esc(v)}" data-i="${i}" role="option"><i class="fas ${esc(m.icon || 'fa-window-maximize')}"></i><span class="sr-tt">${esc(m.title)}</span><small>${esc(note || m.group || '')}</small></div>`;
    }

    function renderResults(q) {
        const box = $('erpSearchResults');
        if (!box) return;
        const nq = norm(String(q || '').trim());
        sel = 0;
        const guard = '<div data-awshell="1" hidden></div>'; // o erp-extras não acrescenta itens por cima
        if (!nq) {
            const views = allViews();
            const use = usage();
            const sec = userSector();
            const sugeridas = (SECTOR_VIEWS[sec] || SECTOR_VIEWS.PADRAO).filter(v => views.includes(v));
            const ranking = views.filter(v => (use[v] || 0) >= 2).sort((a, b) => use[b] - use[a]);
            const mais = ranking.concat(sugeridas.filter(v => !ranking.includes(v))).slice(0, 6);
            const rec = recent().filter(v => views.includes(v)).slice(0, 6);
            results = mais.concat(rec);
            let i = 0;
            const left = mais.map(v => itemHtml(v, i++, (use[v] || 0) >= 2 ? (use[v] + 'x') : 'do seu setor')).join('');
            const right = rec.length ? rec.map(v => itemHtml(v, i++, meta(v).group)).join('') : '<div class="sr-empty">As telas que você abrir aparecem aqui.</div>';
            const secName = SECTOR_NAME[sec];
            box.innerHTML = guard + `<div class="sr-split"><div class="sr-col"><div class="sr-head"><i class="fas fa-star"></i> Mais usados${secName ? ` <span>· ${esc(secName)}</span>` : ''}</div>${left}</div><div class="sr-col"><div class="sr-head"><i class="fas fa-clock-rotate-left"></i> Recentes</div>${right}</div></div><div class="sr-foot">Digite para pesquisar · <kbd>↑</kbd><kbd>↓</kbd> navegar · <kbd>Enter</kbd> abrir · <kbd>Esc</kbd> fechar</div>`;
            box.classList.add('sr-wide');
        } else {
            const views = allViews();
            const use = usage();
            const score = (v) => {
                const m = meta(v); const t = norm(m.title);
                let sc = t.startsWith(nq) ? 100 : t.includes(nq) ? 60 : 0;
                if (!sc && (norm(m.group || '').includes(nq) || norm(m.desc || '').includes(nq) || norm(v).includes(nq))) sc = 30;
                return sc ? sc + Math.min(20, use[v] || 0) : 0;
            };
            results = views.map(v => [v, score(v)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).map(x => x[0]);
            box.innerHTML = guard + (results.length
                ? `<div class="sr-head"><i class="fas fa-magnifying-glass"></i> Pesquisa: <span>${esc(String(q).trim())}</span></div>` + results.map((v, i) => itemHtml(v, i, meta(v).group)).join('')
                : `<div class="sr-empty">Nenhuma tela encontrada para "${esc(String(q).trim())}".</div>`);
            box.classList.remove('sr-wide');
        }
        box.classList.add('open');
    }

    function highlight() {
        const box = $('erpSearchResults');
        if (!box) return;
        box.querySelectorAll('.sr-item').forEach((el, i) => el.classList.toggle('sel', i === sel));
        const cur = box.querySelector('.sr-item.sel');
        if (cur) cur.scrollIntoView({ block: 'nearest' });
    }

    function closeResults() {
        const box = $('erpSearchResults');
        if (box) box.classList.remove('open');
    }

    function goTo(view) {
        const input = $('erpSearch');
        if (input) { input.value = ''; input.blur(); }
        closeResults();
        if (view) window.navTo(view);
    }

    function initSearch() {
        const input = $('erpSearch');
        const box = $('erpSearchResults');
        if (!input || !box) return;
        // O campo é de busca, não de login: impede o gerenciador de senhas de oferecer usuários salvos
        input.type = 'search';
        input.setAttribute('autocomplete', 'off');
        input.setAttribute('data-lpignore', 'true');
        input.setAttribute('data-1p-ignore', 'true');
        if (!document.getElementById('awSearchFix')) {
            const st = document.createElement('style');
            st.id = 'awSearchFix';
            st.textContent = '#erpSearch{-webkit-appearance:none;appearance:none}#erpSearch::-webkit-search-cancel-button,#erpSearch::-webkit-search-decoration{-webkit-appearance:none;display:none}';
            document.head.appendChild(st);
        }
        const syncExp = () => input.setAttribute('aria-expanded', box.classList.contains('open') ? 'true' : 'false');
        new MutationObserver(syncExp).observe(box, { attributes: true, attributeFilter: ['class'] });
        input.addEventListener('focus', () => renderResults(input.value));
        input.addEventListener('click', () => { if (!box.classList.contains('open')) renderResults(input.value); });
        input.addEventListener('input', () => renderResults(input.value));
        input.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); if (results.length) { sel = (sel + 1) % results.length; highlight(); } }
            else if (e.key === 'ArrowUp') { e.preventDefault(); if (results.length) { sel = (sel - 1 + results.length) % results.length; highlight(); } }
            else if (e.key === 'Enter') { e.preventDefault(); goTo(results[sel]); }
            else if (e.key === 'Escape') { input.value = ''; input.blur(); closeResults(); }
        });
        box.addEventListener('mousedown', (e) => {
            const item = e.target.closest('.sr-item');
            if (item) { e.preventDefault(); goTo(item.dataset.view); }
        });
        input.addEventListener('blur', () => setTimeout(closeResults, 120));
        document.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
                e.preventDefault();
                input.focus();
                input.select();
            }
        });
    }

    // ---------------- Menu do usuário ----------------
    function closeUserMenu() {
        const m = $('thUserMenu');
        if (m) m.classList.remove('open');
    }
    window.erpToggleUserMenu = function (e) {
        if (e) e.stopPropagation();
        const m = $('thUserMenu');
        if (!m) return;
        if (e && e.target.closest('.th-user-menu')) { closeUserMenu(); return; }
        m.classList.toggle('open');
    };
    window.erpToggleTheme = function () {
        const c = $('darkModeToggle');
        if (c) {
            c.checked = !c.checked;
            if (typeof window.toggleDarkMode === 'function') window.toggleDarkMode();
        } else {
            document.body.classList.toggle('dark-mode');
            localStorage.setItem('aw_dark_mode', document.body.classList.contains('dark-mode'));
        }
    };
    document.addEventListener('click', (e) => {
        if (!e.target.closest('#thUser')) closeUserMenu();
        if (!e.target.closest('#erpTabMenu')) closeTabMenu();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTabMenu(); });
    window.addEventListener('blur', closeTabMenu);

    const ROLE_LABEL = { admin: 'Administrador', administrador: 'Administrador', encarregado: 'Encarregado', user: 'Operador' };

    function fillUser() {
        const u = window.loggedUser || {};
        const name = u.fullname || u.username || '—';
        const roleKey = String(u.role || '').toLowerCase();
        const role = ROLE_LABEL[roleKey] || u.label || u.role || '';
        const sector = u.sector ? ` · ${u.sector}` : '';
        if ($('thUserName')) $('thUserName').textContent = u.username || name;
        if ($('thUserRole')) $('thUserRole').textContent = role + sector;
        if ($('sbUser')) $('sbUser').textContent = `${u.username || '—'} (${role || 'usuário'})`;
        mirrorAvatar();
    }

    function mirrorAvatar() {
        const src = $('sidebarUserAvatar');
        const dst = $('thAvatar');
        if (!src || !dst) return;
        const img = src.querySelector('img');
        if (img) {
            dst.innerHTML = `<img src="${img.getAttribute('src')}" alt="">`;
            dst.style.background = 'transparent';
        } else {
            dst.textContent = (src.textContent || '').trim().slice(0, 2) || window.awInitials(window.loggedUser);
            dst.style.background = src.style.backgroundColor || '';
        }
    }

    // ---------------- Contadores e conexão ----------------
    function mirrorBadge(srcId, dstId) {
        const src = $(srcId);
        const dst = $(dstId);
        if (!src || !dst) return;
        // O sino é controlado pela central de notificações quando ela existe
        if (dstId === 'thBadgeNotif' && window.AW && window.AW.notifCenter) return;
        const n = parseInt((src.textContent || '0').trim(), 10) || 0;
        const visible = src.style.display !== 'none' && n > 0;
        dst.textContent = n > 99 ? '99+' : String(n);
        dst.classList.toggle('show', visible);
    }

    function mirrorConn() {
        const s = $('socketStatus');
        const sb = $('sbConn');
        if (!s || !sb) return;
        const txt = (s.textContent || '').trim();
        const online = /online|conectado/i.test(txt);
        sb.classList.toggle('off', !online);
        sb.lastChild.textContent = ' ' + (online ? 'Conectado ao servidor' : (txt || 'Sem conexão'));
    }

    function hideEmptyGroups() {
        document.querySelectorAll('.nav-group').forEach(g => {
            const items = [...g.querySelectorAll('.menu-item')];
            const anyVisible = items.some(a => a.style.display !== 'none');
            g.style.display = anyVisible ? '' : 'none';
        });
    }

    function observe() {
        const mo = new MutationObserver(() => {
            mirrorBadge('badgeNotif', 'thBadgeNotif');
            mirrorBadge('badgeChat', 'thBadgeChat');
            mirrorConn();
            mirrorAvatar();
            hideEmptyGroups();
        });
        ['badgeNotif', 'badgeChat', 'socketStatus', 'sidebarUserAvatar'].forEach(id => {
            const el = $(id);
            if (el) mo.observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style', 'src'] });
        });
        document.querySelectorAll('.main-sidebar .menu-item').forEach(a => mo.observe(a, { attributes: true, attributeFilter: ['style'] }));
    }

    // ---------------- Sem emojis ----------------
    // Textos antigos do banco (mensagens, avisos, nomes) podem ter emojis:
    // eles são retirados na hora de aparecer na tela.
    const EMOJI_RE = /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)(?:[\uFE0F\u200D\u20E3]|\p{Emoji_Presentation}|\p{Extended_Pictographic})*\s?/gu;
    const SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, INPUT: 1, NOSCRIPT: 1 };

    function cleanText(node) {
        if (!node || node.nodeType !== 3) return;
        const p = node.parentNode;
        if (!p || SKIP[p.nodeName]) return;
        const v = node.nodeValue;
        if (!v) return;
        const out = v.replace(EMOJI_RE, '');
        if (out !== v) node.nodeValue = out;
    }
    function cleanTree(root) {
        if (!root) return;
        if (root.nodeType === 3) { cleanText(root); return; }
        if (root.nodeType !== 1 || SKIP[root.nodeName]) return;
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) cleanText(n);
    }
    function startEmojiFilter() {
        cleanTree(document.body);
        new MutationObserver(list => {
            for (const m of list) {
                if (m.type === 'characterData') cleanText(m.target);
                else m.addedNodes.forEach(cleanTree);
            }
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
    }

    function startDate() {
        const el = $('sbDate');
        if (!el) return;
        const tick = () => { el.textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }); };
        tick();
        setInterval(tick, 60000);
    }

    // ---------------- Início ----------------
    function init() {
        wrapNav();

        let saved = null;
        try { saved = JSON.parse(sessionStorage.getItem(TABS_KEY) || 'null'); } catch (e) { saved = null; }
        openTabs = saved && Array.isArray(saved.tabs) ? saved.tabs.filter(v => VIEWS[v] && canOpen(v)) : [];

        // Ao entrar: volta para a tela em que estava, ou abre a página inicial
        if (saved && saved.active && openTabs.includes(saved.active)) {
            window.navTo(saved.active);
        } else {
            showHome();
        }

        const bar = $('erpTabs');
        if (bar) {
            bar.addEventListener('click', (e) => {
                if (suppressClick) return;
                const close = e.target.closest('[data-close]');
                if (close) { e.stopPropagation(); closeTab(close.dataset.close); return; }
                const tab = e.target.closest('.erp-tab');
                if (tab && tab.dataset.view !== activeView) window.navTo(tab.dataset.view);
            });
            bar.addEventListener('auxclick', (e) => {
                const tab = e.target.closest('.erp-tab');
                if (e.button === 1 && tab) { e.preventDefault(); closeTab(tab.dataset.view); }
            });
            bar.addEventListener('contextmenu', (e) => {
                const tab = e.target.closest('.erp-tab');
                if (!tab) return;
                e.preventDefault();
                e.stopPropagation();
                openTabMenu(tab.dataset.view, e.clientX, e.clientY);
            });
            initDrag(bar);
        }

        const menu = $('erpTabMenu');
        if (menu) {
            menu.addEventListener('click', (e) => {
                const b = e.target.closest('button[data-act]');
                if (!b || b.disabled || !menuTarget) return;
                const v = menuTarget;
                closeTabMenu();
                if (b.dataset.act === 'close') closeTab(v);
                else if (b.dataset.act === 'others') closeTabs(openTabs.filter(x => x !== v));
                else if (b.dataset.act === 'right') closeTabs(openTabs.slice(openTabs.indexOf(v) + 1));
                else if (b.dataset.act === 'all') closeAll();
            });
        }
        const homeBtn = $('erpTabHome');
        if (homeBtn) homeBtn.addEventListener('click', showHome);
        const closeAllBtn = $('erpCloseAll');
        if (closeAllBtn) closeAllBtn.addEventListener('click', closeAll);
        const crumbHome = document.querySelector('.erp-breadcrumb .fa-house, .erp-breadcrumb .fa-home');
        if (crumbHome) { crumbHome.style.cursor = 'pointer'; crumbHome.title = 'Página inicial'; crumbHome.addEventListener('click', showHome); }

        const homeEl = $('erpHome');
        if (homeEl) {
            homeEl.addEventListener('click', (e) => {
                const b = e.target.closest('[data-view]');
                if (b) window.navTo(b.dataset.view);
            });
        }

        // Atalho: Ctrl+Shift+W fecha todas as telas
        document.addEventListener('keydown', (e) => {
            if (e.ctrlKey && e.shiftKey && (e.key === 'W' || e.key === 'w')) { e.preventDefault(); closeAll(); }
        });

        initSearch();
        fillUser();
        mirrorBadge('badgeNotif', 'thBadgeNotif');
        mirrorBadge('badgeChat', 'thBadgeChat');
        mirrorConn();
        hideEmptyGroups();
        observe();
        startDate();
        startEmojiFilter();
        renderTabs();

        // As permissões e os dados chegam depois do carregamento: confere de novo
        setTimeout(() => { hideEmptyGroups(); fillUser(); if (activeView === null) renderHome(); }, 1500);
        // Os números da página inicial se atualizam enquanto ela está aberta
        setInterval(() => { if (activeView === null && !document.hidden) renderHome(); }, 5000);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
