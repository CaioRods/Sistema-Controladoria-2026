// =========================================================================
// CONTROLADORIA — SERVICE WORKER DO MODO CAMPO (escopo /campo)
//
// Só guarda a CASCA da página (HTML, JS, CSS, ícones) para o Modo campo
// abrir sem sinal. Dados nunca passam por aqui: Supabase, /api e qualquer
// outro endereço vão direto para a rede. Os dados offline ficam na fila do
// próprio campo (IndexedDB "aw-campo-<empresa>").
//
//   - Página e arquivos: rede primeiro; sem rede, a cópia guardada.
//   - /assets/* (nome com hash do Vite) e /icons/*: cópia primeiro.
//   - A página manda a lista do que carregou ({ tipo: 'guardar', urls }) e o
//     service worker guarda tudo de uma vez (assim o CSS com hash entra).
//   - Cada versão usa um cache próprio; os antigos do campo são apagados.
//   - Não toca no cache do sw.js do sistema (prefixo diferente).
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
'use strict';

const VERSAO = '1.0.0';
const PREFIXO = 'aw-campo-casca-';
const CACHE = PREFIXO + VERSAO;
const LIMITE = 120;
const CASCA = ['/campo', '/css/campo.css', '/js/campo/fila.js', '/js/campo/ui.js', '/js/campo/compat.js', '/js/campo/portaria.js',
    '/js/campo/almox.js', '/js/campo/manutencao.js', '/js/campo/app.js', '/js/supabase.js', '/js/config.js', '/js/erp-tenant.js',
    '/js/auth.js', '/js/erp-observa.js', '/js/erp-produto.js', '/Imgs/produto/icone.svg'];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE)
            // um por um: se um arquivo faltar, os outros entram mesmo assim
            .then((c) => Promise.all(CASCA.map((u) => c.add(u).catch(() => null))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIXO) && k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

const mesmoSite = (url) => url.origin === self.location.origin;
const ehDado = (url) => /^\/(api|rest|auth|storage|realtime)\//.test(url.pathname) || url.pathname.startsWith('/__');

function guardar(req, res) {
    if (!res || !res.ok || res.type !== 'basic') return Promise.resolve();
    const cc = (res.headers.get('Cache-Control') || '').toLowerCase();
    if (cc.includes('private')) return Promise.resolve();
    const copia = res.clone();
    return caches.open(CACHE).then(async (c) => {
        await c.put(req, copia);
        const chaves = await c.keys();
        if (chaves.length > LIMITE) await Promise.all(chaves.slice(0, chaves.length - LIMITE).map((k) => c.delete(k)));
    }).catch(() => null);
}

self.addEventListener('message', (event) => {
    const d = event.data || {};
    if (d.tipo === 'guardar' && Array.isArray(d.urls)) {
        event.waitUntil(caches.open(CACHE).then((c) => Promise.all(d.urls.slice(0, 80).map((u) => {
            let url;
            try { url = new URL(u, self.location.origin); } catch (e) { return null; }
            if (!mesmoSite(url) || ehDado(url)) return null;
            return fetch(url.href, { credentials: 'same-origin' }).then((r) => (r.ok ? c.put(url.href, r) : null)).catch(() => null);
        }))));
    }
    if (d === 'SKIP_WAITING' || d.tipo === 'atualizar') self.skipWaiting();
});

function paginaSemConexao() {
    const html = '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        + '<title>Sem conexão</title><style>body{font-family:system-ui,Segoe UI,Arial,sans-serif;background:#1b1a19;color:#ece7e2;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}'
        + 'main{max-width:420px;padding:24px;border:1px solid #45403c;border-radius:6px;background:#252321}h1{font-size:18px;margin:0 0 8px}p{font-size:15px;line-height:1.5;margin:0 0 12px}'
        + 'button{font:inherit;min-height:44px;padding:0 16px;border:0;border-radius:6px;background:#d9645d;color:#1b1a19;font-weight:600;cursor:pointer}</style></head>'
        + '<body><main><h1>Sem conexão</h1><p>O Modo campo ainda não foi aberto com internet neste aparelho. Conecte-se uma vez para ele funcionar sem sinal depois.</p>'
        + '<button onclick="location.reload()">Tentar de novo</button></main></body></html>';
    return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function redePrimeiro(req, ehPagina) {
    try {
        const res = await fetch(req);
        guardar(req, res);
        return res;
    } catch (e) {
        const c = (await caches.match(req)) || (await caches.match(req, { ignoreSearch: true }));
        if (c) return c;
        if (ehPagina) {
            const casca = await caches.match('/campo');
            if (casca) return casca;
            return paginaSemConexao();
        }
        throw e;
    }
}

async function cacheMesmo(req) {
    const c = await caches.match(req);
    if (c) return c;
    const res = await fetch(req);
    guardar(req, res);
    return res;
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    let url;
    try { url = new URL(req.url); } catch (e) { return; }
    if (!mesmoSite(url) || ehDado(url)) return; // Supabase, CDNs, /api: direto para a rede
    const ehPagina = req.mode === 'navigate';
    if (/^\/(assets|icons)\//.test(url.pathname)) { event.respondWith(cacheMesmo(req)); return; }
    event.respondWith(redePrimeiro(req, ehPagina));
});
