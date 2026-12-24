// AW.acao (frontend/js/erp-acoes.js) com Supabase falso: com a 011 (RPC no
// banco), sem a 011 (caminho local de hoje), demonstração, erros e numeração.
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FONTE = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'js', 'erp-acoes.js'), 'utf8');

function memoria() {
    const s = {};
    return { getItem: (k) => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: (k) => { delete s[k]; }, _s: s };
}
// rpcs: { nome: (args) => ({ data, error }) }; ausente = função não existe (PGRST202)
function supabaseFalso(rpcs) {
    const chamadas = [];
    return {
        chamadas,
        rpc: async (nome, args) => {
            chamadas.push({ nome, args });
            if (!rpcs || !rpcs[nome]) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.' + nome } };
            return rpcs[nome](args || {});
        }
    };
}
function carregar(extras) {
    const win = Object.assign({
        localStorage: memoria(), location: { hostname: 'controladoria.exemplo.com', port: '' },
        crypto: { randomUUID: () => 'op-' + Math.random().toString(36).slice(2) },
        setTimeout, clearTimeout, console, Promise, Date, Math, JSON, Number, String, Object, Array, Error
    }, extras || {});
    win.window = win;
    win.globalThis = win;
    vm.runInNewContext(FONTE, win, { filename: 'erp-acoes.js' });
    return win;
}

test('sem a 011: executar usa o caminho local registrado pela tela, sem aviso de erro', async () => {
    const sb = supabaseFalso({});
    const w = carregar({ supabaseClient: sb });
    let recebido = null;
    w.AW.acao.registrarLocal('compra.aprovar', async (p) => { recebido = p; return { item: { id: p.id, status: 'APROVADA' } }; });
    await w.AW.acao.pronto;
    assert.equal(w.AW.acao.modo, 'local');
    assert.equal(w.AW.acao.disponivel('compra.aprovar'), false);
    const r = await w.AW.acao.executar('compra.aprovar', { id: 'CP1', decisao: 'aprovar' });
    assert.equal(r.ok, true);
    assert.equal(r.modo, 'local');
    assert.equal(recebido.id, 'CP1');
    assert.ok(!sb.chamadas.some(c => c.nome === 'compra_aprovar'), 'não chamou a RPC');
    // ação sem caminho local
    const r2 = await w.AW.acao.executar('inventario.abrir', { localId: 'L1' });
    assert.equal(r2.ok, false);
    assert.equal(r2.codigo, 'indisponivel');
    // erro do caminho local vira mensagem
    w.AW.acao.registrarLocal('mapa.reabrir', async () => { throw new Error('Mapa não encontrado.'); });
    const r3 = await w.AW.acao.executar('mapa.reabrir', { id: 'X', motivo: 'teste' });
    assert.equal(r3.ok, false);
    assert.equal(r3.erro, 'Mapa não encontrado.');
});

test('com a 011: chama a RPC com os parâmetros certos e atualiza a lista na memória', async () => {
    const sb = supabaseFalso({
        aw_regras_versao: () => ({ data: 11, error: null }),
        compra_aprovar: (a) => ({ data: { ok: true, chave: 'aw_compras', item: { id: a.p_id, status: 'APROVADA', _v: 3 }, updated_at: '2026-12-23T10:00:00Z' }, error: null }),
        requisicao_atender: (a) => ({ data: { ok: true, chave: 'aw_requisicoes', item: { id: a.p_id, status: 'PARCIAL' } }, error: null })
    });
    const w = carregar({ supabaseClient: sb, comprasData: [{ id: 'CP1', status: 'AGUARDANDO', numero: 1 }], requisicoesData: [] });
    let local = 0;
    w.AW.acao.registrarLocal('compra.aprovar', async () => { local++; return {}; });
    await w.AW.acao.pronto;
    assert.equal(w.AW.acao.modo, 'servidor');
    assert.equal(w.AW.acao.disponivel('compra.aprovar'), true);
    const r = await w.AW.acao.executar('compra.aprovar', { id: 'CP1', decisao: 'reprovar', obs: 'caro' }, { op: 'op-fixa' });
    assert.equal(r.ok, true);
    assert.equal(r.modo, 'servidor');
    assert.equal(local, 0);
    const c = sb.chamadas.find(x => x.nome === 'compra_aprovar');
    assert.deepEqual(JSON.parse(JSON.stringify(c.args)), { p_id: 'CP1', p_decisao: 'reprovar', p_obs: 'caro', p_op: 'op-fixa' });
    assert.equal(w.comprasData[0].status, 'APROVADA', 'item trocado na lista');
    assert.equal(w.comprasData[0].numero, 1, 'o resto do item fica');
    assert.ok(w.localStorage.getItem('aw_compras'));
    // requisição: forma { itens, retiradoPor, obs } e op gerada
    await w.AW.acao.executar('requisicao.atender', { id: 'RQ1', itens: [{ idx: 0, quantidade: 2, localId: 'L1' }], retiradoPor: 'JOAO', obs: '' });
    const q = sb.chamadas.find(x => x.nome === 'requisicao_atender');
    assert.equal(q.args.p_itens.retiradoPor, 'JOAO');
    assert.equal(q.args.p_itens.itens[0].localId, 'L1');
    assert.ok(q.args.p_op, 'op gerada no aparelho');
    assert.equal(w.requisicoesData.length, 1, 'item novo entra na lista');
});

