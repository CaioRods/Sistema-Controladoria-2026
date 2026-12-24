// =========================================================================
// CONTROLADORIA AW — RELATÓRIO PADRÃO E CENTRAL DE RELATÓRIOS (v1.0)
//
// Um gerador único para todo relatório do sistema:
//   AW.relatorio.abrir(def)            -> mostra na tela (com Imprimir, Excel e CSV)
//   AW.relatorio.imprimir(def)         -> PDF A4 pelo navegador, com a marca da empresa
//   AW.relatorio.excel(def, nome)      -> baixa .xlsx (montado aqui, sem biblioteca)
//   AW.relatorio.csv(def, nome)        -> baixa .csv (separado por ";", com BOM)
//   AW.relatorio.planilha(def) -> Blob -> o .xlsx puro (testável no Node)
//   AW.relatorio.html(def) -> string   -> a página A4 (cabeçalho com a marca, filtros
//                                         usados, usuário, data e hora, "página x de y")
//
//   def = { titulo, subtitulo?, filtros?: { rótulo: valor }, orientacao?: 'retrato'|'paisagem',
//           colunas: [{ id, titulo, tipo: 'texto'|'numero'|'moeda'|'data'|'datahora',
//                       total?: 'soma'|'media'|'contagem', casas? }],
//           linhas: [obj], totais?: obj, nota? }
//
// Catálogo por setor:
//   AW.relatorios.registrar({ id, titulo, setor, modulo, descricao?, pode?(),
//       filtros: [{ id, rotulo, tipo: 'periodo'|'texto'|'lista', opcoes? }],
//       gerar: async (valores) => def })
//   AW.relatorios.lista() / AW.relatorios.obter(id) / AW.relatorios.gerar(id, valores)
//
// A tela "Central de relatórios" (AW.setores.tela) lista o catálogo que o
// usuário pode ver. Os dados vêm do AW.dados.listar (servidor, em modo
// espelho) ou das listas em memória (modo legado, como hoje).
//
// Carregar DEPOIS de erp-setores.js. As impressões oficiais (mapa cego,
// termo de divergência, comprovante) continuam nos arquivos delas.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const W = typeof window !== 'undefined' ? window : globalThis;
    const AW = W.AW = W.AW || {};
    if (AW.relatorio && AW.relatorio.__v) return;

    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const xmlEsc = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const cssStr = (s) => '"' + String(s == null ? '' : s).replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ') + '"';
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const nowBR = () => (typeof W.getBrazilTime === 'function' ? W.getBrazilTime() : new Date(Date.now() - 3 * 3600e3).toISOString());
    const today = () => nowBR().slice(0, 10);
    const addDays = (d, n) => { const x = new Date(String(d).slice(0, 10) + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    const me = () => W.loggedUser || {};
    const userNome = () => String(me().fullname || me().username || 'sistema');
    const toast = (m, t) => { try { if (AW.toast) return AW.toast(m, t); } catch (e) { /* segue */ } try { console.log('[Relatório]', m); } catch (e) { /* sem console */ } };
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const doc = () => (typeof document !== 'undefined' ? document : null);

    // ---------------------------------------------------------------------
    // Valores e formatos
    // ---------------------------------------------------------------------
    function num(v) {
        if (typeof v === 'number') return isFinite(v) ? v : null;
        if (v == null || v === '') return null;
        let t = String(v).trim().replace(/^R\$\s*/i, '');
        if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
        const n = parseFloat(t);
        return isNaN(n) ? null : n;
    }
    // Datas do sistema: "AAAA-MM-DD..." no relógio de Brasília (getBrazilTime); lê sem converter fuso
    function partesData(v) {
        if (v == null || v === '') return null;
        if (v instanceof Date) { if (isNaN(v)) return null; v = new Date(v.getTime() - 3 * 3600e3).toISOString(); }
        const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
        if (m) return { a: +m[1], m: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0), hora: m[4] != null };
        const b = String(v).match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
        if (b) return { a: +b[3], m: +b[2], d: +b[1], h: +(b[4] || 0), mi: +(b[5] || 0), s: 0, hora: b[4] != null };
        return null;
    }
    const p2 = (n) => String(n).padStart(2, '0');
    const fmtN = (n, casas) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: casas == null ? 0 : casas, maximumFractionDigits: casas == null ? 2 : casas });
    const fmtMoeda = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    function formatar(v, col) {
        const tipo = (col && col.tipo) || 'texto';
        if (v == null || v === '') return '';
        if (tipo === 'numero') { const n = num(v); return n == null ? String(v) : fmtN(n, col.casas); }
        if (tipo === 'moeda') { const n = num(v); return n == null ? String(v) : fmtMoeda(n); }
        if (tipo === 'data' || tipo === 'datahora') {
            const p = partesData(v);
            if (!p) return String(v);
            const d = `${p2(p.d)}/${p2(p.m)}/${p.a}`;
            return tipo === 'datahora' ? `${d} ${p2(p.h)}:${p2(p.mi)}` : d;
        }
        return String(v);
    }
    // Número de série do Excel (dias desde 30/12/1899), sem fuso
    function serialExcel(v, comHora) {
        const p = partesData(v);
        if (!p) return null;
        const dias = Date.UTC(p.a, p.m - 1, p.d) / 86400000 + 25569;
        return comHora ? dias + (p.h * 3600 + p.mi * 60 + p.s) / 86400 : dias;
    }

    function colunasDe(def) {
        return (Array.isArray(def && def.colunas) ? def.colunas : []).map((c, i) => Object.assign({ id: 'c' + i, titulo: '', tipo: 'texto' }, c));
    }
    function linhasDe(def) { return Array.isArray(def && def.linhas) ? def.linhas : []; }
    const valorDe = (l, c) => (l == null ? null : typeof c.valor === 'function' ? c.valor(l) : l[c.id]);

    // Totais: os de def.totais têm prioridade; senão calcula por coluna (soma/média/contagem)
    function calcularTotais(def) {
        const cols = colunasDe(def), linhas = linhasDe(def);
        const dados = (def && def.totais && typeof def.totais === 'object') ? def.totais : {};
        const out = {};
        let algum = false;
        cols.forEach(c => {
            if (Object.prototype.hasOwnProperty.call(dados, c.id)) { out[c.id] = dados[c.id]; algum = true; return; }
            if (!c.total) return;
            algum = true;
            if (c.total === 'contagem') { out[c.id] = linhas.filter(l => { const v = valorDe(l, c); return v != null && v !== ''; }).length; return; }
            const ns = linhas.map(l => num(valorDe(l, c))).filter(n => n != null);
            const soma = ns.reduce((s, n) => s + n, 0);
            out[c.id] = c.total === 'media' ? (ns.length ? soma / ns.length : null) : soma;
        });
        return algum ? out : null;
    }
    const tipoTotal = (c) => (c.total === 'contagem' ? 'numero' : c.tipo);
    const colTotal = (c) => Object.assign({}, c, { tipo: tipoTotal(c), casas: c.total === 'contagem' ? 0 : c.casas });

    // ---------------------------------------------------------------------
    // ZIP (sem compressão) e planilha .xlsx. Cópia do erp-setores.js, com
    // tipos de coluna (número, moeda, data) e linha de totais.
    // ---------------------------------------------------------------------
    const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
    const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    function zipBytes(files) {
        const enc = new TextEncoder(); const parts = []; const cen = []; let off = 0;
        const u16 = (v) => [v & 0xFF, (v >>> 8) & 0xFF]; const u32 = (v) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];
        files.forEach(f => {
            const name = enc.encode(f.nome); const data = typeof f.dados === 'string' ? enc.encode(f.dados) : f.dados; const crc = crc32(data);
            const loc = [].concat(u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0));
            parts.push(new Uint8Array(loc), name, data);
            cen.push(new Uint8Array([].concat(u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(off))), name);
            off += loc.length + name.length + data.length;
        });
        const cenSize = cen.reduce((s, p) => s + p.length, 0);
        const end = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(cenSize), u32(off), u16(0)));
        const all = parts.concat(cen, [end]);
        const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
        let pos = 0; all.forEach(p => { out.set(p, pos); pos += p.length; });
        return out;
    }
    function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
    // Estilos: 0 padrão, 1 negrito, 2 número 2 casas, 3 inteiro, 4 moeda, 5 data, 6 data e hora,
    // 7 negrito número, 8 negrito inteiro, 9 negrito moeda, 10 negrito data, 11 título
    const ESTILOS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + '<numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="dd/mm/yyyy\\ hh:mm"/></numFmts>'
        + '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>'
        + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFEFEF"/><bgColor indexed="64"/></patternFill></fill></fills>'
        + '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>'
        + '<cellXfs count="12"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/>'
        + '<xf numFmtId="4" applyNumberFormat="1"/><xf numFmtId="3" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf numFmtId="166" applyNumberFormat="1"/>'
        + '<xf numFmtId="4" fontId="1" fillId="2" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="3" fontId="1" fillId="2" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="1" fillId="2" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="165" fontId="1" fillId="2" applyNumberFormat="1" applyFont="1" applyFill="1"/>'
        + '<xf fontId="2" applyFont="1"/></cellXfs></styleSheet>';
    function celula(ref, v, col, negrito) {
        const tipo = (col && col.tipo) || 'texto';
        const txt = (t, s) => `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ''}><is><t xml:space="preserve">${xmlEsc(t)}</t></is></c>`;
        if (v == null || v === '') return negrito ? `<c r="${ref}" s="1"/>` : '';
        if (tipo === 'numero' || tipo === 'moeda') {
            const n = num(v);
            if (n == null) return txt(v, negrito ? 1 : 0);
            const inteiro = col.casas === 0 || (col.casas == null && Number.isInteger(n) && tipo === 'numero');
            const s = tipo === 'moeda' ? (negrito ? 9 : 4) : inteiro ? (negrito ? 8 : 3) : (negrito ? 7 : 2);
            return `<c r="${ref}" s="${s}"><v>${n}</v></c>`;
        }
        if (tipo === 'data' || tipo === 'datahora') {
            const n = serialExcel(v, tipo === 'datahora');
            if (n == null) return txt(v, negrito ? 1 : 0);
            return `<c r="${ref}" s="${negrito ? 10 : tipo === 'data' ? 5 : 6}"><v>${Math.round(n * 1e6) / 1e6}</v></c>`;
        }
        return txt(v, negrito ? 1 : 0);
    }
    function folhaDados(def) {
        const cols = colunasDe(def), linhas = linhasDe(def), tot = calcularTotais(def);
        const rows = [];
        rows.push(`<row r="1">${cols.map((c, i) => celula(colName(i) + 1, c.titulo || c.id, null, true)).join('')}</row>`);
        linhas.forEach((l, li) => { const r = li + 2; rows.push(`<row r="${r}">${cols.map((c, i) => celula(colName(i) + r, valorDe(l, c), c, false)).join('')}</row>`); });
        if (tot) {
            const r = linhas.length + 2;
            const primeiraSemTotal = cols.findIndex(c => tot[c.id] == null);
            rows.push(`<row r="${r}">${cols.map((c, i) => {
                if (tot[c.id] != null) return celula(colName(i) + r, tot[c.id], colTotal(c), true);
                return celula(colName(i) + r, i === primeiraSemTotal ? 'Total' : '', null, true);
            }).join('')}</row>`);
        }
        const amostra = [cols.map(c => c.titulo || c.id)].concat(linhas.slice(0, 300).map(l => cols.map(c => formatar(valorDe(l, c), c))));
        const larg = cols.map((c, i) => Math.min(60, Math.max(9, ...amostra.map(r => String(r[i] == null ? '' : r[i]).length + 2))));
        const ref = `A1:${colName(Math.max(0, cols.length - 1))}${Math.max(1, linhas.length + 1)}`;
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
            + (cols.length ? `<cols>${larg.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '')
            + `<sheetData>${rows.join('')}</sheetData>`
            + (linhas.length && cols.length ? `<autoFilter ref="${ref}"/>` : '')
            + '</worksheet>';
    }
    function folhaSobre(def) {
        const info = [['Relatório', def.titulo || 'Relatório']];
        if (def.subtitulo) info.push(['Detalhe', def.subtitulo]);
        Object.entries(filtrosDe(def)).forEach(([k, v]) => info.push([k, v]));
        info.push(['Empresa', marca().empresa]);
        info.push(['Gerado por', userNome()]);
        info.push(['Gerado em', formatar(nowBR(), { tipo: 'datahora' })]);
        info.push(['Linhas', String(linhasDe(def).length)]);
        if (def.nota) info.push(['Observação', def.nota]);
        const rows = info.map((r, i) => `<row r="${i + 1}">${celula('A' + (i + 1), r[0], null, true)}${celula('B' + (i + 1), r[1], null, false)}</row>`).join('');
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            + '<cols><col min="1" max="1" width="18" customWidth="1"/><col min="2" max="2" width="70" customWidth="1"/></cols>'
            + `<sheetData>${rows}</sheetData></worksheet>`;
    }
    const nomeAba = (s, padrao) => xmlEsc(String(s || padrao).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || padrao);
    function planilhaBytes(def) {
        def = def || {};
        const aba = nomeAba(def.aba || def.titulo, 'Dados');
        const aba2 = aba === 'Filtros' ? 'Sobre' : 'Filtros';
        return zipBytes([
            { nome: '[Content_Types].xml', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
            { nome: '_rels/.rels', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
            { nome: 'xl/workbook.xml', dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${aba}" sheetId="1" r:id="rId1"/><sheet name="${aba2}" sheetId="2" r:id="rId2"/></sheets></workbook>` },
            { nome: 'xl/_rels/workbook.xml.rels', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
            { nome: 'xl/styles.xml', dados: ESTILOS },
            { nome: 'xl/worksheets/sheet1.xml', dados: folhaDados(def) },
            { nome: 'xl/worksheets/sheet2.xml', dados: folhaSobre(def) }
        ]);
    }
    function planilha(def) { return new Blob([planilhaBytes(def)], { type: XLSX_MIME }); }

    function csvTexto(def) {
        const cols = colunasDe(def), linhas = linhasDe(def), tot = calcularTotais(def);
        const q = (x) => { const s = String(x == null ? '' : x); return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
        const out = [cols.map(c => q(c.titulo || c.id)).join(';')];
        linhas.forEach(l => out.push(cols.map(c => q(formatar(valorDe(l, c), c))).join(';')));
        if (tot) { const i0 = cols.findIndex(c => tot[c.id] == null); out.push(cols.map((c, i) => q(tot[c.id] != null ? formatar(tot[c.id], colTotal(c)) : i === i0 ? 'Total' : '')).join(';')); }
        return '\ufeff' + out.join('\r\n');
    }

    // ---------------------------------------------------------------------
    // Marca, filtros e página A4
    // ---------------------------------------------------------------------
    function safeUrl(u) {
        const s = String(u || '').trim();
        if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[a-z0-9+/=]+$/i.test(s)) return s;
        if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
        if (/^(\.\.\/|\/)[\w./-]+$/.test(s)) return s;
        return '';
    }
    function marca() {
        const M = W.AWMarca || AW.marca || null;
        const t = W.AWTenant || {};
        const m = t.marca || {};
        let nome = m.nome || t.nome || '', cor = '', rodape = m.rodape || '', logo = safeUrl(m.logoUrl), sistema = (W.AW_PRODUTO && W.AW_PRODUTO.nome) || 'Controladoria';
        try {
            if (M) {
                if (typeof M.nome === 'function') nome = M.nome() || nome;
                if (typeof M.sistema === 'function') sistema = M.sistema() || sistema;
                if (typeof M.cor === 'function') cor = M.cor() || '';
                if (typeof M.rodapeImpressao === 'function') rodape = M.rodapeImpressao() || rodape;
                if (typeof M.logoUrl === 'function') logo = safeUrl(M.logoUrl('escuro')) || logo;
            }
        } catch (e) { /* usa o que tiver */ }
        if (!/^#[0-9a-f]{3,8}$/i.test(cor)) cor = /^#[0-9a-f]{3,8}$/i.test(m.cor || '') ? m.cor : '#c2413b';
        return { empresa: nome || sistema, sistema, cor, rodape, logo };
    }
    function filtrosDe(def) {
        const f = (def && def.filtros && typeof def.filtros === 'object') ? def.filtros : {};
        const out = {};
        Object.keys(f).forEach(k => { const v = f[k]; if (v != null && String(v).trim() !== '') out[k] = String(v); });
        return out;
    }
    const PRINT_CSS = `
        *{box-sizing:border-box}
        html,body{margin:0;padding:0}
        body{font-family:Inter,Arial,Helvetica,sans-serif;color:#111;font-size:11px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
        .awr-p-head{display:flex;align-items:center;gap:12px;border-bottom:2px solid var(--c);padding:0 0 8px;margin:0 0 8px}
        .awr-p-head img{max-height:40px;max-width:150px;object-fit:contain}
        .awr-p-head .em{font-weight:700;font-size:14px}
        .awr-p-head .si{color:#555;font-size:10.5px}
        .awr-p-head .tt{margin-left:auto;text-align:right}
        .awr-p-head h1{font-size:15px;margin:0}
        .awr-p-head .sub{color:#555;font-size:10.5px;margin-top:2px}
        .awr-p-filtros{display:flex;flex-wrap:wrap;gap:4px 14px;margin:0 0 8px;padding:5px 8px;border:1px solid #ddd;border-radius:3px;background:#f7f7f7;font-size:10.5px}
        .awr-p-filtros b{color:#444;font-weight:600}
        table{width:100%;border-collapse:collapse}
        thead{display:table-header-group} tfoot{display:table-row-group}
        th,td{border:1px solid #c8c8c8;padding:3px 5px;text-align:left;vertical-align:top}
        th{background:#efefef;font-weight:700;font-size:10.5px}
        tr{page-break-inside:avoid;break-inside:avoid}
        td.n,th.n{text-align:right;white-space:nowrap}
        tfoot td{font-weight:700;background:#f4f4f4}
        .awr-p-vazio{padding:18px;text-align:center;color:#666;border:1px dashed #bbb}
        .awr-p-nota{margin-top:8px;color:#444;font-size:10.5px}
        .awr-p-foot{margin-top:10px;border-top:1px solid #ccc;padding-top:4px;color:#666;font-size:9.5px;display:flex;gap:10px;justify-content:space-between}
        @media screen{body{padding:12mm 11mm}}`;
    const numerica = (c) => c.tipo === 'numero' || c.tipo === 'moeda';
    function cabecalhoHtml(def, mk) {
        const M = W.AWMarca || AW.marca || null;
        try {
            if (M && typeof M.cabecalhoImpressaoHtml === 'function') {
                const h = M.cabecalhoImpressaoHtml({ titulo: def.titulo || 'Relatório', subtitulo: def.subtitulo || mk.sistema });
                if (h) return h;
            }
        } catch (e) { /* cabeçalho local */ }
        return `<div class="awr-p-head">${mk.logo ? `<img src="${esc(mk.logo)}" alt="">` : ''}<div><div class="em">${esc(mk.empresa)}</div><div class="si">${esc(mk.sistema)}</div></div><div class="tt"><h1>${esc(def.titulo || 'Relatório')}</h1>${def.subtitulo ? `<div class="sub">${esc(def.subtitulo)}</div>` : ''}</div></div>`;
    }
    function tabelaHtml(def, opt) {
        const o = opt || {};
        const cols = colunasDe(def), linhas = linhasDe(def), tot = calcularTotais(def);
        const lim = o.limite || Infinity;
        if (!linhas.length) return `<div class="${o.tela ? 'awr-vazio' : 'awr-p-vazio'}">Nenhum registro para os filtros escolhidos.</div>`;
        const cls = (c) => (numerica(c) ? ' class="n"' : '');
        const i0 = tot ? cols.findIndex(c => tot[c.id] == null) : -1;
        return `<table${o.tela ? ' class="awr-grid sx-grid"' : ''}><thead><tr>${cols.map(c => `<th${cls(c)}>${esc(c.titulo || c.id)}</th>`).join('')}</tr></thead>`
            + `<tbody>${linhas.slice(0, lim).map(l => `<tr>${cols.map(c => `<td${cls(c)}>${esc(formatar(valorDe(l, c), c))}</td>`).join('')}</tr>`).join('')}`
            + (linhas.length > lim ? `<tr><td colspan="${cols.length}" class="awr-mais">Mostrando ${lim} de ${linhas.length} linhas. O PDF, o Excel e o CSV trazem todas.</td></tr>` : '')
            + '</tbody>'
            + (tot ? `<tfoot><tr>${cols.map((c, i) => `<td${cls(c)}>${tot[c.id] != null ? esc(formatar(tot[c.id], colTotal(c))) : i === i0 ? 'Total' : ''}</td>`).join('')}</tr></tfoot>` : '')
            + '</table>';
    }
    function html(def) {
        def = def || {};
        const mk = marca();
        const cols = colunasDe(def);
        const paisagem = def.orientacao === 'paisagem' || (def.orientacao !== 'retrato' && cols.length > 8);
        const quando = formatar(nowBR(), { tipo: 'datahora' });
        const rodape = `${mk.empresa} · ${def.titulo || 'Relatório'} · gerado por ${userNome()} em ${quando}`;
        const f = filtrosDe(def);
        const filtros = Object.keys(f).length ? `<div class="awr-p-filtros">${Object.entries(f).map(([k, v]) => `<span><b>${esc(k)}:</b> ${esc(v)}</span>`).join('')}</div>` : '';
        const pagina = `@page{size:A4 ${paisagem ? 'landscape' : 'portrait'};margin:12mm 10mm 14mm;`
            + `@bottom-left{content:${cssStr(rodape)};font:8.5px Arial,Helvetica,sans-serif;color:#666}`
            + `@bottom-right{content:"Página " counter(page) " de " counter(pages);font:8.5px Arial,Helvetica,sans-serif;color:#666}}`;
        return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(def.titulo || 'Relatório')}</title>`
            + `<style>:root{--c:${mk.cor}}${PRINT_CSS}${pagina}</style></head><body>`
            + cabecalhoHtml(def, mk) + filtros + tabelaHtml(def)
            + (def.nota ? `<div class="awr-p-nota">${esc(def.nota)}</div>` : '')
            + `<div class="awr-p-foot"><span>${esc(rodape)}</span><span>${esc(linhasDe(def).length)} linha(s)${mk.rodape ? ' · ' + esc(mk.rodape) : ''}</span></div>`
            + '</body></html>';
    }

    // ---------------------------------------------------------------------
    // Saídas no navegador
    // ---------------------------------------------------------------------
    const nomeArq = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'relatorio';
    function baixar(nome, blob) {
        const d = doc(); if (!d) return;
        const a = d.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = nome;
        d.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
    }
    const nomePadrao = (def) => (def && def.titulo ? def.titulo : 'relatorio') + ' ' + today();
    function excel(def, nomeArquivo) { baixar(nomeArq(nomeArquivo || nomePadrao(def)) + '.xlsx', planilha(def)); }
    function csv(def, nomeArquivo) { baixar(nomeArq(nomeArquivo || nomePadrao(def)) + '.csv', new Blob([csvTexto(def)], { type: 'text/csv;charset=utf-8' })); }
    function imprimir(def) {
        const d = doc(); if (!d) return;
        const f = d.createElement('iframe');
        f.setAttribute('title', 'Impressão do relatório');
        f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
        d.body.appendChild(f);
        const fd = f.contentDocument;
        fd.open(); fd.write(html(def)); fd.close();
        const go = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Não foi possível abrir a impressão.', 'danger'); } setTimeout(() => f.remove(), 3000); };
        const imgs = [...fd.images];
        if (!imgs.length) { setTimeout(go, 200); return; }
        let n = imgs.length;
        const um = () => { if (--n <= 0) setTimeout(go, 100); };
        imgs.forEach(i => { if (i.complete) um(); else { i.onload = um; i.onerror = um; } });
        setTimeout(() => { if (n > 0) { n = 0; go(); } }, 2500);
    }

    // Janela na tela (sobreposição própria: funciona em qualquer página)
    let atual = null;
    function fechar() {
        const d = doc(); const ov = d && d.getElementById('awrJanela');
        if (ov) ov.remove();
        atual = null;
        if (d) d.removeEventListener('keydown', teclaJanela, true);
    }
    function teclaJanela(e) { if (e.key === 'Escape') { e.stopPropagation(); fechar(); } }
    function abrir(def) {
        const d = doc(); if (!d || !d.body) return;
        fechar();
        def = def || {};
        atual = def;
        const f = filtrosDe(def);
        const ov = d.createElement('div');
        ov.id = 'awrJanela';
        ov.className = 'awr-ov';
        ov.innerHTML = `<div class="awr-box" role="dialog" aria-modal="true" aria-label="${esc(def.titulo || 'Relatório')}">
            <div class="awr-head"><div class="awr-tt"><b>${esc(def.titulo || 'Relatório')}</b>${def.subtitulo ? `<small>${esc(def.subtitulo)}</small>` : ''}</div>
                <button type="button" class="awr-x" data-awr="fechar" title="Fechar (Esc)"><i class="fas fa-xmark"></i></button></div>
            ${Object.keys(f).length ? `<div class="awr-filtros">${Object.entries(f).map(([k, v]) => `<span><b>${esc(k)}:</b> ${esc(v)}</span>`).join('')}</div>` : ''}
            <div class="awr-corpo">${tabelaHtml(def, { tela: true, limite: 1000 })}${def.nota ? `<div class="awr-nota">${esc(def.nota)}</div>` : ''}</div>
            <div class="awr-foot"><span class="awr-cont">${esc(linhasDe(def).length)} linha(s)</span><span class="awr-grow"></span>
                <button type="button" class="sk-btn" data-awr="csv"><i class="fas fa-file-csv"></i> CSV</button>
                <button type="button" class="sk-btn" data-awr="excel"><i class="fas fa-file-excel"></i> Excel</button>
                <button type="button" class="sk-btn primary" data-awr="imprimir"><i class="fas fa-print"></i> Imprimir / PDF</button></div>
        </div>`;
        ov.addEventListener('click', (e) => {
            if (e.target === ov) return fechar();
            const b = e.target.closest('[data-awr]');
            if (!b || !atual) return;
            const a = b.dataset.awr;
            if (a === 'fechar') fechar();
            else if (a === 'csv') csv(atual);
            else if (a === 'excel') excel(atual);
            else if (a === 'imprimir') imprimir(atual);
        });
        d.body.appendChild(ov);
        d.addEventListener('keydown', teclaJanela, true);
        const x = ov.querySelector('[data-awr="imprimir"]'); if (x && x.focus) x.focus();
    }

    AW.relatorio = { __v: 1, abrir, imprimir, excel, csv, planilha, html, fechar, formatar, totais: calcularTotais, csvTexto, planilhaBytes };

    // ---------------------------------------------------------------------
    // Catálogo
    // ---------------------------------------------------------------------
    const catalogo = [];
    const ouvintes = new Set();
    const avisar = () => ouvintes.forEach(fn => { try { fn(); } catch (e) { /* segue */ } });
    function registrar(r) {
        if (!r || !r.id || typeof r.gerar !== 'function') throw new Error('Relatório precisa de id e gerar().');
        const def = Object.assign({ titulo: r.id, setor: 'Geral', modulo: 'relatorios', filtros: [] }, r);
        def.filtros = (Array.isArray(def.filtros) ? def.filtros : []).filter(x => x && x.id);
        const i = catalogo.findIndex(x => x.id === def.id);
        if (i > -1) catalogo[i] = def; else catalogo.push(def);
        avisar();
        return def;
    }
    function lista() { return catalogo.slice(); }
    function obter(id) { return catalogo.find(x => x.id === id) || null; }
    async function gerar(id, valores) {
        const r = obter(id);
        if (!r) throw new Error('Relatório não encontrado: ' + id);
        const def = await r.gerar(valores || {});
        return Object.assign({ titulo: r.titulo }, def || {});
    }
    AW.relatorios = Object.assign(AW.relatorios || {}, { registrar, lista, obter, gerar, aoMudar: (fn) => { ouvintes.add(fn); return () => ouvintes.delete(fn); } });

    // Sem navegador (testes no Node): para aqui
    if (!doc() || typeof doc().createElement !== 'function' || !W.addEventListener) return;

    // ---------------------------------------------------------------------
    // Dados: AW.dados (servidor) quando estiver em espelho; senão memória
    // ---------------------------------------------------------------------
    const arr = (g) => (Array.isArray(W[g]) ? W[g] : []);
    async function registros(colecao, global, { desde } = {}) {
        const D = AW.dados;
        if (D && D.pronto && typeof D.pronto.then === 'function') { try { await Promise.race([D.pronto, sleep(4000)]); } catch (e) { /* segue */ } }
        if (D && D.modo === 'espelho' && typeof D.listar === 'function' && (!D.colecoes || D.colecoes[colecao])) {
            try {
                const out = [];
                for (let pagina = 1; pagina <= 40; pagina++) {
                    const r = await D.listar(colecao, { desde: desde || undefined, pagina, tamanho: 500, ordem: '-atualizado_em' });
                    const ls = (r && r.linhas) || [];
                    out.push(...ls);
                    if (ls.length < 500 || (r && r.fonte && r.fonte !== 'tabela')) break;
                }
                return out;
            } catch (e) { /* cai na memória */ }
        }
        return arr(global);
    }
    const S = () => AW.setores || null;
    const pode = (mod, acao, fb) => { const s = S(); if (s && typeof s.pode === 'function') return s.pode(mod, acao, fb); return typeof fb === 'function' ? !!fb() : fb !== false; };
    const temModulo = (id) => { const t = W.AWTenant; if (!t || typeof t.temModulo !== 'function') return true; try { return t.temModulo(id) !== false; } catch (e) { return true; } };
    const isGestor = () => { const s = S(); return s && typeof s.isGestor === 'function' ? s.isGestor() : !!W.isAdmin; };
    const mins = (a, b) => { const x = Date.parse(a), y = Date.parse(b); return isNaN(x) || isNaN(y) ? null : Math.round((y - x) / 60000); };
    const dia = (s) => String(s || '').slice(0, 10);
    const noPeriodo = (s, p) => { const d = dia(s); if (!d) return false; return (!p || !p.de || d >= p.de) && (!p || !p.ate || d <= p.ate); };
    const fmtPeriodo = (p) => (p && (p.de || p.ate) ? `${p.de ? formatar(p.de, { tipo: 'data' }) : '...'} a ${p.ate ? formatar(p.ate, { tipo: 'data' }) : '...'}` : 'todo o período');
    const contem = (txt, q) => !q || norm(txt).includes(norm(q));
    const media = (ns) => { const v = ns.filter(n => n != null && !isNaN(n)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const r1 = (n) => (n == null ? null : Math.round(n * 10) / 10);
    const unicos = (vs) => [...new Set(vs.filter(Boolean).map(String))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const PERIODO = { id: 'periodo', rotulo: 'Período', tipo: 'periodo' };

    // ---- Pátio: permanência e tempo de doca ----
    registrar({
        id: 'patio.permanencia', titulo: 'Permanência no pátio e tempo de doca', setor: 'Pátio', modulo: 'patio',
        descricao: 'Espera até entrar, tempo na doca e permanência total de cada veículo.',
        pode: () => pode('patio', 'ver', true),
        filtros: [PERIODO, { id: 'empresa', rotulo: 'Empresa / transportadora', tipo: 'texto' },
            { id: 'local', rotulo: 'Local / doca', tipo: 'lista', opcoes: () => unicos(arr('patioData').map(t => t.localSpec || t.local)) }],
        gerar: async (v) => {
            const p = v.periodo || {};
            const ls = (await registros('caminhoes', 'patioData', { desde: p.de }))
                .filter(t => noPeriodo(t.chegada, p) && contem([t.empresa, t.transportadora].join(' '), v.empresa) && (!v.local || (t.localSpec || t.local) === v.local))
                .sort((a, b) => String(a.chegada).localeCompare(String(b.chegada)))
                .map(t => ({
                    data: t.chegada, placa: t.placa, empresa: t.empresa || t.transportadora || '', local: t.localSpec || t.local || '',
                    chegada: t.chegada, entrada: t.entrada, saida: t.saida, status: t.status,
                    espera: mins(t.chegada, t.entrada || t.chamadoEm), doca: mins(t.entrada, t.saida), total: mins(t.chegada, t.saida)
                }));
            return {
                titulo: 'Permanência no pátio e tempo de doca', subtitulo: 'Tempos em minutos',
                filtros: { 'Período': fmtPeriodo(p), 'Empresa': v.empresa, 'Local': v.local },
                colunas: [
                    { id: 'placa', titulo: 'Placa', total: 'contagem' }, { id: 'data', titulo: 'Data', tipo: 'data' }, { id: 'empresa', titulo: 'Empresa' },
                    { id: 'local', titulo: 'Local' }, { id: 'status', titulo: 'Situação' },
                    { id: 'chegada', titulo: 'Chegada', tipo: 'datahora' }, { id: 'entrada', titulo: 'Entrada', tipo: 'datahora' }, { id: 'saida', titulo: 'Saída', tipo: 'datahora' },
                    { id: 'espera', titulo: 'Espera (min)', tipo: 'numero', casas: 0, total: 'media' },
                    { id: 'doca', titulo: 'Na doca (min)', tipo: 'numero', casas: 0, total: 'media' },
                    { id: 'total', titulo: 'Permanência (min)', tipo: 'numero', casas: 0, total: 'media' }
                ],
                linhas: ls, nota: 'Totais: quantidade de veículos e médias de tempo.'
            };
        }
    });

    // ---- Recebimento: divergências por fornecedor ----
    registrar({
        id: 'recebimento.divergencias', titulo: 'Divergências por fornecedor', setor: 'Recebimento', modulo: 'mapas',
        descricao: 'Mapas cegos conferidos, itens com diferença entre a nota e a contagem, faltas e sobras.',
        pode: () => pode('mapas', 'ver', true),
        filtros: [PERIODO, { id: 'fornecedor', rotulo: 'Fornecedor', tipo: 'texto' }],
        gerar: async (v) => {
            const p = v.periodo || {};
            const mapas = (await registros('mapas', 'mapData', { desde: p.de })).filter(m => noPeriodo(m.date, p));
            const g = {};
            mapas.forEach(m => {
                const porForn = {};
                (Array.isArray(m.rows) ? m.rows : []).forEach(r => { const f = String(r.forn || 'SEM FORNECEDOR').trim() || 'SEM FORNECEDOR'; (porForn[f] = porForn[f] || []).push(r); });
                Object.entries(porForn).forEach(([f, rows]) => {
                    if (!contem(f, v.fornecedor)) return;
                    const x = g[f] = g[f] || { fornecedor: f, mapas: 0, comDiv: 0, itens: 0, itensDiv: 0, falta: 0, sobra: 0, pendentes: 0 };
                    x.mapas++;
                    let div = 0;
                    rows.forEach(r => {
                        const nf = num(r.qty_nf), real = num(r.qty);
                        if (nf == null || real == null) return;
                        x.itens++;
                        if (Math.abs(real - nf) > 1e-9) { div++; if (real < nf) x.falta += nf - real; else x.sobra += real - nf; }
                    });
                    x.itensDiv += div;
                    if (div || (m.divergence && m.divergence.reason)) x.comDiv++;
                    if (m.divergence && String(m.divergence.status || '').toUpperCase() === 'PENDENTE') x.pendentes++;
                });
            });
            const linhas = Object.values(g).map(x => Object.assign(x, { pct: x.mapas ? r1(x.comDiv / x.mapas * 100) : null }))
                .sort((a, b) => b.comDiv - a.comDiv || b.itensDiv - a.itensDiv || a.fornecedor.localeCompare(b.fornecedor, 'pt-BR'));
            return {
                titulo: 'Divergências por fornecedor', filtros: { 'Período': fmtPeriodo(p), 'Fornecedor': v.fornecedor },
                colunas: [
                    { id: 'fornecedor', titulo: 'Fornecedor' }, { id: 'mapas', titulo: 'Mapas', tipo: 'numero', casas: 0, total: 'soma' },
                    { id: 'comDiv', titulo: 'Mapas com divergência', tipo: 'numero', casas: 0, total: 'soma' }, { id: 'pct', titulo: '% com divergência', tipo: 'numero', casas: 1 },
                    { id: 'itensDiv', titulo: 'Itens divergentes', tipo: 'numero', casas: 0, total: 'soma' },
                    { id: 'falta', titulo: 'Falta (qtd.)', tipo: 'numero', total: 'soma' }, { id: 'sobra', titulo: 'Sobra (qtd.)', tipo: 'numero', total: 'soma' },
                    { id: 'pendentes', titulo: 'Pendentes', tipo: 'numero', casas: 0, total: 'soma' }
                ],
                linhas, nota: 'Falta e sobra somam as quantidades na unidade de cada item (unidades diferentes ficam somadas juntas).'
            };
        }
    });

    // ---- Almoxarifado: saldo e movimentos (só com as migrações 009 e 011) ----
    const semEstoque = () => !(AW.dados && typeof AW.dados.disponivel === 'function' && AW.dados.disponivel('estoque'));
    const MSG_ESTOQUE = 'Disponível depois da atualização do servidor (migrações 009 e 011).';
    const nomeProduto = (id) => { const p = arr('productsData').find(x => x.id === id || String(x.codigo) === String(id)); return p ? (p.nome || p.descricao || id) : id; };
    const nomeLocal = (id) => { const l = arr('estoqueLocaisData').find(x => x.id === id); return l ? (l.nome || id) : (id || ''); };
    registrar({
        id: 'almoxarifado.saldo', titulo: 'Saldo de estoque', setor: 'Almoxarifado', modulo: 'requisicoes',
        descricao: 'Saldo atual por produto e local. ' + MSG_ESTOQUE.replace('Disponível', 'Só aparece com dados'),
        pode: () => pode('estoque', 'ver', () => pode('requisicoes', 'atender', isGestor)),
        filtros: [{ id: 'produto', rotulo: 'Produto', tipo: 'texto' }],
        gerar: async (v) => {
            if (semEstoque()) throw new Error(MSG_ESTOQUE);
            const ls = (await AW.dados.saldoEstoque({})) || [];
            const linhas = ls.map(s => ({ produto: nomeProduto(s.produto_id), codigo: s.produto_id, local: nomeLocal(s.local_id), saldo: num(s.saldo) }))
                .filter(x => contem(x.produto + ' ' + x.codigo, v.produto)).sort((a, b) => String(a.produto).localeCompare(String(b.produto), 'pt-BR'));
            return {
                titulo: 'Saldo de estoque', subtitulo: 'Posição em ' + formatar(nowBR(), { tipo: 'datahora' }), filtros: { 'Produto': v.produto },
                colunas: [{ id: 'produto', titulo: 'Produto', total: 'contagem' }, { id: 'codigo', titulo: 'Código' }, { id: 'local', titulo: 'Local' }, { id: 'saldo', titulo: 'Saldo', tipo: 'numero', total: 'soma' }],
                linhas
            };
        }
    });
    registrar({
        id: 'almoxarifado.movimentos', titulo: 'Movimentos de estoque', setor: 'Almoxarifado', modulo: 'requisicoes',
        descricao: 'Entradas, saídas e ajustes no período.',
        pode: () => pode('estoque', 'ver', () => pode('requisicoes', 'atender', isGestor)),
        filtros: [PERIODO, { id: 'tipo', rotulo: 'Tipo', tipo: 'lista', opcoes: [{ valor: 'entrada', rotulo: 'Entrada' }, { valor: 'saida', rotulo: 'Saída' }, { valor: 'ajuste', rotulo: 'Ajuste' }] }],
        gerar: async (v) => {
            if (semEstoque() || typeof AW.dados.movimentosEstoque !== 'function') throw new Error(MSG_ESTOQUE);
            const p = v.periodo || {};
            const out = [];
            for (let pagina = 1; pagina <= 40; pagina++) {
                const r = await AW.dados.movimentosEstoque({ desde: p.de, ate: p.ate, tipo: v.tipo || undefined, pagina, tamanho: 500 });
                const ls = (r && r.linhas) || [];
                out.push(...ls);
                if (ls.length < 500) break;
            }
            const linhas = out.filter(m => (!v.tipo || m.tipo === v.tipo) && noPeriodo(m.quando, p)).map(m => ({
                quando: m.quando, produto: nomeProduto(m.produto_id), local: nomeLocal(m.local_id), tipo: ({ entrada: 'Entrada', saida: 'Saída', ajuste: 'Ajuste' })[m.tipo] || m.tipo,
                quantidade: num(m.quantidade), origem: [m.origem, m.origem_id].filter(Boolean).join(' '), por: m.por
            }));
            return {
                titulo: 'Movimentos de estoque', filtros: { 'Período': fmtPeriodo(p), 'Tipo': v.tipo },
                colunas: [{ id: 'quando', titulo: 'Quando', tipo: 'datahora' }, { id: 'produto', titulo: 'Produto', total: 'contagem' }, { id: 'local', titulo: 'Local' }, { id: 'tipo', titulo: 'Tipo' },
                    { id: 'quantidade', titulo: 'Quantidade', tipo: 'numero', total: 'soma' }, { id: 'origem', titulo: 'Origem' }, { id: 'por', titulo: 'Por' }],
                linhas
            };
        }
    });

    // ---- Compras: aprovadas por centro de custo ----
    const totalCompra = (c) => { const e = (c.cotacoes || []).find(x => x.escolhida); const ve = e ? num(e.valor) : null; if (ve) return ve; const t = num(c.total); if (t != null) return t; return (c.itens || []).reduce((s, i) => s + (num(i.qtd) || 0) * (num(i.valorUnit) || 0), 0); };
    registrar({
        id: 'compras.aprovadas', titulo: 'Compras aprovadas por centro de custo', setor: 'Compras', modulo: 'requisicoes',
        descricao: 'Solicitações aprovadas (inclusive já compradas e recebidas) no período, agrupadas ou detalhadas.',
        pode: () => pode('requisicoes', 'comprar', isGestor) || pode('relatorios', 'ver', false),
        filtros: [PERIODO, { id: 'centro', rotulo: 'Centro de custo', tipo: 'texto' },
            { id: 'visao', rotulo: 'Visão', tipo: 'lista', opcoes: [{ valor: '', rotulo: 'Por centro de custo' }, { valor: 'detalhe', rotulo: 'Detalhada (uma linha por compra)' }] }],
        gerar: async (v) => {
            const p = v.periodo || {};
            const ok = ['APROVADA', 'COMPRADA', 'RECEBIDA'];
            const cs = (await registros('compras', 'comprasData', { desde: p.de }))
                .filter(c => ok.includes(c.status) && noPeriodo(c.aprovadaEm || c.data, p) && contem(c.centroCusto, v.centro));
            const filtros = { 'Período (aprovação)': fmtPeriodo(p), 'Centro de custo': v.centro };
            if (v.visao === 'detalhe') {
                return {
                    titulo: 'Compras aprovadas', subtitulo: 'Detalhada', filtros,
                    colunas: [{ id: 'numero', titulo: 'Nº', tipo: 'numero', casas: 0 }, { id: 'aprovada', titulo: 'Aprovada em', tipo: 'datahora' }, { id: 'cc', titulo: 'Centro de custo' },
                        { id: 'setor', titulo: 'Setor' }, { id: 'solicitante', titulo: 'Solicitante' }, { id: 'fornecedor', titulo: 'Fornecedor' }, { id: 'situacao', titulo: 'Situação' },
                        { id: 'valor', titulo: 'Valor', tipo: 'moeda', total: 'soma' }],
                    linhas: cs.sort((a, b) => String(a.aprovadaEm || a.data).localeCompare(String(b.aprovadaEm || b.data))).map(c => ({
                        numero: c.numero, aprovada: c.aprovadaEm || c.data, cc: c.centroCusto || '---', setor: c.setor, solicitante: String(c.solicitante || '').toUpperCase(),
                        fornecedor: c.fornecedorSugerido || (c.cotacoes || []).filter(x => x.escolhida).map(x => x.fornecedor).join(', '), situacao: ({ APROVADA: 'Aprovada', COMPRADA: 'Pedido emitido', RECEBIDA: 'Recebida' })[c.status], valor: totalCompra(c)
                    }))
                };
            }
            const g = {};
            cs.forEach(c => { const k = String(c.centroCusto || '').trim() || 'SEM CENTRO DE CUSTO'; const x = g[k] = g[k] || { cc: k, qtd: 0, valor: 0 }; x.qtd++; x.valor += totalCompra(c) || 0; });
            const linhas = Object.values(g).map(x => Object.assign(x, { medio: x.qtd ? x.valor / x.qtd : null })).sort((a, b) => b.valor - a.valor);
            const soma = linhas.reduce((s, x) => s + x.valor, 0), qtd = linhas.reduce((s, x) => s + x.qtd, 0);
            return {
                titulo: 'Compras aprovadas por centro de custo', filtros,
                colunas: [{ id: 'cc', titulo: 'Centro de custo' }, { id: 'qtd', titulo: 'Compras', tipo: 'numero', casas: 0, total: 'soma' },
                    { id: 'valor', titulo: 'Valor total', tipo: 'moeda', total: 'soma' }, { id: 'medio', titulo: 'Valor médio', tipo: 'moeda' }],
                linhas, totais: { medio: qtd ? soma / qtd : null }
            };
        }
    });

    // ---- Manutenção: SLA e tempo médio de reparo ----
    const FECHADO = (s) => s === 'CONCLUIDO' || s === 'CANCELADO';
    function slaChamado(c) {
        const prazo = (num(c.slaHoras) || 24) * 60;
        const fim = FECHADO(c.status) ? (c.concluidoEm || nowBR()) : nowBR();
        let pausa = num(c.pausaMin) || 0;
        if (c.status === 'AGUARDANDO' && c.pausaDesde) pausa += Math.max(0, mins(c.pausaDesde, nowBR()) || 0);
        const usado = Math.max(0, (mins(c.abertoEm, fim) || 0) - pausa);
        return { prazo, usado, estourado: usado > prazo };
    }
    registrar({
        id: 'manutencao.sla', titulo: 'Chamados: prazo (SLA) e tempo médio de reparo', setor: 'Manutenção', modulo: 'chamados',
        descricao: 'Chamados abertos no período por área: no prazo, fora do prazo e tempo médio até concluir (MTTR).',
        pode: () => pode('chamados', 'ver', true),
        filtros: [PERIODO, { id: 'area', rotulo: 'Área', tipo: 'lista', opcoes: () => unicos(arr('chamadosData').map(c => c.area)) },
            { id: 'visao', rotulo: 'Visão', tipo: 'lista', opcoes: [{ valor: '', rotulo: 'Por área' }, { valor: 'detalhe', rotulo: 'Detalhada (uma linha por chamado)' }] }],
        gerar: async (v) => {
            const p = v.periodo || {};
            const cs = (await registros('chamados', 'chamadosData', { desde: p.de }))
                .filter(c => c.status !== 'CANCELADO' && noPeriodo(c.abertoEm, p) && (!v.area || c.area === v.area));
            const filtros = { 'Período (abertura)': fmtPeriodo(p), 'Área': v.area };
            const reparoH = (c) => (c.status === 'CONCLUIDO' && c.concluidoEm ? r1((mins(c.inicioEm || c.abertoEm, c.concluidoEm) - (num(c.pausaMin) || 0)) / 60) : null);
            if (v.visao === 'detalhe') {
                return {
                    titulo: 'Chamados: prazo (SLA)', subtitulo: 'Detalhada', filtros,
                    colunas: [{ id: 'numero', titulo: 'Nº', tipo: 'numero', casas: 0, total: 'contagem' }, { id: 'aberto', titulo: 'Aberto em', tipo: 'datahora' }, { id: 'titulo', titulo: 'Título' },
                        { id: 'area', titulo: 'Área' }, { id: 'prioridade', titulo: 'Prioridade' }, { id: 'situacao', titulo: 'Situação' }, { id: 'prazoH', titulo: 'Prazo (h)', tipo: 'numero' },
                        { id: 'sla', titulo: 'SLA' }, { id: 'concluido', titulo: 'Concluído em', tipo: 'datahora' }, { id: 'reparo', titulo: 'Reparo (h)', tipo: 'numero', casas: 1, total: 'media' }],
                    linhas: cs.sort((a, b) => String(a.abertoEm).localeCompare(String(b.abertoEm))).map(c => {
                        const s = slaChamado(c);
                        return { numero: c.numero, aberto: c.abertoEm, titulo: c.titulo, area: c.area, prioridade: c.prioridade, situacao: c.status, prazoH: num(c.slaHoras) || 24,
                            sla: FECHADO(c.status) ? (s.estourado ? 'Fora do prazo' : 'No prazo') : (s.estourado ? 'Estourado' : 'No prazo'), concluido: c.concluidoEm, reparo: reparoH(c) };
                    })
                };
            }
            const g = {};
            cs.forEach(c => {
                const k = c.area || 'SEM ÁREA';
                const x = g[k] = g[k] || { area: k, abertos: 0, concluidos: 0, noPrazo: 0, fora: 0, emAberto: 0, estourados: 0, reparos: [] };
                const s = slaChamado(c);
                x.abertos++;
                if (c.status === 'CONCLUIDO') { x.concluidos++; if (s.estourado) x.fora++; else x.noPrazo++; const rp = reparoH(c); if (rp != null) x.reparos.push(rp); }
                else { x.emAberto++; if (s.estourado) x.estourados++; }
            });
            const linhas = Object.values(g).map(x => ({ area: x.area, abertos: x.abertos, concluidos: x.concluidos, noPrazo: x.noPrazo, fora: x.fora,
                pct: x.concluidos ? r1(x.noPrazo / x.concluidos * 100) : null, emAberto: x.emAberto, estourados: x.estourados, mttr: r1(media(x.reparos)) }))
                .sort((a, b) => b.abertos - a.abertos);
            const tc = linhas.reduce((s, x) => s + x.concluidos, 0), tn = linhas.reduce((s, x) => s + x.noPrazo, 0);
            const todos = Object.values(g).reduce((a, x) => a.concat(x.reparos), []);
            return {
                titulo: 'Chamados: prazo (SLA) e tempo médio de reparo', filtros,
                colunas: [{ id: 'area', titulo: 'Área' }, { id: 'abertos', titulo: 'Abertos no período', tipo: 'numero', casas: 0, total: 'soma' },
                    { id: 'concluidos', titulo: 'Concluídos', tipo: 'numero', casas: 0, total: 'soma' }, { id: 'noPrazo', titulo: 'No prazo', tipo: 'numero', casas: 0, total: 'soma' },
                    { id: 'fora', titulo: 'Fora do prazo', tipo: 'numero', casas: 0, total: 'soma' }, { id: 'pct', titulo: '% no prazo', tipo: 'numero', casas: 1 },
                    { id: 'emAberto', titulo: 'Ainda abertos', tipo: 'numero', casas: 0, total: 'soma' }, { id: 'estourados', titulo: 'Abertos e estourados', tipo: 'numero', casas: 0, total: 'soma' },
                    { id: 'mttr', titulo: 'Tempo médio de reparo (h)', tipo: 'numero', casas: 1 }],
                linhas, totais: { pct: tc ? r1(tn / tc * 100) : null, mttr: r1(media(todos)) },
                nota: 'Tempo de reparo: do início do atendimento (ou da abertura) até a conclusão, sem as pausas aguardando peça ou terceiro.'
            };
        }
    });

    // ---- Portaria: visitantes ----
    registrar({
        id: 'portaria.visitantes', titulo: 'Visitantes e prestadores', setor: 'Portaria', modulo: 'portaria',
        descricao: 'Entradas e saídas da portaria de pessoas no período.',
        pode: () => pode('portaria', 'ver', true),
        filtros: [PERIODO, { id: 'empresa', rotulo: 'Empresa / nome', tipo: 'texto' },
            { id: 'situacao', rotulo: 'Situação', tipo: 'lista', opcoes: [{ valor: '', rotulo: 'Todas' }, { valor: 'DENTRO', rotulo: 'Ainda dentro' }, { valor: 'SAIU', rotulo: 'Já saiu' }] }],
        gerar: async (v) => {
            const p = v.periodo || {};
            const vs = (await registros('visitas', 'visitasData', { desde: p.de }))
                .filter(x => noPeriodo(x.entrada, p) && contem([x.nome, x.empresa].join(' '), v.empresa) && (!v.situacao || x.status === v.situacao))
                .sort((a, b) => String(a.entrada).localeCompare(String(b.entrada)));
            return {
                titulo: 'Visitantes e prestadores', filtros: { 'Período': fmtPeriodo(p), 'Empresa / nome': v.empresa, 'Situação': ({ DENTRO: 'Ainda dentro', SAIU: 'Já saiu' })[v.situacao] },
                colunas: [{ id: 'entrada', titulo: 'Entrada', tipo: 'datahora' }, { id: 'saida', titulo: 'Saída', tipo: 'datahora' }, { id: 'nome', titulo: 'Nome', total: 'contagem' },
                    { id: 'documento', titulo: 'Documento' }, { id: 'empresa', titulo: 'Empresa' }, { id: 'tipo', titulo: 'Tipo' }, { id: 'destino', titulo: 'Destino' },
                    { id: 'autorizado', titulo: 'Autorizado por' }, { id: 'tempo', titulo: 'Permanência (min)', tipo: 'numero', casas: 0, total: 'media' }],
                linhas: vs.map(x => ({ entrada: x.entrada, saida: x.saida, nome: x.nome, documento: x.documento, empresa: x.empresa, tipo: x.tipo, destino: x.setorDestino,
                    autorizado: x.autorizadoPor, tempo: x.saida ? mins(x.entrada, x.saida) : null }))
            };
        }
    });

    // ---------------------------------------------------------------------
    // Tela "Central de relatórios"
    // ---------------------------------------------------------------------
    const visiveis = () => catalogo.filter(r => temModulo(r.modulo) && (typeof r.pode !== 'function' || (() => { try { return r.pode() !== false; } catch (e) { return true; } })()));
    const val = (id) => { const e = doc().getElementById(id); return e ? String(e.value == null ? '' : e.value).trim() : ''; };
    const opcoesDe = (f) => { let o = typeof f.opcoes === 'function' ? f.opcoes() : f.opcoes; o = Array.isArray(o) ? o : []; return o.map(x => (x && typeof x === 'object') ? { valor: String(x.valor == null ? '' : x.valor), rotulo: String(x.rotulo == null ? x.valor : x.rotulo) } : { valor: String(x), rotulo: String(x) }); };
    const ultimos = {};
    function campoFiltro(r, f, i) {
        const k = `awrF_${i}`, u = (ultimos[r.id] || {})[f.id];
        if (f.tipo === 'periodo') {
            const pv = u || { de: addDays(today(), -29), ate: today() };
            return `<div class="sk-field awr-per"><span>${esc(f.rotulo || 'Período')}</span><div class="awr-per-l"><input type="date" id="${k}_de" value="${esc(pv.de || '')}" aria-label="De"><em>a</em><input type="date" id="${k}_ate" value="${esc(pv.ate || '')}" aria-label="Até"></div>
                <div class="awr-atalhos">${[[7, '7 dias'], [30, '30 dias'], [90, '90 dias']].map(([n, t]) => `<button type="button" class="sk-btn sm" data-awrdias="${n}" data-awrk="${k}">${t}</button>`).join('')}<button type="button" class="sk-btn sm" data-awrmes="${k}">Este mês</button></div></div>`;
        }
        if (f.tipo === 'lista') {
            const ops = opcoesDe(f);
            const temVazio = ops.some(o => o.valor === '');
            return `<label class="sk-field"><span>${esc(f.rotulo || f.id)}</span><select id="${k}">${temVazio ? '' : '<option value="">Todos</option>'}${ops.map(o => `<option value="${esc(o.valor)}"${String(u || '') === o.valor ? ' selected' : ''}>${esc(o.rotulo)}</option>`).join('')}</select></label>`;
        }
        return `<label class="sk-field"><span>${esc(f.rotulo || f.id)}</span><input id="${k}" value="${esc(u || '')}" autocomplete="off"></label>`;
    }
    function lerValores(r) {
        const v = {};
        r.filtros.forEach((f, i) => {
            const k = `awrF_${i}`;
            if (f.tipo === 'periodo') v[f.id] = { de: val(k + '_de'), ate: val(k + '_ate') };
            else v[f.id] = val(k);
        });
        return v;
    }
    let gerando = false;
    async function executar(r, saida) {
        if (gerando) return;
        const v = lerValores(r);
        const per = r.filtros.find(f => f.tipo === 'periodo');
        if (per && v[per.id].de && v[per.id].ate && v[per.id].de > v[per.id].ate) return toast('A data inicial é depois da final.', 'warn');
        ultimos[r.id] = v;
        gerando = true;
        const box = doc().getElementById('awrForm');
        if (box) box.classList.add('awr-ocupado');
        try {
            const def = await gerar(r.id, v);
            if (!linhasDe(def).length && saida !== 'tela') toast('Nenhum registro para os filtros escolhidos.', 'warn');
            if (saida === 'excel') excel(def);
            else if (saida === 'csv') csv(def);
            else if (saida === 'imprimir') imprimir(def);
            else { const s = S(); if (s && s.closeModal) s.closeModal(); abrir(def); }
        } catch (e) {
            toast(String((e && e.message) || 'Não foi possível gerar o relatório.'), 'warn');
        } finally {
            gerando = false;
            if (box) box.classList.remove('awr-ocupado');
        }
    }
    function formulario(r) {
        const s = S();
        if (!s || typeof s.modal !== 'function') return;
        const body = `<div id="awrForm" class="sk-form awr-form">
            ${r.descricao ? `<div class="sk-note sk-span2">${esc(r.descricao)}</div>` : ''}
            ${r.filtros.map((f, i) => campoFiltro(r, f, i)).join('') || '<div class="sk-note sk-span2">Este relatório não tem filtros.</div>'}
        </div>`;
        const foot = `<button class="sk-btn" id="awrX">Fechar</button><span style="flex:1"></span>
            <button class="sk-btn" id="awrCsv"><i class="fas fa-file-csv"></i> CSV</button>
            <button class="sk-btn" id="awrXls"><i class="fas fa-file-excel"></i> Excel</button>
            <button class="sk-btn" id="awrPdf"><i class="fas fa-print"></i> PDF</button>
            <button class="sk-btn primary" id="awrVer"><i class="fas fa-table"></i> Ver na tela</button>`;
        if (!s.modal(r.titulo, body, foot, false)) return;
        const $ = (id) => doc().getElementById(id);
        $('awrX').onclick = () => s.closeModal();
        $('awrVer').onclick = () => executar(r, 'tela');
        $('awrPdf').onclick = () => executar(r, 'imprimir');
        $('awrXls').onclick = () => executar(r, 'excel');
        $('awrCsv').onclick = () => executar(r, 'csv');
        $('awrForm').addEventListener('click', (e) => {
            const d = e.target.closest('[data-awrdias]');
            if (d) { const k = d.dataset.awrk; $(k + '_ate').value = today(); $(k + '_de').value = addDays(today(), -(Number(d.dataset.awrdias) - 1)); return; }
            const m = e.target.closest('[data-awrmes]');
            if (m) { const k = m.dataset.awrmes; $(k + '_de').value = today().slice(0, 8) + '01'; $(k + '_ate').value = today(); }
        });
        $('awrForm').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); executar(r, 'tela'); } });
    }

    let tela = null;
    function montarTela() {
        const s = S();
        if (tela || !s || typeof s.tela !== 'function') return !!tela;
        const esc2 = s.esc || esc;
        tela = s.tela({
            id: 'relatorios-central', modulo: 'relatorios', title: 'Central de relatórios', menu: 'Central de relatórios', group: 'Gestão', icon: 'fa-chart-column',
            desc: 'Relatórios padrão por setor: na tela, PDF com a marca, Excel e CSV', base: ['perfil'],
            padrao: { setor: '' },
            filtros: () => {
                const setores = unicos(visiveis().map(r => r.setor));
                return `<label class="sk-field"><span>Setor</span><select data-f="setor"><option value="">Todos</option>${setores.map(x => `<option value="${esc2(x)}">${esc2(x)}</option>`).join('')}</select></label>
                    <div class="mk-note">Escolha um relatório e clique em "Gerar" (ou dê dois cliques). Os relatórios usam as permissões de cada setor.</div>`;
            },
            linhas: (m, f) => visiveis().filter(r => !f.setor || r.setor === f.setor).map(r => ({ id: r.id, r })),
            colunas: () => [
                { h: 'Relatório', v: x => `<b>${esc2(x.r.titulo)}</b>`, csv: x => x.r.titulo },
                { h: 'Setor', v: x => esc2(x.r.setor), csv: x => x.r.setor, w: '140px' },
                { h: 'O que mostra', v: x => `<span class="mk-sub">${esc2(x.r.descricao || '')}</span>`, csv: x => x.r.descricao || '' },
                { h: 'Filtros', v: x => esc2(x.r.filtros.map(f => f.rotulo || f.id).join(', ') || '---'), csv: x => x.r.filtros.map(f => f.rotulo || f.id).join(', '), w: '220px' }
            ],
            acoes: () => [{ id: 'gerar', txt: 'Gerar relatório', icon: 'fa-play', sel: true, fn: (x) => x && formulario(x.r) }],
            abrir: (x) => formulario(x.r),
            vazio: () => 'Nenhum relatório disponível para o seu perfil e o plano da empresa.',
            rodape: (rows) => `Relatórios: <b>${rows.length}</b> · PDF pelo navegador (Imprimir e "Salvar como PDF")`
        });
        AW.relatorios.aoMudar(() => { if (tela) tela.render(); });
        return true;
    }
    const iniciar = () => { if (!montarTela()) setTimeout(montarTela, 1500); };
    if (doc().readyState === 'loading') doc().addEventListener('DOMContentLoaded', iniciar); else iniciar();
    W.addEventListener('load', () => { montarTela(); });
})();
