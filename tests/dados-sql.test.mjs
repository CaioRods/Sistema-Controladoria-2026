// Migração 009 (modelo relacional em modo espelho) num Supabase simulado (PGlite):
// projeção das listas do app_data nas tabelas, só o que mudou, exclusão lógica,
// gravação de um registro com versão, isolamento entre empresas, erro na projeção
// sem impedir a gravação, migração de dados idempotente e rollback sem tocar no app_data.
// Dados fictícios em tests/fixtures/dados-app-data.json (nunca o backup real).
// Pula com aviso se o PGlite não estiver instalado.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { temPGlite, novoBanco, MIGRACOES } from './helpers/pg-supabase.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const M009 = path.join(MIGRACOES, '009_modelo_relacional.sql');
const FIX = JSON.parse(fs.readFileSync(path.join(AQUI, 'fixtures', 'dados-app-data.json'), 'utf8'));
const skip = !fs.existsSync(M009) ? '009_modelo_relacional.sql não existe'
    : (await temPGlite()) ? false : 'PGlite não instalado (rode npm install)';

// Banco 000..008 com os dados fictícios + 009 (independe das migrações dos outros tópicos)
async function banco009({ migrar = true } = {}) {
    const b = await novoBanco({ ate: '008', appData: FIX });
    await b.executar(M009);
    if (migrar) await b.q(`select * from public.migrar_app_data_para_tabelas()`);
    return b;
}
const lista = async (b, key, slug = 'wilson') => {
    await b.comoSuper();
    return (await b.one(`select a.value from public.app_data a join public.tenants t on t.id = a.tenant_id
                          where t.slug = $1 and a.key = $2`, [slug, key])).value;
};
const md5App = async (b) => {
    await b.comoSuper();
    return (await b.one(`select md5(string_agg(tenant_id::text || key || value::text, '|' order by tenant_id, key)) h from public.app_data`)).h;
};

test('009: aplica duas vezes, versão 9, catálogo e modo espelho', { skip }, async () => {
    const b = await banco009({ migrar: false });
    try {
        await b.executar(M009);
        assert.equal((await b.one(`select count(*)::int n from public.aw_colecoes`)).n, 18);
        await b.como('wilson', 'conferente');
        assert.deepEqual((await b.one(`select public.aw_dados_versao() v`)).v, { versao: 9, modo: 'espelho' });
        assert.equal((await b.one(`select public.aw_colecao_chave('mapas') c`)).c, 'mapas_cegos_v3');
        await b.comoSuper();
        assert.equal((await b.one(`select modelo_dados from public.tenants where slug = 'wilson'`)).modelo_dados, 'espelho');
    } finally { await b.fechar(); }
});

