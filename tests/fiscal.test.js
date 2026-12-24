// Leitura fiscal da NF-e (impostos, duplicatas) e motor de conferência
// (frontend/js/services/nfe-fiscal.js). XMLs fictícios em tests/fixtures/fiscal-*.xml.
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { navegador } = require('./helpers/navegador');

const win = navegador(['services/aw-services.js', 'services/nfe-fiscal.js']);
const { nfe } = win.AW;
const F = win.AW.fiscal;
const xml = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');
const ler = (n) => nfe.parseXml(xml(n));
const codigos = (l) => Array.from(l, (a) => a.codigo);
const tem = (l, c, item) => l.some((a) => a.codigo === c && (item === undefined || a.item === item));
// cópia funda simples (o resultado vem de outro contexto vm)
const copia = (o) => JSON.parse(JSON.stringify(o));

test('o leitor original continua igual e ganha o bloco fiscal', () => {
    const n = ler('nfe-exemplo.xml');
    assert.equal(n.numero, '12345');
    assert.equal(n.totais.nota, 5620);
    assert.equal(n.itens.length, 2);
    assert.ok(n.fiscal && n.fiscal.v === 1);
    assert.equal(nfe.__fiscal, true);
    assert.equal(typeof nfe.lerFiscal, 'function');
});

test('XML original fica fora do JSON (não vai para o app_data)', () => {
    const n = ler('fiscal-st.xml');
    assert.ok(n._xmlOriginal.includes('<infNFe'));
    assert.ok(!JSON.stringify(n).includes('_xmlOriginal'));
});

test('ICMS-ST: CST 10 com MVA, CST 60, totais e duplicatas', () => {
    const f = ler('fiscal-st.xml').fiscal;
    assert.equal(f.destUF, 'SP');
    assert.equal(f.crt, '3');
    const [a, b] = f.itens;
    assert.equal(a.icms.grupo, 'ICMS10');
    assert.equal(a.icms.cst, '10');
    assert.equal(a.icms.pMVAST, 40);
    assert.equal(a.icms.vBCST, 1400);
    assert.equal(a.icms.vICMSST, 72);
    assert.equal(a.pis.v, 16.5);
    assert.equal(a.cofins.v, 76);
    assert.equal(a.cest, '1703700');
    assert.equal(b.icms.cst, '60');
    assert.equal(f.totais.vST, 72);
    assert.equal(f.totais.vNF, 1472);
    assert.equal(f.totais.vCOFINS, 106.4);
    assert.deepEqual(copia(f.duplicatas), [{ n: '001', venc: '2027-01-19', v: 736 }, { n: '002', venc: '2027-02-18', v: 736 }]);
    assert.equal(f.fatura.vLiq, 1472);
    assert.equal(f.pagamentos[0].tPag, '15');
    assert.match(f.infAdic.fisco, /ST RETIDO/);
});

test('IPI e operação interestadual', () => {
    const f = ler('fiscal-ipi-interestadual.xml').fiscal;
    assert.equal(f.idDest, '2');
    assert.equal(f.destUF, 'ES');
    assert.deepEqual(copia(f.itens[0].ipi), { cst: '50', vBC: 2500, pIPI: 5, vIPI: 125 });
    assert.equal(f.itens[0].icms.pICMS, 12);
    assert.equal(f.totais.vIPI, 125);
});

test('Simples Nacional: CSOSN e frete por item', () => {
    const f = ler('fiscal-simples.xml').fiscal;
    assert.equal(f.crt, '1');
    assert.equal(f.itens[0].icms.csosn, '102');
    assert.equal(f.itens[0].icms.cst, undefined);
    assert.equal(f.itens[0].vFrete, 20);
    assert.equal(f.totais.vFrete, 30);
});

test('devolução: finalidade 4, nota referenciada e alerta de CFOP de devolução', () => {
    const n = ler('fiscal-devolucao.xml');
    assert.equal(n.fiscal.finNFe, '4');
    assert.deepEqual(copia(n.fiscal.refNFe), ['35261211222333000181550010000123451123456781']);
    assert.ok(tem(F.conferir(n, {}), 'CFOP_DEVOLUCAO', 1));
});

