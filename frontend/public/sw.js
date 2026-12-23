// =========================================================================
// CONTROLADORIA — SERVICE WORKER (PWA) v1
//
// Regras (de propósito, conservadoras):
//   - Só mexe em pedidos GET do próprio site. Supabase, Sentry, CDNs e /api
//     passam direto (dados NUNCA ficam guardados aqui).
//   - Páginas HTML: sempre da rede primeiro. A cópia guardada só aparece
//     quando não há conexão, então uma versão nova nunca fica presa.
//   - /assets/* (arquivos do Vite com hash no nome) e /icons/*: cache primeiro,
//     porque o nome muda quando o conteúdo muda.
//   - /js, /css, /Imgs: rede primeiro, cópia só para uso sem conexão.
//   - Cada versão usa um cache próprio; os antigos são apagados ao ativar.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
'use strict';

const VERSAO = '4.1.0';
const PREFIXO = 'controladoria-';
const CACHE = PREFIXO + 'estaticos-' + VERSAO;
const LIMITE_ITENS = 250;

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE)
            .then((c) => c.addAll(['/icons/app-192.png', '/icons/app-512.png', '/manifest.webmanifest']).catch(() => null))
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

self.addEventListener('message', (event) => {
    if (event.data === 'SKIP_WAITING') self.skipWaiting();
    if (event.data === 'LIMPAR_CACHE') {
        event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIXO)).map((k) => caches.delete(k)))));
    }
});

function guardar(req, res) {
    if (!res || !res.ok || res.type !== 'basic') return;
    // nunca guarda respostas marcadas como privadas/sem cache
    const cc = (res.headers.get('Cache-Control') || '').toLowerCase();
    if (cc.includes('no-store') || cc.includes('private')) return;
    const copia = res.clone();
    caches.open(CACHE).then(async (c) => {
        await c.put(req, copia);
        const chaves = await c.keys();
        if (chaves.length > LIMITE_ITENS) await Promise.all(chaves.slice(0, chaves.length - LIMITE_ITENS).map((k) => c.delete(k)));
    }).catch(() => null);
}

function paginaSemConexao() {
    const html = '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>Sem conexão</title><style>body{font-family:system-ui,Segoe UI,Arial,sans-serif;background:#f5f5f4;color:#292524;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}' +
        'main{max-width:420px;padding:24px;border:1px solid #d6d3d1;border-radius:4px;background:#fff}h1{font-size:18px;margin:0 0 8px}p{font-size:13px;line-height:1.5;margin:0 0 12px}' +
        'button{font:inherit;font-size:13px;padding:6px 14px;border:0;border-radius:3px;background:#c2413b;color:#fff;cursor:pointer}' +
        '@media (prefers-color-scheme:dark){body{background:#1f1c1a;color:#e7e5e4}main{background:#292524;border-color:#44403c}button{background:#d9645d}}</style></head>' +
        '<body><main><h1>Sem conexão com a internet</h1><p>Não foi possível abrir esta página agora. Confira a rede e tente de novo. ' +
        'O que já estava aberto continua guardado neste aparelho e é enviado quando a conexão voltar.</p>' +
        '<button onclick="location.reload()">Tentar de novo</button></main></body></html>';
    return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function redePrimeiro(req, ehPagina) {
    try {
        const res = await fetch(req);
        guardar(req, res);
        return res;
    } catch (e) {
        const c = await caches.match(req, { ignoreSearch: false });
        if (c) return c;
        if (ehPagina) {
            const semBusca = await caches.match(req, { ignoreSearch: true });
            return semBusca || paginaSemConexao();
        }
        throw e;
    }
}

async function cachePrimeiro(req) {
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
    if (url.origin !== self.location.origin) return;           // Supabase, CDNs, Sentry: direto
    const p = url.pathname;
    if (p.startsWith('/api/') || p === '/sw.js' || p.startsWith('/__')) return;
    if (req.headers.get('Authorization')) return;
    if (req.headers.get('range')) return;

    const ehPagina = req.mode === 'navigate' || (req.headers.get('Accept') || '').includes('text/html');
    if (ehPagina) { event.respondWith(redePrimeiro(req, true)); return; }
    if (p.startsWith('/assets/') || p.startsWith('/icons/')) { event.respondWith(cachePrimeiro(req)); return; }
    if (/^\/(js|css|Imgs|fonts)\//.test(p) || p === '/manifest.webmanifest') { event.respondWith(redePrimeiro(req, false)); return; }
    // o resto: comportamento normal do navegador
});
