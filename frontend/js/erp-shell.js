// =========================================================================
// CONTROLADORIA AW — ESTRUTURA ERP (v4.0)
// Abas de telas abertas, busca de telas (Ctrl+K), caminho no topo,
// menu do usuário, contadores e barra de status.
// Só envolve o window.navTo existente: não muda como as telas funcionam.
// =========================================================================
(function () {
    'use strict';

    const VIEWS = {
        'patio':         { title: 'Controle de Pátio', group: 'Logística',   icon: 'fa-truck' },
        'materia-prima': { title: 'Pesagem',           group: 'Logística',   icon: 'fa-weight-hanging' },
        'carregamento':  { title: 'Carregamento',      group: 'Logística',   icon: 'fa-dolly' },
        'mapas':         { title: 'Mapas Cegos',       group: 'Conferência', icon: 'fa-clipboard-check' },
        'cadastros':     { title: 'Cadastros Gerais',  group: 'Cadastros',   icon: 'fa-address-book' },
        'produtos':      { title: 'Produtos',          group: 'Cadastros',   icon: 'fa-boxes' },
        'dashboard':     { title: 'Dashboard',         group: 'Gestão',      icon: 'fa-chart-line' },
        'relatorios':    { title: 'Relatórios',        group: 'Gestão',      icon: 'fa-chart-pie' },
        'notificacoes':  { title: 'Notificações',      group: 'Comunicação', icon: 'fa-bell' },
        'chat':          { title: 'Chat',              group: 'Comunicação', icon: 'fa-comments' },
        'admin':         { title: 'Administração',     group: 'Sistema',     icon: 'fa-user-shield' },
        'configuracoes': { title: 'Configurações',     group: 'Sistema',     icon: 'fa-cog' },
        'perfil':        { title: 'Meu Perfil',        group: 'Sistema',     icon: 'fa-user' }
    };

    const TABS_KEY = 'aw_open_tabs';
    const MAX_TABS = 8;
    let openTabs = [];
    let activeView = null;

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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
        try { sessionStorage.setItem(TABS_KEY, JSON.stringify(openTabs)); } catch (e) { /* sem espaço */ }
    }

    function renderTabs() {
        const bar = $('erpTabs');
        if (!bar) return;
        bar.innerHTML = openTabs.map(v => {
            const m = VIEWS[v];
            const closable = openTabs.length > 1;
            return `<div class="erp-tab${v === activeView ? ' active' : ''}" role="tab" aria-selected="${v === activeView}" data-view="${esc(v)}" title="${esc(m.group)} / ${esc(m.title)}">
                <i class="fas ${m.icon} tab-ico"></i><span>${esc(m.title)}</span>
                ${closable ? `<span class="tab-close" data-close="${esc(v)}" title="Fechar aba"><i class="fas fa-xmark"></i></span>` : ''}
            </div>`;
        }).join('');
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
        saveTabs();
        renderTabs();
    }

    function closeTab(view) {
        const i = openTabs.indexOf(view);
        if (i < 0 || openTabs.length <= 1) return;
        openTabs.splice(i, 1);
        saveTabs();
        if (view === activeView) {
            const next = openTabs[Math.min(i, openTabs.length - 1)];
            window.navTo(next);
        } else {
            renderTabs();
        }
    }

    // ---------------- Caminho no topo ----------------
    function updateBreadcrumb(view) {
        const m = VIEWS[view];
        const mod = $('bcModule');
        if (mod) mod.textContent = m ? m.group : 'Início';
        const pt = $('pageTitle');
        if (pt && m) pt.textContent = m.title;
        if (m) document.title = `${m.title} · Controladoria AW`;
    }

    // ---------------- Navegação ----------------
    function wrapNav() {
        if (typeof window.navTo !== 'function' || window.navTo.__erp) return;
        const original = window.navTo;
        const wrapped = function (view, el) {
            const before = currentView();
            const r = original.apply(this, arguments);
            const after = currentView();
            if (after && (after !== before || after === view)) {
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

    function renderResults(q) {
        const box = $('erpSearchResults');
        if (!box) return;
        const nq = norm(q.trim());
        results = Object.keys(VIEWS).filter(canOpen).filter(v => {
            if (!nq) return true;
            const m = VIEWS[v];
            return norm(m.title).includes(nq) || norm(m.group).includes(nq) || norm(v).includes(nq);
        });
        sel = 0;
        box.innerHTML = results.length
            ? results.map((v, i) => `<div class="sr-item${i === sel ? ' sel' : ''}" data-view="${esc(v)}"><i class="fas ${VIEWS[v].icon}"></i>${esc(VIEWS[v].title)}<small>${esc(VIEWS[v].group)}</small></div>`).join('')
            : '<div class="sr-empty">Nenhuma tela encontrada.</div>';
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
        input.addEventListener('focus', () => renderResults(input.value));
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
    });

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
            dst.textContent = (src.textContent || '').trim().slice(0, 2) || ((window.loggedUser || {}).username || '?')[0];
            dst.style.background = src.style.backgroundColor || '';
        }
    }

    // ---------------- Contadores e conexão ----------------
    function mirrorBadge(srcId, dstId) {
        const src = $(srcId);
        const dst = $(dstId);
        if (!src || !dst) return;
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

        try {
            const saved = JSON.parse(sessionStorage.getItem(TABS_KEY) || '[]');
            openTabs = Array.isArray(saved) ? saved.filter(v => VIEWS[v]) : [];
        } catch (e) { openTabs = []; }

        const v = currentView() || 'patio';
        openTabs = openTabs.filter(canOpen);
        touchTab(v);
        updateBreadcrumb(v);

        const bar = $('erpTabs');
        if (bar) {
            bar.addEventListener('click', (e) => {
                const close = e.target.closest('[data-close]');
                if (close) { e.stopPropagation(); closeTab(close.dataset.close); return; }
                const tab = e.target.closest('.erp-tab');
                if (tab && tab.dataset.view !== activeView) window.navTo(tab.dataset.view);
            });
            bar.addEventListener('auxclick', (e) => {
                const tab = e.target.closest('.erp-tab');
                if (e.button === 1 && tab) { e.preventDefault(); closeTab(tab.dataset.view); }
            });
        }

        initSearch();
        fillUser();
        mirrorBadge('badgeNotif', 'thBadgeNotif');
        mirrorBadge('badgeChat', 'thBadgeChat');
        mirrorConn();
        hideEmptyGroups();
        observe();
        startDate();

        // As permissões são aplicadas depois do carregamento: confere de novo
        setTimeout(() => { hideEmptyGroups(); fillUser(); }, 1500);
    }

    // Os módulos (type="module") rodam antes do DOMContentLoaded
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