test('009: migração de dados projeta todas as listas e é idempotente', { skip }, async () => {
    const b = await banco009({ migrar: false });
    try {
        const antes = await md5App(b);
        const r1 = await b.q(`select * from public.migrar_app_data_para_tabelas((select id from public.tenants where slug = 'wilson'))`);
        const porChave = Object.fromEntries(r1.map(r => [r.chave, r]));
        assert.equal(porChave.aw_caminhoes_v2.registros, 3);
        // as tabelas já foram alimentadas pelo gatilho? não: a 009 entrou depois dos dados, então a migração projeta tudo
        assert.equal(porChave.aw_caminhoes_v2.projetados, 3);
        const conta = async (t, extra = '') => (await b.one(`select count(*)::int n from public.${t} where excluido_em is null ${extra}`)).n;
        assert.equal(await conta('caminhoes'), FIX.aw_caminhoes_v2.length);
        assert.equal(await conta('mapas_cegos'), FIX.mapas_cegos_v3.length);
        assert.equal(await conta('parceiros', `and tipo = 'fornecedor'`), FIX.aw_suppliers.length);
        assert.equal(await conta('parceiros', `and tipo = 'transportadora'`), FIX.aw_carriers.length, 'mesmo id em fornecedor e transportadora');
        assert.equal(await conta('motoristas'), 2);
        assert.equal(await conta('veiculos'), 2);
        assert.equal(await conta('produtos'), 3);
        assert.equal(await conta('notas_fiscais'), 1);
        assert.equal(await conta('pedidos'), 1);
        assert.equal(await conta('requisicoes'), 1);
        assert.equal(await conta('compras'), 1);
        assert.equal(await conta('chamados'), 1);
        assert.equal(await conta('rnc'), 1);
        assert.equal(await conta('expedicoes'), 1);
        assert.equal((await b.one(`select count(*)::int n from public.mapa_itens`)).n, 3);
        assert.equal((await b.one(`select count(*)::int n from public.nota_itens`)).n, 2);
        assert.equal((await b.one(`select count(*)::int n from public.pedido_itens`)).n, 1);
        assert.equal((await b.one(`select count(*)::int n from public.requisicao_itens`)).n, 1);
        assert.equal((await b.one(`select count(*)::int n from public.aw_eventos`)).n, 0, 'migração não dispara eventos');

        // colunas tiradas do JSON
        const c2 = await b.one(`select * from public.caminhoes where id = 'TST_V2'`);
        assert.equal(c2.placa, 'TST-2B22'); assert.equal(c2.status, 'SAIU'); assert.equal(c2.doca, 'GAVA');
        assert.equal(c2.fornecedor_id, 'TST_F2'); assert.ok(c2.saida_em instanceof Date);
        assert.equal((await b.one(`select chegada_em from public.caminhoes where id = 'TST_V3'`)).chegada_em, null, 'data inválida vira nulo');
        const m2 = await b.one(`select * from public.mapas_cegos where id = 'TST_V2'`);
        assert.equal(m2.status, 'lancado'); assert.equal(m2.numero, '50002'); assert.equal(m2.nf_numero, '9002');
        assert.equal(m2.fornecedor, 'FORNECEDOR TESTE DOIS LTDA');
        assert.equal(m2.dados.foto, '[base64 removido]', 'base64 grande sai da cópia');
        assert.equal((await b.one(`select status from public.mapas_cegos where id = 'TST_V1'`)).status, 'aberto');
        const it = await b.one(`select * from public.mapa_itens where pai_id = 'TST_V1' and seq = 2`);
        assert.equal(Number(it.qtd_nf), 1250.5, 'número em formato brasileiro'); assert.equal(it.produto_id, '7002');
        const nf = await b.one(`select * from public.notas_fiscais`);
        assert.equal(Number(nf.valor_total), 1225.25); assert.equal(nf.emitente_cnpj, '00000000000191');
        const cp = await b.one(`select * from public.compras`);
        assert.equal(cp.nivel_aprovacao, 1); assert.equal(Number(cp.valor_total), 6200); assert.equal(cp.numero, '1');
        const ch = await b.one(`select aberto_em, prazo_em from public.chamados`);
        assert.equal(ch.prazo_em - ch.aberto_em, 8 * 3600e3);
        assert.equal((await b.one(`select documento from public.motoristas where id = 'TST_M2'`)).documento, '11111111111');
        assert.equal((await b.one(`select placa from public.veiculos where id = 'TST_PL2'`)).placa, 'TST-2B22');

        // segunda vez: nada muda
        const r2 = await b.q(`select * from public.migrar_app_data_para_tabelas()`);
        assert.equal(r2.reduce((s, r) => s + r.projetados, 0), 0, 'segunda migração não projeta nada');
        assert.equal(await md5App(b), antes, 'migração não altera o app_data');
    } finally { await b.fechar(); }
});