test('bloco fiscal é compacto (só números e códigos)', () => {
    const n = ler('fiscal-st.xml');
    assert.ok(JSON.stringify(n.fiscal).length < 1500, 'tamanho ' + JSON.stringify(n.fiscal).length);
    assert.ok(!/xProd|KETCHUP/.test(JSON.stringify(n.fiscal)), 'sem descrição repetida');
});

test('notas corretas não geram alerta', () => {
    for (const f of ['fiscal-st.xml', 'fiscal-ipi-interestadual.xml', 'fiscal-simples.xml', 'nfe-exemplo.xml']) {
        assert.deepEqual(codigos(F.conferir(ler(f), {})), [], f);
    }
});

test('nota com erros: CFOP x UF, totais, ICMS do item e duplicatas', () => {
    const l = F.conferir(ler('fiscal-erros.xml'), {});
    assert.ok(tem(l, 'CFOP_INTERNO_OUTRA_UF', 1));
    assert.ok(tem(l, 'CFOP_INTERNO_OUTRA_UF', 2));
    assert.ok(tem(l, 'TOTAL_PRODUTOS'));
    assert.ok(tem(l, 'TOTAL_ICMS'));
    assert.ok(tem(l, 'ICMS_CALCULO', 2));
    assert.ok(!tem(l, 'ICMS_CALCULO', 1));
    assert.ok(tem(l, 'DUPLICATAS_TOTAL'));
    assert.ok(tem(l, 'VENCIMENTO_ANTES_EMISSAO'));
    assert.equal(l[0].gravidade, 'alta', 'altas primeiro');
    const a = l.find((x) => x.codigo === 'TOTAL_PRODUTOS');
    assert.equal(a.esperado, 600);
    assert.equal(a.encontrado, 650);
    assert.equal(a.fonte, 'nota');
});

test('CFOP 6xxx na mesma UF e CFOP de entrada na nota de saída', () => {
    const n = copia(ler('fiscal-ipi-interestadual.xml'));
    n.fiscal.destUF = 'SP';
    assert.ok(tem(F.conferir(n, {}), 'CFOP_INTERESTADUAL_MESMA_UF', 1));
    const m = copia(ler('fiscal-simples.xml'));
    m.itens[0].cfop = '1102';
    assert.ok(tem(F.conferir(m, {}), 'CFOP_ENTRADA_NA_SAIDA', 1));
});

test('regra de CFOP não aceito', () => {
    const n = ler('fiscal-simples.xml');
    const regras = [{ tipo: 'cfop', chave: '5102', valor: { permitido: false, mensagem: 'Compra para revenda não é aceita.' } }];
    const l = F.conferir(n, { regras });
    assert.ok(tem(l, 'CFOP_NAO_PERMITIDO', 1));
    assert.equal(l.find((a) => a.codigo === 'CFOP_NAO_PERMITIDO').fonte, 'regra');
    assert.ok(!tem(F.conferir(n, { regras: [{ ...regras[0], ativo: false }] }), 'CFOP_NAO_PERMITIDO'), 'regra inativa não vale');
});

const PEDIDO = {
    id: 'P1', numero: 'PC-900', status: 'ABERTO', prazos: [30, 60],
    itens: [
        { codigo: 'K-400', descricao: 'KETCHUP 400G CX 12', quantidade: 100, recebido: 0, valorUnit: 10 },
        { codigo: 'M-200', descricao: 'MOSTARDA 200G CX 24', quantidade: 50, recebido: 0, valorUnit: 8 },
    ],
};

test('pedido: preço, quantidade e vencimentos dentro da tolerância passam', () => {
    assert.deepEqual(codigos(F.conferir(ler('fiscal-st.xml'), { pedido: PEDIDO })), []);
});

