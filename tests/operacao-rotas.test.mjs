// Regras de estrutura do projeto (rodada 4, ORDEM OPERACAO):
//   - no máximo 12 rotas em api/ (limite do plano Hobby da Vercel; arquivos e pastas com "_" não contam);
//   - todo api/_tarefas/*.js exporta `tarefas` no formato do despachante;
//   - toda migração 009+ tem rollback em supabase/rollback/;
//   - vercel.json válido, cron único diário apontando para uma rota que existe;
//   - páginas campo/status no Vite e scripts de build web/desktop.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = path.join(raiz, 'api');

function rotas(dir = API, rel = '') {
    const out = [];
    for (const nome of fs.readdirSync(dir)) {
        if (nome.startsWith('_') || nome.startsWith('.')) continue;
        const p = path.join(dir, nome);
        if (fs.statSync(p).isDirectory()) out.push(...rotas(p, rel + nome + '/'));
        else if (/\.(m?js|ts)$/.test(nome)) out.push(rel + nome.replace(/\.(m?js|ts)$/, ''));
    }
    return out.sort();
}

test('api/: no máximo 12 rotas (Vercel Hobby)', () => {
    const r = rotas();
    assert.ok(r.length <= 12, `${r.length} rotas: ${r.join(', ')}`);
    assert.ok(!r.includes('ping'), 'api/ping.js saiu (o ping está no api/sistema)');
    assert.ok(r.includes('sistema'), 'api/sistema.js existe');
});

test('api/_tarefas/*.js exportam `tarefas` no formato { nome, quando, executar }', async () => {
    const pasta = path.join(API, '_tarefas');
    const arquivos = fs.existsSync(pasta) ? fs.readdirSync(pasta).filter((f) => f.endsWith('.js')) : [];
    assert.ok(arquivos.includes('operacao.js'));
    const nomes = new Set();
    for (const f of arquivos) {
        const mod = await import(pathToFileURL(path.join(pasta, f)).href);
        assert.ok(Array.isArray(mod.tarefas), `${f}: exporta tarefas (array)`);
        const topico = f.replace(/\.js$/, '');
        for (const t of mod.tarefas) {
            assert.equal(typeof t.nome, 'string', `${f}: nome`);
            assert.ok(t.nome.startsWith(topico + '.'), `${f}: nome "${t.nome}" começa com "${topico}."`);
            assert.ok(['sempre', 'diario'].includes(t.quando), `${t.nome}: quando = sempre|diario`);
            assert.equal(typeof t.executar, 'function', `${t.nome}: executar()`);
            assert.ok(!nomes.has(t.nome), `${t.nome}: nome repetido`);
            nomes.add(t.nome);
        }
    }
});

test('toda migração 009+ tem rollback e começa exigindo 004..008', () => {
    const mig = fs.readdirSync(path.join(raiz, 'supabase', 'migrations')).filter((f) => /^\d{3}_.+\.sql$/.test(f));
    const rb = fs.existsSync(path.join(raiz, 'supabase', 'rollback')) ? fs.readdirSync(path.join(raiz, 'supabase', 'rollback')) : [];
    const nums = mig.map((f) => f.slice(0, 3));
    assert.equal(new Set(nums).size, nums.length, 'número de migração repetido');
    for (const f of mig.filter((x) => Number(x.slice(0, 3)) >= 9)) {
        const n = f.slice(0, 3);
        assert.ok(rb.some((r) => r.startsWith(n + '_') && r.endsWith('.sql')), `${f}: falta supabase/rollback/${n}_desfazer.sql`);
        const sql = fs.readFileSync(path.join(raiz, 'supabase', 'migrations', f), 'utf8');
        assert.match(sql, /to_regprocedure\('public\.aw_pode\(text,\s*uuid\)'\)/, `${f}: confere se 004..008 foram aplicadas`);
    }
});

test('vercel.json: JSON válido, cron único diário e rotas novas', () => {
    const v = JSON.parse(fs.readFileSync(path.join(raiz, 'vercel.json'), 'utf8'));
    assert.equal(v.crons.length, 1, 'um cron só (Hobby)');
    const cron = v.crons[0];
    assert.match(cron.schedule, /^\d+ \d+ \* \* \*$/, 'diário');
    assert.match(cron.path, /^\/api\/sistema\?r=cron&diario=1$/);
    assert.ok(fs.existsSync(path.join(API, 'sistema.js')));
    const rw = Object.fromEntries(v.rewrites.map((r) => [r.source, r.destination]));
    assert.equal(rw['/campo'], '/pages/campo.html');
    assert.equal(rw['/status'], '/pages/status.html');
    assert.equal(rw['/api/v1/(.*)'], '/api/v1?caminho=$1');
    const robots = v.headers.find((h) => h.headers.some((k) => k.key === 'X-Robots-Tag'));
    assert.match(robots.source, /campo/);
    assert.match(robots.source, /status/);
    for (const r of v.crons) assert.ok(!/\/api\/(ping|billing\/cron)/.test(r.path), 'crons antigos saíram');
});

test('build: páginas campo e status no Vite; build = web, build:desktop = Electron', () => {
    const vite = fs.readFileSync(path.join(raiz, 'vite.config.js'), 'utf8');
    assert.match(vite, /'pages\/campo\.html'/);
    assert.match(vite, /'pages\/status\.html'/);
    const pkg = JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8'));
    assert.equal(pkg.scripts.build, 'npm run build:vercel');
    assert.match(pkg.scripts['build:desktop'], /electron-builder/);
    assert.match(pkg.scripts['build:vercel'], /injetar-config\.mjs/);
    assert.ok(!/electron/.test(pkg.scripts['build:vercel']), 'build web não chama o Electron');
    assert.ok(pkg.devDependencies['@electric-sql/pglite'], 'PGlite instalado para os testes de SQL');
    assert.ok(fs.existsSync(path.join(raiz, 'frontend', 'pages', 'status.html')));
});

test('helper PGlite expõe a interface combinada', async () => {
    const h = await import(pathToFileURL(path.join(raiz, 'tests', 'helpers', 'pg-supabase.mjs')).href);
    assert.equal(typeof h.temPGlite, 'function');
    assert.equal(typeof h.novoBanco, 'function');
});
