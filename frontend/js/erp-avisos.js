// =========================================================================
// CONTROLADORIA AW — AVISOS DO SERVIDOR (v1.0)
//
// Botão "Avisos" no cabeçalho (ao lado do sino de notificações da tela), com a
// lista dos avisos gerados no servidor (migração 016): compra para aprovar,
// chamado com prazo vencido, nota ou mapa com divergência, decisão de compra,
// requisição atendida. Marca como lido e guarda as preferências (tela e e-mail).
//
// Sem a 016, na demonstração, na prévia ou sem Supabase o botão não aparece
// e nada muda. Consulta a cada 60 s com a aba visível.
//
//   AW.avisos = { pronto, disponivel(), atualizar(), abrir(), fechar(), preferencias() }
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const W = window;
    const AW = W.AW = W.AW || {};
    if (AW.avisos) return;

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const toast = (m, t) => { try { if (AW.toast) return AW.toast(m, t); } catch (e) { /* segue */ } };
    const sb = () => W.supabaseClient || null;
    const isDemo = () => !!(W.AWDemo && W.AWDemo.active);
    const semFuncao = (e) => !!e && (['PGRST202', '42883', 'PGRST205', '42P01'].includes(e.code) || e.status === 404 || /could not find the function|does not exist|schema cache/i.test(String(e.message || '')));
    const ICONES = { 'compra.aprovar': 'fa-file-signature', 'compra.atrasada': 'fa-hourglass-half', 'compra.decisao': 'fa-cart-shopping', 'requisicao.atendida': 'fa-box-open', 'chamado.sla': 'fa-clock', 'nota.divergente': 'fa-file-invoice', 'mapa.divergente': 'fa-triangle-exclamation' };
    const TOM = { 'compra.atrasada': 'warn', 'chamado.sla': 'danger', 'nota.divergente': 'danger', 'mapa.divergente': 'danger', 'compra.aprovar': 'warn' };

    let ligado = false, lista = [], naoLidos = 0, timer = null, ultimoId = 0, aba = 'lista', prefs = null;

    function quando(iso) {
        const t = Date.parse(iso);
        if (isNaN(t)) return '';
        const s = Math.round((Date.now() - t) / 1000);
        if (s < 60) return 'agora';
        if (s < 3600) return Math.floor(s / 60) + ' min';
        if (s < 86400) return Math.floor(s / 3600) + ' h';
        const d = new Date(t - 3 * 3600e3).toISOString();
        return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
    }

    async function rpc(nome, params) {
        const c = sb();
        if (!c || typeof c.rpc !== 'function') throw Object.assign(new Error('sem supabase'), { code: 'sem' });
        const r = await c.rpc(nome, params || {});
        if (r && r.error) throw r.error;
        return r ? r.data : null;
    }

    async function detectar() {
        if (isDemo() || !sb() || (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.port === '5181')) return false;
        try {
            const v = await Promise.race([rpc('aw_avisos_versao'), new Promise((_, n) => setTimeout(() => n(new Error('tempo')), 4000))]);
            return Number(v) >= 16;
        } catch (e) { return false; }
    }

    // ---------------- botão e painel ----------------
    function montarBotao() {
        if ($('awAvisosBtn')) return;
        const ref = $('thNotifBtn');
        const pai = ref ? ref.parentNode : document.querySelector('.top-header .th-right');
        if (!pai) return;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'th-icon-btn awv-btn';
        b.id = 'awAvisosBtn';
        b.title = 'Avisos do sistema (também por e-mail)';
        b.setAttribute('aria-haspopup', 'dialog');
        b.setAttribute('aria-label', 'Avisos do sistema');
        b.innerHTML = '<i class="fas fa-bullhorn"></i><span class="th-badge" id="awAvisosBadge"></span>';
        b.addEventListener('click', (e) => { e.stopPropagation(); const p = $('awAvisosPainel'); if (p && !p.hidden) fechar(); else abrir(); });
        pai.insertBefore(b, ref || pai.firstChild);
    }
    function badge() {
        const b = $('awAvisosBadge');
        if (!b) return;
        b.textContent = naoLidos > 99 ? '99+' : String(naoLidos);
        b.classList.toggle('show', naoLidos > 0);
    }
    function montarPainel() {
        if ($('awAvisosPainel')) return $('awAvisosPainel');
        const p = document.createElement('div');
        p.id = 'awAvisosPainel';
        p.className = 'erp-notif-panel awv-painel';
        p.hidden = true;
        p.setAttribute('role', 'dialog');
        p.setAttribute('aria-label', 'Avisos do sistema');
        p.innerHTML = `<div class="np-head"><b>Avisos</b><div class="np-head-act"><button class="np-link" data-awv="lidos"><i class="fas fa-check-double"></i> Marcar tudo como lido</button><button class="sk-icon" data-awv="fechar" title="Fechar"><i class="fas fa-xmark"></i></button></div></div>
            <div class="np-tabs"><button data-awv="aba-lista">Avisos</button><button data-awv="aba-pref">Preferências</button></div>
            <div class="np-list awv-corpo"></div>`;
        document.body.appendChild(p);
        p.addEventListener('click', onClick);
        document.addEventListener('click', (e) => { if (!p.hidden && !e.target.closest('#awAvisosPainel') && !e.target.closest('#awAvisosBtn')) fechar(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !p.hidden) fechar(); });
        return p;
    }
    function posicionar() {
        const p = $('awAvisosPainel'), b = $('awAvisosBtn');
        if (!p || !b) return;
        const r = b.getBoundingClientRect();
        p.style.top = (r.bottom + 8) + 'px';
        p.style.right = Math.max(8, W.innerWidth - r.right - 8) + 'px';
    }
    function render() {
        const p = $('awAvisosPainel');
        if (!p || p.hidden) return;
        p.querySelectorAll('[data-awv^="aba-"]').forEach(b => b.classList.toggle('active', b.dataset.awv === 'aba-' + aba));
        const c = p.querySelector('.awv-corpo');
        if (aba === 'pref') {
            if (!prefs) { c.innerHTML = '<div class="np-empty"><p>Carregando...</p></div>'; return; }
            c.innerHTML = `<table class="awv-pref"><thead><tr><th>Aviso</th><th>Na tela</th><th>Por e-mail</th></tr></thead><tbody>${prefs.map((x, i) => `<tr><td>${esc(x.titulo)}</td><td><input type="checkbox" data-awvp="${i}" data-k="tela"${x.tela ? ' checked' : ''} aria-label="Na tela"></td><td><input type="checkbox" data-awvp="${i}" data-k="email"${x.email ? ' checked' : ''} aria-label="Por e-mail"></td></tr>`).join('')}</tbody></table>
                <div class="awv-nota">O e-mail vai para o endereço do seu usuário, uma vez por aviso, enquanto você não abrir o aviso aqui. Logins internos sem e-mail de verdade não recebem.</div>
                <div class="awv-pref-foot"><button class="sk-btn primary" data-awv="salvar-pref"><i class="fas fa-floppy-disk"></i> Salvar preferências</button></div>`;
            return;
        }
        c.innerHTML = lista.length ? lista.map((a, i) => `
            <button class="np-item ${a.lido_em ? '' : 'unread'}" data-awvi="${i}">
                <span class="np-ico ${TOM[a.tipo] || 'info'}"><i class="fas ${ICONES[a.tipo] || 'fa-bell'}"></i></span>
                <span class="np-tx"><b>${esc(a.titulo)}</b><small>${esc(a.texto || '')}</small></span>
                <span class="np-when">${esc(quando(a.criado_em))}</span>
            </button>`).join('') : '<div class="np-empty"><i class="fas fa-bell-slash"></i><p>Nenhum aviso por aqui.</p></div>';
    }
    async function onClick(e) {
        e.stopPropagation();
        const a = e.target.closest('[data-awv]');
        if (a) {
            const k = a.dataset.awv;
            if (k === 'fechar') return fechar();
            if (k === 'aba-lista') { aba = 'lista'; return render(); }
            if (k === 'aba-pref') { aba = 'pref'; render(); return carregarPrefs(); }
            if (k === 'lidos') { try { await rpc('avisos_marcar_lidos', { p_ids: null }); } catch (err) { return toast('Não foi possível marcar os avisos.', 'warn'); } return atualizar(); }
            if (k === 'salvar-pref') return salvarPrefs();
            return;
        }
        const it = e.target.closest('[data-awvi]');
        if (it) {
            const av = lista[+it.dataset.awvi];
            if (!av) return;
            if (!av.lido_em) { av.lido_em = new Date().toISOString(); naoLidos = Math.max(0, naoLidos - 1); badge(); rpc('avisos_marcar_lidos', { p_ids: [av.id] }).catch(() => {}); }
            fechar();
            if (av.link && typeof W.navTo === 'function' && /^[a-z0-9-]+$/i.test(av.link)) { try { W.navTo(av.link); } catch (err) { /* tela indisponível */ } }
        }
    }
    document.addEventListener('change', (e) => {
            const cb = e.target.closest && e.target.closest('#awAvisosPainel [data-awvp]');
            if (!cb || !prefs) return;
            const x = prefs[+cb.dataset.awvp];
            if (x) x[cb.dataset.k] = cb.checked;
        });
    async function carregarPrefs() {
        try { prefs = (await rpc('avisos_preferencias_minhas')) || []; } catch (e) { prefs = []; toast('Não foi possível ler as preferências.', 'warn'); }
        render();
    }
    async function salvarPrefs() {
        if (!prefs) return;
        try {
            prefs = (await rpc('avisos_preferencias_salvar', { p: prefs.map(x => ({ tipo: x.tipo, tela: !!x.tela, email: !!x.email })) })) || prefs;
            toast('Preferências salvas.', 'ok');
            render();
            atualizar();
        } catch (e) { toast('Não foi possível salvar as preferências.', 'warn'); }
    }
    function abrir() { const p = montarPainel(); p.hidden = false; posicionar(); render(); const b = $('awAvisosBtn'); if (b) b.classList.add('on'); atualizar(); }
    function fechar() { const p = $('awAvisosPainel'); if (p) p.hidden = true; const b = $('awAvisosBtn'); if (b) b.classList.remove('on'); }

    async function atualizar() {
        if (!ligado) return;
        try {
            const r = (await rpc('avisos_meus', { p_limite: 50 })) || {};
            lista = Array.isArray(r.avisos) ? r.avisos : [];
            const antes = naoLidos;
            naoLidos = Number(r.nao_lidos) || 0;
            const maior = lista.reduce((m, a) => Math.max(m, Number(a.id) || 0), 0);
            if (ultimoId && maior > ultimoId && naoLidos > antes && typeof W.playBeep === 'function') { try { W.playBeep(); } catch (e) { /* sem som */ } }
            ultimoId = Math.max(ultimoId, maior);
            badge();
            render();
        } catch (e) {
            if (semFuncao(e)) desligar();
        }
    }
    function desligar() {
        ligado = false;
        clearInterval(timer);
        const b = $('awAvisosBtn'); if (b) b.remove();
        fechar();
    }

    async function iniciar() {
        if (ligado) return true;
        if (!(await detectar())) return false;
        ligado = true;
        montarBotao();
        await atualizar();
        clearInterval(timer);
        timer = setInterval(() => { if (!document.hidden) atualizar(); }, 60000);
        return true;
    }
    W.addEventListener('resize', () => { const p = $('awAvisosPainel'); if (p && !p.hidden) posicionar(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && ligado) atualizar(); });
    document.addEventListener('aw:sair', () => { desligar(); lista = []; naoLidos = 0; prefs = null; ultimoId = 0; });
    document.addEventListener('aw:tenant', () => { if (ligado) atualizar(); });

    const pronto = new Promise((res) => {
        const ir = () => setTimeout(() => iniciar().then(res, () => res(false)), 2500);
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ir); else ir();
    });

    AW.avisos = { pronto, disponivel: () => ligado, atualizar, abrir, fechar, preferencias: () => { abrir(); aba = 'pref'; render(); carregarPrefs(); } };
})();