test('pedido: preço acima da tolerância (padrão 2%) e tolerância configurável', () => {
    const p = copia(PEDIDO); p.itens[0].valorUnit = 9.7;   // nota 10,00 = +3,09%
    const l = F.conferir(ler('fiscal-st.xml'), { pedido: p });
    assert.ok(tem(l, 'PRECO_PEDIDO', 1));
    assert.equal(l.find((a) => a.codigo === 'PRECO_PEDIDO').esperado, 9.7);
    const regras = [{ tipo: 'tolerancia', chave: 'preco', valor: { percentual: 5 } }];
    assert.ok(!tem(F.conferir(ler('fiscal-st.xml'), { pedido: p, regras }), 'PRECO_PEDIDO'));
    p.itens[0].valorUnit = 5;                              // +100%: alta
    assert.equal(F.conferir(ler('fiscal-st.xml'), { pedido: p }).find((a) => a.codigo === 'PRECO_PEDIDO').gravidade, 'alta');
});

test('pedido: quantidade acima do saldo e item fora do pedido', () => {
    const p = copia(PEDIDO); p.itens[0].recebido = 30;    // saldo 70, nota 100
    assert.ok(tem(F.conferir(ler('fiscal-st.xml'), { pedido: p }), 'QTD_PEDIDO', 1));
    const q = copia(PEDIDO); q.itens = [q.itens[0]];
    const l = F.conferir(ler('fiscal-st.xml'), { pedido: q });
    assert.ok(tem(l, 'ITEM_FORA_DO_PEDIDO', 2));
});

test('pedido: vencimentos diferentes da condição de pagamento', () => {
    const p = copia(PEDIDO); p.prazos = '29/58';
    assert.ok(!tem(F.conferir(ler('fiscal-st.xml'), { pedido: p }), 'VENCIMENTOS_PEDIDO'), 'até 3 dias de diferença passa');
    p.prazos = [15, 30];
    assert.ok(tem(F.conferir(ler('fiscal-st.xml'), { pedido: p }), 'VENCIMENTOS_PEDIDO'));
    p.prazos = [30];
    assert.match(F.conferir(ler('fiscal-st.xml'), { pedido: p }).find((a) => a.codigo === 'VENCIMENTOS_PEDIDO').mensagem, /2 parcela/);
});

test('cadastro: NCM e IPI do produto', () => {
    const n = ler('fiscal-ipi-interestadual.xml');
    const certo = [{ id: '1', nome: 'CAIXA', ean: '7890000000017', ncm: '48191000', ipi: 5 }];
    assert.deepEqual(codigos(F.conferir(n, { produtos: certo })), []);
    const errado = [{ id: '1', nome: 'CAIXA', ean: '7890000000017', ncm: '48192000', ipi: 0 }];
    const l = F.conferir(n, { produtos: errado });
    assert.ok(tem(l, 'NCM_CADASTRO', 1));
    assert.ok(tem(l, 'IPI_CADASTRO', 1));
    assert.equal(l.find((a) => a.codigo === 'NCM_CADASTRO').fonte, 'cadastro');
    // pelo vínculo produto x parceiro (código do fornecedor)
    const viaVinculo = F.conferir(n, { produtos: [{ id: '9', CODPROD: 77, nome: 'OUTRO', ncm: '11111111' }], vinculos: [{ CODPROPARC: 'E-1000', CODPROD: 77 }] });
    assert.ok(tem(viaVinculo, 'NCM_CADASTRO', 1));
});

test('regras da empresa: ICMS por UF (e NCM), IPI por NCM', () => {
    const n = ler('fiscal-ipi-interestadual.xml');   // SP, pICMS 12, NCM 48191000, pIPI 5
    assert.ok(!tem(F.conferir(n, { regras: [{ tipo: 'icms', chave: 'SP', valor: { aliquota: 12 } }] }), 'ICMS_ALIQUOTA'));
    assert.ok(tem(F.conferir(n, { regras: [{ tipo: 'icms', chave: 'SP', valor: { aliquota: 7 } }] }), 'ICMS_ALIQUOTA', 1));
    assert.ok(!tem(F.conferir(n, { regras: [{ tipo: 'icms', chave: 'MG', valor: { aliquota: 7 } }] }), 'ICMS_ALIQUOTA'), 'outra UF não vale');
    const especifica = [{ tipo: 'icms', chave: '*', valor: { aliquota: 18 } }, { tipo: 'icms', chave: 'SP', valor: { aliquota: 12, ncm: '4819' } }];
    assert.ok(!tem(F.conferir(n, { regras: especifica }), 'ICMS_ALIQUOTA'), 'a mais específica vence');
    assert.ok(tem(F.conferir(n, { regras: [{ tipo: 'ipi', chave: '4819', valor: { aliquota: 10 } }] }), 'IPI_REGRA', 1));
    assert.ok(!tem(F.conferir(n, { regras: [{ tipo: 'ipi', chave: '4819', valor: { aliquota: 5 } }] }), 'IPI_REGRA'));
    assert.ok(!tem(F.conferir(ler('fiscal-simples.xml'), { regras: [{ tipo: 'icms', chave: '*', valor: { aliquota: 18 } }] }), 'ICMS_ALIQUOTA'), 'Simples (CSOSN) fica fora');
});

