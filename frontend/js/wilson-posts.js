// =========================================================================
// CONTROLADORIA AW — FUNDOS COM AS CAMPANHAS DA ALIMENTOS WILSON
// Monta um "post" com as imagens da home do site alimentoswilson.com.br
// (fundo, título, produtos e ingredientes flutuantes). Como no site,
// a cada carregamento uma das três campanhas é sorteada.
//
// Uso: <div data-wilson-post="login"></div> ou data-wilson-post="home".
// As imagens ficam em frontend/public/Imgs/wilson (servidas em /Imgs/wilson).
// =========================================================================
(function () {
    'use strict';

    const BASE = '/Imgs/wilson/';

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

    function pickTheme(force) {
        if (force) {
            const t = THEMES.find(x => x.id === force);
            if (t) return t;
        }
        return THEMES[Math.floor(Math.random() * THEMES.length)];
    }

    function img(file, cls, style) {
        const el = document.createElement('img');
        el.src = BASE + file;
        el.alt = '';
        el.className = cls;
        el.decoding = 'async';
        el.draggable = false;
        if (style) el.setAttribute('style', style);
        return el;
    }

    function render(host, opts) {
        if (!host) return null;
        opts = opts || {};
        const theme = pickTheme(opts.theme);
        const variant = opts.variant || host.dataset.wilsonPost || 'home';

        host.innerHTML = '';
        host.classList.add('wpost', 'wpost-' + variant, 'wpost-' + theme.id);
        host.style.setProperty('--wp-tint', theme.tint);
        host.style.backgroundImage = '';
        host.setAttribute('aria-hidden', 'true');

        const bg = document.createElement('div');
        bg.className = 'wpost-bg';
        bg.style.backgroundImage = `url("${BASE + theme.bg}")`;
        host.appendChild(bg);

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

        host.appendChild(stage);
        host.appendChild(shade);
        host.dataset.wilsonTheme = theme.id;
        return theme;
    }

    function autoRender() {
        document.querySelectorAll('[data-wilson-post]').forEach(el => {
            if (!el.dataset.wilsonTheme) render(el);
        });
    }

    window.WilsonPosts = { THEMES, render, autoRender };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', autoRender);
    } else {
        autoRender();
    }
})();
