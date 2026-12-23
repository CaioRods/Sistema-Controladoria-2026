// Salvamento seguro (frontend/js/erp-futuro.js):
//   - merge3: mescla registro a registro entre a base, o servidor e este computador
//   - gravação com versão pela função app_data_save (rpc) e queda para o upsert
//     antigo quando o banco ainda não tem a função
//   - modo demonstração nunca grava/consulta o servidor de verdade
// Adaptado dos testes manuais savetest.js / rpctest.js da rodada 2.
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { lerFonte, memoriaLocal, sleep } = require('./helpers/navegador');

const SRC = lerFonte('erp-futuro.js');

// Supabase falso, com latência, versão por linha (updated_at) e função rpc opcional
function ambiente({ withUpdatedAt = true, demo = false, failUpserts = false, rpc = true } = {}) {
    const server = {}; let clock = 1000; const log = [];
    const ts = () => new Date(Date.UTC(2026, 11, 23, 12, 0, 0) + (clock++) * 1000).toISOString();
    const lat = () => sleep(5 + Math.random() * 10);
    function builder() {
        const q = {};
        q.select = (cols) => { q._cols = cols; q._mode = q._mode || 'select'; return q; };
        q.in = (c, v) => { q._in = v; return q; };
        q.eq = (c, v) => { q._eq = v; return q; };
        q.maybeSingle = () => { q._single = true; return q; };
        q.order = () => q; q.limit = () => q;
        q.upsert = (row) => { q._mode = 'upsert'; q._row = row; return q; };
        q.then = (ok, ko) => (async () => {
            await lat();
            if (q._mode === 'upsert') {
                log.push('upsert:' + q._row.key);
                if (failUpserts) return { error: { message: 'Failed to fetch' } };
                if (q._cols && !withUpdatedAt) return { error: { message: 'column app_data.updated_at does not exist' } };
                server[q._row.key] = { value: JSON.parse(JSON.stringify(q._row.value)), updated_at: ts() };
                return { data: q._cols ? [{ key: q._row.key, updated_at: server[q._row.key].updated_at }] : null, error: null };
            }
            log.push('select:' + q._cols);
            let rows = Object.keys(server).map((k) => ({ key: k, value: server[k].value, updated_at: server[k].updated_at }));
            if (!withUpdatedAt) rows = rows.map((r) => ({ key: r.key, value: r.value }));
            if (q._in) rows = rows.filter((r) => q._in.includes(r.key));
            if (q._eq) rows = rows.filter((r) => r.key === q._eq);
            if (q._cols === 'key,updated_at') rows = rows.map((r) => ({ key: r.key, updated_at: r.updated_at }));
            rows = JSON.parse(JSON.stringify(rows));
            return { data: q._single ? (rows[0] || null) : rows, error: null };
        })().then(ok, ko);
        return q;
    }
    const client = {
        from: builder,
        channel: () => ({ on() { return this; }, subscribe() { return this; } }),
        rpc: (fn, a) => (async () => {
            await lat();
            log.push('rpc:' + fn + ':' + (a && a.p_key));
            if (!rpc || fn !== 'app_data_save') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.' + fn } };
            const cur = server[a.p_key];
            if (cur && a.p_expected && cur.updated_at !== a.p_expected) return { data: [{ ok: false, updated_at: cur.updated_at }], error: null };
            server[a.p_key] = { value: JSON.parse(JSON.stringify(a.p_value)), updated_at: ts() };
            return { data: [{ ok: true, updated_at: server[a.p_key].updated_at }], error: null };
        })()
    };
    const ls = memoriaLocal();
    function Storage() {}
    Storage.prototype.setItem = function (k, v) { ls.setItem(k, v); };
    const toasts = [];
    const win = {
        AW: { toast: (m) => toasts.push(m) }, supabaseClient: client, localStorage: ls,
        addEventListener() {}, removeEventListener() {},
        location: { protocol: 'http:', pathname: '/', host: 'x', hostname: 'x', origin: 'http://x', href: 'http://x/' },
        navigator: { onLine: true }, AWDemo: { active: demo }, lastSyncedData: {}, isDataLoadedFromServer: false,
        confirm: () => true, alert() {}
    };
    win.window = win;
    const doc = { readyState: 'complete', getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: null, hidden: false, createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, addEventListener() {} }) };
    const ctx = Object.assign(win, {
        // timers sem segurar o processo (o erp-futuro agenda conferências de 15-20 s)
        document: doc, Storage, setTimeout: (fn, ms, ...a) => { const t = setTimeout(fn, ms, ...a); if (t && t.unref) t.unref(); return t; }, clearTimeout, setInterval: () => 0, clearInterval() {},
        console: { log() {}, info() {}, warn() {}, error() {} },
        JSON, Date, Math, Object, Array, String, Number, Boolean, RegExp, Map, Set, Promise, Error, isNaN, parseInt, parseFloat,
        Blob: function () {}, URL, MutationObserver: function () { this.observe = () => {}; },
        fetch: async () => ({ ok: false, json: async () => ({}) })
    });
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx, { filename: 'erp-futuro.js' });
    // saveToServer original do data-sync.js (o erp-futuro o envolve)
    vm.runInContext(`window.saveToServer = function(key, data) {
        if (data === undefined || data === null) return;
        if (!window.isDataLoadedFromServer) return;
        const serialized = JSON.stringify(data);
        if (window.lastSyncedData[key] === serialized) return;
        window.lastSyncedData[key] = serialized;
        window.supabaseClient.from('app_data').upsert({ key: key, value: data }).then(({ error }) => { if (error) delete window.lastSyncedData[key]; }).catch(() => { delete window.lastSyncedData[key]; });
    };`, ctx);
    win.AW.futuro.rehook();
    async function load() {
        const { data } = await client.from('app_data').select('*');
        data.forEach((r) => { win.lastSyncedData[r.key] = JSON.stringify(r.value); win[({ aw_suppliers: 'suppliersData' })[r.key] || r.key] = r.value; });
        win.isDataLoadedFromServer = true;
    }
    return { server, log, win, load, toasts, other: (k, v) => { server[k] = { value: v, updated_at: ts() }; } };
}
const ids = (a) => (a || []).map((x) => x.id + ':' + x.v).join(',');
const copia = (x) => JSON.parse(JSON.stringify(x));

