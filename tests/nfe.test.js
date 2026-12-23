// Regras da NF-e: chave de acesso (44 dígitos, dígito verificador módulo 11),
// formatação de CNPJ e leitura do XML (frontend/js/services/aw-services.js).
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { navegador } = require('./helpers/navegador');

const win = navegador('services/aw-services.js');
const nfe = win.AW.nfe;
const CHAVE = '35261211222333000181550010000123451123456781';
const XML = fs.readFileSync(path.join(__dirname, 'fixtures', 'nfe-exemplo.xml'), 'utf8');

test('AW.nfe existe com as funções públicas', () => {
    for (const f of ['onlyDigits', 'fmtCnpj', 'fmtChave', 'decodeChave', 'parseXml']) assert.equal(typeof nfe[f], 'function', f);
});

test('chave válida é decodificada em UF, emissão, CNPJ, modelo, série e número', () => {
    const r = nfe.decodeChave(CHAVE);
    assert.equal(r.valida, true);
    assert.equal(r.erro, null);
    assert.equal(r.uf, 'SP');
    assert.equal(r.emissao, '2026-12');
    assert.equal(r.cnpjEmitente, '11222333000181');
    assert.equal(r.cnpjEmitenteFmt, '11.222.333/0001-81');
    assert.equal(r.modelo, '55');
    assert.equal(r.serie, '1');
    assert.equal(r.numero, '12345');
    assert.equal(r.dv, 1);
});

test('chave com espaços, pontos e prefixo "NFe" é aceita', () => {
    const r = nfe.decodeChave('NFe ' + CHAVE.replace(/(\d{4})/g, '$1 ').trim());
    assert.equal(r.valida, true);
    assert.equal(r.chave, CHAVE);
});

test('dígito verificador errado é recusado', () => {
    const errada = CHAVE.slice(0, 43) + ((+CHAVE[43] + 1) % 10);
    const r = nfe.decodeChave(errada);
    assert.equal(r.valida, false);
    assert.match(r.erro, /verificador/i);
});

test('chave com tamanho errado é recusada com a contagem lida', () => {
    const r = nfe.decodeChave(CHAVE.slice(0, 40));
    assert.equal(r.valida, false);
    assert.match(r.erro, /44/);
    assert.match(r.erro, /40/);
});

test('troca de dois dígitos vizinhos é detectada (módulo 11)', () => {
    let detectadas = 0, total = 0;
    for (let i = 0; i < 42; i++) {
        if (CHAVE[i] === CHAVE[i + 1]) continue;
        total++;
        const t = CHAVE.slice(0, i) + CHAVE[i + 1] + CHAVE[i] + CHAVE.slice(i + 2);
        if (!nfe.decodeChave(t).valida) detectadas++;
    }
    assert.ok(detectadas / total > 0.85, `detectou ${detectadas} de ${total}`);
});

test('formatação de CNPJ, CPF e chave', () => {
    assert.equal(nfe.fmtCnpj('11222333000181'), '11.222.333/0001-81');
    assert.equal(nfe.fmtCnpj('52998224725'), '529.982.247-25');
    assert.equal(nfe.fmtCnpj('123'), '123');
    assert.equal(nfe.fmtChave(CHAVE).split(' ').length, 11);
    assert.equal(nfe.onlyDigits('a1b2c3'), '123');
    assert.equal(nfe.onlyDigits(null), '');
});

test('leitura do XML da NF-e (nfeProc)', () => {
    const n = nfe.parseXml(XML);
    assert.equal(n.chave, CHAVE);
    assert.equal(n.numero, '12345');
    assert.equal(n.serie, '1');
    assert.equal(n.modelo, '55');
    assert.equal(n.tipo, 'SAIDA');
    assert.equal(n.emitente.cnpj, '11222333000181');
    assert.equal(n.emitente.nome, 'FORNECEDOR TESTE & CIA LTDA');
    assert.equal(n.emitente.uf, 'SP');
    assert.equal(n.destinatario.cnpj, '99888777000166');
    assert.equal(n.transporte.placa, 'ABC1D23');
    assert.equal(n.transporte.volumes, 50);
    assert.equal(n.transporte.pesoLiquido, 1500);
    assert.equal(n.transporte.pesoBruto, 1515.5);
    assert.equal(n.totais.nota, 5620);
    assert.equal(n.protocolo, '135260000000001');
    assert.equal(n.situacao, '100');
    assert.equal(n.itens.length, 2);
    assert.deepEqual(Array.from(n.pedidos), ['PC-778']);
    const [a, b] = n.itens;
    assert.equal(a.item, 1);
    assert.equal(a.ean, '7891234567895');
    assert.equal(a.eanTrib, '');               // "SEM GTIN" não vira código
    assert.equal(a.quantidade, 40);
    assert.equal(a.valorUnit, 95.5);
    assert.equal(a.lote, 'L2612A');
    assert.equal(a.validade, '2027-06-30');
    assert.equal(b.ean, '');
    assert.equal(b.valorTotal, 1800);
});

test('XML só com infNFe (sem protocolo) usa a chave do atributo Id', () => {
    const so = XML.slice(XML.indexOf('<infNFe'), XML.indexOf('</infNFe>') + 9);
    const n = nfe.parseXml(so);
    assert.equal(n.chave, CHAVE);
    assert.equal(n.protocolo, '');
});

test('XML com BOM no início é aceito', () => {
    assert.equal(nfe.parseXml('\uFEFF' + XML).numero, '12345');
});

test('arquivo que não é XML é recusado com mensagem clara', () => {
    assert.throws(() => nfe.parseXml('isto não é xml <a>'), /XML válido/);
});

test('XML de outro documento (sem infNFe) é recusado', () => {
    assert.throws(() => nfe.parseXml('<?xml version="1.0"?><CTe><infCte/></CTe>'), /infNFe/);
});
