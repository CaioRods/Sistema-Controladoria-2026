// Conferências do projeto: versão única, cabeçalhos de segurança, PWA e a
// limpeza de dados pessoais do monitoramento de erros (erp-observa.js).
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { RAIZ, lerFonte, navegador } = require('./helpers/navegador');

const ler = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
const pkg = JSON.parse(ler('package.json'));
const vercel = JSON.parse(ler('vercel.json'));

test('versão única: package.json = erp-observa.js = sw.js', () => {
    const vObs = (lerFonte('erp-observa.js').match(/const VERSAO = '([^']+)'/) || [])[1];
    const vSw = (ler('frontend/public/sw.js').match(/const VERSAO = '([^']+)'/) || [])[1];
    assert.equal(vObs, pkg.version, 'erp-observa.js');
    assert.equal(vSw, pkg.version, 'sw.js');
});

test('package.json de produto comercial: privado, sem licença aberta e sem "wilson"', () => {
    assert.equal(pkg.private, true);
    assert.equal(pkg.license, 'UNLICENSED');
    assert.doesNotMatch(JSON.stringify({ n: pkg.name, a: pkg.build && pkg.build.appId }), /wilson/i);
    assert.notEqual((pkg.devDependencies || {}).electron, 'latest', 'electron precisa de versão fixa');
    assert.match(ler('LICENSE'), /Todos os direitos reservados/);
});

