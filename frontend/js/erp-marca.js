// =========================================================================
// MARCA DA EMPRESA (white-label)
// O produto é vendido para várias empresas. Cada empresa tem nome, logo,
// cor principal e rodapé de impressão próprios (AWTenant.marca).
//  - window.AW_PRODUTO: nome do produto (um lugar só).
//  - window.AW.marca / window.AWMarca: nome(), logoUrl(), cor(),
//    rodapeImpressao(), cabecalhoImpressaoHtml() para telas e impressões.
//  - A Wilson (tenant 'wilson') continua com a marca e as campanhas dela;
//    as outras empresas e o login sem empresa mostram a marca do produto.
// Ordem de leitura da marca:
//   padrão (Wilson ou produto) <- AWTenant.marca <- app_data 'aw_marca'
// Sem erp-tenant.js (antes da migração 004) a empresa é a Wilson.
// Carregar no <head>, depois dos CSS (aplica a cor antes de desenhar).
// =========================================================================
(function () {
    'use strict';

    // Fonte única: js/erp-produto.js (carregado antes). Isto é só a reserva.
    window.AW_PRODUTO = window.AW_PRODUTO || {
        nome: 'Solquio',
        site: '',
        suporte: '',
        versao: window.AW_VERSAO || '4.1.0',
        // Domínio próprio -> empresa (o login já abre com a marca dela)
        dominiosEmpresa: {}
    };
    const P = window.AW_PRODUTO;

    const COR_PADRAO = '#c2413b';           // vermelho da Wilson (o CSS já tem)
    const COR_PRODUTO = '#e08a3c';          // laranja do Solquio
    const LOGO_PRODUTO = '/Imgs/produto/icone.svg';
    // Login: empresa escolhida na tela ({ slug, nome, marca }). Sem escolha = marca do produto.
    let escolhaLogin = null;
    const CACHE = 'aw_marca_cache';
    const CHAVE = 'aw_marca';
    const html = document.documentElement;
    const ehLogin = () => html.getAttribute('data-aw-pagina') === 'login';

    // Marca da Wilson: igual ao sistema de hoje
    const WILSON = {
        slug: 'wilson',
        nome: 'Alimentos Wilson',
        sistema: 'Controladoria AW',
        sistemaCurto: 'Controladoria',
        frase: 'Sistema interno da Controladoria · Alimentos Wilson, desde 1945.',
        cor: COR_PADRAO,
        rodape: 'Controladoria AW · Alimentos Wilson',
        logoClaro: '/Imgs/wilson/controladoria-aw-claro.png',
        logoEscuro: '/Imgs/wilson/controladoria-aw-escuro.png',
        favicon: '/Imgs/wilson/controladoria-aw-escuro.png',
        campanhas: true
    };

    // ---------------- utilidades ----------------
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const txt = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 120);
    const corOk = (c) => /^#[0-9a-f]{6}$/i.test(String(c || '').trim());
    // Só imagem: data URL de imagem, https ou caminho do próprio site
    function urlOk(u) {
        const s = String(u || '').trim();
        if (!s) return '';
        if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
        if (/^https:\/\/[^\s"'<>()]+$/i.test(s)) return s;
        if (/^\/[A-Za-z0-9/_.-]+$/.test(s) && s.indexOf('..') < 0) return s;
        return '';
    }
    function lerJSON(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }

    // ---------------- cores ----------------
    function rgb(hex) { const h = hex.replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16)); }
    function hex(c) { return '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }
    function mix(a, b, t) { return a.map((v, i) => v + (b[i] - v) * t); }
    function lum(c) {
        const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    }
    function contraste(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
    const BRANCO = [255, 255, 255], PRETO = [0, 0, 0], FUNDO_ESCURO = [29, 26, 24];
    // Ajusta a cor até ter contraste 4.5 com o fundo (texto legível)
    function ajustar(c, fundo, rumo) {
        let x = c.slice();
        for (let i = 0; i < 40 && contraste(x, fundo) < 4.5; i++) x = mix(x, rumo, 0.06);
        return x;
    }
    function paleta(cor) {
        const base = rgb(corOk(cor) ? cor : COR_PADRAO);
        // claro: fundo branco e texto branco sobre a cor
        const c = ajustar(base, BRANCO, PRETO);
        // escuro: a cor precisa aparecer sobre o cinza-marrom
        const e = ajustar(base, FUNDO_ESCURO, BRANCO);
        const r = (x, a) => `rgba(${x.map(Math.round).join(', ')}, ${a})`;
        return {
            claro: {
                '--primary': hex(c), '--primary-hover': hex(mix(c, PRETO, 0.14)), '--primary-soft': hex(mix(c, BRANCO, 0.9)), '--primary-ring': r(c, 0.18),
                '--soft-red': hex(c), '--soft-red-bg': hex(mix(c, BRANCO, 0.9)), '--soft-red-sel': hex(mix(c, BRANCO, 0.8)),
                '--a-primary': hex(c), '--a-primary-hover': hex(mix(c, PRETO, 0.14)), '--a-ring': r(c, 0.18),
                '--awm-rgb': base.join(', ')
            },
            escuro: {
                '--primary': hex(e), '--primary-hover': hex(mix(e, PRETO, 0.12)), '--primary-soft': r(e, 0.16), '--primary-ring': r(e, 0.22),
                '--soft-red': hex(e), '--soft-red-bg': hex(mix(FUNDO_ESCURO, e, 0.2)), '--soft-red-sel': hex(mix(FUNDO_ESCURO, e, 0.3)),
                '--awm-rgb': base.join(', ')
            },
            botaoTextoOk: contraste(c, BRANCO) >= 4.5,
            original: hex(base), claroHex: hex(c), escuroHex: hex(e)
        };
    }
    function aplicarCor(cor) {
        let st = document.getElementById('awMarcaVars');
        const ok = corOk(cor) ? cor.toLowerCase() : COR_PADRAO;
        html.style.setProperty('--awm-rgb', rgb(ok).join(', '));
        if (ok === COR_PADRAO) { if (st) st.remove(); return; }   // cor de sempre: o CSS já tem
        const p = paleta(ok);
        const bloco = (o) => Object.keys(o).map((k) => `${k}: ${o[k]};`).join(' ');
        const css = `html:root, html body { ${bloco(p.claro)} } html body.dark-mode { ${bloco(p.escuro)} }`;
        if (!st) { st = document.createElement('style'); st.id = 'awMarcaVars'; }
        st.textContent = css;
        (document.head || html).appendChild(st);   // sempre por último
    }

    // ---------------- logo do produto (gerado, sem imagem de terceiros) ----------------
    function logoProduto(cor) {
        const c = corOk(cor) ? cor : COR_PADRAO;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${c}"/>`
            + '<path d="M20 14h17l9 9v25a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4z" fill="#fff"/>'
            + `<path d="M37 14v9h9" fill="none" stroke="${c}" stroke-opacity=".35" stroke-width="2"/>`
            + `<path d="M22 28h14M22 34h9" stroke="${c}" stroke-opacity=".5" stroke-width="3" stroke-linecap="round"/>`
            + `<circle cx="42" cy="44" r="10" fill="${c}" stroke="#fff" stroke-width="3"/>`
            + '<path d="M37.6 44.2l3 3 5.8-6" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        return 'data:image/svg+xml;base64,' + btoa(svg);
    }

    // ---------------- de onde vem a marca ----------------
    function lerCache() { try { return lerJSON(localStorage.getItem(CACHE)); } catch (e) { return null; } }
    function gravarCache(m) {
        try {
            localStorage.setItem(CACHE, JSON.stringify({ slug: m.slug, nome: m.nome, sistema: m.sistemaProprio || '', cor: m.cor, logoUrl: m.logoProprio || '', rodape: m.rodapeProprio || '', frase: m.fraseProprio || '' }));
        } catch (e) { /* sem espaço */ }
    }
    let salvoNoServidor = null;   // app_data 'aw_marca' (quando o PLATAFORMA não grava no tenant)
    function lerServidor() {
        try {
            const s = window.lastSyncedData && window.lastSyncedData[CHAVE];
            const v = typeof s === 'string' ? lerJSON(s) : s;
            return v && typeof v === 'object' ? v : null;
        } catch (e) { return null; }
    }
    // No login a empresa só vale quando vem no endereço (?empresa=, domínio próprio)
    // ou quando a pessoa escolhe/digita na tela. Sem isso, a tela é do produto.
    function slugLogin() {
        if (escolhaLogin) return escolhaLogin.slug;
        try {
            const q = new URLSearchParams(location.search).get('empresa');
            if (q && /^[a-z0-9-]{2,40}$/i.test(q)) return q.toLowerCase();
        } catch (e) { /* sem parâmetro */ }
        const d = P.dominiosEmpresa && P.dominiosEmpresa[location.hostname];
        return d || '';
    }

    function resolver() {
        const t = window.AWTenant;
        let slug, nomeTenant = '', marcaTenant = null;
        if (ehLogin()) {
            slug = slugLogin();
            if (escolhaLogin) { nomeTenant = escolhaLogin.nome || ''; marcaTenant = escolhaLogin.marca || null; }
        } else if (t && t.slug) { slug = String(t.slug).toLowerCase(); nomeTenant = t.nome || ''; marcaTenant = t.marca || null; }
        else slug = 'wilson';   // contrato: sem a migração 004 a empresa é a Wilson

        const ehWilson = slug === 'wilson';
        if (!slug) {
            // Marca do produto (login sem empresa escolhida)
            return {
                slug: '', ehWilson: false, campanhas: false, nome: '',
                sistema: P.nome, sistemaCurto: P.nome,
                frase: 'Pátio, pesagem, conferência e expedição com rastreio de ponta a ponta.',
                cor: COR_PRODUTO, logoProprio: '', rodapeProprio: '', sistemaProprio: '', fraseProprio: '',
                rodape: P.nome, logoClaro: LOGO_PRODUTO, logoEscuro: LOGO_PRODUTO, favicon: LOGO_PRODUTO
            };
        }
        const cache = lerCache();
        // No login não há tenant: usa o que este computador já viu dessa empresa
        const doCache = (!t || !t.slug) && cache && cache.slug === slug ? cache : null;
        const srv = salvoNoServidor && (!salvoNoServidor.slug || salvoNoServidor.slug === slug) ? salvoNoServidor : null;
        const camadas = [marcaTenant, doCache, srv].filter((x) => x && typeof x === 'object');
        const pega = (k, max) => { let v = ''; camadas.forEach((c) => { const x = txt(c[k], max); if (x) v = x; }); return v; };

        const nomeProprio = pega('nome', 80);
        const sistemaProprio = pega('sistema', 40);
        const corPropria = (() => { let v = ''; camadas.forEach((c) => { if (corOk(c.cor)) v = c.cor.toLowerCase(); }); return v; })();
        const logoProprio = (() => { let v = ''; camadas.forEach((c) => { const u = urlOk(c.logoUrl); if (u) v = u; }); return v; })();
        const rodapeProprio = pega('rodape', 160);
        const fraseProprio = pega('frase', 160);

        const base = ehWilson ? WILSON : null;
        const nome = nomeProprio || txt(nomeTenant, 80) || (base ? base.nome : '');
        const sistema = sistemaProprio || (base ? base.sistema : P.nome);
        const cor = corPropria || (base ? base.cor : COR_PRODUTO);
        return {
            slug: slug || '',
            ehWilson,
            campanhas: ehWilson && !camadas.some((c) => c.campanhas === false),
            nome,
            sistema,
            sistemaCurto: sistemaProprio || (base ? base.sistemaCurto : P.nome),
            frase: fraseProprio || (base ? base.frase : (nome ? `Sistema interno · ${nome}` : 'Pátio, pesagem, conferência e expedição com rastreio de ponta a ponta.')),
            cor,
            logoProprio,
            rodapeProprio, sistemaProprio, fraseProprio,
            rodape: rodapeProprio || (base ? base.rodape : (nome ? `${sistema} · ${nome}` : sistema)),
            logoClaro: logoProprio || (base ? base.logoClaro : logoProduto(cor)),
            logoEscuro: logoProprio || (base ? base.logoEscuro : logoProduto(cor)),
            favicon: logoProprio || (base ? base.favicon : logoProduto(cor))
        };
    }

    let atual = resolver();

    // ---------------- fundo neutro do produto (login e home) ----------------
    function cubos() {
        // Pilha de caixas isométrica (desenho próprio)
        const s = 40, x0 = 900, y0 = 470, k30 = 0.866;
        const P3 = (i, j, k) => [x0 + (i - j) * s * k30, y0 + (i + j) * s * 0.5 - k * s];
        const pol = (pts, cls) => `<polygon class="${cls}" points="${pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')}"/>`;
        const alt = [[3, 2, 2, 1], [2, 2, 1, 1], [1, 1, 1, 0]];
        const out = [];
        for (let soma = 0; soma <= 6; soma++) {
            for (let i = 0; i < 4; i++) {
                const j = soma - i;
                if (j < 0 || j > 2) continue;
                const h = alt[j][i];
                for (let k = 0; k < h; k++) {
                    out.push(pol([P3(i, j, k + 1), P3(i + 1, j, k + 1), P3(i + 1, j + 1, k + 1), P3(i, j + 1, k + 1)], 'awm-c-top'));
                    out.push(pol([P3(i, j + 1, k), P3(i + 1, j + 1, k), P3(i + 1, j + 1, k + 1), P3(i, j + 1, k + 1)], 'awm-c-esq'));
                    out.push(pol([P3(i + 1, j, k), P3(i + 1, j + 1, k), P3(i + 1, j + 1, k + 1), P3(i + 1, j, k + 1)], 'awm-c-dir'));
                }
            }
        }
        // estrado
        out.unshift(pol([P3(-0.15, -0.15, -0.25), P3(4.15, -0.15, -0.25), P3(4.15, 3.15, -0.25), P3(-0.15, 3.15, -0.25)], 'awm-c-estrado'));
        return out.join('');
    }
    const ARTE_SVG = '<svg class="awm-arte-svg" viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">'
        + '<defs><pattern id="awmPontos" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" class="awm-ponto"/></pattern>'
        + '<radialGradient id="awmBrilho"><stop offset="0" stop-color="rgb(var(--awm-rgb, 194, 65, 59))" stop-opacity=".9"/><stop offset="1" stop-color="rgb(var(--awm-rgb, 194, 65, 59))" stop-opacity="0"/></radialGradient></defs>'
        + '<rect width="1200" height="800" fill="url(#awmPontos)" class="awm-pontos"/>'
        + '<g class="awm-rotas">'
        + '<path d="M-40 640 C 180 560, 320 700, 560 600 S 860 420, 1240 380"/>'
        + '<path d="M-40 420 C 160 380, 300 470, 470 420 S 760 260, 1240 230"/>'
        + '<path d="M-40 250 C 220 210, 420 300, 640 240 S 980 120, 1240 90"/>'
        + '</g>'
        + '<g class="awm-rotas awm-rotas-vivas">'
        + '<path d="M-40 640 C 180 560, 320 700, 560 600 S 860 420, 1240 380"/>'
        + '<path d="M-40 250 C 220 210, 420 300, 640 240 S 980 120, 1240 90"/>'
        + '</g>'
        + '<g class="awm-nos"><circle cx="560" cy="600" r="5"/><circle cx="470" cy="420" r="4"/><circle cx="640" cy="240" r="5"/><circle cx="180" cy="583" r="3.5"/><circle cx="1010" cy="160" r="3.5"/></g>'
        + '<circle cx="560" cy="600" r="46" fill="url(#awmBrilho)" class="awm-pulso"/>'
        + '<circle cx="640" cy="240" r="40" fill="url(#awmBrilho)" class="awm-pulso awm-pulso-2"/>'
        + '<g class="awm-cubos">' + cubos() + '</g>'
        + '</svg>';

    function arte(host, variante) {
        if (!host) return null;
        if (window.WilsonPosts && typeof window.WilsonPosts.stopRotation === 'function') window.WilsonPosts.stopRotation(host);
        host.classList.remove('wpost', 'wpost-home', 'wpost-login', 'wpost-paused');
        Array.from(host.classList).forEach((c) => { if (/^wpost-/.test(c)) host.classList.remove(c); });
        host.style.removeProperty('--wp-tint');
        host.classList.add('awm-arte', 'awm-arte-' + (variante || host.getAttribute('data-wilson-post') || 'home'));
        host.setAttribute('aria-hidden', 'true');
        // Painel estreito (login): mostra o lado direito, onde ficam as caixas
        const svg = (variante === 'login') ? ARTE_SVG.replace('xMidYMid slice', 'xMaxYMid slice') : ARTE_SVG;
        host.innerHTML = '<div class="awm-arte-bg"></div>' + svg;
        host.dataset.wilsonTheme = 'awm-arte';
        return { id: 'awm-arte' };
    }
    function hostsDeArte() {
        const set = new Set(document.querySelectorAll('[data-wilson-post]'));
        const hb = document.getElementById('erpHomeBg');
        if (hb) set.add(hb);
        return Array.from(set);
    }
    function atualizarArtes() {
        hostsDeArte().forEach((h) => {
            const jaFeito = !!h.dataset.wilsonTheme;
            const variante = h.getAttribute('data-wilson-post') || 'home';
            if (!atual.campanhas) {
                if (h.dataset.wilsonTheme !== 'awm-arte' && (jaFeito || h.hasAttribute('data-wilson-post'))) arte(h, variante);
            } else if (h.dataset.wilsonTheme === 'awm-arte' || (!jaFeito && h.hasAttribute('data-wilson-post'))) {
                h.classList.remove('awm-arte', 'awm-arte-home', 'awm-arte-login');
                h.innerHTML = '';
                delete h.dataset.wilsonTheme;
                if (window.WilsonPosts && typeof window.WilsonPosts.render === 'function') window.WilsonPosts.render(h, { variant: variante });
            }
        });
    }

    // ---------------- textos fixos de marca nos outros arquivos ----------------
    const TROCA = /Controladoria AW/g;
    function trocarTexto(s) {
        if (!s || atual.sistema === WILSON.sistema || s.indexOf('Controladoria AW') < 0 && s.indexOf('CONTROLADORIA AW') < 0) return s;
        return s.replace(TROCA, atual.sistema).replace(/CONTROLADORIA AW/g, atual.sistema.toUpperCase());
    }
    function varrerTextos() {
        const t = trocarTexto(document.title);
        if (t !== document.title) document.title = t;
        document.querySelectorAll('.app-title, .custom-alert-title').forEach((el) => {
            const n = trocarTexto(el.textContent);
            if (n !== el.textContent) el.textContent = n;
        });
    }
    let obs = null;
    function vigiar() {
        if (obs || typeof MutationObserver !== 'function') return;
        let pend = false;
        obs = new MutationObserver(() => {
            if (pend) return;
            pend = true;
            setTimeout(() => { pend = false; varrerTextos(); }, 30);
        });
        const tt = document.querySelector('title');
        if (tt) obs.observe(tt, { childList: true, characterData: true, subtree: true });
        document.querySelectorAll('.app-title').forEach((el) => obs.observe(el, { childList: true, characterData: true, subtree: true }));
        if (document.body) obs.observe(document.body, { childList: true });
    }

    // ---------------- aplicar na página ----------------
    function logoDe(variante) { return variante === 'escuro' ? atual.logoEscuro : atual.logoClaro; }
    function aplicarDom() {
        const m = atual;
        const versao = P.versao ? ' v' + P.versao : '';
        const valores = {
            empresa: m.nome || m.sistema,
            nome: m.nome,
            sistema: m.sistema,
            'sistema-curto': m.sistemaCurto,
            'sistema-maiusc': m.sistema.toUpperCase(),
            'sistema-versao': m.sistema + versao,
            frase: m.frase,
            copyright: m.nome ? `© ${m.nome} · ${m.sistema}${versao}` : `© ${new Date().getFullYear()} ${P.nome}${versao}`,
            produto: P.nome
        };
        document.querySelectorAll('[data-marca]').forEach((el) => {
            const k = el.getAttribute('data-marca');
            if (k in valores) el.textContent = valores[k];
        });
        document.querySelectorAll('[data-marca-sem-nome]').forEach((el) => { el.style.display = m.nome ? '' : 'none'; });
        document.querySelectorAll('img[data-marca-logo]').forEach((img) => {
            const src = logoDe(img.getAttribute('data-marca-logo'));
            if (img.getAttribute('src') !== src) img.setAttribute('src', src);
            img.alt = m.nome || m.sistema;
            img.classList.toggle('awm-logo-custom', !!m.logoProprio);
        });
        let fav = document.getElementById('awFavicon');
        if (!fav) {
            fav = document.createElement('link');
            fav.id = 'awFavicon';
            fav.rel = 'icon';
            document.head.appendChild(fav);
        }
        if (fav.getAttribute('href') !== m.favicon) fav.setAttribute('href', m.favicon);
        // Título da aba
        const titulo = document.title || '';
        if (ehLogin()) document.title = 'Entrar · ' + m.sistema;
        else if (!titulo || /^(Controladoria( AW)?|Solquio)$/.test(titulo)) document.title = m.sistema;
        varrerTextos();
        atualizarArtes();
        html.classList.add('awm-pronta');
    }
    function aplicar() {
        atual = resolver();
        aplicarCor(atual.cor);
        html.setAttribute('data-aw-marca', atual.slug || 'produto');
        html.classList.toggle('awm-wilson', atual.campanhas);
        if (document.body) aplicarDom();
        if (!ehLogin()) gravarCache(atual);
        try { document.dispatchEvent(new CustomEvent('aw:marca', { detail: api })); } catch (e) { /* navegador antigo */ }
        return atual;
    }

    // ---------------- API para os outros módulos (impressões) ----------------
    function absoluta(u) {
        if (!u || /^(data:|https?:)/i.test(u)) return u;
        try { return location.origin + u; } catch (e) { return u; }
    }
    const api = {
        produto: () => P.nome,
        nome: () => atual.nome || atual.sistema,
        sistema: () => atual.sistema,
        slug: () => atual.slug,
        ehWilson: () => atual.ehWilson,
        campanhas: () => atual.campanhas,
        cor: () => atual.cor,
        paleta: (c) => paleta(c || atual.cor),
        // 'escuro' = para fundo claro (impressão); 'claro' = para fundo escuro
        logoUrl: (variante) => absoluta(logoDe(variante || 'escuro')),
        rodapeImpressao: () => atual.rodape,
        // Cabeçalho pronto (estilos embutidos) para janelas de impressão
        cabecalhoImpressaoHtml: (o) => {
            o = o || {};
            const cor = paleta(atual.cor).claroHex;
            const logo = api.logoUrl('escuro');
            return `<div class="awm-print-head" style="display:flex;align-items:center;gap:12px;border-bottom:2px solid ${cor};padding:0 0 8px;margin:0 0 12px;font-family:Arial,Helvetica,sans-serif;color:#111">`
                + (logo ? `<img src="${esc(logo)}" alt="" style="height:42px;max-width:150px;object-fit:contain" onerror="this.remove()">` : '')
                + `<div style="flex:1;min-width:0"><div style="font-size:15px;font-weight:700">${esc(api.nome())}</div><div style="font-size:11px;color:#555">${esc(o.subtitulo || atual.sistema)}</div></div>`
                + (o.titulo ? `<div style="text-align:right"><div style="font-size:14px;font-weight:700">${esc(o.titulo)}</div>${o.numero ? `<div style="font-size:11px;color:#555">Nº ${esc(o.numero)}</div>` : ''}</div>` : '')
                + '</div>';
        },
        rodapeImpressaoHtml: (extra) => `<div class="awm-print-foot" style="margin-top:14px;border-top:1px solid #ccc;padding-top:6px;font:11px Arial,Helvetica,sans-serif;color:#555">${esc(atual.rodape)}${extra ? ' · ' + esc(extra) : ''}</div>`,
        arte,
        aplicar,
        // Login: empresa escolhida na tela (null = volta para a marca do produto)
        escolherEmpresaLogin: (info) => {
            escolhaLogin = info && info.slug ? { slug: String(info.slug).toLowerCase(), nome: info.nome || '', marca: info.marca || null } : null;
            return aplicar();
        },
        atual: () => Object.assign({}, atual)
    };
    window.AW = window.AW || {};
    window.AW.marca = api;
    window.AWMarca = api;

    // ---------------- empresa (AWTenant) e dados do servidor ----------------
    function ligarTenant() {
        const t = window.AWTenant;
        if (!t || t.__awMarca) return;
        try { t.__awMarca = true; } catch (e) { /* objeto congelado */ }
        if (t.ready && typeof t.ready.then === 'function') t.ready.then(aplicar, () => {});
        if (typeof t.on === 'function') { try { t.on('mudou', aplicar); } catch (e) { /* sem eventos */ } }
        aplicar();
    }
    document.addEventListener('aw:tenant', () => { ligarTenant(); aplicar(); });
    // app_data 'aw_marca' chega com a carga inicial do data-sync
    let tentativas = 0;
    function esperarServidor() {
        if (ehLogin()) return;
        const v = lerServidor();
        if (v) {
            const antes = JSON.stringify(salvoNoServidor);
            salvoNoServidor = v;
            if (antes !== JSON.stringify(v)) aplicar();
        }
        if (window.isDataLoadedFromServer && tentativas > 2) return;
        if (++tentativas < 60) setTimeout(esperarServidor, 1000);
    }

    // ---------------- tela "Marca da empresa" (Configurações) ----------------
    const MAX_LOGO = 160 * 1024;
    function podeEditar() {
        const u = window.loggedUser || {};
        const papel = String(u.role || '').toLowerCase();
        return !!(window.isAdmin || /admin/.test(papel));
    }
    function reduzirImagem(file) {
        return new Promise((resolve, reject) => {
            if (!file || !/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) return reject(new Error('Use uma imagem PNG, JPG, WEBP ou SVG.'));
            if (file.size > 5 * 1024 * 1024) return reject(new Error('Imagem muito grande (máximo 5 MB).'));
            const fr = new FileReader();
            fr.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
            fr.onload = () => {
                const im = new Image();
                im.onerror = () => reject(new Error('Imagem inválida.'));
                im.onload = () => {
                    const lado = 320;
                    const w = im.naturalWidth || lado, h = im.naturalHeight || lado;
                    const k = Math.min(1, lado / Math.max(w, h));
                    const cv = document.createElement('canvas');
                    cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
                    cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
                    let out = cv.toDataURL('image/png');
                    if (out.length > MAX_LOGO) out = cv.toDataURL('image/webp', 0.85);
                    if (out.length > MAX_LOGO) return reject(new Error('Logo muito pesado mesmo depois de reduzido.'));
                    resolve(out);
                };
                im.src = fr.result;
            };
            fr.readAsDataURL(file);
        });
    }
    async function salvarMarca(dados) {
        const t = window.AWTenant;
        if (t && typeof t.podeGravar === 'function' && !t.podeGravar()) throw new Error('A empresa está em modo somente leitura.');
        const reg = Object.assign({}, dados, { slug: atual.slug, atualizadoEm: new Date().toISOString(), por: (window.loggedUser && window.loggedUser.username) || '' });
        // Modo demonstração: só nesta tela, nada vai ao servidor
        if (window.AWDemo && window.AWDemo.active) {
            salvoNoServidor = reg;
            aplicar();
            return 'demo';
        }
        // 1) Função do agente PLATAFORMA (grava em tenants.marca)
        if (t && typeof t.salvarMarca === 'function') {
            await t.salvarMarca(dados);
            if (t.marca && typeof t.marca === 'object') Object.assign(t.marca, dados);
            salvoNoServidor = null;
            aplicar();
            return 'tenant';
        }
        // 2) Sem a 004: app_data chave 'aw_marca'
        salvoNoServidor = reg;
        aplicar();
        if (typeof window.saveToServer === 'function' && window.isDataLoadedFromServer) {
            window.saveToServer(CHAVE, reg);
            return 'app_data';
        }
        const c = window.supabaseClient;
        if (c && typeof c.from === 'function') {
            const r = await Promise.race([
                c.from('app_data').upsert({ key: CHAVE, value: reg }),
                new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), 10000))
            ]);
            if (r && r.error) throw r.error;
            if (window.lastSyncedData) window.lastSyncedData[CHAVE] = JSON.stringify(reg);
            return 'app_data';
        }
        return 'local';
    }

    function cardHtml() {
        return `<h4><i class="fas fa-swatchbook"></i> Marca da empresa</h4>
        <p class="awm-hint">Nome, logo, cor e rodapé que aparecem no sistema, no login deste computador e nas impressões.</p>
        <div class="awm-form">
            <label class="awm-campo"><span>Nome da empresa</span><input type="text" id="awmNome" maxlength="80" autocomplete="organization"></label>
            <label class="awm-campo"><span>Nome do sistema <small>(opcional)</small></span><input type="text" id="awmSistema" maxlength="40"></label>
            <div class="awm-campo"><span>Cor principal</span>
                <div class="awm-cor"><input type="color" id="awmCor" aria-label="Escolher cor"><input type="text" id="awmCorHex" maxlength="7" spellcheck="false" aria-label="Cor em hexadecimal"></div>
                <small class="awm-aviso" id="awmCorAviso"></small>
            </div>
            <div class="awm-campo"><span>Logo</span>
                <div class="awm-logo">
                    <span class="awm-logo-box"><img id="awmLogoPrev" alt=""></span>
                    <button type="button" class="btn btn-edit" id="awmLogoBtn"><i class="fas fa-upload"></i> Enviar imagem</button>
                    <button type="button" class="btn btn-edit" id="awmLogoTirar" title="Usar o logo padrão">Tirar</button>
                    <input type="file" id="awmLogoArq" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden>
                </div>
            </div>
            <label class="awm-campo awm-largo"><span>Rodapé de impressão</span><input type="text" id="awmRodape" maxlength="160"></label>
        </div>
        <div class="awm-prev" aria-label="Prévia">
            <div class="awm-prev-bar"><img id="awmPrevLogo" alt=""><span><b id="awmPrevSis"></b><small id="awmPrevNome"></small></span><i class="awm-prev-btn" id="awmPrevBtn">Botão</i></div>
            <div class="awm-prev-print" id="awmPrevPrint"></div>
        </div>
        <div class="awm-acoes">
            <button type="button" class="btn btn-save" id="awmSalvar"><i class="fas fa-check"></i> Salvar marca</button>
            <button type="button" class="btn btn-edit" id="awmPadrao">Voltar ao padrão</button>
            <span class="awm-msg" id="awmMsg" role="status"></span>
        </div>`;
    }
    function montarCard() {
        const grid = document.querySelector('#view-configuracoes .settings-grid');
        if (!grid || document.getElementById('awMarcaCard') || !podeEditar()) return;
        const card = document.createElement('div');
        card.className = 'settings-card awm-card';
        card.id = 'awMarcaCard';
        card.innerHTML = cardHtml();
        grid.insertBefore(card, grid.children[1] || null);   // logo depois de "Visual"
        const $ = (id) => document.getElementById(id);
        let rascunhoLogo = atual.logoProprio || '';

        function preencher() {
            $('awmNome').value = atual.nome || '';
            $('awmSistema').value = atual.sistemaProprio || '';
            $('awmSistema').placeholder = atual.ehWilson ? WILSON.sistema : P.nome;
            $('awmCor').value = atual.cor;
            $('awmCorHex').value = atual.cor;
            $('awmRodape').value = atual.rodapeProprio || '';
            rascunhoLogo = atual.logoProprio || '';
            prever();
        }
        function rascunho() {
            const c = $('awmCorHex').value.trim();
            return { nome: txt($('awmNome').value, 80), sistema: txt($('awmSistema').value, 40), cor: corOk(c) ? c.toLowerCase() : atual.cor, logoUrl: rascunhoLogo, rodape: txt($('awmRodape').value, 160) };
        }
        function prever() {
            const d = rascunho();
            const pal = paleta(d.cor);
            const sis = d.sistema || (atual.ehWilson ? WILSON.sistema : P.nome);
            const nome = d.nome || sis;
            const logo = d.logoUrl || (atual.ehWilson ? WILSON.logoEscuro : logoProduto(d.cor));
            $('awmLogoPrev').src = logo;
            $('awmPrevLogo').src = d.logoUrl || (atual.ehWilson ? WILSON.logoClaro : logoProduto(d.cor));
            $('awmPrevLogo').classList.toggle('awm-logo-custom', !!d.logoUrl);
            $('awmPrevSis').textContent = sis;
            $('awmPrevNome').textContent = d.nome;
            $('awmPrevBtn').style.background = pal.claroHex;
            $('awmLogoTirar').disabled = !d.logoUrl;
            $('awmRodape').placeholder = atual.ehWilson && !d.nome && !d.sistema ? WILSON.rodape : (d.nome ? `${sis} · ${d.nome}` : sis);
            const aviso = [];
            if (pal.claroHex !== pal.original) aviso.push(`No tema claro a cor fica ${pal.claroHex} para o texto ficar legível.`);
            if (pal.escuroHex !== pal.original) aviso.push(`No tema escuro fica ${pal.escuroHex}.`);
            $('awmCorAviso').textContent = aviso.join(' ');
            const rod = d.rodape || $('awmRodape').placeholder;
            $('awmPrevPrint').innerHTML = `<div class="awm-pp-head" style="border-color:${pal.claroHex}"><img src="${esc(logo)}" alt=""><div><b>${esc(nome)}</b><small>${esc(sis)}</small></div><span>Comprovante</span></div><div class="awm-pp-linhas"><i></i><i></i><i></i></div><div class="awm-pp-foot">${esc(rod)}</div>`;
        }
        ['awmNome', 'awmSistema', 'awmRodape'].forEach((id) => $(id).addEventListener('input', prever));
        $('awmCor').addEventListener('input', () => { $('awmCorHex').value = $('awmCor').value; prever(); });
        $('awmCorHex').addEventListener('input', () => { const v = $('awmCorHex').value.trim(); if (corOk(v)) { $('awmCor').value = v; prever(); } });
        $('awmLogoBtn').addEventListener('click', () => $('awmLogoArq').click());
        $('awmLogoTirar').addEventListener('click', () => { rascunhoLogo = ''; prever(); });
        $('awmLogoArq').addEventListener('change', async (ev) => {
            const f = ev.target.files && ev.target.files[0];
            ev.target.value = '';
            if (!f) return;
            const msg = $('awmMsg');
            msg.className = 'awm-msg';
            msg.textContent = 'Preparando a imagem...';
            try {
                let url = await reduzirImagem(f);
                // Storage (migração 003) quando houver; senão fica a imagem reduzida
                if (window.AW.anexos && typeof window.AW.anexos.upload === 'function') {
                    try { const u = await window.AW.anexos.upload(url, 'marca'); if (u && urlOk(u)) url = u; } catch (e) { /* fica a data URL */ }
                }
                rascunhoLogo = url;
                msg.textContent = 'Imagem pronta. Clique em Salvar marca.';
                prever();
            } catch (e) {
                msg.className = 'awm-msg erro';
                msg.textContent = e.message || 'Não foi possível usar a imagem.';
            }
        });
        $('awmPadrao').addEventListener('click', () => {
            $('awmNome').value = atual.ehWilson ? WILSON.nome : (window.AWTenant && window.AWTenant.nome) || '';
            $('awmSistema').value = '';
            $('awmCor').value = atual.ehWilson ? WILSON.cor : COR_PRODUTO;
            $('awmCorHex').value = $('awmCor').value;
            $('awmRodape').value = '';
            rascunhoLogo = '';
            prever();
            $('awmMsg').className = 'awm-msg';
            $('awmMsg').textContent = 'Valores padrão carregados. Clique em Salvar marca para confirmar.';
        });
        $('awmSalvar').addEventListener('click', async () => {
            const btn = $('awmSalvar');
            const msg = $('awmMsg');
            const c = $('awmCorHex').value.trim();
            if (!corOk(c)) { msg.className = 'awm-msg erro'; msg.textContent = 'Cor inválida. Use o formato #RRGGBB.'; return; }
            btn.disabled = true;
            msg.className = 'awm-msg';
            msg.textContent = 'Salvando...';
            try {
                const onde = await salvarMarca(rascunho());
                msg.className = 'awm-msg ok';
                msg.textContent = onde === 'demo' ? 'Modo demonstração: aplicada só nesta tela, nada foi gravado no servidor.' : (onde === 'local' ? 'Aplicada neste computador. Sem conexão com o servidor: salve de novo quando voltar.' : 'Marca salva.');
                if (typeof window.showNotification === 'function') window.showNotification('Marca da empresa salva.', 'success');
            } catch (e) {
                msg.className = 'awm-msg erro';
                msg.textContent = 'Não foi possível salvar: ' + (e && e.message ? e.message : e);
            } finally {
                btn.disabled = false;
            }
        });
        document.addEventListener('aw:marca', () => { if (!card.contains(document.activeElement)) preencher(); });
        preencher();

        // Atalho na busca de telas
        try {
            if (window.AW.extras && window.AW.extras.views && !window.AW.extras.views['marca-empresa']) {
                window.AW.extras.views['marca-empresa'] = {
                    title: 'Marca da empresa', group: 'Sistema', icon: 'fa-swatchbook',
                    desc: 'Nome, logo, cor e rodapé de impressão', base: ['configuracoes'],
                    action: () => { if (typeof window.navTo === 'function') window.navTo('configuracoes'); setTimeout(() => { const el = document.getElementById('awMarcaCard'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 120); }
                };
            }
        } catch (e) { /* busca sem o atalho */ }
    }

    // ---------------- início ----------------
    aplicarCor(atual.cor);   // já no <head>: sem piscar a cor errada
    html.setAttribute('data-aw-marca', atual.slug || 'produto');
    html.classList.toggle('awm-wilson', atual.campanhas);
    function iniciar() {
        ligarTenant();
        aplicar();
        vigiar();
        montarCard();
        esperarServidor();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
    window.addEventListener('load', () => { ligarTenant(); montarCard(); });
})();
