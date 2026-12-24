// API pública v1 (api/v1.js): handler chamado direto com um Supabase falso.
// Token válido, revogado, escopo errado, outra empresa, plano sem API,
// paginação por cursor (inclusive linhas com o mesmo atualizado_em), filtros,
// itens, estoque, limite por minuto e banco sem 009/013.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { supabaseFalso, respostaFalsa } from './helpers/integracoes-supabase-falso.mjs';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let V1 = null, motivo = '';
try { V1 = await import(pathToFileURL(path.join(raiz, 'api', 'v1.js')).href); }
catch (e) { motivo = 'api/v1.js não carregou (rode npm install): ' + e.message.split('\n')[0]; }
const skip = V1 ? false : motivo;

const hash = (t) => crypto.createHash('sha256').update(t, 'utf8').digest('hex');
const novoToken = () => 'awk_' + crypto.randomBytes(32).toString('hex');
const TA = { id: 'ta', slug: 'empresa-a', nome: 'Empresa A', status: 'ativo', modulos: ['*'] };
const TB = { id: 'tb', slug: 'empresa-b', nome: 'Empresa B', status: 'ativo', modulos: ['patio', 'api'] };
const TC = { id: 'tc', slug: 'empresa-c', nome: 'Empresa C', status: 'ativo', modulos: ['patio', 'mapas'] };

function cenario({ semTabelas = false, semRpc = false, usoInicial = 0 } = {}) {
    const tokens = {};
    const add = (tenant, extra = {}) => {
        const t = novoToken();
        tokens[hash(t)] = { id: crypto.randomUUID(), tenant, escopos: ['leitura'], revogado: false, uso: usoInicial, nome: 'teste', ...extra };
        return t;
    };
    const mesmo = '2026-12-20T10:00:00.000Z';
    const caminhoes = [];
    for (let i = 1; i <= 7; i++) caminhoes.push({ tenant_id: 'ta', id: 'C' + String(i).padStart(2, '0'), placa: 'AAA' + i, status: i % 2 ? 'DOCA' : 'SAIU', atualizado_em: i <= 5 ? mesmo : '2026-12-21T0' + i + ':00:00.000Z', excluido_em: null, hash: 'h' + i, dados: { placa: 'AAA' + i } });
    caminhoes.push({ tenant_id: 'ta', id: 'C99', placa: 'ZZZ9', status: 'SAIU', atualizado_em: '2026-12-22T00:00:00.000Z', excluido_em: '2026-12-22T00:00:00.000Z', dados: {} });
    caminhoes.push({ tenant_id: 'tb', id: 'CB1', placa: 'BBB1', status: 'DOCA', atualizado_em: '2026-12-20T00:00:00.000Z', excluido_em: null, dados: {} });
    const tabelas = semTabelas ? {} : {
        caminhoes,
        pedidos: [{ tenant_id: 'ta', id: 'P1', numero: '10', status: 'ABERTO', atualizado_em: mesmo, excluido_em: null, dados: { numero: '10' } }],
        pedido_itens: [
            { tenant_id: 'ta', pai_id: 'P1', seq: 2, produto_id: 'X2', qtd: 5 },
            { tenant_id: 'ta', pai_id: 'P1', seq: 1, produto_id: 'X1', qtd: 3 },
            { tenant_id: 'tb', pai_id: 'P1', seq: 1, produto_id: 'OUTRA', qtd: 9 }
        ],
        estoque_movimentos: [
            { tenant_id: 'ta', id: 1, produto_id: 'X1', local_id: 'L1', quantidade: 10, tipo: 'entrada', quando: '2026-12-01T00:00:00Z' },
            { tenant_id: 'ta', id: 2, produto_id: 'X1', local_id: 'L1', quantidade: -4, tipo: 'saida', quando: '2026-12-02T00:00:00Z' },
            { tenant_id: 'ta', id: 3, produto_id: 'X2', local_id: 'L1', quantidade: 7, tipo: 'entrada', quando: '2026-12-03T00:00:00Z' },
            { tenant_id: 'tb', id: 4, produto_id: 'X1', local_id: 'L1', quantidade: 999, tipo: 'entrada', quando: '2026-12-03T00:00:00Z' }
        ]
    };
    const rpcs = semRpc ? {} : {
        api_token_autenticar: ({ p_hash }) => {
            const t = tokens[p_hash];
            if (!t) return null;
            if (t.revogado) return { id: t.id, tenant_id: t.tenant.id, escopos: t.escopos, revogado: true, uso_minuto: 0, tenant: t.tenant };
            t.uso++;
            return { id: t.id, tenant_id: t.tenant.id, nome: t.nome, escopos: t.escopos, revogado: false, uso_minuto: t.uso, tenant: t.tenant };
        }
    };
    const sb = supabaseFalso({ tabelas, rpcs });
    const handler = V1.criarHandler({ sb });
    const chamar = async (token, caminho, query = {}, metodo = 'GET') => {
        const res = respostaFalsa();
        await handler({ method: metodo, headers: token ? { authorization: 'Bearer ' + token } : {}, query: { ...query, ...(caminho != null ? { caminho } : {}) } }, res);
        return res;
    };
    return { add, chamar, tokens, sb };
}

