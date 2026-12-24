// AW.dados (frontend/js/services/aw-dados.js) com um Supabase falso:
//   - sem a 009 (função aw_dados_versao não existe): modo legado, igual a hoje
//   - com a 009: modo espelho, lê as tabelas e grava UM registro por RPC
//   - página sem data-sync (campo.html): lê e grava a lista com app_data_save
//   - demonstração: sempre legado, nenhuma RPC nova sai
//   - AW.store delega para o AW.dados em espelho
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { navegador, sleep } = require('./helpers/navegador');

function supabaseFalso({ com009 = false, tabelas = {}, appData = {} } = {}) {
    const log = [];
    const servidor = JSON.parse(JSON.stringify(appData));   // key -> { value, updated_at }
    let relogio = 1;
    const agora = () => new Date(Date.UTC(2026, 11, 24, 12, 0, relogio++)).toISOString();
    function builder(tabela) {
        const q = { tabela, filtros: [] };
        const enc = (nome) => (...a) => { q.filtros.push([nome, ...a]); return q; };
        ['eq', 'is', 'in', 'gte', 'lte', 'or', 'order', 'range', 'limit'].forEach(n => { q[n] = enc(n); });
        q.select = (cols, opts) => { q.cols = cols; q.opts = opts; return q; };
        q.maybeSingle = () => { q.single = true; return q; };
        q.upsert = (row) => { q.upsertRow = row; return q; };
        q.then = (ok, ko) => Promise.resolve().then(() => {
            log.push({ from: tabela, filtros: q.filtros, upsert: q.upsertRow });
            if (tabela === 'app_data') {
                if (q.upsertRow) { servidor[q.upsertRow.key] = { value: q.upsertRow.value, updated_at: agora() }; return { data: null, error: null }; }
                const k = (q.filtros.find(f => f[0] === 'eq') || [])[2];
                const r = servidor[k];
                return { data: r ? { key: k, value: r.value, updated_at: r.updated_at } : null, error: null };
            }
            if (!com009) return { data: null, error: { code: '42P01', message: 'relation does not exist' } };
            const linhas = tabelas[tabela] || [];
            if (q.single) {
                const id = (q.filtros.find(f => f[0] === 'eq' && f[1] === 'id') || [])[2];
                return { data: linhas.find(l => l.id === id) || null, error: null };
            }
            return { data: linhas, error: null, count: linhas.length };
        }).then(ok, ko);
        return q;
    }
    const cliente = {
        from: (t) => builder(t),
        rpc: (nome, params) => Promise.resolve().then(() => {
            log.push({ rpc: nome, params });
            if (nome === 'aw_dados_versao') return com009 ? { data: { versao: 9, modo: 'espelho' }, error: null } : { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
            if (nome === 'app_data_item_salvar') {
                if (!com009) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
                const l = (servidor[params.p_key] = servidor[params.p_key] || { value: [], updated_at: null });
                const anterior = l.updated_at;
                const i = l.value.findIndex(x => x.id === params.p_item.id);
                const vAtual = i < 0 ? 0 : (l.value[i]._v || 1);
                if (params.p_versao_esperada != null && params.p_versao_esperada !== vAtual) {
                    return { data: null, error: { code: 'P0409', message: 'conflito_versao', details: JSON.stringify({ versao: vAtual, item: l.value[i] }) } };
                }
                const item = Object.assign({}, params.p_item, { _v: vAtual + 1 });
                if (i < 0) l.value.push(item); else l.value[i] = item;
                l.updated_at = agora();
                return { data: { item, versao: vAtual + 1, updated_at: l.updated_at, anterior }, error: null };
            }
            if (nome === 'app_data_item_excluir') {
                const l = servidor[params.p_key] || { value: [] };
                const anterior = l.updated_at;
                l.value = l.value.filter(x => x.id !== params.p_id); l.updated_at = agora();
                return { data: { updated_at: l.updated_at, anterior }, error: null };
            }
            if (nome === 'app_data_save') {
                const l = servidor[params.p_key] = servidor[params.p_key] || { value: [], updated_at: null };
                if (params.p_expected && l.updated_at && params.p_expected !== l.updated_at) return { data: [{ ok: false, updated_at: l.updated_at }], error: null };
                l.value = params.p_value; l.updated_at = agora();
                return { data: [{ ok: true, updated_at: l.updated_at }], error: null };
            }
            return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
        })
    };
    return { cliente, log, servidor };
}

function abrir({ com009 = false, tabelas, appData, extras = {}, arquivos = ['services/aw-dados.js'] } = {}) {
    const sb = supabaseFalso({ com009, tabelas, appData });
    const salvos = [];
    const win = navegador(arquivos, Object.assign({
        supabaseClient: sb.cliente, URLSearchParams,
        isDataLoadedFromServer: true,
        lastSyncedData: {},
        saveToServer: (k, v) => salvos.push({ k, v: JSON.parse(JSON.stringify(v)) })
    }, extras));
    return { win, sb, salvos };
}

test('sem a 009: modo legado, lê da memória e grava a lista como hoje', async () => {
    const { win, sb, salvos } = abrir({ extras: { patioData: [{ id: 'C1', placa: 'AAA1A11', status: 'FILA', chegada: '2026-12-20T08:00' }, { id: 'C2', placa: 'BBB2B22', status: 'SAIU', chegada: '2026-12-21T08:00' }] } });
    await win.AW.dados.pronto;
    assert.equal(win.AW.dados.modo, 'legado');
    assert.equal(win.AW.dados.disponivel('estoque'), false);
    const r = await win.AW.dados.listar('caminhoes', { status: 'SAIU' });
    assert.equal(r.fonte, 'memoria'); assert.equal(r.total, 1); assert.equal(r.linhas[0].id, 'C2');
    const p = await win.AW.dados.listar('caminhoes', { desde: '2026-12-21', ate: '2026-12-21' });
    assert.equal(p.total, 1);
    assert.equal((await win.AW.dados.listar('caminhoes', { busca: 'aaa1' })).total, 1);
    assert.equal(await win.AW.dados.contar('caminhoes'), 2);
    const s = await win.AW.dados.salvar('caminhoes', { id: 'C1', placa: 'AAA1A11', status: 'LIBERADO' });
    assert.equal(s.ok, true);
    assert.equal(win.patioData.find(x => x.id === 'C1').status, 'LIBERADO');
    assert.equal(salvos.length, 1); assert.equal(salvos[0].k, 'aw_caminhoes_v2');
    await win.AW.dados.excluir('caminhoes', 'C2');
    assert.equal(win.patioData.length, 1);
    assert.equal((await win.AW.dados.saldoEstoque()).length, 0);
    assert.ok(!sb.log.some(l => l.rpc === 'app_data_item_salvar' || l.rpc === 'app_data_item_excluir'), 'nenhuma RPC nova');
});

test('com a 009: modo espelho, lê a tabela e grava um registro com versão', async () => {
    const tabelas = { chamados: [{ id: 'CH1', versao: 3, dados: { id: 'CH1', numero: 1, status: 'ABERTO' }, atualizado_em: '2026-12-24' }] };
    const registros = [];
    const { win, sb, salvos } = abrir({ com009: true, tabelas, extras: { chamadosData: [{ id: 'CH1', numero: 1, status: 'ABERTO' }] } });
    const futuro = [];
    win.AW.futuro = { registrarVersao: (k, i) => futuro.push({ k, i }) };
    await win.AW.dados.pronto;
    assert.equal(win.AW.dados.modo, 'espelho');
    assert.equal(win.AW.dados.disponivel('estoque'), true);
    const r = await win.AW.dados.listar('chamados', { status: 'ABERTO', busca: 'x,y(z)', pagina: 2, tamanho: 10 });
    assert.equal(r.fonte, 'tabela'); assert.equal(r.linhas[0]._v, 3); assert.equal(r.linhas[0].status, 'ABERTO');
    const q = sb.log.find(l => l.from === 'chamados');
    assert.ok(q.filtros.some(f => f[0] === 'is' && f[1] === 'excluido_em'));
    assert.ok(q.filtros.some(f => f[0] === 'eq' && f[1] === 'status'));
    assert.ok(q.filtros.some(f => f[0] === 'range' && f[1] === 10 && f[2] === 19));
    assert.ok(!/[(),]/.test(q.filtros.find(f => f[0] === 'or')[1].split(',')[0].replace(/^numero\.ilike\./, '')), 'busca sem caracteres que quebram o filtro');
    win.AW.dados.assinar('chamados', (e) => registros.push(e));
    const s = await win.AW.dados.salvar('chamados', { id: 'CH1', numero: 1, status: 'CONCLUIDO' });
    assert.equal(s.versao, 1, "versão vem do servidor");
    assert.equal(win.chamadosData[0].status, 'CONCLUIDO'); assert.equal(win.chamadosData[0]._v, s.versao);
    assert.equal(salvos.length, 0, 'não manda a lista inteira');
    assert.equal(futuro.length, 1); assert.equal(futuro[0].k, 'aw_chamados');
    assert.equal(registros[0].tipo, 'salvo');
    assert.equal(win.lastSyncedData.aw_chamados, JSON.stringify(win.chamadosData));
    // versão velha: conflito
    await assert.rejects(win.AW.dados.salvar('chamados', { id: 'CH1', status: 'X' }, { versaoEsperada: 99 }), (e) => e.codigo === 'conflito' && e.versaoAtual === s.versao);
    const ob = await win.AW.dados.obter('chamados', 'CH1');
    assert.equal(ob._v, 3);
    await win.AW.dados.excluir('chamados', 'CH1');
    assert.equal(win.chamadosData.length, 0);
});

test('página sem data-sync (campo): lê o app_data e grava com app_data_save, juntando em conflito', async () => {
    const { win, sb } = abrir({
        appData: { aw_chamados: { value: [{ id: 'A', status: 'ABERTO' }], updated_at: 't0' } },
        extras: { isDataLoadedFromServer: undefined, saveToServer: undefined }
    });
    await win.AW.dados.pronto;
    const r = await win.AW.dados.listar('chamados');
    assert.equal(r.fonte, 'app_data'); assert.equal(r.total, 1);
    // outra pessoa grava no meio
    sb.servidor.aw_chamados = { value: [{ id: 'A', status: 'ABERTO' }, { id: 'B', status: 'ABERTO' }], updated_at: 't1' };
    await win.AW.dados.salvar('chamados', { id: 'C', status: 'ABERTO' });
    assert.deepEqual(sb.servidor.aw_chamados.value.map(x => x.id), ['A', 'B', 'C'], 'juntou com a gravação do outro');
    assert.equal(sb.log.filter(l => l.rpc === 'app_data_save').length, 1, 'relê a lista antes de gravar');
});

test('demonstração: sempre legado, nenhuma RPC', async () => {
    const { win, sb } = abrir({ com009: true, extras: { AWDemo: { active: true }, patioData: [] } });
    await win.AW.dados.pronto;
    assert.equal(win.AW.dados.modo, 'legado');
    await win.AW.dados.salvar('caminhoes', { placa: 'DEM0A00' });
    assert.equal(sb.log.filter(l => l.rpc).length, 0);
    assert.ok(win.patioData[0].id, 'gera o id');
});

test('somente leitura: não grava e avisa', async () => {
    let avisou = 0;
    const { win } = abrir({ extras: { AWTenant: { podeGravar: () => false, avisarSomenteLeitura: () => avisou++ }, patioData: [] } });
    await assert.rejects(win.AW.dados.salvar('caminhoes', { id: 'X' }), (e) => e.codigo === 'somente_leitura');
    assert.equal(avisou, 1);
});

test('AW.store delega para o AW.dados em espelho e continua igual sem a 009', async () => {
    for (const com009 of [false, true]) {
        const { win, sb, salvos } = abrir({ com009, arquivos: ['services/aw-dados.js', 'services/aw-services.js'], extras: { pedidosData: [{ id: 'P1', numero: '1', status: 'ABERTO', itens: [] }] } });
        await win.AW.dados.pronto;
        win.AW.store.upsert('pedidos', { id: 'P1', status: 'ATENDIDO' });
        await sleep(20);
        const rpc = sb.log.filter(l => l.rpc === 'app_data_item_salvar');
        if (com009) {
            assert.equal(rpc.length, 1, 'um registro');
            assert.equal(rpc[0].params.p_item.numero, '1', 'manda o registro completo (mesclado)');
            assert.equal(salvos.length, 0);
        } else {
            assert.equal(rpc.length, 0);
            assert.equal(salvos.length, 1); assert.equal(salvos[0].k, 'aw_pedidos');
        }
        assert.equal(win.pedidosData[0].status, 'ATENDIDO');
    }
});
