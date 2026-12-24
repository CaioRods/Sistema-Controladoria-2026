/* =====================================================================
 * Controladoria — primeiros passos da empresa nova (rodada 4, COMERCIAL)
 *
 * Um cartão discreto no canto da home, só para o ADMINISTRADOR de uma
 * empresa nova (nunca na empresa principal/Wilson), com 4 passos:
 *   1. marca da empresa      (tela "marca-empresa")
 *   2. usuários dos setores  (tela "admin")
 *   3. cadastros pela importação de planilhas (tela "importar")
 *   4. docas                 (tela "mk-docas")
 * Cada passo se marca sozinho quando o dado aparece (ou pelo botão
 * "Já fiz"). Concluídos os 4, ou dispensado, o cartão some.
 * Estado salvo em app_data, chave "aw_onboarding" (um objeto por empresa),
 * com cópia no localStorage por empresa. Sem servidor: só no navegador.
 * Desenvolvido por Caio Victor Rodrigues.
 * ===================================================================== */
(function () {
    'use strict';
    window.AW = window.AW || {};
    if (window.AW.onboarding) return;

    const CHAVE = 'aw_onboarding';
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const arr = (v) => (Array.isArray(v) ? v : []);
    const tenant = () => window.AWTenant || null;
    const chaveLocal = () => CHAVE + '_' + ((tenant() && (tenant().id || tenant().slug)) || 'local');

    const PASSOS = [
        { id: 'marca', titulo: 'Coloque a marca da empresa', desc: 'Logo, cor e rodapé que saem nas telas e impressões.', tela: 'marca-empresa', icone: 'fa-palette',
          feito: () => { const m = (tenant() && tenant().marca) || {}; return !!(m.logoUrl || m.cor); } },
        { id: 'usuarios', titulo: 'Cadastre os usuários dos setores', desc: 'Portaria, conferência, qualidade, compras: cada um com o seu acesso.', tela: 'admin', icone: 'fa-users',
          feito: () => arr(window.usersData).length >= 2 },
        { id: 'cadastros', titulo: 'Importe fornecedores e produtos', desc: 'Pela planilha modelo, em Importar e Exportar.', tela: 'importar', icone: 'fa-file-import',
          feito: () => arr(window.suppliersData).length > 0 || arr(window.productsData).length > 0 },
        { id: 'docas', titulo: 'Configure as docas', desc: 'Quantas docas, nomes e quais estão livres.', tela: 'mk-docas', icone: 'fa-warehouse',
          feito: () => arr(window.mkDocasData).length > 0 }
    ];

    const st = { estado: null, aberto: false, el: null, timer: null };

    function lerLocal() {
        try { return JSON.parse(localStorage.getItem(chaveLocal()) || 'null'); } catch (e) { return null; }
    }
    async function lerServidor() {
        const sb = window.supabaseClient;
        if (!sb || (window.AWDemo && window.AWDemo.active)) return null;
        try {
            const r = await Promise.race([
                sb.from('app_data').select('value').eq('key', CHAVE).maybeSingle(),
                new Promise((_, rej) => setTimeout(() => rej(new Error('tempo')), 6000))
            ]);
            return r && !r.error && r.data && r.data.value && typeof r.data.value === 'object' ? r.data.value : null;
        } catch (e) { return null; }
    }
    function salvar() {
        const e = st.estado;
        if (!e) return;
        e.atualizado_em = new Date().toISOString();
        try { localStorage.setItem(chaveLocal(), JSON.stringify(e)); } catch (er) { /* sem espaço */ }
        if (window.AWDemo && window.AWDemo.active) return;
        if (tenant() && typeof tenant().podeGravar === 'function' && !tenant().podeGravar()) return;
        if (typeof window.saveToServer === 'function' && window.isDataLoadedFromServer === true) {
            try { window.saveToServer(CHAVE, e); } catch (er) { /* fica no navegador */ }
        }
    }

    function situacao() {
        const e = st.estado || {};
        const feitos = e.feitos || {};
        return PASSOS.map(p => { let auto = false; try { auto = !!p.feito(); } catch (er) { auto = false; } return Object.assign({}, p, { ok: auto || !!feitos[p.id] }); });
    }

    function deveMostrar() {
        const u = window.loggedUser || {};
        const t = tenant();
        if (!document.querySelector('main.content-area')) return false;
        if (u.role !== 'admin') return false;
        if (!t || t.padrao || t.slug === 'wilson' || t.isSuperAdmin) return false;
        const e = st.estado || {};
        return !(e.concluido || e.dispensado);
    }

    function abrirTela(id) {
        try {
            if (typeof window.navTo === 'function') { window.navTo(id); return; }
        } catch (e) { /* tenta pelo menu */ }
        const a = document.getElementById('awxMenu-' + id);
        if (a) a.click();
    }

    function estilo() {
        if (document.getElementById('awOnbEstilo')) return;
        const s = document.createElement('style');
        s.id = 'awOnbEstilo';
        s.textContent = `
.aw-onb{position:fixed;left:16px;bottom:16px;z-index:1500;width:340px;max-width:calc(100vw - 32px);background:var(--bg-card,#fff);color:var(--text-main,#1e293b);
  border:1px solid var(--border-color,#e2e8f0);border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.18);font-size:13px}
.aw-onb-cab{display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:pointer;border-bottom:1px solid transparent}
.aw-onb.aberto .aw-onb-cab{border-bottom-color:var(--border-color,#e2e8f0)}
.aw-onb-cab b{flex:1}
.aw-onb-cab small{color:var(--text-muted,#64748b)}
.aw-onb-cab button{background:none;border:0;color:var(--text-muted,#64748b);cursor:pointer;padding:2px 4px}
.aw-onb-barra{height:4px;background:var(--bg-subtle,#f1f5f9);margin:0 12px 8px;border-radius:2px;overflow:hidden}
.aw-onb-barra i{display:block;height:100%;background:var(--primary,#c2413b)}
.aw-onb-lista{display:none;padding:4px 12px 10px}
.aw-onb.aberto .aw-onb-lista{display:block}
.aw-onb-passo{display:flex;gap:10px;padding:8px 0;border-top:1px solid var(--border-color,#e2e8f0)}
.aw-onb-passo:first-child{border-top:0}
.aw-onb-passo .ico{width:22px;text-align:center;color:var(--text-muted,#64748b);padding-top:2px}
.aw-onb-passo.ok .ico{color:var(--ok,#16a34a)}
.aw-onb-passo.ok .tit{text-decoration:line-through;color:var(--text-muted,#64748b)}
.aw-onb-passo .tit{font-weight:600}
.aw-onb-passo .dsc{color:var(--text-muted,#64748b);font-size:12px;margin:2px 0 6px}
.aw-onb-passo .acoes{display:flex;gap:6px;flex-wrap:wrap}
.aw-onb-passo .acoes button{font-size:12px;padding:3px 8px;border-radius:3px;border:1px solid var(--border-color,#e2e8f0);background:var(--bg-subtle,#f8fafc);color:var(--text-main,#1e293b);cursor:pointer}
.aw-onb-passo .acoes button.pri{background:var(--primary,#c2413b);border-color:var(--primary,#c2413b);color:#fff}
.aw-onb-pe{display:flex;justify-content:space-between;align-items:center;padding-top:8px;border-top:1px solid var(--border-color,#e2e8f0);color:var(--text-muted,#64748b);font-size:12px}
.aw-onb-pe button{background:none;border:0;color:var(--text-muted,#64748b);text-decoration:underline;cursor:pointer;font-size:12px}
@media (max-width:600px){.aw-onb{left:8px;right:8px;bottom:8px;width:auto}}
@media print{.aw-onb{display:none!important}}`;
        document.head.appendChild(s);
    }

    function desenhar() {
        if (!deveMostrar()) { if (st.el) { st.el.remove(); st.el = null; } return; }
        const lista = situacao();
        const n = lista.filter(p => p.ok).length;
        if (n === PASSOS.length) {
            st.estado.concluido = true;
            st.estado.concluido_em = new Date().toISOString();
            salvar();
            if (st.el) { st.el.remove(); st.el = null; }
            try { if (window.AW.toast) window.AW.toast('Primeiros passos concluídos. Bom trabalho!', 'ok'); } catch (e) { /* sem aviso */ }
            return;
        }
        estilo();
        if (!st.el) {
            st.el = document.createElement('section');
            st.el.className = 'aw-onb';
            st.el.setAttribute('aria-label', 'Primeiros passos');
            document.body.appendChild(st.el);
            st.el.addEventListener('click', aoClicar);
        }
        st.el.classList.toggle('aberto', st.aberto);
        st.el.innerHTML = `
            <div class="aw-onb-cab" data-onb="alternar" role="button" tabindex="0" aria-expanded="${st.aberto ? 'true' : 'false'}">
                <i class="fas fa-flag-checkered"></i><b>Primeiros passos</b><small>${n} de ${PASSOS.length}</small>
                <button type="button" data-onb="alternar" aria-label="${st.aberto ? 'Recolher' : 'Abrir'}"><i class="fas fa-chevron-${st.aberto ? 'down' : 'up'}"></i></button>
            </div>
            <div class="aw-onb-barra"><i style="width:${Math.round((n / PASSOS.length) * 100)}%"></i></div>
            <div class="aw-onb-lista">
                ${lista.map(p => `<div class="aw-onb-passo${p.ok ? ' ok' : ''}">
                    <div class="ico"><i class="fas ${p.ok ? 'fa-circle-check' : esc(p.icone)}"></i></div>
                    <div><div class="tit">${esc(p.titulo)}</div><div class="dsc">${esc(p.desc)}</div>
                    ${p.ok ? '' : `<div class="acoes"><button type="button" class="pri" data-onb="abrir" data-tela="${esc(p.tela)}">Abrir</button><button type="button" data-onb="feito" data-passo="${esc(p.id)}">Já fiz</button></div>`}</div>
                </div>`).join('')}
                <div class="aw-onb-pe"><span>Some quando tudo estiver pronto.</span><button type="button" data-onb="dispensar">Não mostrar mais</button></div>
            </div>`;
    }

    function aoClicar(ev) {
        const b = ev.target.closest('[data-onb]');
        if (!b) return;
        const acao = b.getAttribute('data-onb');
        if (acao === 'alternar') { st.aberto = !st.aberto; desenhar(); return; }
        if (acao === 'abrir') { abrirTela(b.getAttribute('data-tela')); return; }
        if (acao === 'feito') {
            st.estado.feitos = Object.assign({}, st.estado.feitos, { [b.getAttribute('data-passo')]: true });
            salvar(); desenhar(); return;
        }
        if (acao === 'dispensar') {
            st.estado.dispensado = true;
            salvar(); desenhar();
        }
    }

    async function iniciar() {
        // Espera o login, a empresa e os dados (até ~30 s)
        for (let i = 0; i < 60; i++) {
            if (window.loggedUser && tenant() && (window.isDataLoadedFromServer === true || i > 20)) break;
            await new Promise(r => setTimeout(r, 500));
        }
        const t = tenant();
        if (t && t.ready && typeof t.ready.then === 'function') { try { await t.ready; } catch (e) { /* segue */ } }
        const local = lerLocal();
        const servidor = await lerServidor();
        st.estado = Object.assign({ feitos: {} }, local || {}, servidor || {});
        if (!deveMostrar()) return;
        desenhar();
        if (st.timer) clearInterval(st.timer);
        st.timer = setInterval(() => { if (st.el || deveMostrar()) desenhar(); }, 15000);
    }

    // Troca de empresa ou saída: limpa o que ficou no navegador
    document.addEventListener('aw:sair', () => {
        try { Object.keys(localStorage).filter(k => k.indexOf(CHAVE + '_') === 0).forEach(k => localStorage.removeItem(k)); } catch (e) { /* segue */ }
        if (st.timer) clearInterval(st.timer);
        if (st.el) { st.el.remove(); st.el = null; }
        st.estado = null;
    });
    document.addEventListener('aw:tenant', () => { if (st.estado) desenhar(); });

    window.AW.onboarding = {
        passos: () => situacao().map(p => ({ id: p.id, titulo: p.titulo, ok: p.ok })),
        mostrar: () => { st.aberto = true; desenhar(); },
        reiniciar: () => { st.estado = { feitos: {} }; salvar(); st.aberto = true; desenhar(); }
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
