// Migração 011 (regras de negócio e auditoria) num Supabase simulado (PGlite):
// numeração, alçada de compra, atendimento de requisição, reabertura de mapa,
// estoque pelo mapa lançado, inventário, auditoria imutável e desfazer.
// Dados fictícios montados aqui (nunca backup/). Pula com aviso se faltar o
// PGlite ou a 009/011 no disco.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { temPGlite, novoBanco, MIGRACOES, ROLLBACK } from './helpers/pg-supabase.mjs';

const M009 = path.join(MIGRACOES, '009_modelo_relacional.sql');
const M011 = path.join(MIGRACOES, '011_regras_negocio.sql');
const R011 = path.join(ROLLBACK, '011_desfazer.sql');
const skip = !fs.existsSync(M009) ? '009_modelo_relacional.sql ainda não existe'
    : !fs.existsSync(M011) ? '011_regras_negocio.sql não existe'
        : (await temPGlite()) ? false : 'PGlite não instalado (rode npm install)';

const ALCADAS = [
    { nivel: 1, nome: 'Compras', ate: 5000, aprovadores: [] },
    { nivel: 2, nome: 'Financeiro', ate: 50000, aprovadores: ['FIN1'] },
    { nivel: 3, nome: 'Diretoria', ate: null, aprovadores: [] }
];
const compra = (id, numero, total, extra = {}) => Object.assign({
    id, numero, data: '2026-12-01T10:00:00.000Z', solicitante: 'comprador', setor: 'MANUTENÇÃO',
    itens: [{ desc: 'MOTOR', qtd: 1, un: 'UN', valorUnit: total }], cotacoes: [], total,
    niveis: total <= 5000 ? [{ nivel: 1, nome: 'Compras' }] : [{ nivel: 1, nome: 'Compras' }, { nivel: 2, nome: 'Financeiro' }],
    status: 'AGUARDANDO', historico: []
}, extra);

const APP = {
    aw_products: [{ id: 'P1', nome: 'PARAFUSO', codigo: '100' }, { id: 'P2', nome: 'ARRUELA', codigo: '200' }],
    aw_estoque_locais: [{ id: 'L1', nome: 'ALMOXARIFADO', padrao: true }, { id: 'L2', nome: 'OFICINA' }],
    aw_setores_cfg: [{ id: 'cfg', alcadas: ALCADAS }],
    aw_chamados: [{ id: 'CH1', numero: 7, status: 'ABERTO' }, { id: 'CH2', numero: '3', status: 'ABERTO' }],
    aw_compras: [
        compra('CP1', 1, 3200),
        compra('CP2', 2, 28500),
        compra('CP3', 3, 30000, { niveis: [{ nivel: 1, nome: 'Compras' }] }),      // níveis adulterados
        compra('CP4', 4, 900, { solicitante: 'conferente' }),
        compra('CP5', 5, 1200)
    ],
    aw_requisicoes: [{
        id: 'RQ1', numero: 1, data: '2026-12-01T10:00:00.000Z', solicitante: 'conferente', setor: 'PRODUÇÃO',
        status: 'ABERTA', itens: [{ desc: 'PARAFUSO', qtd: 4, un: 'UN' }, { desc: 'ARRUELA', qtd: 2, un: 'UN' }], historico: []
    }],
    mapas_cegos_v3: [{
        id: 'M1', launched: false, placa: 'AAA1A11', signatures: {},
        rows: [{ id: 'r1', desc: 'PARAFUSO', qty: '10', qty_nf: '10' }, { id: 'r2', desc: 'ARRUELA', qty: '5', qty_nf: '5' },
               { id: 'r3', desc: 'PARAFUSO', qty: '2', qty_nf: '2' }, { id: 'r4', desc: '', qty: '' }]
    }],
    aw_caminhoes_v2: [{ id: 'T1', placa: 'BBB2B22', status: 'PATIO' }]
};

let b;
const lista = async (key) => (await b.one(`select value from public.app_data a join public.tenants t on t.id = a.tenant_id
                                           where t.slug = 'wilson' and a.key = $1`, [key]) || {}).value;
const item = async (key, id) => ((await lista(key)) || []).find(x => x.id === id);
const movs = async (origem, id) => b.q(`select produto_id, local_id, quantidade::float8 as q, tipo, seq from public.estoque_movimentos
                                         where origem = $1 and origem_id = $2 order by produto_id, seq`, [origem, id]);
