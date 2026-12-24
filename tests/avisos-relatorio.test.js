// Relatório padrão (frontend/js/erp-relatorio.js): planilha .xlsx válida
// (ZIP com [Content_Types].xml, colunas, totais, escape), página A4, CSV e
// catálogo da Central de relatórios em modo legado (listas em memória).
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { navegador } = require('./helpers/navegador');

function carregar(extras) {
    return navegador('erp-relatorio.js', Object.assign({ Blob, TextEncoder, TextDecoder, Uint8Array, Uint32Array }, extras || {}));
}

// Lê um ZIP sem compressão (como o gerado) e confere o CRC de cada arquivo
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function lerZip(buf) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const fim = buf.byteLength - 22;
    assert.equal(dv.getUint32(fim, true), 0x06054b50, 'fim do diretório central');
    const total = dv.getUint16(fim + 10, true);
    let pos = dv.getUint32(fim + 16, true);
    const arquivos = {};
    for (let i = 0; i < total; i++) {
        assert.equal(dv.getUint32(pos, true), 0x02014b50, 'entrada do diretório central');
        const crc = dv.getUint32(pos + 16, true), tam = dv.getUint32(pos + 20, true), nl = dv.getUint16(pos + 28, true), off = dv.getUint32(pos + 42, true);
        const nome = new TextDecoder().decode(buf.subarray(pos + 46, pos + 46 + nl));
        assert.equal(dv.getUint32(off, true), 0x04034b50, 'cabeçalho local de ' + nome);
        const ini = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
        const dados = buf.subarray(ini, ini + tam);
        assert.equal(crc32(dados), crc, 'CRC de ' + nome);
        arquivos[nome] = new TextDecoder().decode(dados);
        pos += 46 + nl + dv.getUint16(pos + 30, true) + dv.getUint16(pos + 32, true);
    }
    return arquivos;
}

const DEF = {
    titulo: 'Compras <teste> & cia',
    filtros: { 'Período': '01/12/2026 a 23/12/2026', 'Vazio': '' },
    colunas: [
        { id: 'cc', titulo: 'Centro <de> custo', total: 'contagem' },
        { id: 'qtd', titulo: 'Qtd.', tipo: 'numero', casas: 0, total: 'soma' },
        { id: 'valor', titulo: 'Valor', tipo: 'moeda', total: 'soma' },
        { id: 'quando', titulo: 'Quando', tipo: 'datahora' },
        { id: 'tempo', titulo: 'Tempo', tipo: 'numero', total: 'media' }
    ],
    linhas: [
        { cc: 'ADM & <RH>', qtd: 2, valor: 100.5, quando: '2026-12-20T08:30:00.000Z', tempo: 10 },
        { cc: 'TI', qtd: '3', valor: '1.234,50', quando: '2026-12-21T17:05:00.000Z', tempo: 20 },
        { cc: 'X"Y;Z', qtd: null, valor: null, quando: '', tempo: null }
    ]
};

test('planilha: ZIP válido com Content_Types, duas abas e CRC certo', async () => {
    const w = carregar();
    const blob = w.AW.relatorio.planilha(DEF);
    assert.match(blob.type, /spreadsheetml/);
    const zip = lerZip(new Uint8Array(await blob.arrayBuffer()));
    for (const f of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) assert.ok(zip[f], f);
    assert.match(zip['[Content_Types].xml'], /sheet2\.xml/);
    assert.match(zip['xl/workbook.xml'], /<sheet name="Compras &lt;teste&gt; &amp; cia"/);
});

