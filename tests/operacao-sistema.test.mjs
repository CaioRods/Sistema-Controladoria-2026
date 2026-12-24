// api/sistema.js (saúde e despachante de tarefas) e scripts/injetar-config.mjs, sem rede.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarHandler, saude, carregarTarefas, rodarTarefas, VERSOES } from '../api/sistema.js';
import { injetar, ambientePorVercel, dsnValido } from '../scripts/injetar-config.mjs';

const SEM_FUNCAO = { code: 'PGRST202', message: 'Could not find the function' };

// Supabase falso: rpc por nome e from(tabela) encadeável que devolve { data, count, error }
function sbFalso({ rpcs = {}, tabelas = {}, pingErro = null } = {}) {
    const chamadas = [];
    return {
        chamadas,
        rpc: async (fn) => {
            chamadas.push('rpc:' + fn);
            if (fn === 'ping') return pingErro ? { data: null, error: pingErro } : { data: new Date().toISOString(), error: null };
            if (fn in rpcs) return typeof rpcs[fn] === 'function' ? rpcs[fn]() : { data: rpcs[fn], error: null };
            return { data: null, error: SEM_FUNCAO };
        },
        from: (t) => {
            const filtros = {};
            const r = {
                select: () => r, eq: (c, v) => { filtros[c] = v; return r; }, gte: () => r, order: () => r, limit: () => r,
                then: (ok, nok) => {
                    const def = tabelas[t];
                    const res = !def ? { data: null, count: null, error: { code: '42P01', message: `relation "${t}" does not exist` } }
                        : typeof def === 'function' ? def(filtros) : def;
                    return Promise.resolve(res).then(ok, nok);
                }
            };
            return r;
        }
    };
}

function resFalso() {
    const r = { statusCode: 0, corpo: null, cab: {} };
    r.setHeader = (k, v) => { r.cab[k] = v; };
    r.status = (s) => { r.statusCode = s; return r; };
    r.json = (o) => { r.corpo = o; return r; };
    return r;
}
const chamar = async (h, query, headers = {}) => { const res = resFalso(); await h({ method: 'GET', query, headers, url: '/api/sistema' }, res); return res; };

test('saúde: banco ok, versões aplicadas e não aplicadas, sem dado de cliente', async () => {
    const sb = sbFalso({
        rpcs: { aw_seguranca_versao: 7, aw_dados_versao: { versao: 9, modo: 'espelho' }, aw_documentos_versao: 10 },
        tabelas: {
            webhook_entregas: (f) => ({ data: null, count: f.status === 'pendente' ? 3 : 0, error: null }),
            app_data_snapshots: { data: [{ dia: '2026-12-22' }], error: null }
        }
    });
    const res = await chamar(criarHandler({ sb }), { r: 'saude' });
    assert.equal(res.statusCode, 200);
    const c = res.corpo;
    assert.equal(c.ok, true);
    assert.equal(c.banco, 'ok');
    assert.equal(c.versoes.seguranca, 7);
    assert.equal(c.versoes.dados, 9);
    assert.equal(c.versoes.documentos, 10);
    assert.equal(c.versoes.regras, 'não aplicada');
    assert.equal(Object.keys(c.versoes).length, VERSOES.length);
    assert.equal(c.webhooks.pendentes, 3);
    assert.equal(c.ultimaCopia, '2026-12-22');
    assert.equal(res.cab['Cache-Control'], 'no-store');
    assert.ok(!JSON.stringify(c).match(/tenant|slug|cnpj|email/i), 'não expõe dados de empresa');
});

test('saúde: sem a 013 os webhooks ficam nulos; banco fora responde 503', async () => {
    const ok = await saude({ sb: sbFalso() });
    assert.equal(ok.ok, true);
    assert.equal(ok.webhooks.pendentes, null);
    const fora = await chamar(criarHandler({ sb: sbFalso({ pingErro: { message: 'connection refused' } }) }), { r: 'saude' });
    assert.equal(fora.statusCode, 503);
    assert.match(fora.corpo.banco, /erro/);
    const semCfg = await chamar(criarHandler({ sb: null }), { r: 'saude' });
    assert.equal(semCfg.statusCode, 503);
    assert.equal(semCfg.corpo.banco, 'sem configuração');
});

test('cron: exige o segredo (cabeçalho Bearer ou ?chave=)', async () => {
    const h = criarHandler({ sb: sbFalso(), segredo: 's3gr3do', importar: async () => ({ tarefas: [] }) });
    assert.equal((await chamar(h, { r: 'cron' })).statusCode, 401);
    assert.equal((await chamar(h, { r: 'cron' }, { authorization: 'Bearer errado' })).statusCode, 401);
    assert.equal((await chamar(h, { r: 'cron' }, { authorization: 'Bearer s3gr3do' })).statusCode, 200);
    assert.equal((await chamar(h, { r: 'cron', chave: 's3gr3do' })).statusCode, 200);
    const semSegredo = criarHandler({ sb: sbFalso(), segredo: '' });
    assert.equal((await chamar(semSegredo, { r: 'cron', chave: 'x' })).statusCode, 503);
});