const saldo = async (prod, local) => Number((await b.one(`select coalesce(sum(quantidade), 0)::float8 s from public.estoque_movimentos
                                                         where produto_id = $1 and local_id is not distinct from $2`, [prod, local])).s);
const regravarMapa = async (fn) => {
    const l = await lista('mapas_cegos_v3');
    const novo = l.map(m => (m.id === 'M1' ? fn(JSON.parse(JSON.stringify(m))) : m));
    return b.falha(`update public.app_data set value = $1::jsonb where key = 'mapas_cegos_v3'`, [JSON.stringify(novo)]);
};

test.before(async () => {
    if (skip) return;
    b = await novoBanco({ ate: '008', appData: APP });
    await b.executar(M009);
    await b.executar(M011);
    // como a Wilson fará depois de rodar a 009: projeta o que já existe (sem eventos)
    await b.q(`select * from public.migrar_app_data_para_tabelas()`);
    await b.usuario('wilson', 'fin1', { role: 'user', sector: 'financeiro' });
    await b.usuario('wilson', 'fin2', { role: 'user', sector: 'financeiro' });
    await b.usuario('wilson', 'almox', { role: 'Encarregado', sector: 'almoxarifado' });
});
test.after(async () => { if (b) await b.fechar(); });

test('011: aplica de novo sem erro (idempotente) e informa a versão 11', { skip }, async () => {
    await b.executar(M011);
    await b.como('wilson', 'conferente');
    assert.equal((await b.one('select public.aw_regras_versao() v')).v, 11);
    assert.equal((await b.one(`select public.tenant_tem_modulo('requisicoes') v`)).v, true);
});

test('numeração: começa do maior número da lista e nunca repete entre sessões', { skip }, async () => {
    const vistos = [];
    for (let i = 0; i < 30; i++) {
        await b.como('wilson', i % 2 ? 'conferente' : 'encarregado');
        vistos.push(Number((await b.one(`select public.aw_proximo_numero('chamados') n`)).n));
    }
    assert.equal(vistos[0], 8, 'parte do maior número (7) da lista');
    assert.equal(new Set(vistos).size, vistos.length, 'nenhum número repetido');
    assert.deepEqual(vistos, vistos.slice().sort((x, y) => x - y));
    // a outra empresa tem o próprio contador
    await b.como('outra', 'admin2');
    assert.equal(Number((await b.one(`select public.aw_proximo_numero('chamados') n`)).n), 1);
    // sem login não numera
    await b.como('wilson', null);
    assert.ok(await b.falha(`select public.aw_proximo_numero('chamados')`));
});

test('compra: quem pede não aprova; fora da alçada recusada; nível 1 pelo comprador', { skip }, async () => {
    await b.como('wilson', 'comprador');
    let e = await b.falha(`select public.compra_aprovar('CP1', 'aprovar')`);
    assert.match(e, /própria/);
    await b.como('wilson', 'conferente');
    e = await b.falha(`select public.compra_aprovar('CP5', 'aprovar')`);
    assert.match(e, /alçada/);
    e = await b.falha(`select public.compra_aprovar('CP4', 'aprovar')`);
    assert.match(e, /própria/);
    await b.como('wilson', 'encarregado');
    const r = (await b.one(`select public.compra_aprovar('CP1', 'aprovar', null, 'op-cp1') r`)).r;
    assert.equal(r.ok, true);
    assert.equal(r.status, 'APROVADA');
    const c = await item('aw_compras', 'CP1');
    assert.equal(c.status, 'APROVADA');
    assert.equal(c.niveis[0].decisao, 'APROVADO');
    assert.equal(c.niveis[0].por, 'ENCARREGADO');
    assert.ok(c.aprovadaEm);
    assert.equal(c.historico.length, 1);
    assert.ok(c._v >= 2, 'versão do registro subiu');
    // reprovar exige motivo
    e = await b.falha(`select public.compra_aprovar('CP5', 'reprovar')`);
    assert.match(e, /motivo/);
    // não decide de novo o que já foi aprovado
    e = await b.falha(`select public.compra_aprovar('CP1', 'aprovar')`);
    assert.match(e, /não está aguardando/);
});

