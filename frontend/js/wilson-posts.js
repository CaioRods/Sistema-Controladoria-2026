// =========================================================================
// CONTROLADORIA AW — FUNDOS COM AS CAMPANHAS DA ALIMENTOS WILSON
// Monta um "post" com as imagens da home do site alimentoswilson.com.br
// (fundo, título, produtos e ingredientes flutuantes). Como no site,
// a cada carregamento uma das três campanhas é sorteada e, depois, elas
// se revezam sozinhas (a nova campanha desliza por cima da anterior).
//
// Uso: <div data-wilson-post="login"></div> ou data-wilson-post="home".
// WHITE-LABEL: as campanhas são da Wilson e só aparecem para a empresa
// 'wilson' (window.AW.marca.campanhas(), de js/erp-marca.js). Para as outras
// empresas o mesmo quadro recebe o fundo neutro do produto (AW.marca.arte).
// As imagens ficam em frontend/public/Imgs/wilson (servidas em /Imgs/wilson).
//
// Animações só com transform: se o navegador pausar a animação (aba em
// segundo plano, modo econômico), a campanha anterior continua visível
// por baixo e a tela nunca fica apagada.
// =========================================================================
(function () {
    'use strict';

    const BASE = '/Imgs/wilson/';
    const ROTATE_MS = 24000; // tempo de cada campanha na tela

    const THEMES = [
        {
            id: 'condimentos',
            name: 'Dajuda',
            bg: 'home1.jpg',
            title: 'titulo-home1.png',
            side: 'acompanha-banner-home1.png',
            splash: 'pack1-home1.png',
            packs: ['pack2-home1.png', 'pack4-home1.png', 'pack3-home1.png', 'pack5-home1.png'],
            floats: ['flutuantes1-home1.png', 'flutuantes3-home1.png', 'flutuantes4-home1.png', 'flutuantes5-home1.png', 'flutuantes2-home1.png'],
            tint: '120, 14, 14'
        },
        {
            id: 'oriental',
            name: 'Mitsuwa',
            bg: 'home2.jpg',
            title: 'titulo-home2.png',
            side: 'acompanha-banner-home2.png',
            splash: null,
            packs: ['pack1-home2.png', 'pack2-home2.png', 'pack3-home2.png', 'pack4-home2.png', 'pack5-home2.png'],
            floats: ['flutuantes1-home2.png', 'flutuantes3-home2.png', 'flutuantes4-home2.png', 'flutuantes5-home2.png'],
            tint: '10, 10, 14'
        },
        {
            id: 'refresco',
            name: 'Refresco Wilson',
            bg: 'home3.jpg',
            title: 'titulo-home3.png',
            side: 'acompanha-banner-home3.png',
            splash: null,
            packs: ['pack1-home3.png', 'pack3-home3.png', 'pack2-home3.png', 'pack5-home3.png', 'pack4-home3.png'],
            floats: ['flutuantes1-home3.png', 'flutuantes3-home3.png', 'flutuantes4-home3.png'],
            tint: '120, 40, 6'
        }
    ];

    // Posições dos ingredientes flutuantes (em % do quadro)
    const FLOAT_SPOTS = [
        { l: 54, t: 6, w: 9, r: -18, d: 0 },
        { l: 90, t: 40, w: 8, r: 24, d: 1.2 },
        { l: 46, t: 70, w: 6, r: 12, d: 2.1 },
        { l: 80, t: 4, w: 6, r: -30, d: 0.6 },
        { l: 66, t: 42, w: 5, r: 40, d: 1.7 }
    ];

    const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function pickTheme(force, exceptId) {
        if (force) {
            const t = THEMES.find(x => x.id === force);
            if (t) return t;
        }
        const pool = exceptId ? THEMES.filter(x => x.id !== exceptId) : THEMES;
        return pool[Math.floor(Math.random() * pool.length)];
    }

    // Peças decorativas: decodificação fora da thread principal e prioridade
    // baixa de rede para os ingredientes (o título e os produtos vêm antes).
    function img(file, cls, style) {
        const el = document.createElement('img');
        el.alt = '';
        el.className = cls;
        el.decoding = 'async';
        el.loading = 'eager';
        if (cls === 'wpost-float') el.fetchPriority = 'low';
        el.draggable = false;
        el.src = BASE + file;
        if (style) el.setAttribute('style', style);
        return el;
    }

    // Uma camada completa (fundo + peças + sombreado) de uma campanha
    function buildLayer(theme) {
        const layer = document.createElement('div');
        layer.className = 'wpost-layer wpost-' + theme.id;
        layer.style.setProperty('--wp-tint', theme.tint);
        layer.dataset.theme = theme.id;

        const bg = document.createElement('div');
        bg.className = 'wpost-bg';
        bg.style.backgroundImage = `url("${BASE + theme.bg}")`;
        layer.appendChild(bg);

        const stage = document.createElement('div');
        stage.className = 'wpost-stage';

        theme.floats.forEach((f, i) => {
            const s = FLOAT_SPOTS[i % FLOAT_SPOTS.length];
            stage.appendChild(img(f, 'wpost-float',
                `left:${s.l}%;top:${s.t}%;width:${s.w}%;--r:${s.r}deg;animation-delay:-${s.d}s`));
        });

        stage.appendChild(img('logo-wilson.png', 'wpost-logo'));
        stage.appendChild(img(theme.title, 'wpost-title'));
        stage.appendChild(img(theme.side, 'wpost-side'));
        if (theme.splash) stage.appendChild(img(theme.splash, 'wpost-splash'));

        const packs = document.createElement('div');
        packs.className = 'wpost-packs';
        theme.packs.forEach((p, i) => {
            const mid = (theme.packs.length - 1) / 2;
            const dist = Math.abs(i - mid);
            packs.appendChild(img(p, 'wpost-pack', `--s:${(1 - dist * 0.09).toFixed(2)};z-index:${10 - Math.round(dist * 2)}`));
        });
        stage.appendChild(packs);

        const shade = document.createElement('div');
        shade.className = 'wpost-shade';

        layer.appendChild(stage);
        layer.appendChild(shade);
        return layer;
    }

    // Pré-carrega SÓ a próxima campanha (fundo, título e produtos), uma vez,
    // quando o navegador estiver ocioso. As outras não são baixadas antes da hora.
    const preloaded = {};
    function preload(theme) {
        if (preloaded[theme.id]) return preloaded[theme.id];
        const files = [theme.bg, theme.title, theme.side].concat(theme.packs);
        preloaded[theme.id] = Promise.all(files.map(f => new Promise(resolve => {
            const im = new Image();
            im.decoding = 'async';
            im.onload = im.onerror = () => resolve();
            im.src = BASE + f;
        }))).then(() => theme);
        return preloaded[theme.id];
    }
    const idle = window.requestIdleCallback || (fn => setTimeout(fn, 1500));
    function planNext(host) {
        const nextTheme = pickTheme(null, host.dataset.wilsonTheme);
        host._wpNext = nextTheme.id;
        idle(() => preload(nextTheme), { timeout: 8000 });
    }

    // Aba oculta: pausa as animações contínuas (zoom, flutuantes) via CSS
    function syncHidden() {
        document.querySelectorAll('.wpost').forEach(h => h.classList.toggle('wpost-paused', document.hidden));
    }
    document.addEventListener('visibilitychange', syncHidden);

    function setHostTheme(host, theme) {
        THEMES.forEach(t => host.classList.remove('wpost-' + t.id));
        host.classList.add('wpost-' + theme.id);
        host.style.setProperty('--wp-tint', theme.tint);
        host.dataset.wilsonTheme = theme.id;
    }

    // Troca para outra campanha: a nova camada entra por cima deslizando;
    // a antiga só é removida quando a entrada termina.
    function next(host, force) {
        if (!host || !host.classList.contains('wpost') || !liberado()) return null;
        const current = host.querySelector('.wpost-layer:last-of-type');
        const theme = pickTheme(force || host._wpNext, host.dataset.wilsonTheme);
        return preload(theme).then(() => {
            const layer = buildLayer(theme);
            const old = [...host.querySelectorAll('.wpost-layer')];
            const finish = () => {
                old.forEach(o => o.remove());
                layer.classList.remove('wpost-enter');
            };
            if (current && !reduceMotion()) {
                layer.classList.add('wpost-enter');
                layer.addEventListener('animationend', e => { if (e.target === layer) finish(); });
                // garantia: se o evento não vier (aba oculta), limpa depois
                setTimeout(() => { if (layer.isConnected && !document.hidden) finish(); }, 4000);
            }
            host.appendChild(layer);
            setHostTheme(host, theme);
            if (!current || reduceMotion()) finish();
            if (host._wpTimer) planNext(host);
            return theme;
        });
    }

    function startRotation(host) {
        stopRotation(host);
        if (THEMES.length < 2) return;
        host._wpTimer = setInterval(() => {
            // não troca com a aba escondida nem com a página inicial oculta
            if (document.hidden || !host.isConnected || host.offsetParent === null) return;
            if (!liberado()) { stopRotation(host); return; }
            next(host);
        }, ROTATE_MS);
        planNext(host);
    }

    function stopRotation(host) {
        if (host && host._wpTimer) { clearInterval(host._wpTimer); host._wpTimer = null; }
    }

    // Campanhas só para a Wilson (sem erp-marca.js carregado, comportamento antigo)
    function liberado() {
        const m = window.AW && window.AW.marca;
        return !m || typeof m.campanhas !== 'function' || m.campanhas();
    }

    function render(host, opts) {
        if (!host) return null;
        opts = opts || {};
        if (!liberado()) return window.AW.marca.arte(host, opts.variant || host.dataset.wilsonPost || 'home');
        const theme = pickTheme(opts.theme);
        const variant = opts.variant || host.dataset.wilsonPost || 'home';

        host.innerHTML = '';
        host.classList.add('wpost', 'wpost-' + variant);
        host.style.backgroundImage = '';
        host.setAttribute('aria-hidden', 'true');
        host.appendChild(buildLayer(theme));
        preloaded[theme.id] = preloaded[theme.id] || Promise.resolve(theme);
        setHostTheme(host, theme);
        host.classList.toggle('wpost-paused', document.hidden);
        if (opts.rotate !== false) startRotation(host);
        return theme;
    }

    function autoRender() {
        document.querySelectorAll('[data-wilson-post]').forEach(el => {
            if (!el.dataset.wilsonTheme) render(el);
        });
    }

    window.WilsonPosts = { THEMES, render, autoRender, next, startRotation, stopRotation };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', autoRender);
    } else {
        autoRender();
    }
})();