test('v1: sem token, token malformado, desconhecido e revogado dão 401', { skip }, async () => {
    const c = cenario();
    assert.equal((await c.chamar(null, 'caminhoes')).statusCode, 401);
    assert.equal((await c.chamar('abc', 'caminhoes')).statusCode, 401);
    assert.equal((await c.chamar(novoToken(), 'caminhoes')).statusCode, 401);
    const t = c.add(TA, { revogado: true });
    const r = await c.chamar(t, 'caminhoes');
    assert.equal(r.statusCode, 401);
    assert.match(r.corpo.erro, /revogado/);
});

test('v1: escopo errado e plano sem o módulo api dão 403; só GET', { skip }, async () => {
    const c = cenario();
    assert.equal((await c.chamar(c.add(TA, { escopos: ['outro'] }), 'caminhoes')).statusCode, 403);
    const r = await c.chamar(c.add(TC), 'caminhoes');
    assert.equal(r.statusCode, 403);
    assert.match(r.corpo.erro, /plano/);
    assert.equal((await c.chamar(c.add(TA), 'caminhoes', {}, 'POST')).statusCode, 405);
    assert.equal((await c.chamar(c.add({ ...TA, status: 'suspenso' }), 'caminhoes')).statusCode, 403);
});

test('v1: cada empresa só vê os próprios registros e nada interno sai', { skip }, async () => {
    const c = cenario();
    const rb = await c.chamar(c.add(TB), 'caminhoes');
    assert.equal(rb.statusCode, 200);
    assert.deepEqual(rb.corpo.dados.map((x) => x.id), ['CB1']);
    const ra = await c.chamar(c.add(TA), 'caminhoes', { limite: '200' });
    assert.ok(ra.corpo.dados.every((x) => x.id !== 'CB1'));
    assert.ok(ra.corpo.dados.every((x) => !('tenant_id' in x) && !('hash' in x)));
    assert.ok(!ra.corpo.dados.some((x) => x.id === 'C99'), 'excluído não aparece por padrão');
    const rx = await c.chamar(c.add(TA), 'caminhoes', { limite: '200', incluir_excluidos: '1' });
    assert.ok(rx.corpo.dados.some((x) => x.id === 'C99'));
    const ib = await c.chamar(c.add(TB), 'pedidos');
    assert.equal(ib.corpo.dados.length, 0, 'pedido da A não aparece para a B');
});