test('compra: lista de aprovadores do nível 2 vale (o setor sozinho não basta)', { skip }, async () => {
    await b.como('wilson', 'comprador');
    assert.match(await b.falha(`select public.compra_aprovar('CP2', 'aprovar')`), /própria/);
    await b.como('wilson', 'encarregado');
    let r = (await b.one(`select public.compra_aprovar('CP2', 'aprovar') r`)).r;
    assert.equal(r.status, 'AGUARDANDO');
    assert.equal(r.proximo_nivel, 'Financeiro');
    await b.como('wilson', 'fin2');
    assert.match(await b.falha(`select public.compra_aprovar('CP2', 'aprovar')`), /alçada/);
    await b.como('wilson', 'fin1');
    r = (await b.one(`select public.compra_aprovar('CP2', 'aprovar') r`)).r;
    assert.equal(r.status, 'APROVADA');
    await b.comoSuper();
    const ev = await b.q(`select tipo from public.aw_eventos where entidade_id = 'CP2' and tipo = 'compra.aprovada'`);
    assert.equal(ev.length, 1, 'evento compra.aprovada emitido');
});

test('compra: níveis adulterados (valor alto com só o nível 1) ganham o nível que falta', { skip }, async () => {
    await b.como('wilson', 'encarregado');
    const r = (await b.one(`select public.compra_aprovar('CP3', 'aprovar') r`)).r;
    assert.equal(r.status, 'AGUARDANDO');
    const c = await item('aw_compras', 'CP3');
    assert.deepEqual(c.niveis.map(n => n.nivel), [1, 2]);
});

test('mesma operação (p_op) duas vezes não grava de novo', { skip }, async () => {
    await b.como('wilson', 'encarregado');
    const antes = await item('aw_compras', 'CP1');
    const r = (await b.one(`select public.compra_aprovar('CP1', 'aprovar', null, 'op-cp1') r`)).r;
    assert.equal(r.repetido, true);
    assert.equal(r.status, 'APROVADA');
    const depois = await item('aw_compras', 'CP1');
    assert.deepEqual(depois, antes);
    await b.comoSuper();
    assert.equal(Number((await b.one(`select count(*) n from public.auditoria where op = 'op-cp1'`)).n), 1);
});

test('empresa sem o módulo e empresa em somente leitura são recusadas', { skip }, async () => {
    await b.comoSuper();
    await b.q(`update public.tenants set modulos = '["patio","mapas"]'::jsonb where slug = 'wilson'`);
    await b.como('wilson', 'encarregado');
    assert.match(await b.falha(`select public.compra_aprovar('CP5', 'aprovar')`), /plano/);
    assert.equal((await b.one(`select public.tenant_tem_modulo('requisicoes') v`)).v, false);
    await b.comoSuper();
    await b.q(`update public.tenants set modulos = '["*"]'::jsonb, status = 'somente_leitura' where slug = 'wilson'`);
    await b.como('wilson', 'encarregado');
    assert.match(await b.falha(`select public.compra_aprovar('CP5', 'aprovar')`), /somente leitura/);
    assert.match(await b.falha(`select public.aw_proximo_numero('chamados')`), /somente leitura/);
    await b.comoSuper();
    await b.q(`update public.tenants set status = 'ativo' where slug = 'wilson'`);
    // outra empresa não acha a compra da Wilson
    await b.como('outra', 'admin2');
    assert.match(await b.falha(`select public.compra_aprovar('CP5', 'aprovar')`), /não encontrada/);
});

