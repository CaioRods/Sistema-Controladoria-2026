// Validação de documentos e placas usada nos cadastros e na portaria.
//   CNPJ/CPF: frontend/js/erp-plus.js (cnpjValido, cpfValido)
//   Placa:    frontend/js/modules/core-config.js (Validators.validatePlate)
//             e a regra do Portal de XML (frontend/js/erp-recebimento.js)
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { lerFonte, extrairFuncao, compilar, navegador } = require('./helpers/navegador');

const plus = lerFonte('erp-plus.js');
const { cnpjValido, cpfValido } = compilar(extrairFuncao(plus, 'cnpjValido') + '\n' + extrairFuncao(plus, 'cpfValido'), '{ cnpjValido, cpfValido }');

test('CNPJ válidos', () => {
    for (const c of ['11222333000181', '11444777000161', '04252011000110', '33000167000101']) assert.equal(cnpjValido(c), true, c);
});

test('CNPJ inválidos: dígito errado, repetidos e tamanho', () => {
    for (const c of ['11222333000182', '11222333000191', '00000000000000', '11111111111111', '1122233300018', '112223330001811']) assert.equal(cnpjValido(c), false, c);
});

test('CPF válidos e inválidos', () => {
    for (const c of ['52998224725', '11144477735']) assert.equal(cpfValido(c), true, c);
    for (const c of ['52998224724', '11111111111', '1234567890', '00000000000']) assert.equal(cpfValido(c), false, c);
});

const core = navegador('modules/core-config.js');
const placa = (p) => core.Validators.validatePlate(p);

test('placa no padrão antigo e no Mercosul é aceita e formatada', () => {
    assert.equal(placa('ABC1234'), 'ABC-1234');
    assert.equal(placa('abc-1234'), 'ABC-1234');
    assert.equal(placa('BRA2E19'), 'BRA-2E19');
    assert.equal(placa(' bra 2e19 '), 'BRA-2E19');
});

test('placa fora do padrão é recusada', () => {
    for (const p of ['AB1234', 'ABCD123', '1234ABC', 'ABC12345', 'ABC1DD3', '']) assert.equal(placa(p), null, p);
});

test('regra de placa do Portal de XML é a mesma da portaria', () => {
    const src = lerFonte('erp-recebimento.js');
    const m = src.match(/if \(!(\/\^\[A-Z\]\{3\}[^/]*\/)\.test\(placa\)\)/);
    assert.ok(m, 'regra de placa não encontrada em erp-recebimento.js');
    const rx = compilar('', m[1]);
    for (const ok of ['ABC1234', 'BRA2E19']) assert.equal(rx.test(ok), true, ok);
    for (const ruim of ['AB1234', 'ABC12345', 'ABCD123']) assert.equal(rx.test(ruim), false, ruim);
});