test('009: gravar a lista com 1 item alterado projeta só 1; removido vira excluido_em; eventos', { skip }, async () => {
    const b = await banco009();
    try {
        const v = await lista(b, 'aw_caminhoes_v2');
        const antes = await b.q(`select id, atualizado_em from public.caminhoes order by id`);
        await new Promise(r => setTimeout(r, 15));
        v[0].status = 'LIBERADO';
        const semV3 = v.filter(x => x.id !== 'TST_V3');
        await b.como('wilson', 'admin');
        assert.equal(await b.falha(`update public.app_data set value = $1::jsonb where key = 'aw_caminhoes_v2'`, [JSON.stringify(semV3)]), null);
        await b.comoSuper();
        const depois = await b.q(`select id, status, atualizado_em, excluido_em, atualizado_por from public.caminhoes order by id`);
        const mudou = depois.filter(d => +d.atualizado_em !== +antes.find(a => a.id === d.id).atualizado_em).map(d => d.id);
        assert.deepEqual(mudou.sort(), ['TST_V1', 'TST_V3'], 'só o alterado e o removido');
        assert.equal(depois.find(d => d.id === 'TST_V1').status, 'LIBERADO');
        assert.ok(depois.find(d => d.id === 'TST_V3').excluido_em, 'removido vira exclusão lógica');
        assert.equal(depois.find(d => d.id === 'TST_V1').atualizado_por, 'admin');
        const ev = await b.q(`select tipo, entidade, entidade_id, dados from public.aw_eventos order by id`);
        assert.deepEqual(ev.map(e => e.tipo), ['caminhoes.status', 'caminhoes.excluido']);
        assert.deepEqual(ev[0].dados, { de: 'FILA', para: 'LIBERADO' });
        assert.equal(ev[0].entidade, 'caminhoes');

        // volta para a lista: deixa de estar excluído e gera "criado"
        await b.como('wilson', 'admin');
        await b.q(`update public.app_data set value = $1::jsonb where key = 'aw_caminhoes_v2'`, [JSON.stringify(v)]);
        await b.comoSuper();
        assert.equal((await b.one(`select excluido_em from public.caminhoes where id = 'TST_V3'`)).excluido_em, null);
        assert.equal((await b.one(`select tipo from public.aw_eventos order by id desc limit 1`)).tipo, 'caminhoes.criado');

        // mapa lançado: evento mapas.status para 'lancado'; itens trocados
        const m = await lista(b, 'mapas_cegos_v3');
        m[0].launched = true; m[0].lancadoEm = '2026-12-22T10:00:00.000Z'; m[0].rows[0].qty = '100';
        await b.como('wilson', 'admin');
        await b.q(`update public.app_data set value = $1::jsonb where key = 'mapas_cegos_v3'`, [JSON.stringify(m)]);
        await b.comoSuper();
        const evm = await b.one(`select dados from public.aw_eventos where tipo = 'mapas.status' order by id desc limit 1`);
        assert.deepEqual(evm.dados, { de: 'aberto', para: 'lancado' });
        assert.equal(Number((await b.one(`select qtd_contada from public.mapa_itens where pai_id = 'TST_V1' and seq = 1`)).qtd_contada), 100);
        assert.equal((await b.one(`select count(*)::int n from public.mapa_itens where pai_id = 'TST_V1'`)).n, 2);

        // lista que não está no catálogo: não projeta nem dá erro
        await b.como('wilson', 'admin');
        assert.equal(await b.falha(`update public.app_data set value = '[{"id":"X"}]'::jsonb where key = 'aw_equipamentos'`), null);
        await b.comoSuper();
        assert.equal((await b.one(`select count(*)::int n from public.aw_projecao_erros`)).n, 0);
    } finally { await b.fechar(); }
});