test('mapa lançado gera entradas no estoque; relançar não duplica; correção entra só a diferença', { skip }, async () => {
    await b.como('wilson', 'encarregado');
    assert.equal(await regravarMapa(m => Object.assign(m, { launched: true, lancadoEm: '2026-12-02T10:00:00.000Z', lancadoPor: 'encarregado' })), null);
    let m = await movs('mapa', 'M1');
    assert.deepEqual(m.map(x => [x.produto_id, x.local_id, x.q, x.tipo]), [['P1', 'L1', 12, 'entrada'], ['P2', 'L1', 5, 'entrada']]);
    // gravar de novo a mesma lista (outro campo) não duplica
    assert.equal(await regravarMapa(m2 => Object.assign(m2, { saida: '2026-12-02T12:00:00.000Z' })), null);
    assert.equal((await movs('mapa', 'M1')).length, 2);

    // só quem libera edição reabre, com motivo
    await b.como('wilson', 'conferente');
    assert.match(await b.falha(`select public.mapa_reabrir('M1', 'contagem errada')`), /Acesso negado/);
    await b.como('wilson', 'admin');
    assert.match(await b.falha(`select public.mapa_reabrir('M1', '')`), /motivo/);
    const r = (await b.one(`select public.mapa_reabrir('M1', 'contagem errada do parafuso', 'op-reabrir') r`)).r;
    assert.equal(r.ok, true);
    let mapa = await item('mapas_cegos_v3', 'M1');
    assert.equal(mapa.launched, false);
    assert.equal(mapa.reaberturas.length, 1);
    assert.equal(mapa.rows.length, 4, 'o resto do mapa fica igual');

    // relança com a contagem corrigida: entra só a diferença
    await b.como('wilson', 'encarregado');
    assert.equal(await regravarMapa(x => { x.rows[0].qty = '8'; x.launched = true; return x; }), null);
    m = await movs('mapa', 'M1');
    assert.deepEqual(m.filter(x => x.produto_id === 'P1').map(x => x.q), [12, -2]);
    assert.equal(await saldo('P1', 'L1'), 10);
    assert.equal(await saldo('P2', 'L1'), 5);
    // relançar igual de novo: nada muda
    assert.equal(await regravarMapa(x => Object.assign(x, { saida: '2026-12-03T09:00:00.000Z', NUNOTA: 77 })), null);
    assert.equal((await movs('mapa', 'M1')).length, 3);
});

test('regra por lista continua valendo fora das funções (aw.rpc não vaza)', { skip }, async () => {
    await b.como('wilson', 'conferente');
    const e = await b.falha(`update public.app_data set value = '[]'::jsonb where key = 'aw_caminhoes_v2'`);
    assert.match(e || '', /excluir/);
    const e2 = await regravarMapa(m => Object.assign(m, { placa: 'ZZZ9Z99' }));
    assert.match(e2 || '', /lançado/);
});

test('requisição: atender em parte e depois o resto gera saídas sem duplicar', { skip }, async () => {
    await b.como('wilson', 'conferente');
    assert.match(await b.falha(`select public.requisicao_atender('RQ1', '[{"quantidade":1}]'::jsonb)`), /Acesso negado/);
    await b.como('wilson', 'almox');
    assert.match(await b.falha(`select public.requisicao_atender('RQ1', '[{"quantidade":0},{"quantidade":0}]'::jsonb)`), /Nenhum item/);
    let r = (await b.one(`select public.requisicao_atender('RQ1', $1::jsonb, 'op-rq1') r`,
        [JSON.stringify({ itens: [{ idx: 0, quantidade: 3, produtoId: 'P1', localId: 'L1' }, { idx: 1, quantidade: 0 }], retiradoPor: 'joao', obs: 'parcial' })])).r;
    assert.equal(r.status, 'PARCIAL');
    let rq = await item('aw_requisicoes', 'RQ1');
    assert.equal(rq.status, 'PARCIAL');
    assert.equal(rq.itens[0].entregue, 3);
    assert.equal(rq.retiradoPor, 'JOAO');
    assert.equal(await saldo('P1', 'L1'), 7);
    // repetir a mesma operação não tira de novo do estoque
    r = (await b.one(`select public.requisicao_atender('RQ1', '[]'::jsonb, 'op-rq1') r`)).r;
    assert.equal(r.repetido, true);
    assert.equal(await saldo('P1', 'L1'), 7);
    // entrega do resto (quantidade acumulada, como a tela manda)
    r = (await b.one(`select public.requisicao_atender('RQ1', $1::jsonb) r`,
        [JSON.stringify([{ quantidade: 4, produtoId: 'P1', localId: 'L1' }, { quantidade: 2, produtoId: 'P2', localId: 'L1' }])])).r;
    assert.equal(r.status, 'ATENDIDA');
    assert.equal(await saldo('P1', 'L1'), 6);
    assert.equal(await saldo('P2', 'L1'), 3);
    assert.deepEqual((await movs('requisicao', 'RQ1')).map(x => [x.produto_id, x.q, x.tipo]), [['P1', -3, 'saida'], ['P1', -1, 'saida'], ['P2', -2, 'saida']]);
    assert.match(await b.falha(`select public.requisicao_atender('RQ1', '[{"quantidade":1}]'::jsonb)`), /encerrada/);
});

