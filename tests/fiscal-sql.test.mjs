// Migração 012 (fiscal) num Postgres em memória (PGlite): regras, divergências,
// permissões, isolamento entre empresas, evento nota.divergente e rollback.
// Dados fictícios. Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { temPGlite, novoBanco, MIGRACOES } from './helpers/pg-supabase.mjs';

const skip = (await temPGlite()) ? false : 'PGlite não instalado (rode npm install)';
const M012 = path.join(MIGRACOES, '012_fiscal.sql');
const CHAVE = '35261211222333000181550010000200051765432159';
const REGRAS_ANTIGAS = [
    { id: 'fr_old1', tipo: 'icms', chave: 'sp', valor: { aliquota: 12 }, ativo: true },
    { id: 'fr_old2', tipo: 'invalido', chave: 'x', valor: {} },
];
const alertas = (extra = []) => JSON.stringify([
    { codigo: 'TOTAL_PRODUTOS', gravidade: 'alta', item: null, mensagem: 'Soma dos itens não bate.', dados: { esperado: 600, encontrado: 650 } },
    { codigo: 'ICMS_CALCULO', gravidade: 'media', item: 2, mensagem: 'ICMS do item 2.' },
    ...extra,
]);

// 000..008 e depois a 012 sozinha (não depende das migrações de outros tópicos)
async function banco012() {
    const b = await novoBanco({ ate: '008', appData: { aw_fiscal_regras: REGRAS_ANTIGAS } });
    await b.executar(M012);
    return b;
}