test('vercel.json: cabeçalhos de segurança em todas as rotas', () => {
    const geral = vercel.headers.find((h) => h.source === '/(.*)');
    assert.ok(geral, 'falta o bloco /(.*)');
    const h = Object.fromEntries(geral.headers.map((x) => [x.key.toLowerCase(), x.value]));
    assert.match(h['strict-transport-security'], /max-age=\d{7,}/);
    assert.equal(h['x-content-type-options'], 'nosniff');
    assert.ok(h['referrer-policy']);
    assert.match(h['permissions-policy'], /camera=\(self\)/, 'o Portal de XML lê código pela câmera');
    assert.ok(h['x-frame-options']);
    const csp = h['content-security-policy-report-only'];
    assert.ok(csp, 'CSP em modo relatório');
    for (const fonte of ['https://*.supabase.co', 'wss://*.supabase.co', 'https://cdnjs.cloudflare.com', 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net'])
        assert.ok(csp.includes(fonte), 'CSP sem ' + fonte);
    assert.match(h['content-security-policy'], /frame-ancestors/);
});

test('vercel.json: rotas amigáveis das páginas novas e cron do despachante', () => {
    const rotas = Object.fromEntries(vercel.rewrites.map((r) => [r.source, r.destination]));
    for (const r of ['vendas', 'cadastro', 'termos', 'privacidade', 'dpa', 'conta', 'superadmin', 'fila'])
        assert.equal(rotas['/' + r], '/pages/' + r + '.html', r);
    assert.ok(vercel.crons.some((c) => String(c.path).startsWith('/api/sistema?r=cron')), 'cron único do despachante (rodada 4)');
    // páginas que ainda não existem ficam só como aviso (outros agentes estão criando)
    const faltam = vercel.rewrites.map((r) => r.destination).filter((d) => !fs.existsSync(path.join(RAIZ, 'frontend', d)));
    if (faltam.length) test.diagnostic?.('páginas ainda não criadas: ' + faltam.join(', '));
});

test('PWA: manifest válido e ícones existentes', () => {
    const m = JSON.parse(ler('frontend/public/manifest.webmanifest'));
    assert.equal(m.lang, 'pt-BR');
    assert.equal(m.display, 'standalone');
    assert.ok(m.icons.some((i) => i.sizes === '192x192') && m.icons.some((i) => i.sizes === '512x512') && m.icons.some((i) => i.purpose === 'maskable'));
    m.icons.forEach((i) => assert.ok(fs.existsSync(path.join(RAIZ, 'frontend', 'public', i.src)), i.src));
    assert.doesNotMatch(JSON.stringify(m), /wilson/i);
});

test('service worker nunca guarda /api nem outros sites, e páginas vêm da rede primeiro', () => {
    const sw = ler('frontend/public/sw.js');
    assert.match(sw, /url\.origin !== self\.location\.origin\) return/);
    assert.match(sw, /startsWith\('\/api\/'\)/);
    assert.match(sw, /if \(ehPagina\) \{ event\.respondWith\(redePrimeiro/);
    assert.match(sw, /req\.method !== 'GET'\) return/);
});

test('monitoramento de erros: limpa e-mail, token, documentos, chave de NF-e, placa e parâmetros de URL', () => {
    const win = navegador('erp-observa.js');
    const limpar = win.AWObserva._limpar;
    const s = limpar('Falha para joao.silva@empresa.com.br token=abc123 Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc CNPJ 11.222.333/0001-81 CPF 529.982.247-25 '
        + 'chave 35261211222333000181550010000123451123456781 placa ABC1D23 em https://x.supabase.co/rest/v1/app_data?select=*&apikey=segredo');
    for (const vaza of ['joao.silva', 'abc123', 'eyJhbGci', '11.222.333', '529.982', '3526121122', 'ABC1D23', 'apikey=segredo', 'select=*'])
        assert.ok(!s.includes(vaza), 'vazou: ' + vaza + ' -> ' + s);
    assert.match(s, /https:\/\/x\.supabase\.co\/rest\/v1\/app_data/);
    // mensagens comuns continuam legíveis
    assert.equal(limpar("Cannot read properties of undefined (reading 'key')"), "Cannot read properties of undefined (reading 'key')");
    assert.equal(limpar('Unexpected token < in JSON at position 0'), 'Unexpected token < in JSON at position 0');
});

test('monitoramento de erros: pilha do Chrome e do Firefox vira quadros', () => {
    const win = navegador('erp-observa.js');
    const q = win.AWObserva._quadros('TypeError: x\n    at salvar (http://127.0.0.1/js/erp-plus.js?v=4:120:15)\n    at http://127.0.0.1/js/erp-shell.js:9:1\nsalvar@http://127.0.0.1/js/erp-plus.js:7:3');
    assert.equal(q.length, 3);
    assert.equal(q[0].funcao, 'salvar');
    assert.equal(q[0].arquivo, '/js/erp-plus.js');
    assert.equal(q[0].linha, 120);
    assert.equal(q[2].coluna, 3);
});

test('monitoramento de erros: capturar guarda localmente, agrupa repetidos e não envia sem DSN', async () => {
    let chamadas = 0;
    const win = navegador('erp-observa.js', { fetch: async () => { chamadas++; return { ok: true }; } });
    const O = win.AWObserva;
    const erro = () => new Error('Falhou ao salvar a pesagem da placa ABC1234');
    O.capturar(erro(), 'pesagem');
    O.capturar(erro(), 'pesagem');
    const l = O.lista();
    assert.equal(l.length, 1);
    assert.equal(l[0].n, 2);
    assert.doesNotMatch(l[0].msg, /ABC1234/);
    assert.equal(O.envioExterno(), false);
    assert.equal(chamadas, 0);
    O.limpar();
    assert.equal(O.lista().length, 0);
});

test('monitoramento de erros: com DSN envia envelope ao Sentry sem dado pessoal', async () => {
    const envios = [];
    const win = navegador('erp-observa.js', {
        AW_SENTRY_DSN: 'https://abc123def456@o99.ingest.us.sentry.io/4501',
        location: { protocol: 'https:', hostname: 'app.exemplo.com.br', host: 'app.exemplo.com.br', origin: 'https://app.exemplo.com.br', pathname: '/pages/home.html', href: 'https://app.exemplo.com.br/pages/home.html' },
        fetch: async (url, opt) => { envios.push({ url, opt }); return { ok: true }; }
    });
    win.AWObserva.capturar(new Error('Erro com e-mail ana@cliente.com e CPF 529.982.247-25'), 'teste');
    win.AWObserva.capturar(new TypeError('Failed to fetch'), 'rede');   // queda de rede: só local
    assert.equal(envios.length, 1);
    assert.match(envios[0].url, /^https:\/\/o99\.ingest\.us\.sentry\.io\/api\/4501\/envelope\/\?sentry_key=abc123def456/);
    const linhas = envios[0].opt.body.split('\n');
    assert.equal(linhas.length, 3);
    const ev = JSON.parse(linhas[2]);
    assert.equal(ev.release, 'controladoria@' + pkg.version);
    assert.equal(ev.environment, 'producao');
    assert.equal(ev.user, undefined);
    assert.ok(!envios[0].opt.body.includes('ana@cliente.com'));
    assert.ok(!envios[0].opt.body.includes('529.982'));
    assert.equal(envios[0].opt.credentials, 'omit');
});