test('009: app_data_item_salvar/excluir com versão (P0409) e regras da 007 valendo', { skip }, async () => {
    const b = await banco009();
    try {
        await b.como('wilson', 'admin');
        const r1 = (await b.one(`select public.app_data_item_salvar('aw_chamados', $1::jsonb) r`,
            [JSON.stringify({ id: 'TST_CH1', numero: 1, status: 'EM_ATENDIMENTO', prioridade: 'ALTA', abertoEm: '2026-12-21T08:00:00.000Z' })])).r;
        assert.equal(r1.versao, 2, 'item sem _v tinha versão 1');
        assert.equal(r1.item._v, 2);
        assert.ok(r1.updated_at);
        const e = await b.falha(`select public.app_data_item_salvar('aw_chamados', $1::jsonb, 1)`, [JSON.stringify({ id: 'TST_CH1', status: 'CONCLUIDO' })]);
        assert.match(e || '', /conflito_versao/);
        try { await b.q(`select public.app_data_item_salvar('aw_chamados', $1::jsonb, 1)`, [JSON.stringify({ id: 'TST_CH1' })]); assert.fail('devia dar conflito'); }
        catch (err) { assert.equal(err.code, 'P0409'); }
        const r2 = (await b.one(`select public.app_data_item_salvar('aw_chamados', $1::jsonb, 2) r`, [JSON.stringify(Object.assign({}, r1.item, { status: 'CONCLUIDO' }))])).r;
        assert.equal(r2.versao, 3);
        // registro novo, sem id: o banco gera
        const r3 = (await b.one(`select public.app_data_item_salvar('aw_chamados', '{"titulo":"novo"}'::jsonb) r`)).r;
        assert.ok(r3.item.id && r3.item._v === 1);
        // lista que ainda não existe
        const r4 = (await b.one(`select public.app_data_item_salvar('aw_unidades', '{"id":"U1","nome":"MATRIZ"}'::jsonb) r`)).r;
        assert.equal(r4.versao, 1);
        await b.comoSuper();
        const ch = await b.q(`select id, status, versao from public.chamados where excluido_em is null order by id`);
        assert.equal(ch.find(c => c.id === 'TST_CH1').status, 'CONCLUIDO');
        assert.equal(ch.find(c => c.id === 'TST_CH1').versao, 3, 'versão da tabela = _v do item');
        assert.equal(ch.length, 2);
        assert.equal((await b.one(`select nome from public.unidades where id = 'U1'`)).nome, 'MATRIZ');
        assert.equal((await lista(b, 'aw_chamados')).length, 2, 'lista continua com todos os itens');

        await b.como('wilson', 'admin');
        await b.q(`select public.app_data_item_excluir('aw_chamados', $1)`, [r3.item.id]);
        await b.comoSuper();
        assert.ok((await b.one(`select excluido_em from public.chamados where id = $1`, [r3.item.id])).excluido_em);

        // a regra da 007 (excluir caminhão exige patio.excluir) continua valendo na gravação de um registro
        await b.como('wilson', 'conferente');
        const neg = await b.falha(`select public.app_data_item_excluir('aw_caminhoes_v2', 'TST_V1')`);
        assert.match(neg || '', /excluir/);
        // os clientes não chamam as funções internas
        assert.ok(await b.falha(`select public._aw_item_patch((select id from public.tenants where slug='wilson'), 'aw_chamados', 'TST_CH1', '{}'::jsonb)`));
        assert.ok(await b.falha(`select public.aw_emitir('x', 'y', 'z')`));
        assert.ok(await b.falha(`insert into public.caminhoes (tenant_id, id) values ((select public.current_tenant()), 'HACK')`), 'ninguém escreve direto na tabela');
        assert.ok(await b.falha(`select * from public.migrar_app_data_para_tabelas()`), 'só o dono do sistema migra');

        // registro lido da tabela (foto trocada pelo aviso) e gravado de volta: a foto original fica
        await b.como('wilson', 'admin');
        const doMapa = (await b.one(`select dados, versao from public.mapas_cegos where id = 'TST_V2'`));
        assert.equal(doMapa.dados.foto, '[base64 removido]');
        const rm = (await b.one(`select public.app_data_item_salvar('mapas_cegos_v3', $1::jsonb, $2) r`,
            [JSON.stringify(Object.assign({}, doMapa.dados, { divergence: { status: 'PENDENTE' } })), doMapa.versao])).r;
        assert.ok(rm.anterior && rm.updated_at, 'devolve o updated_at anterior');
        await b.comoSuper();
        const mapaApp = (await lista(b, 'mapas_cegos_v3')).find(x => x.id === 'TST_V2');
        assert.equal(mapaApp.foto, FIX.mapas_cegos_v3[1].foto, 'base64 original reposto');
        assert.deepEqual(mapaApp.divergence, { status: 'PENDENTE' });

        // _aw_item_patch pelo dono (uso das RPCs da 011)
        await b.comoSuper();
        const p = (await b.one(`select public._aw_item_patch((select id from public.tenants where slug='wilson'), 'aw_compras', 'TST_CP1', '{"status":"APROVADA"}'::jsonb) p`)).p;
        assert.equal(p.status, 'APROVADA'); assert.equal(p._v, 2); assert.equal(p.total, 6200);
        assert.equal((await b.one(`select status from public.compras where id = 'TST_CP1'`)).status, 'APROVADA');
        assert.equal((await b.one(`select dados from public.aw_eventos where tipo = 'compras.status' order by id desc limit 1`)).dados.para, 'APROVADA');
        // somente leitura: não grava
        await b.q(`update public.tenants set status = 'somente_leitura' where slug = 'wilson'`);
        await b.como('wilson', 'admin');
        assert.match(await b.falha(`select public.app_data_item_salvar('aw_rnc', '{"id":"R9"}'::jsonb)`) || '', /somente leitura/);
    } finally { await b.fechar(); }
});