test('regras da empresa: ST exigida, ST indevida e MVA', () => {
    const st = ler('fiscal-st.xml');
    assert.ok(!tem(F.conferir(st, { regras: [{ tipo: 'st', chave: '2103', valor: { exige: true } }] }), 'ST_AUSENTE'), 'CST 10 e 60 têm ST');
    assert.ok(tem(F.conferir(st, { regras: [{ tipo: 'st', chave: '21032010', valor: { exige: true, mva: 35 } }] }), 'ST_MVA', 1));
    const semSt = ler('fiscal-ipi-interestadual.xml');
    const l = F.conferir(semSt, { regras: [{ tipo: 'st', chave: '4819', valor: { exige: true } }] });
    assert.ok(tem(l, 'ST_AUSENTE', 1));
    assert.equal(l.find((a) => a.codigo === 'ST_AUSENTE').gravidade, 'alta');
    assert.ok(tem(F.conferir(st, { regras: [{ tipo: 'st', chave: '21032010', valor: { exige: false } }] }), 'ST_INDEVIDA', 1));
});

test('nota não autorizada e soma do item', () => {
    const n = copia(ler('fiscal-simples.xml'));
    n.situacao = '110';
    assert.ok(tem(F.conferir(n, {}), 'NOTA_NAO_AUTORIZADA'));
    n.situacao = '100';
    n.itens[0].valorTotal = 260;
    n.fiscal.totais.vProd = 460;
    n.fiscal.totais.vNF = 490;
    const l = F.conferir(n, {});
    assert.ok(tem(l, 'ITEM_TOTAL', 1));
});

test('tolerâncias e regras padrão; validação de regra', () => {
    assert.deepEqual(copia(F.tolerancias([])), { preco: 2, quantidade: 0, total: 0.05, vencimento: 3 });
    assert.equal(F.tolerancias([{ tipo: 'tolerancia', chave: 'quantidade', valor: { percentual: 10 } }]).quantidade, 10);
    assert.ok(F.regrasPadrao().every((r) => r.tipo === 'tolerancia'));
    assert.equal(F.validarRegra({ tipo: 'icms', chave: 'sp', valor: { aliquota: 12 } }).chave, 'SP');
    assert.throws(() => F.validarRegra({ tipo: 'cfop', chave: '51' }), /4 dígitos/);
    assert.throws(() => F.validarRegra({ tipo: 'st', chave: 'ABC' }), /NCM/);
    assert.throws(() => F.validarRegra({ tipo: 'x', chave: '1' }), /inválido/);
});

test('sem a migração 012 (sem supabase) tudo fica local e nada quebra', async () => {
    assert.equal(await F.detectar(), 0);
    assert.equal(F.disponivel(), false);
    const r = await F.salvarConferencia('35261211222333000181550010000200051765432159', []);
    assert.equal(r.modo, 'local');
    assert.ok(Array.isArray(await F.carregarRegras()));
});

test('carregado duas vezes não envolve o leitor duas vezes', () => {
    const w = navegador(['services/aw-services.js', 'services/nfe-fiscal.js', 'services/nfe-fiscal.js']);
    const n = w.AW.nfe.parseXml(xml('fiscal-st.xml'));
    assert.equal(n.fiscal.itens.length, 2);
});