test('cron: roda "sempre" toda vez e "diario" só com diario=1; erro de uma não para as outras', async () => {
    const rodou = [];
    const mods = {
        comercial: { tarefas: [{ nome: 'comercial.regua', quando: 'diario', executar: async () => { rodou.push('regua'); return { ok: true, resumo: 'ok' }; } }] },
        integracoes: { tarefas: [{ nome: 'integracoes.webhooks', quando: 'sempre', executar: async () => { rodou.push('webhooks'); throw new Error('falhou de propósito'); } }] },
        avisos: { tarefas: [{ nome: 'avisos.sla', quando: 'sempre', executar: async ({ sb, agora, env, log }) => { assert.ok(sb && agora instanceof Date && env); log('oi'); rodou.push('sla'); return { ok: true, resumo: 2 }; } }] },
    };
    const importar = async (m) => { if (!mods[m]) { const e = new Error(`Cannot find module '/x/api/_tarefas/${m}.js'`); e.code = 'ERR_MODULE_NOT_FOUND'; throw e; } return mods[m]; };
    const sb = sbFalso();
    const h = criarHandler({ sb, segredo: 'k', importar, env: {} });

    let res = await chamar(h, { r: 'cron', chave: 'k' });
    assert.deepEqual(rodou, ['webhooks', 'sla']);
    assert.equal(res.corpo.diario, false);
    assert.equal(res.corpo.ping, 'ok');
    assert.ok(sb.chamadas.includes('rpc:ping'), 'faz o ping que mantinha o banco acordado');
    assert.equal(res.corpo.ok, false);
    const w = res.corpo.tarefas.find((t) => t.nome === 'integracoes.webhooks');
    assert.equal(w.ok, false);
    assert.match(w.erro, /de propósito/);
    assert.deepEqual(res.corpo.tarefas.find((t) => t.nome === 'avisos.sla').log, ['oi']);
    assert.deepEqual(res.corpo.avisos, [], 'módulo ausente (operacao) não gera aviso');

    rodou.length = 0;
    res = await chamar(h, { r: 'cron', chave: 'k', diario: '1' });
    assert.deepEqual(rodou, ['regua', 'webhooks', 'sla']);
    assert.equal(res.corpo.diario, true);
});

test('cron: tarefa que demora demais é interrompida e as outras seguem', async () => {
    const tarefas = [
        { nome: 'x.lenta', quando: 'sempre', executar: () => new Promise(() => {}) },
        { nome: 'x.rapida', quando: 'sempre', executar: async () => ({ ok: true }) },
    ];
    const r = await rodarTarefas({ tarefas, sb: {}, tempoMs: 50 });
    assert.equal(r[0].ok, false);
    assert.match(r[0].erro, /passou de 50 ms/);
    assert.equal(r[1].ok, true);
});

test('cron: módulo com erro de verdade e tarefa em formato inválido viram aviso', async () => {
    const { tarefas, avisos } = await carregarTarefas({
        modulos: ['a', 'b'],
        importar: async (m) => {
            if (m === 'a') throw new SyntaxError('Unexpected token');
            return { tarefas: [{ nome: 'b.sem_quando', executar: async () => ({}) }, { nome: 'b.ok', quando: 'diario', executar: async () => ({ ok: true }) }] };
        }
    });
    assert.deepEqual(tarefas.map((t) => t.nome), ['b.ok']);
    assert.equal(avisos.length, 2);
});

test('cron: tarefas reais do disco carregam no formato certo', async () => {
    const { tarefas, avisos } = await carregarTarefas();
    assert.deepEqual(avisos, [], avisos.join('; '));
    assert.ok(tarefas.some((t) => t.nome === 'operacao.copia_diaria'));
    for (const t of tarefas) assert.match(t.nome, /^[a-z]+\.[a-z_]+$/);
});

test('rota desconhecida responde 404', async () => {
    const res = await chamar(criarHandler({ sb: sbFalso() }), { r: 'outra' });
    assert.equal(res.statusCode, 404);
});

test('injetar-config: DSN do Sentry e ambiente pelo VERCEL_ENV', () => {
    const fonte = 'window.AW_AMBIENTE_BUILD = window.AW_AMBIENTE_BUILD || "";\nwindow.AW_SENTRY_DSN = window.AW_SENTRY_DSN || "";\n';
    const dsn = 'https://abc123@o1.ingest.us.sentry.io/456';
    const r = injetar(fonte, { dsn, ambiente: ambientePorVercel('production') });
    assert.deepEqual(r.avisos, []);
    assert.match(r.texto, /AW_SENTRY_DSN \|\| "https:\/\/abc123@o1\.ingest\.us\.sentry\.io\/456";/);
    assert.match(r.texto, /AW_AMBIENTE_BUILD \|\| "producao";/);
    assert.equal(ambientePorVercel('preview'), 'homologacao');
    assert.equal(ambientePorVercel(''), '');
    const mau = injetar(fonte, { dsn: '"; alert(1); "' });
    assert.equal(mau.texto, fonte, 'DSN fora do formato não entra');
    assert.equal(dsnValido('https://k@h.io/1'), true);
    assert.equal(injetar(fonte, {}).texto, fonte, 'sem variáveis, nada muda');
});

test('injetar-config: o config.js real tem as duas linhas que o script troca', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const cfg = fs.readFileSync(path.join(raiz, 'frontend', 'js', 'config.js'), 'utf8');
    const r = injetar(cfg, { dsn: 'https://k@h.io/1', ambiente: 'homologacao' });
    assert.deepEqual(r.avisos, []);
    assert.notEqual(r.texto, cfg);
});