test('com a 011: erros do banco viram código e mensagem em pt-BR', async () => {
    const sb = supabaseFalso({
        aw_regras_versao: () => ({ data: 11, error: null }),
        compra_aprovar: () => ({ data: null, error: { code: '42501', hint: 'permissao', message: 'Você não está na alçada deste nível (Financeiro).' } }),
        mapa_reabrir: () => ({ data: null, error: { code: 'P0423', message: 'Empresa em modo somente leitura: as alterações não foram gravadas.' } }),
        inventario_aprovar: () => ({ data: null, error: { code: 'P0409', message: 'Este inventário já foi encerrado (situação: aprovado).' } })
    });
    const w = carregar({ supabaseClient: sb });
    await w.AW.acao.pronto;
    let r = await w.AW.acao.executar('compra.aprovar', { id: 'CP1', decisao: 'aprovar' });
    assert.equal(r.ok, false);
    assert.equal(r.codigo, 'sem_permissao');
    assert.match(r.erro, /alçada/);
    r = await w.AW.acao.executar('mapa.reabrir', { id: 'M1', motivo: 'x' });
    assert.equal(r.codigo, 'somente_leitura');
    r = await w.AW.acao.executar('inventario.aprovar', { id: 'I1' });
    assert.equal(r.codigo, 'conflito');
});

test('com a 011: função que sumiu (migração desfeita) volta ao caminho local', async () => {
    const sb = supabaseFalso({ aw_regras_versao: () => ({ data: 11, error: null }) });
    const w = carregar({ supabaseClient: sb });
    w.AW.acao.registrarLocal('compra.aprovar', async () => ({ item: { id: 'CP1' } }));
    await w.AW.acao.pronto;
    const r = await w.AW.acao.executar('compra.aprovar', { id: 'CP1' });
    assert.equal(r.ok, true);
    assert.equal(r.modo, 'local');
    assert.equal(w.AW.acao.modo, 'local');
});

test('demonstração e prévia local nunca chamam o banco', async () => {
    const sb = supabaseFalso({ aw_regras_versao: () => ({ data: 11, error: null }) });
    const w = carregar({ supabaseClient: sb, AWDemo: { active: true } });
    await w.AW.acao.pronto;
    assert.equal(w.AW.acao.modo, 'local');
    assert.equal(sb.chamadas.length, 0);
    const sb2 = supabaseFalso({ aw_regras_versao: () => ({ data: 11, error: null }) });
    const w2 = carregar({ supabaseClient: sb2, location: { hostname: 'localhost', port: '5181' } });
    await w2.AW.acao.pronto;
    assert.equal(w2.AW.acao.modo, 'local');
    assert.equal(sb2.chamadas.length, 0);
});

test('numero: banco quando há 011; sem ela, maior número + 1', async () => {
    const lista = [{ id: 'a', numero: 4 }, { id: 'b', numero: '9' }, { id: 'c' }];
    const sem = carregar({ supabaseClient: supabaseFalso({}), chamadosData: lista });
    assert.equal(await sem.AW.acao.numero('chamados'), 10);
    let n = 40;
    const sb = supabaseFalso({ aw_regras_versao: () => ({ data: 11, error: null }), aw_proximo_numero: (a) => ({ data: a.p_colecao === 'chamados' ? ++n : 0, error: null }) });
    const com = carregar({ supabaseClient: sb, chamadosData: lista });
    assert.equal(await com.AW.acao.numero('chamados'), 41);
    assert.equal(await com.AW.acao.numero('chamados'), 42);
    // banco fora do ar: segue com o número local
    const caiu = carregar({ supabaseClient: { rpc: async (nome) => { if (nome === 'aw_regras_versao') return { data: 11, error: null }; throw new Error('Failed to fetch'); } }, chamadosData: lista });
    assert.equal(await caiu.AW.acao.numero('chamados'), 10);
});