test('inventário: abrir, contar 1 e 2, aprovar gera ajuste = contagem - saldo', { skip }, async () => {
    await b.como('wilson', 'conferente');
    assert.match(await b.falha(`select public.inventario_abrir('L1')`), /Acesso negado/);
    await b.como('wilson', 'almox');
    const ab = (await b.one(`select public.inventario_abrir('L1', null, 'op-inv') r`)).r;
    assert.ok(ab.id);
    assert.equal(ab.itens, 2);
    assert.match(await b.falha(`select public.inventario_abrir('L1')`), /já existe/i);
    await b.q(`select public.inventario_contar($1, 'P1', 9, 1)`, [ab.id]);
    await b.q(`select public.inventario_contar($1, 'P1', 8, 2)`, [ab.id]);
    await b.q(`select public.inventario_contar($1, 'P2', 3, 1)`, [ab.id]);
    // o encarregado (sem perfil escolhido) não aprova ajuste: só quem tem estoque.aprovar_ajuste
    assert.match(await b.falha(`select public.inventario_aprovar($1)`, [ab.id]), /Acesso negado/);
    await b.como('wilson', 'admin');
    const ap = (await b.one(`select public.inventario_aprovar($1) r`, [ab.id])).r;
    assert.deepEqual(ap.ajustes.map(a => [a.produto_id, Number(a.ajuste)]), [['P1', 2]]);
    assert.equal(await saldo('P1', 'L1'), 8);
    assert.equal(await saldo('P2', 'L1'), 3);
    assert.match(await b.falha(`select public.inventario_aprovar($1)`, [ab.id]), /encerrado/);
    await b.comoSuper();
    assert.equal((await b.one(`select status from public.inventarios where id = $1`, [ab.id])).status, 'aprovado');
});

test('auditoria: grava quem fez, não aceita alteração nem exclusão, só o admin da empresa lê', { skip }, async () => {
    await b.comoSuper();
    const n = Number((await b.one(`select count(*) n from public.auditoria`)).n);
    assert.ok(n >= 8, 'operações auditadas: ' + n);
    const a = await b.one(`select usuario, acao, entidade_id from public.auditoria where acao = 'mapa.reabrir'`);
    assert.equal(a.usuario, 'admin');
    assert.match(await b.falha(`update public.auditoria set motivo = 'x'`), /não pode ser alterada/);
    assert.match(await b.falha(`delete from public.auditoria`), /não pode ser alterada/);
    await b.como('wilson', 'admin');
    assert.match(await b.falha(`delete from public.auditoria`) || 'negado', /negado|não pode|permission/i);
    assert.equal(Number((await b.one(`select count(*) n from public.auditoria`)).n), n);
    await b.como('wilson', 'conferente');
    assert.equal(Number((await b.one(`select count(*) n from public.auditoria`)).n), 0);
    await b.como('outra', 'admin2');
    assert.equal(Number((await b.one(`select count(*) n from public.auditoria`)).n), 0);
    // funções internas não ficam abertas para o site
    await b.como('wilson', 'admin');
    assert.ok(await b.falha(`select public.aw_auditar('x', 'y', 'z')`));
    assert.ok(await b.falha(`select public._rn_patch(public.current_tenant(), 'aw_compras', 'CP5', '{"status":"APROVADA"}')`));
});

test('desfazer: volta a regra da 007, apaga só o que a 011 criou e o app_data fica igual', { skip }, async () => {
    await b.comoSuper();
    const md5 = async () => (await b.one(`select md5(string_agg(tenant_id::text || key || value::text, '|' order by tenant_id, key)) h from public.app_data`)).h;
    const antes = await md5();
    await b.executar(R011);
    assert.equal(await md5(), antes);
    assert.equal((await b.one(`select to_regprocedure('public.aw_regras_versao()') is null v`)).v, true);
    assert.equal((await b.one(`select to_regclass('public.auditoria') is null v`)).v, true);
    assert.equal((await b.one(`select to_regclass('public.estoque_movimentos') is not null v`)).v, true, 'tabela da 009 fica');
    const def = (await b.one(`select pg_get_functiondef('public.app_data_regras()'::regprocedure) d`)).d;
    assert.ok(!def.includes('aw.rpc'));
    // e aplica de novo depois de desfeita
    await b.executar(M011);
    await b.como('wilson', 'conferente');
    assert.equal((await b.one('select public.aw_regras_versao() v')).v, 11);
});