test('planilha: colunas, tipos, totais e escape de < & >', async () => {
    const w = carregar();
    const zip = lerZip(new Uint8Array(await w.AW.relatorio.planilha(DEF).arrayBuffer()));
    const s = zip['xl/worksheets/sheet1.xml'];
    assert.match(s, /<t xml:space="preserve">Centro &lt;de&gt; custo<\/t>/, 'cabeçalho escapado');
    assert.match(s, /ADM &amp; &lt;RH&gt;/, 'dado escapado');
    assert.ok(!/<RH>/.test(s), 'nada sem escape');
    assert.match(s, /<c r="C3" s="4"><v>1234.5<\/v><\/c>/, 'moeda em texto pt-BR vira número');
    assert.match(s, /<c r="B3" s="3"><v>3<\/v><\/c>/, 'inteiro');
    assert.match(s, /<c r="D2" s="6"><v>46376\.354167<\/v><\/c>/, 'data e hora como número de série do Excel');
    // linha 5 = totais: contagem 3, soma 5, soma 1335, média 15
    assert.match(s, /<row r="5"><c r="A5" s="8"><v>3<\/v><\/c><c r="B5" s="8"><v>5<\/v><\/c><c r="C5" s="9"><v>1335<\/v><\/c><c r="D5" s="1"><is><t xml:space="preserve">Total<\/t><\/is><\/c>|<row r="5">/);
    assert.match(s, /<c r="C5" s="9"><v>1335<\/v><\/c>/, 'total de moeda');
    assert.match(s, /<c r="E5" s="[78]"><v>15<\/v><\/c>/, 'média');
    assert.match(s, /<c r="A5" s="8"><v>3<\/v><\/c>/, 'contagem');
    assert.match(zip['xl/worksheets/sheet2.xml'], /Período/);
    assert.ok(!/Vazio/.test(zip['xl/worksheets/sheet2.xml']), 'filtro vazio não aparece');
});

test('totais informados têm prioridade e planilha vazia continua válida', async () => {
    const w = carregar();
    const t = w.AW.relatorio.totais(Object.assign({}, DEF, { totais: { valor: 999 } }));
    assert.equal(t.valor, 999);
    assert.equal(t.qtd, 5);
    const zip = lerZip(new Uint8Array(await w.AW.relatorio.planilha({ titulo: 'Vazio', colunas: [{ id: 'a', titulo: 'A' }], linhas: [] }).arrayBuffer()));
    assert.match(zip['xl/worksheets/sheet1.xml'], /<row r="1">/);
});

test('página A4: marca, filtros, usuário, página x de y e escape', () => {
    const w = carregar({ loggedUser: { fullname: 'Ana <Teste>' }, AWTenant: { nome: 'Empresa & Filhos', marca: { cor: '#123456' } } });
    const h = w.AW.relatorio.html(DEF);
    assert.match(h, /^<!doctype html>/);
    assert.match(h, /Empresa &amp; Filhos/);
    assert.match(h, /Compras &lt;teste&gt; &amp; cia/);
    assert.match(h, /<b>Período:<\/b> 01\/12\/2026 a 23\/12\/2026/);
    assert.match(h, /Ana &lt;Teste&gt;/);
    assert.match(h, /counter\(page\) " de " counter\(pages\)/);
    assert.match(h, /size:A4 portrait/);
    assert.match(h, /R\$\s?1\.335,00/, 'total em reais');
    assert.match(h, /20\/12\/2026 08:30/, 'data e hora sem trocar o fuso');
    assert.ok(!/<RH>/.test(h));
    const larga = w.AW.relatorio.html({ titulo: 'x', colunas: Array.from({ length: 10 }, (_, i) => ({ id: 'c' + i })), linhas: [] });
    assert.match(larga, /size:A4 landscape/, 'muitas colunas: paisagem');
});

test('CSV com BOM, ";" e aspas', () => {
    const w = carregar();
    const t = w.AW.relatorio.csvTexto(DEF);
    assert.equal(t.charCodeAt(0), 0xfeff);
    const linhas = t.slice(1).split('\r\n');
    assert.equal(linhas[0], 'Centro <de> custo;Qtd.;Valor;Quando;Tempo');
    assert.match(linhas[3], /^"X""Y;Z";/);
    assert.match(linhas[4], /^3;5;/);
});