test('012 aplica, é idempotente e copia as regras antigas do app_data', { skip }, async () => {
    const b = await banco012();
    try {
        await b.executar(M012);
        assert.equal((await b.one('select public.aw_fiscal_versao() v')).v, 12);
        const r = await b.q(`select id, tipo, chave from public.fiscal_regras order by id`);
        assert.deepEqual(r.map((x) => [x.id, x.tipo, x.chave]), [['fr_old1', 'icms', 'SP']]);
        const chk = await b.one(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'integracoes_tipo_check'`);
        assert.match(chk.d, /'nfe'/);
    } finally { await b.fechar(); }
});

test('conferência grava, substitui as abertas e cada empresa só vê as suas', { skip }, async () => {
    const b = await banco012();
    try {
        await b.como('wilson', 'conferente');
        assert.equal((await b.one(`select public.fiscal_conferencia_salvar($1, $2::jsonb) n`, [CHAVE, alertas()])).n, 2);
        assert.equal((await b.one(`select public.fiscal_conferencia_salvar($1, $2::jsonb) n`, [CHAVE, alertas()])).n, 2);
        assert.equal((await b.one(`select count(*)::int n from public.nfe_divergencias`)).n, 2, 'não duplica');
        const e = await b.falha(`insert into public.nfe_divergencias (chave_nfe, codigo, gravidade, mensagem) values ($1, 'X', 'alta', 'x')`, [CHAVE]);
        assert.ok(e, 'ninguém grava direto na tabela');
        assert.ok(await b.falha(`select public.fiscal_conferencia_salvar('123', '[]'::jsonb)`), 'chave inválida recusada');
        await b.como('outra', 'admin2');
        assert.equal((await b.one(`select count(*)::int n from public.nfe_divergencias`)).n, 0, 'outra empresa não vê');
        await b.como(null, null);
        assert.ok(await b.falha(`select public.fiscal_conferencia_salvar($1, '[]'::jsonb)`, [CHAVE]), 'anônimo não grava');
    } finally { await b.fechar(); }
});

test('regras: só administrador grava; valida a chave; exclui', { skip }, async () => {
    const b = await banco012();
    try {
        await b.como('wilson', 'conferente');
        const negado = await b.falha(`select public.fiscal_regra_salvar('{"tipo":"st","chave":"2103","valor":{"exige":true}}'::jsonb)`);
        assert.match(String(negado), /administrador|permiss/i);
        await b.como('wilson', 'admin');
        const r = await b.one(`select public.fiscal_regra_salvar('{"tipo":"st","chave":"2103","valor":{"exige":true}}'::jsonb) r`);
        assert.equal(r.r.tipo, 'st');
        assert.equal(String(r.r.atualizado_por).toLowerCase(), 'admin');
        assert.ok(await b.falha(`select public.fiscal_regra_salvar('{"tipo":"cfop","chave":"51"}'::jsonb)`), 'CFOP com 2 dígitos recusado');
        assert.ok(await b.falha(`select public.fiscal_regra_salvar('{"tipo":"icms","chave":"SAO"}'::jsonb)`), 'UF inválida recusada');
        assert.ok(await b.falha(`select public.fiscal_regra_salvar('{"tipo":"nada","chave":"1"}'::jsonb)`), 'tipo inválido recusado');
        await b.one(`select public.fiscal_regra_salvar($1::jsonb)`, [JSON.stringify({ id: r.r.id, excluir: true })]);
        assert.equal((await b.one(`select count(*)::int n from public.fiscal_regras where id = $1`, [r.r.id])).n, 0);
        await b.como('outra', 'admin2');
        assert.equal((await b.one(`select count(*)::int n from public.fiscal_regras`)).n, 0, 'regras da wilson não aparecem na outra');
    } finally { await b.fechar(); }
});

test('resolver: alerta resolvido não reabre na próxima conferência', { skip }, async () => {
    const b = await banco012();
    try {
        await b.como('wilson', 'conferente');
        await b.q(`select public.fiscal_conferencia_salvar($1, $2::jsonb)`, [CHAVE, alertas()]);
        assert.ok(await b.falha(`select public.fiscal_divergencia_resolver($1, 'TOTAL_PRODUTOS', null, 'ok')`, [CHAVE]), 'conferente não resolve');
        await b.como('wilson', 'admin');
        assert.equal((await b.one(`select public.fiscal_divergencia_resolver($1, 'TOTAL_PRODUTOS', null, 'Fornecedor mandou carta de correção') n`, [CHAVE])).n, 1);
        await b.como('wilson', 'conferente');
        assert.equal((await b.one(`select public.fiscal_conferencia_salvar($1, $2::jsonb) n`, [CHAVE, alertas()])).n, 1, 'só o alerta não resolvido volta');
        const l = await b.q(`select codigo, resolvido_por, resolucao from public.nfe_divergencias order by codigo`);
        assert.deepEqual(l.map((x) => [x.codigo, x.resolvido_por && x.resolvido_por.toLowerCase()]), [['ICMS_CALCULO', null], ['TOTAL_PRODUTOS', 'admin']]);
    } finally { await b.fechar(); }
});

test('empresa em somente leitura não grava conferência', { skip }, async () => {
    const b = await banco012();
    try {
        await b.comoSuper();
        await b.q(`update public.tenants set status = 'somente_leitura' where slug = 'outra'`);
        await b.como('outra', 'admin2');
        assert.match(String(await b.falha(`select public.fiscal_conferencia_salvar($1, $2::jsonb)`, [CHAVE, alertas()])), /somente para leitura/);
    } finally { await b.fechar(); }
});

test('rollback apaga só o que a 012 criou e deixa o app_data igual', { skip }, async () => {
    const b = await banco012();
    try {
        await b.como('wilson', 'conferente');
        await b.q(`select public.fiscal_conferencia_salvar($1, $2::jsonb)`, [CHAVE, alertas()]);
        await b.comoSuper();
        const antes = await b.one(`select md5(string_agg(key || value::text, '|' order by tenant_id, key)) h from public.app_data`);
        await b.desfazer('012');
        const depois = await b.one(`select md5(string_agg(key || value::text, '|' order by tenant_id, key)) h from public.app_data`);
        assert.equal(depois.h, antes.h);
        assert.equal((await b.one(`select to_regclass('public.nfe_divergencias') t`)).t, null);
        const chk = await b.one(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'integracoes_tipo_check'`);
        assert.doesNotMatch(chk.d, /'nfe'/);
        await b.executar(M012);
        assert.equal((await b.one('select public.aw_fiscal_versao() v')).v, 12, 'aplica de novo depois do rollback');
    } finally { await b.fechar(); }
});

test('com a 009: alerta alto novo emite nota.divergente uma vez', { skip }, async (t) => {
    if (!fs.existsSync(path.join(MIGRACOES, '009_modelo_relacional.sql'))) return t.skip('009 ainda não está no disco');
    let b;
    try { b = await novoBanco({ ate: '009' }); } catch (e) { return t.skip('009 não aplicou: ' + e.message); }
    try {
        await b.executar(M012);
        const temEmitir = (await b.one(`select to_regprocedure('public.aw_emitir(text,text,text,jsonb)') is not null t`)).t;
        if (!temEmitir) return t.skip('009 sem aw_emitir');
        await b.como('wilson', 'conferente');
        await b.q(`select public.fiscal_conferencia_salvar($1, $2::jsonb)`, [CHAVE, alertas()]);
        await b.q(`select public.fiscal_conferencia_salvar($1, $2::jsonb)`, [CHAVE, alertas()]);
        await b.comoSuper();
        const ev = await b.q(`select tipo, entidade_id, dados from public.aw_eventos where tipo = 'nota.divergente'`);
        assert.equal(ev.length, 1, 'o mesmo alerta não emite de novo');
        assert.equal(ev[0].entidade_id, CHAVE);
        assert.equal(ev[0].dados.numero, '20005');
    } finally { await b.fechar(); }
});