// ------------------------------------------------------------------ merge3
const { merge3 } = ambiente().win.AW.futuro;

test('merge3: o outro alterou um registro e eu outro -> ficam as duas alterações', () => {
    const base = [{ id: 1, v: 'a' }, { id: 2, v: 'b' }];
    const r = merge3(base, [{ id: 1, v: 'a' }, { id: 2, v: 'B-dele' }], [{ id: 1, v: 'A-meu' }, { id: 2, v: 'b' }]);
    assert.equal(ids(r.result), '1:A-meu,2:B-dele');
    assert.equal(r.conflicts, 0);
    assert.equal(r.field, 'id');
});

test('merge3: inclusões dos dois lados são mantidas', () => {
    const base = [{ id: 1, v: 'a' }];
    const r = merge3(base, [{ id: 1, v: 'a' }, { id: 9, v: 'dele' }], [{ id: 1, v: 'a' }, { id: 5, v: 'meu' }]);
    assert.deepEqual(Array.from(r.result.map((x) => x.id)).sort(), [1, 5, 9]);
});

test('merge3: eu excluí e o outro não mexeu -> some', () => {
    const base = [{ id: 1, v: 'a' }, { id: 2, v: 'b' }];
    const r = merge3(base, copia(base), [{ id: 1, v: 'a' }]);
    assert.equal(ids(r.result), '1:a');
});

test('merge3: eu excluí mas o outro alterou -> a alteração dele não se perde', () => {
    const base = [{ id: 1, v: 'a' }, { id: 2, v: 'b' }];
    const r = merge3(base, [{ id: 1, v: 'a' }, { id: 2, v: 'B-dele' }], [{ id: 1, v: 'a' }]);
    assert.equal(ids(r.result), '1:a,2:B-dele');
    assert.equal(r.conflicts, 1);
});

test('merge3: os dois alteraram o mesmo registro -> fica o meu (ou o dele com preferTheirs)', () => {
    const base = [{ id: 1, v: 'a' }];
    const theirs = [{ id: 1, v: 'dele' }], mine = [{ id: 1, v: 'meu' }];
    const r = merge3(base, theirs, mine);
    assert.equal(ids(r.result), '1:meu');
    assert.equal(r.conflicts, 1);
    assert.deepEqual(Array.from(r.conflictIds), ['1']);
    assert.equal(ids(merge3(base, theirs, mine, true).result), '1:dele');
});

test('merge3: sem base conhecida, o meu vence nos registros em comum', () => {
    const r = merge3(null, [{ id: 1, v: 'dele' }, { id: 2, v: 'só dele' }], [{ id: 1, v: 'meu' }]);
    assert.equal(ids(r.result), '1:meu,2:só dele');
});

test('merge3: usa outro campo de identificação (chave, username)', () => {
    const r = merge3([{ chave: 'X', v: 1 }], [{ chave: 'X', v: 1 }, { chave: 'Y', v: 2 }], [{ chave: 'X', v: 3 }]);
    assert.equal(r.field, 'chave');
    assert.equal(r.result.length, 2);
});