test('009: duas empresas não se enxergam', { skip }, async () => {
    const b = await banco009();
    try {
        await b.como('outra', 'admin2');
        assert.equal((await b.one(`select count(*)::int n from public.caminhoes`)).n, 0);
        await b.q(`select public.app_data_item_salvar('aw_caminhoes_v2', '{"id":"OUT_1","placa":"OUT-0000","status":"FILA"}'::jsonb)`);
        assert.equal((await b.one(`select count(*)::int n from public.caminhoes`)).n, 1);
        assert.equal((await b.one(`select count(*)::int n from public.aw_eventos`)).n, 0, 'primeira projeção da empresa sem eventos');
        await b.como('wilson', 'admin');
        const ids = (await b.q(`select id from public.caminhoes`)).map(r => r.id);
        assert.ok(!ids.includes('OUT_1') && ids.includes('TST_V1'));
        assert.equal((await b.one(`select count(*)::int n from public.mapa_itens`)).n, 3);
        await b.como('wilson', 'conferente');
        assert.equal((await b.one(`select count(*)::int n from public.aw_eventos`)).n, 0, 'eventos: só administrador lê');
        await b.como(null, null);
        assert.ok(await b.falha(`select count(*) from public.caminhoes`), 'anônimo não lê');
        // empresa em modo legado: não projeta
        await b.comoSuper();
        await b.q(`update public.tenants set modelo_dados = 'legado' where slug = 'outra'`);
        await b.como('outra', 'admin2');
        assert.equal((await b.one(`select public.aw_dados_versao() v`)).v.modo, 'legado');
        await b.q(`select public.app_data_item_salvar('aw_caminhoes_v2', '{"id":"OUT_2","placa":"OUT-1111"}'::jsonb)`);
        assert.equal((await b.one(`select count(*)::int n from public.caminhoes`)).n, 1, 'legado não projeta');
    } finally { await b.fechar(); }
});

test('009: erro forçado na projeção não impede a gravação', { skip }, async () => {
    const b = await banco009();
    try {
        await b.executar(`create or replace function public._aw_sem_base64(j jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$ begin raise exception 'erro de teste'; end $$;`);
        const v = await lista(b, 'aw_rnc');
        v[0].status = 'ENCERRADA';
        await b.como('wilson', 'admin');
        assert.equal(await b.falha(`update public.app_data set value = $1::jsonb where key = 'aw_rnc'`, [JSON.stringify(v)]), null);
        await b.comoSuper();
        assert.equal((await lista(b, 'aw_rnc'))[0].status, 'ENCERRADA', 'a lista foi gravada');
        const er = await b.one(`select chave, erro from public.aw_projecao_erros order by id desc limit 1`);
        assert.equal(er.chave, 'aw_rnc'); assert.match(er.erro, /erro de teste/);
        // rodar a 009 de novo conserta a função; a próxima migração alcança a tabela
        await b.executar(M009);
        await b.q(`select * from public.migrar_app_data_para_tabelas()`);
        assert.equal((await b.one(`select status from public.rnc`)).status, 'ENCERRADA');
    } finally { await b.fechar(); }
});

test('009: rollback deixa o app_data igual (md5) e o site volta ao legado', { skip }, async () => {
    const b = await banco009();
    try {
        await b.como('wilson', 'admin');
        await b.q(`select public.app_data_item_salvar('aw_rnc', '{"id":"R2","numero":2,"status":"ABERTA"}'::jsonb)`);
        const antes = await md5App(b);
        await b.executar(path.join(path.dirname(MIGRACOES), 'rollback', '009_desfazer.sql'));
        assert.equal(await md5App(b), antes);
        assert.equal((await b.one(`select to_regclass('public.caminhoes') t`)).t, null);
        assert.equal((await b.one(`select to_regprocedure('public.aw_dados_versao()') f`)).f, null);
        // gravação da lista continua funcionando sem a 009
        await b.como('wilson', 'admin');
        assert.equal(await b.falha(`update public.app_data set value = '[]'::jsonb where key = 'aw_rnc'`), null);
        // e a 009 aplica de novo depois do rollback
        await b.executar(M009);
        await b.executar(path.join(path.dirname(MIGRACOES), 'rollback', '009_desfazer.sql'));
    } finally { await b.fechar(); }
});
