// Régua de inadimplência da cobrança (api/billing/_comum.js, agente COMERCIAL).
// Só roda quando o arquivo existe e as dependências (npm install) estão instaladas.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arq = path.join(raiz, 'api', 'billing', '_comum.js');
let C = null, motivo = '';
if (!fs.existsSync(arq)) motivo = 'api/billing/_comum.js ainda não existe';
else {
    try { C = await import(pathToFileURL(arq).href); }
    catch (e) { motivo = 'não carregou (rode npm install): ' + e.message.split('\n')[0]; }
}
const skip = C ? false : motivo;
const agora = new Date('2026-12-23T15:00:00Z'); // 12h em Brasília
const hoje = '2026-12-23';
const diasAtras = (n) => { const d = new Date(hoje + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

test('régua: assinatura em dia fica ativa', { skip }, () => {
    assert.equal(C.calcularStatusEmpresa({ assinatura: { status: 'ativa' }, tenant: { status: 'ativo' }, agora }), 'ativo');
});

test('régua: degraus de atraso (aviso, somente leitura, suspensão)', { skip }, () => {
    const st = (dias) => C.calcularStatusEmpresa({ assinatura: { status: 'vencida', vencida_desde: diasAtras(dias) }, tenant: { status: 'ativo' }, agora });
    assert.equal(st(C.REGUA.aviso - 1), 'ativo');
    assert.equal(st(C.REGUA.aviso), 'atrasado');
    assert.equal(st(C.REGUA.somenteLeitura - 1), 'atrasado');
    assert.equal(st(C.REGUA.somenteLeitura), 'somente_leitura');
    assert.equal(st(C.REGUA.suspensao), 'suspenso');
    assert.equal(st(C.REGUA.suspensao + 60), 'suspenso');
});

test('régua: período de teste e fim do teste', { skip }, () => {
    const st = (fim) => C.calcularStatusEmpresa({ assinatura: { status: 'teste' }, tenant: { status: 'teste', teste_ate: fim }, agora });
    assert.equal(st(hoje), 'teste');
    assert.equal(st(diasAtras(-5)), 'teste');
    assert.equal(st(diasAtras(1)), 'somente_leitura');
    assert.equal(st(diasAtras(C.REGUA.testeSuspensao)), 'suspenso');
});

test('régua: isenta ou travada manualmente não muda; cancelada fica só leitura', { skip }, () => {
    assert.equal(C.calcularStatusEmpresa({ assinatura: { status: 'vencida', vencida_desde: diasAtras(90), isento: true }, tenant: {}, agora }), null);
    assert.equal(C.calcularStatusEmpresa({ assinatura: { status: 'vencida', vencida_desde: diasAtras(90), status_travado: true }, tenant: {}, agora }), null);
    assert.equal(C.calcularStatusEmpresa({ assinatura: { status: 'cancelada' }, tenant: {}, agora }), 'somente_leitura');
    assert.equal(C.calcularStatusEmpresa({ assinatura: null, tenant: {}, agora }), null);
});

test('vencidaDesde: pega a fatura em aberto mais antiga já vencida', { skip }, () => {
    const f = [
        { vencimento: diasAtras(3), status: 'OVERDUE' },
        { vencimento: diasAtras(12), status: 'PENDING' },
        { vencimento: diasAtras(40), status: 'RECEIVED' },
        { vencimento: diasAtras(-10), status: 'PENDING' }
    ];
    assert.equal(C.vencidaDesde(f, agora), diasAtras(12));
    assert.equal(C.vencidaDesde([{ vencimento: diasAtras(5), status: 'CONFIRMED' }], agora), null);
    assert.equal(C.vencidaDesde([], agora), null);
});

test('aplicarRegua: muda o status da empresa e avisa uma vez', { skip }, async () => {
    const tenants = { t1: { id: 't1', slug: 'empresa-a', status: 'ativo' } };
    const assin = { t1: { status: 'ativa', vencida_desde: null } };
    const avisos = [];
    const repo = {
        assinaturasComTenant: async () => [{ assinatura: assin.t1, tenant: tenants.t1 }],
        faturasDoTenant: async () => [{ vencimento: diasAtras(25), status: 'OVERDUE' }],
        atualizarAssinatura: async (id, p) => { Object.assign(assin[id], p); },
        atualizarTenant: async (id, p) => { Object.assign(tenants[id], p); },
        emailJaEnviado: async () => false
    };
    const r = await C.aplicarRegua({ repo, agora, avisar: async (tipo) => { avisos.push(tipo); } });
    assert.equal(r.conferidas, 1);
    assert.equal(tenants.t1.status, 'somente_leitura');
    assert.equal(assin.t1.status, 'vencida');
    assert.equal(r.mudancas.length, 1);
    assert.ok(avisos.length <= 1);
});

test('CNPJ/CPF do cadastro comercial', { skip }, () => {
    assert.equal(C.cnpjValido('11.222.333/0001-81'), true);
    assert.equal(C.cnpjValido('11.222.333/0001-82'), false);
    assert.equal(C.cpfValido('529.982.247-25'), true);
    assert.equal(C.cpfValido('111.111.111-11'), false);
});