test('merge3: sem campo de identificação ou sem lista -> null (não mescla às cegas)', () => {
    assert.equal(merge3([{ a: 1 }], [{ a: 1 }], [{ a: 2 }]), null);
    assert.equal(merge3(null, { a: 1 }, [{ id: 1 }]), null);
});

// ------------------------------------------------------------------ gravação
test('gravação com versão: 1 chamada rpc (no máximo uma consulta leve da versão)', async () => {
    const E = ambiente();
    E.server.aw_suppliers = { value: [{ id: 1, v: 'a' }, { id: 2, v: 'b' }], updated_at: '2026-12-23T10:00:00.000Z' };
    await E.load(); E.log.length = 0;
    const m = copia(E.win.suppliersData); m[0].v = 'A';
    E.win.saveToServer('aw_suppliers', m);
    await sleep(400);
    assert.equal(E.log.filter((l) => l.startsWith('rpc:')).length, 1, E.log.join(' '));
    assert.ok(E.log.every((l) => l.startsWith('rpc:') || l === 'select:key,updated_at'), 'consulta pesada no salvamento: ' + E.log.join(' '));
    assert.equal(ids(E.server.aw_suppliers.value), '1:A,2:b');
});

test('gravações seguidas não geram falso conflito', async () => {
    const E = ambiente();
    E.server.aw_suppliers = { value: [{ id: 1, v: 'a' }], updated_at: '2026-12-23T10:00:00.000Z' };
    await E.load();
    let m = copia(E.win.suppliersData); m[0].v = 'A';
    E.win.saveToServer('aw_suppliers', m); await sleep(400);
    E.log.length = 0;
    m = copia(m).concat([{ id: 2, v: 'b' }]);
    E.win.saveToServer('aw_suppliers', m); await sleep(400);
    assert.deepEqual(E.log, ['rpc:app_data_save:aw_suppliers']);
    assert.equal(ids(E.server.aw_suppliers.value), '1:A,2:b');
});

test('outro computador gravou no meio: a função recusa, mescla e regrava sem perder nada', async () => {
    const E = ambiente();
    E.server.aw_suppliers = { value: [{ id: 1, v: 'a' }, { id: 2, v: 'b' }], updated_at: '2026-12-23T10:00:00.000Z' };
    await E.load();
    E.other('aw_suppliers', [{ id: 1, v: 'a' }, { id: 2, v: 'B-dele' }, { id: 3, v: 'novo-dele' }]);
    const m = copia(E.win.suppliersData); m[0].v = 'meu';
    E.win.saveToServer('aw_suppliers', m);
    await sleep(900);
    assert.equal(ids(E.server.aw_suppliers.value), '1:meu,2:B-dele,3:novo-dele', E.log.join(' '));
});

test('banco sem a função app_data_save: cai no upsert antigo e não tenta a função de novo', async () => {
    const E = ambiente({ rpc: false });
    E.server.aw_suppliers = { value: [{ id: 1, v: 'a' }], updated_at: '2026-12-23T10:00:00.000Z' };
    await E.load(); E.log.length = 0;
    E.win.saveToServer('aw_suppliers', [{ id: 1, v: 'x' }]); await sleep(600);
    assert.equal(E.server.aw_suppliers.value[0].v, 'x');
    assert.ok(E.log.some((l) => l.startsWith('upsert')), E.log.join(' '));
    E.log.length = 0;
    E.win.saveToServer('aw_suppliers', [{ id: 1, v: 'y' }]); await sleep(600);
    assert.ok(!E.log.some((l) => l.startsWith('rpc')), E.log.join(' '));
    assert.equal(E.server.aw_suppliers.value[0].v, 'y');
});

test('modo demonstração não consulta nem grava pela função no servidor', async () => {
    const E = ambiente({ demo: true });
    E.server.aw_suppliers = { value: [{ id: 1, v: 'a' }], updated_at: '2026-12-23T10:00:00.000Z' };
    await E.load(); E.log.length = 0;
    E.win.saveToServer('aw_suppliers', [{ id: 1, v: 'demo' }]); await sleep(300);
    assert.ok(!E.log.some((l) => l.startsWith('rpc') || l.startsWith('select')), E.log.join(' '));
});

test('falha de rede: a gravação vai para a fila de reenvio', async () => {
    const E = ambiente({ failUpserts: true, rpc: false });
    E.win.isDataLoadedFromServer = true;
    E.win.saveToServer('aw_suppliers', [{ id: 1, v: 'x' }]);
    await sleep(500);
    const st = E.win.AW.futuro.status();
    assert.ok(Object.keys(st.fila).includes('aw_suppliers'), JSON.stringify(Object.keys(st.fila)));
});