test('catálogo: registrar, lista e relatório do pátio em memória', async () => {
    const w = carregar({
        patioData: [
            { id: 'a', placa: 'AAA1A11', empresa: 'TRANSP A', localSpec: 'DOCA 1', status: 'SAIU', chegada: '2026-12-20T08:00:00.000Z', entrada: '2026-12-20T08:20:00.000Z', saida: '2026-12-20T09:20:00.000Z' },
            { id: 'b', placa: 'BBB2B22', empresa: 'TRANSP B', localSpec: 'DOCA 2', status: 'SAIU', chegada: '2026-12-21T08:00:00.000Z', entrada: '2026-12-21T08:40:00.000Z', saida: '2026-12-21T10:40:00.000Z' },
            { id: 'c', placa: 'CCC3C33', empresa: 'TRANSP A', localSpec: 'DOCA 1', status: 'FILA', chegada: '2026-11-01T08:00:00.000Z' }
        ]
    });
    const ids = w.AW.relatorios.lista().map(r => r.id);
    for (const id of ['patio.permanencia', 'recebimento.divergencias', 'almoxarifado.saldo', 'almoxarifado.movimentos', 'compras.aprovadas', 'manutencao.sla', 'portaria.visitantes']) assert.ok(ids.includes(id), id);
    const def = await w.AW.relatorios.gerar('patio.permanencia', { periodo: { de: '2026-12-01', ate: '2026-12-31' } });
    assert.equal(def.linhas.length, 2, 'só o período');
    const t = w.AW.relatorio.totais(def);
    assert.equal(t.placa, 2);
    assert.equal(t.espera, 30);
    assert.equal(t.doca, 90);
    const so = await w.AW.relatorios.gerar('patio.permanencia', { periodo: { de: '2026-12-01', ate: '2026-12-31' }, empresa: 'transp b' });
    assert.equal(so.linhas.length, 1, 'filtro de texto sem acento/maiúscula');
    await assert.rejects(() => w.AW.relatorios.gerar('almoxarifado.saldo', {}), /migrações 009 e 011/, 'estoque só com as migrações');
    w.AW.relatorios.registrar({ id: 'x.teste', titulo: 'Teste', setor: 'X', gerar: async () => ({ colunas: [], linhas: [] }) });
    assert.ok(w.AW.relatorios.obter('x.teste'));
    assert.throws(() => w.AW.relatorios.registrar({ id: 'sem-gerar' }));
});

test('divergências por fornecedor e compras por centro de custo', async () => {
    const w = carregar({
        mapData: [
            { id: 'm1', date: '2026-12-10', rows: [{ forn: 'F1', qty: '8', qty_nf: '10' }, { forn: 'F1', qty: '5', qty_nf: '5' }, { forn: 'F2', qty: '12', qty_nf: '10' }], divergence: { status: 'PENDENTE', reason: 'x' } },
            { id: 'm2', date: '2026-12-11', rows: [{ forn: 'F1', qty: '3', qty_nf: '3' }] }
        ],
        comprasData: [
            { id: 'c1', status: 'APROVADA', centroCusto: 'CC1', total: 100, aprovadaEm: '2026-12-10T10:00:00.000Z' },
            { id: 'c2', status: 'RECEBIDA', centroCusto: 'CC1', total: 300, aprovadaEm: '2026-12-11T10:00:00.000Z' },
            { id: 'c3', status: 'AGUARDANDO', centroCusto: 'CC2', total: 50, data: '2026-12-11T10:00:00.000Z' }
        ]
    });
    const d = await w.AW.relatorios.gerar('recebimento.divergencias', { periodo: { de: '2026-12-01', ate: '2026-12-31' } });
    const f1 = d.linhas.find(x => x.fornecedor === 'F1'), f2 = d.linhas.find(x => x.fornecedor === 'F2');
    assert.equal(f1.mapas, 2); assert.equal(f1.comDiv, 1); assert.equal(f1.falta, 2); assert.equal(f1.pendentes, 1);
    assert.equal(f2.sobra, 2);
    const c = await w.AW.relatorios.gerar('compras.aprovadas', { periodo: { de: '2026-12-01', ate: '2026-12-31' } });
    assert.equal(c.linhas.length, 1);
    assert.equal(c.linhas[0].valor, 400);
    assert.equal(c.linhas[0].medio, 200);
});