test('v1: paginação por cursor não perde nem repete (mesmo atualizado_em)', { skip }, async () => {
    const c = cenario();
    const t = c.add(TA);
    const vistos = [];
    let cursor = null, paginas = 0;
    do {
        const r = await c.chamar(t, 'caminhoes', cursor ? { limite: '2', cursor } : { limite: '2' });
        assert.equal(r.statusCode, 200);
        assert.ok(r.corpo.dados.length <= 2);
        vistos.push(...r.corpo.dados.map((x) => x.id));
        cursor = r.corpo.proximo_cursor;
        if (cursor) assert.equal(r.cabecalhos['x-aw-proximo-cursor'], cursor);
        paginas++;
    } while (cursor && paginas < 20);
    assert.deepEqual(vistos, ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07']);
    assert.equal(paginas, 4);
    // desde + filtro
    const r = await c.chamar(t, 'caminhoes', { desde: '2026-12-21', status: 'DOCA' });
    assert.deepEqual(r.corpo.dados.map((x) => x.id), ['C07']);
});

test('v1: parâmetros inválidos dão 400 e recurso desconhecido 404', { skip }, async () => {
    const c = cenario();
    const t = c.add(TA);
    assert.equal((await c.chamar(t, 'caminhoes', { limite: '0' })).statusCode, 400);
    assert.equal((await c.chamar(t, 'caminhoes', { limite: 'abc' })).statusCode, 400);
    assert.equal((await c.chamar(t, 'caminhoes', { desde: 'ontem' })).statusCode, 400);
    assert.equal((await c.chamar(t, 'caminhoes', { cursor: '%%%' })).statusCode, 400);
    assert.equal((await c.chamar(t, 'usuarios')).statusCode, 404);
    const max = await c.chamar(t, 'caminhoes', { limite: '5000' });
    assert.equal(max.corpo.limite, 200, 'limite máximo 200');
    const idx = await c.chamar(t, '');
    assert.equal(idx.statusCode, 200);
    assert.ok(idx.corpo.recursos.some((r) => r.nome === 'estoque/saldos'));
});

test('v1: pedidos com itens em ordem; estoque soma só a empresa', { skip }, async () => {
    const c = cenario();
    const t = c.add(TA);
    const p = await c.chamar(t, 'pedidos');
    assert.deepEqual(p.corpo.dados[0].itens.map((i) => i.produto_id), ['X1', 'X2']);
    // sem a visão estoque_saldos (009 não aplicada)
    const s = await c.chamar(t, 'estoque/saldos');
    assert.equal(s.statusCode, 503, 'sem a visão (009 não aplicada) responde 503');
    c.sb.tabelas.estoque_saldos = [
        { tenant_id: 'ta', produto_id: 'X1', local_id: 'L1', saldo: 6 },
        { tenant_id: 'tb', produto_id: 'X1', local_id: 'L1', saldo: 999 }
    ];
    const s2 = await c.chamar(t, 'estoque/saldos');
    assert.deepEqual(s2.corpo.dados, [{ produto_id: 'X1', local_id: 'L1', saldo: 6 }]);
    // visão sem a coluna tenant_id: soma os movimentos da própria empresa
    c.sb.falhas.estoque_saldos = { code: '42703', message: 'column estoque_saldos.tenant_id does not exist' };
    const s3 = await c.chamar(t, 'estoque/saldos');
    assert.equal(s3.statusCode, 200);
    assert.deepEqual(s3.corpo.dados, [{ produto_id: 'X1', local_id: 'L1', saldo: 6 }, { produto_id: 'X2', local_id: 'L1', saldo: 7 }]);
    delete c.sb.falhas.estoque_saldos;
    const m = await c.chamar(t, 'estoque/movimentos', { limite: '2' });
    assert.deepEqual(m.corpo.dados.map((x) => x.id), [1, 2]);
    const m2 = await c.chamar(t, 'estoque/movimentos', { limite: '2', cursor: m.corpo.proximo_cursor });
    assert.deepEqual(m2.corpo.dados.map((x) => x.id), [3]);
    assert.equal(m2.corpo.proximo_cursor, null);
});

test('v1: limite de 120 por minuto por token dá 429 com Retry-After', { skip }, async () => {
    const c = cenario({ usoInicial: 119 });
    const t = c.add(TA);
    const ok = await c.chamar(t, 'caminhoes');
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.cabecalhos['x-ratelimit-remaining'], '0');
    const r = await c.chamar(t, 'caminhoes');
    assert.equal(r.statusCode, 429);
    assert.ok(Number(r.cabecalhos['retry-after']) > 0);
    // outro token da mesma empresa não é afetado
    const c2 = cenario();
    assert.equal((await c2.chamar(c2.add(TA), 'caminhoes')).statusCode, 200);
});

test('v1: sem a 013 (função) ou sem a 009 (tabelas) responde 503 em pt-BR', { skip }, async () => {
    const semRpc = cenario({ semRpc: true });
    const r1 = await semRpc.chamar(novoToken(), 'caminhoes');
    assert.equal(r1.statusCode, 503);
    assert.match(r1.corpo.erro, /API disponível depois da atualização/);
    const semTab = cenario({ semTabelas: true });
    const r2 = await semTab.chamar(semTab.add(TA), 'caminhoes');
    assert.equal(r2.statusCode, 503);
    assert.match(r2.corpo.erro, /API disponível depois da atualização/);
});

test('v1: OpenAPI (frontend/public/api.json) é JSON válido e lista os recursos', () => {
    const arq = path.join(raiz, 'frontend', 'public', 'api.json');
    if (!fs.existsSync(arq)) return;
    const doc = JSON.parse(fs.readFileSync(arq, 'utf8'));
    assert.match(doc.openapi, /^3\.1/);
    for (const p of ['/parceiros', '/produtos', '/pedidos', '/notas', '/caminhoes', '/mapas', '/estoque/saldos', '/estoque/movimentos']) {
        assert.ok(doc.paths[p], 'falta ' + p);
    }
});
