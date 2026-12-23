// =========================================================================
// CONTROLADORIA AW — IMPORTAR E EXPORTAR PLANILHAS (v1.0)
//
//   Importa fornecedores, produtos, transportadoras, placas e motoristas de
//   Excel (.xlsx) ou CSV: lê o arquivo aqui mesmo (o .xlsx é descompactado no
//   navegador, sem biblioteca), reconhece as colunas pelo nome, mostra a
//   pré-visualização com a validação de cada linha (CNPJ, CPF, placa antiga
//   e Mercosul, campos obrigatórios, repetidos) e o relatório de erros.
//   Modelos prontos para baixar e exportação de cada cadastro.
//   Também põe um botão "Exportar para Excel" nas grades das outras telas
//   (e o atalho Ctrl+Shift+E em qualquer tela).
//
// Coleção: aw_importacoes (registro de cada importação).
// Módulo do plano: 'importar'. Precisa de erp-setores.js antes.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const AW = window.AW = window.AW || {};
    const S = AW.setores;
    if (!S || AW.importar) return;
    const { $, esc, nowBR, today, fmtDT, norm, user, toast, newId, all, upsert, modal, closeModal, val, arr, valida, onlyDigits, fmtN } = S;

    S.colecao('importacoes', 'aw_importacoes', 'importacoesData');
    S.registrarPermissoes('importar', 'Importar e exportar', ['ver', 'importar', 'exportar']);
    const podeImportar = () => S.pode('importar', 'importar', () => S.isGestor());

    // ---------------------------------------------------------------------
    // Definição de cada cadastro
    // ---------------------------------------------------------------------
    const docErro = (v, obrig) => {
        const s = String(v || '').trim();
        if (!s) return obrig ? 'obrigatório' : '';
        const d = s.replace(/[.\-/\s]/g, '');
        if (d.length === 11 && /^\d+$/.test(d)) return valida.cpf(d) ? '' : 'CPF inválido';
        if (d.length === 14) return valida.cnpj(d) ? '' : 'CNPJ inválido';
        return 'CNPJ/CPF com tamanho errado';
    };
    const nomeKey = (s) => norm(s).replace(/[^a-z0-9]/g, '');
    const TIPOS = {
        fornecedores: {
            t: 'Fornecedores', global: 'suppliersData', icon: 'fa-industry',
            campos: [
                { k: 'nome', t: 'Razão social', req: true, sin: ['razao social', 'razao', 'nome', 'fornecedor', 'parceiro', 'nomeparc', 'razaosocial'] },
                { k: 'apelido', t: 'Nome fantasia', sin: ['fantasia', 'nome fantasia', 'apelido'] },
                { k: 'cnpj', t: 'CNPJ/CPF', sin: ['cnpj', 'cpf', 'cnpj/cpf', 'cgc', 'cgc_cpf', 'documento'], valida: (v) => docErro(v, false) },
                { k: 'CODPARC', t: 'Código no ERP', sin: ['codparc', 'codigo', 'cod', 'codigo erp', 'id erp'] }
            ],
            chave: (r) => (onlyDigits(r.cnpj).length >= 11 ? 'D' + String(r.cnpj).replace(/[.\-/\s]/g, '').toUpperCase() : 'N' + nomeKey(r.nome)),
            chaveExist: (x) => (String(x.cnpj || '').replace(/[.\-/\s]/g, '').length >= 11 ? 'D' + String(x.cnpj).replace(/[.\-/\s]/g, '').toUpperCase() : 'N' + nomeKey(x.nome)),
            montar: (r, old) => Object.assign({}, old || { id: novoId() }, { nome: r.nome.toUpperCase(), apelido: (r.apelido || (old && old.apelido) || '').toUpperCase(), cnpj: r.cnpj ? valida.fmtDoc(r.cnpj) : ((old && old.cnpj) || '') }, r.CODPARC ? { CODPARC: Number(onlyDigits(r.CODPARC)) || r.CODPARC } : {}),
            colunasExport: [['nome', 'Razão social'], ['apelido', 'Nome fantasia'], ['cnpj', 'CNPJ/CPF'], ['CODPARC', 'Código no ERP']],
            exemplo: [['EXEMPLO ALIMENTOS LTDA', 'EXEMPLO', '11.222.333/0001-81', '1001']]
        },
        produtos: {
            t: 'Produtos', global: 'productsData', icon: 'fa-boxes',
            campos: [
                { k: 'nome', t: 'Descrição', req: true, sin: ['descricao', 'descrprod', 'produto', 'nome', 'descricao do produto'] },
                { k: 'codigo', t: 'Código', sin: ['codigo', 'codprod', 'cod', 'sku', 'referencia'] },
                { k: 'un', t: 'Unidade', sin: ['unidade', 'un', 'und', 'codvol', 'volume'] },
                { k: 'ean', t: 'EAN / código de barras', sin: ['ean', 'gtin', 'codigo de barras', 'codbarra', 'cean'], valida: (v) => { const d = onlyDigits(v); if (!String(v || '').trim()) return ''; if (![8, 12, 13, 14].includes(d.length)) return 'EAN com tamanho errado'; let s = 0; const b = d.slice(0, -1).split('').reverse(); b.forEach((x, i) => { s += Number(x) * (i % 2 === 0 ? 3 : 1); }); return (10 - s % 10) % 10 === Number(d.slice(-1)) ? '' : 'EAN com dígito errado'; } }
            ],
            chave: (r) => (String(r.codigo || '').trim() ? 'C' + String(r.codigo).trim().toUpperCase() : 'N' + nomeKey(r.nome)),
            chaveExist: (x) => (String(x.codigo || '').trim() ? 'C' + String(x.codigo).trim().toUpperCase() : 'N' + nomeKey(x.nome)),
            montar: (r, old) => Object.assign({}, old || { id: novoId() }, { nome: r.nome.toUpperCase(), codigo: String(r.codigo || (old && old.codigo) || '').trim() }, r.un ? { un: String(r.un).toUpperCase() } : {}, r.ean ? { ean: onlyDigits(r.ean) } : {}, /^\d+$/.test(String(r.codigo || '').trim()) ? { CODPROD: Number(r.codigo) } : {}),
            colunasExport: [['codigo', 'Código'], ['nome', 'Descrição'], ['un', 'Unidade'], ['ean', 'EAN']],
            exemplo: [['70001', 'PRODUTO EXEMPLO CX 12', 'CX', '7891234567895']]
        },
        transportadoras: {
            t: 'Transportadoras', global: 'carriersData', icon: 'fa-truck',
            campos: [
                { k: 'nome', t: 'Razão social', req: true, sin: ['razao social', 'nome', 'transportadora', 'razao'] },
                { k: 'apelido', t: 'Nome fantasia', sin: ['fantasia', 'apelido', 'nome fantasia'] },
                { k: 'cnpj', t: 'CNPJ/CPF', sin: ['cnpj', 'cpf', 'cnpj/cpf', 'documento', 'cgc'], valida: (v) => docErro(v, false) }
            ],
            chave: (r) => (onlyDigits(r.cnpj).length >= 11 ? 'D' + String(r.cnpj).replace(/[.\-/\s]/g, '').toUpperCase() : 'N' + nomeKey(r.nome)),
            chaveExist: (x) => (String(x.cnpj || '').replace(/[.\-/\s]/g, '').length >= 11 ? 'D' + String(x.cnpj).replace(/[.\-/\s]/g, '').toUpperCase() : 'N' + nomeKey(x.nome)),
            montar: (r, old) => Object.assign({ supplierIds: [] }, old || { id: novoId() }, { nome: r.nome.toUpperCase(), apelido: (r.apelido || (old && old.apelido) || '').toUpperCase(), cnpj: r.cnpj ? valida.fmtDoc(r.cnpj) : ((old && old.cnpj) || '') }),
            colunasExport: [['nome', 'Razão social'], ['apelido', 'Nome fantasia'], ['cnpj', 'CNPJ/CPF']],
            exemplo: [['TRANSPORTES EXEMPLO LTDA', 'EXEMPLO', '11.444.777/0001-61']]
        },
        motoristas: {
            t: 'Motoristas', global: 'driversData', icon: 'fa-id-card',
            campos: [
                { k: 'nome', t: 'Nome', req: true, sin: ['nome', 'motorista', 'nome do motorista'] },
                { k: 'doc', t: 'CPF', sin: ['cpf', 'documento', 'doc'], valida: (v) => { const d = onlyDigits(v); if (!String(v || '').trim()) return ''; return d.length === 11 && valida.cpf(d) ? '' : 'CPF inválido'; } },
                { k: 'transportadora', t: 'Transportadora', sin: ['transportadora', 'empresa', 'transp'] }
            ],
            chave: (r) => (onlyDigits(r.doc).length === 11 ? 'D' + onlyDigits(r.doc) : 'N' + nomeKey(r.nome)),
            chaveExist: (x) => (onlyDigits(x.doc || x.cpf).length === 11 ? 'D' + onlyDigits(x.doc || x.cpf) : 'N' + nomeKey(x.nome)),
            montar: (r, old) => {
                const o = Object.assign({ carrierIds: [] }, old || { id: novoId() }, { nome: r.nome.toUpperCase(), doc: r.doc ? valida.fmtCpf(onlyDigits(r.doc)) : ((old && (old.doc || old.cpf)) || '') });
                if (r.transportadora) { const c = arr('carriersData').find(x => nomeKey(x.nome) === nomeKey(r.transportadora) || nomeKey(x.apelido) === nomeKey(r.transportadora)); if (c && !(o.carrierIds || []).includes(c.id)) o.carrierIds = (o.carrierIds || []).concat(c.id); }
                return o;
            },
            colunasExport: [['nome', 'Nome'], ['doc', 'CPF']],
            exemplo: [['JOSE DA SILVA', '529.982.247-25', 'TRANSPORTES EXEMPLO LTDA']]
        },
        placas: {
            t: 'Placas', global: 'platesData', icon: 'fa-rectangle-list',
            campos: [
                { k: 'numero', t: 'Placa', req: true, sin: ['placa', 'numero', 'placa do veiculo', 'cavalo'], valida: (v) => (valida.placa(v) ? '' : 'placa inválida (ABC1234 ou ABC1D23)') },
                { k: 'motorista', t: 'Motorista', sin: ['motorista', 'condutor'] }
            ],
            chave: (r) => 'P' + String(r.numero || '').toUpperCase().replace(/[^A-Z0-9]/g, ''),
            chaveExist: (x) => 'P' + String(x.numero || x.placa || '').toUpperCase().replace(/[^A-Z0-9]/g, ''),
            montar: (r, old) => {
                const o = Object.assign({}, old || { id: novoId() }, { numero: valida.fmtPlaca(r.numero) });
                if (r.motorista) { const d = arr('driversData').find(x => nomeKey(x.nome) === nomeKey(r.motorista)); if (d) o.driverId = d.id; }
                return o;
            },
            colunasExport: [['numero', 'Placa']],
            exemplo: [['ABC1D23', 'JOSE DA SILVA']]
        }
    };
    let seq = 0;
    const novoId = () => (Date.now() + (seq++)).toString();

    // ---------------------------------------------------------------------
    // Leitura de CSV
    // ---------------------------------------------------------------------
    function parseCsv(txt) {
        txt = txt.replace(/^\ufeff/, '');
        const first = txt.split(/\r?\n/).find(l => l.trim()) || '';
        const cnt = (ch) => first.split(ch).length - 1;
        const sep = [';', ',', '\t', '|'].sort((a, b) => cnt(b) - cnt(a))[0];
        const rows = []; let row = [], cur = '', q = false;
        for (let i = 0; i < txt.length; i++) {
            const c = txt[i];
            if (q) { if (c === '"') { if (txt[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
            if (c === '"') q = true;
            else if (c === sep) { row.push(cur); cur = ''; }
            else if (c === '\n' || c === '\r') { if (c === '\r' && txt[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
            else cur += c;
        }
        if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
        return rows.filter(r => r.some(x => String(x).trim() !== ''));
    }
    async function lerTexto(file) {
        const buf = await file.arrayBuffer();
        let t = new TextDecoder('utf-8').decode(buf);
        if (t.includes('\uFFFD')) { try { t = new TextDecoder('windows-1252').decode(buf); } catch (e) { /* fica utf-8 */ } }
        return t;
    }

    // ---------------------------------------------------------------------
    // Leitura de .xlsx (ZIP + XML), sem biblioteca
    // ---------------------------------------------------------------------
    async function inflar(bytes) {
        if (typeof DecompressionStream !== 'function') throw new Error('Este navegador não abre .xlsx. Salve a planilha como CSV.');
        const ds = new DecompressionStream('deflate-raw');
        const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
        return new Uint8Array(await out.arrayBuffer());
    }
    async function unzip(buf) {
        const b = new Uint8Array(buf), dv = new DataView(buf);
        let eocd = -1;
        for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        if (eocd < 0) throw new Error('Arquivo .xlsx inválido.');
        const n = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
        const files = {};
        const dec = new TextDecoder('utf-8');
        for (let k = 0; k < n; k++) {
            if (dv.getUint32(p, true) !== 0x02014b50) break;
            const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
            const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
            files[name] = { method, csize, off };
            p += 46 + nlen + xlen + clen;
        }
        return {
            nomes: Object.keys(files),
            async texto(name) {
                const f = files[name]; if (!f) return null;
                const start = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true);
                const data = b.subarray(start, start + f.csize);
                return dec.decode(f.method === 0 ? data : await inflar(data));
            }
        };
    }
    async function parseXlsx(buf) {
        const z = await unzip(buf);
        const xml = (t) => new DOMParser().parseFromString(t, 'application/xml');
        const ss = [];
        const sst = await z.texto('xl/sharedStrings.xml');
        if (sst) xml(sst).querySelectorAll('si').forEach(si => ss.push([...si.getElementsByTagName('t')].map(t => t.textContent).join('')));
        // primeira aba
        let sheet = 'xl/worksheets/sheet1.xml';
        try {
            const wb = xml(await z.texto('xl/workbook.xml'));
            const rid = wb.getElementsByTagName('sheet')[0].getAttribute('r:id');
            const rels = xml(await z.texto('xl/_rels/workbook.xml.rels'));
            const rel = [...rels.getElementsByTagName('Relationship')].find(r => r.getAttribute('Id') === rid);
            if (rel) { const t = rel.getAttribute('Target').replace(/^\//, ''); sheet = t.startsWith('xl/') ? t : 'xl/' + t; }
        } catch (e) { /* usa sheet1 */ }
        const st = await z.texto(sheet);
        if (!st) throw new Error('Não achei a primeira aba da planilha.');
        const colIdx = (ref) => { const m = /^([A-Z]+)/.exec(ref || ''); if (!m) return -1; let n = 0; for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
        const rows = [];
        xml(st).querySelectorAll('sheetData > row').forEach(r => {
            const out = []; let next = 0;
            r.querySelectorAll('c').forEach(c => {
                let i = colIdx(c.getAttribute('r')); if (i < 0) i = next; next = i + 1;
                const t = c.getAttribute('t'); const v = c.getElementsByTagName('v')[0];
                let val2 = '';
                if (t === 's') val2 = ss[Number(v && v.textContent)] || '';
                else if (t === 'inlineStr') val2 = [...c.getElementsByTagName('t')].map(x => x.textContent).join('');
                else if (t === 'b') val2 = v && v.textContent === '1' ? 'SIM' : 'NÃO';
                else val2 = v ? v.textContent : '';
                out[i] = val2;
            });
            for (let i = 0; i < out.length; i++) if (out[i] == null) out[i] = '';
            rows.push(out);
        });
        return rows.filter(r => r.some(x => String(x).trim() !== ''));
    }
    async function lerArquivo(file) {
        if (file.size > 15 * 1024 * 1024) throw new Error('Arquivo grande demais (máximo 15 MB).');
        if (/\.xlsx$/i.test(file.name)) return parseXlsx(await file.arrayBuffer());
        if (/\.xls$/i.test(file.name)) throw new Error('Formato .xls antigo: abra no Excel e salve como .xlsx ou CSV.');
        return parseCsv(await lerTexto(file));
    }

    // ---------------------------------------------------------------------
    // Assistente de importação
    // ---------------------------------------------------------------------
    function assistente(tipo) {
        if (!podeImportar()) return toast('Sem permissão para importar cadastros.', 'warn');
        const st = { tipo: tipo || 'fornecedores', linhas: null, head: [], mapa: {}, arquivo: '', atualizar: true, res: [] };
        const ok = modal('Importar planilha de cadastro', `
            <div class="st-import">
                <div class="st-steps">
                    <div class="st-step"><div><b class="n">1</b>Cadastro</div><select id="imTipo" class="sx-in">${Object.keys(TIPOS).map(k => `<option value="${k}"${k === st.tipo ? ' selected' : ''}>${esc(TIPOS[k].t)}</option>`).join('')}</select><button type="button" class="sk-btn sm" id="imModelo"><i class="fas fa-download"></i> Baixar modelo</button></div>
                    <div class="st-step"><div><b class="n">2</b>Arquivo Excel (.xlsx) ou CSV</div><label class="st-drop" id="imDrop"><input type="file" id="imFile" accept=".xlsx,.csv,.txt" hidden><i class="fas fa-file-arrow-up"></i> <span id="imFileTxt">Clique ou arraste o arquivo aqui</span></label></div>
                    <div class="st-step"><div><b class="n">3</b>Regras</div><label class="st-check"><input type="checkbox" id="imAtual" checked> Atualizar quem já existe (mesmo CNPJ/CPF, código ou placa)</label><span class="mk-sub">Desmarcado: só cadastra os novos.</span></div>
                </div>
                <div id="imMapa"></div>
                <div id="imResumo"></div>
                <div class="st-prev" id="imPrev" hidden><table class="sx-grid" id="imGrid"></table></div>
            </div>`,
            '<button class="sk-btn" id="imErros" disabled><i class="fas fa-file-excel"></i> Relatório de erros</button><span style="flex:1"></span><button class="sk-btn" id="imX">Cancelar</button><button class="sk-btn primary" id="imOk" disabled><i class="fas fa-file-import"></i> Importar</button>', true);
        if (!ok) return;
        const def = () => TIPOS[st.tipo];
        const autoMapa = () => {
            st.mapa = {};
            const hs = st.head.map(h => norm(h).replace(/[^a-z0-9/ ]/g, '').trim());
            def().campos.forEach(c => {
                let i = hs.findIndex(h => c.sin.includes(h));
                if (i < 0) i = hs.findIndex(h => c.sin.some(s => h.includes(s)));
                if (i > -1 && !Object.values(st.mapa).includes(i)) st.mapa[c.k] = i;
            });
        };
        const validar = () => {
            const d = def();
            const exist = new Map(arr(d.global).map(x => [d.chaveExist(x), x]));
            const vistos = new Map();
            st.res = (st.linhas || []).map((cells, n) => {
                const r = {};
                d.campos.forEach(c => { const i = st.mapa[c.k]; r[c.k] = i == null || i === '' ? '' : String(cells[i] == null ? '' : cells[i]).trim(); });
                const erros = [];
                d.campos.forEach(c => { if (c.req && !r[c.k]) erros.push(c.t + ' obrigatório'); else if (c.valida && r[c.k]) { const e = c.valida(r[c.k]); if (e) erros.push(c.t + ': ' + e); } });
                let acao = 'novo', aviso = '';
                if (!erros.length) {
                    const k = d.chave(r);
                    if (vistos.has(k)) { erros.push('repetido na planilha (linha ' + (vistos.get(k) + 2) + ')'); }
                    else { vistos.set(k, n); if (exist.has(k)) { acao = st.atualizar ? 'atualizar' : 'ignorar'; if (!st.atualizar) aviso = 'já cadastrado'; } }
                }
                return { n: n + 2, r, erros, acao: erros.length ? 'erro' : acao, aviso };
            });
        };
        const pintar = () => {
            const d = def();
            if (!st.linhas) { $('imMapa').innerHTML = ''; $('imResumo').innerHTML = ''; $('imPrev').hidden = true; $('imOk').disabled = true; $('imErros').disabled = true; return; }
            $('imMapa').innerHTML = `<b class="st-sub">Colunas da planilha (reconhecidas pelo nome, ajuste se precisar)</b><div class="st-map">${d.campos.map(c => `<label class="${c.req ? 'req' : ''}"><span>${esc(c.t)}</span><select class="sx-in" data-map="${c.k}"><option value="">(não importar)</option>${st.head.map((h, i) => `<option value="${i}"${st.mapa[c.k] === i ? ' selected' : ''}>${esc(h || 'Coluna ' + (i + 1))}</option>`).join('')}</select></label>`).join('')}</div>`;
            validar();
            const c = { novo: 0, atualizar: 0, ignorar: 0, erro: 0 }; st.res.forEach(x => c[x.acao]++);
            $('imResumo').innerHTML = `<div class="st-alert ${c.erro ? 'warn' : 'ok'}"><b>${st.res.length} linha(s) em "${esc(st.arquivo)}":</b> ${c.novo} nova(s), ${c.atualizar} para atualizar, ${c.ignorar} já cadastrada(s), <b>${c.erro} com erro</b> (não entram).</div>`;
            $('imPrev').hidden = false;
            const lim = 300;
            $('imGrid').innerHTML = `<thead><tr><th class="num">Linha</th><th>Resultado</th>${d.campos.map(x => `<th>${esc(x.t)}</th>`).join('')}<th>Erros</th></tr></thead><tbody>${st.res.slice(0, lim).map(x => `<tr><td class="num">${x.n}</td><td>${x.acao === 'erro' ? '<span class="sx-st danger">Erro</span>' : x.acao === 'novo' ? '<span class="sx-st ok">Novo</span>' : x.acao === 'atualizar' ? '<span class="sx-st info">Atualizar</span>' : '<span class="sx-st muted">Ignorar</span>'}</td>${d.campos.map(f => `<td>${esc(x.r[f.k])}</td>`).join('')}<td class="${x.erros.length ? 'err' : 'wrn'}">${esc(x.erros.join('; ') || x.aviso)}</td></tr>`).join('')}${st.res.length > lim ? `<tr><td colspan="${d.campos.length + 3}" class="sx-empty">Mostrando ${lim} de ${st.res.length} linhas.</td></tr>` : ''}</tbody>`;
            $('imOk').disabled = !(c.novo + c.atualizar);
            $('imOk').innerHTML = `<i class="fas fa-file-import"></i> Importar ${c.novo + c.atualizar} linha(s)`;
            $('imErros').disabled = !c.erro;
        };
        const carregar = async (file) => {
            if (!file) return;
            $('imFileTxt').textContent = 'Lendo ' + file.name + '...';
            try {
                const rows = await lerArquivo(file);
                if (rows.length < 2) throw new Error('A planilha precisa do cabeçalho e de pelo menos uma linha.');
                st.head = rows[0].map(h => String(h || '').trim());
                st.linhas = rows.slice(1);
                st.arquivo = file.name;
                if (st.linhas.length > 20000) throw new Error('Mais de 20 mil linhas: divida o arquivo.');
                autoMapa();
                $('imFileTxt').textContent = file.name + ' (' + st.linhas.length + ' linhas)';
                pintar();
            } catch (e) { st.linhas = null; $('imFileTxt').textContent = 'Clique ou arraste o arquivo aqui'; pintar(); toast(e.message || 'Não foi possível ler o arquivo.', 'danger'); }
        };
        $('imFile').onchange = (e) => { carregar(e.target.files[0]); e.target.value = ''; };
        const drop = $('imDrop');
        drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('over'));
        drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); carregar(e.dataTransfer.files[0]); });
        $('imTipo').onchange = () => { st.tipo = val('imTipo'); if (st.linhas) autoMapa(); pintar(); };
        $('imAtual').onchange = () => { st.atualizar = $('imAtual').checked; pintar(); };
        $('imMapa').addEventListener('change', (e) => { const s = e.target.closest('[data-map]'); if (!s) return; if (s.value === '') delete st.mapa[s.dataset.map]; else st.mapa[s.dataset.map] = Number(s.value); pintar(); });
        $('imModelo').onclick = () => modelo(st.tipo);
        $('imX').onclick = closeModal;
        $('imErros').onclick = () => { const d = def(); S.xlsx('erros-importacao-' + st.tipo + '-' + today(), ['Linha'].concat(d.campos.map(c => c.t), ['Erros']), st.res.filter(x => x.erros.length).map(x => [x.n].concat(d.campos.map(c => x.r[c.k]), [x.erros.join('; ')])), 'Erros'); };
        $('imOk').onclick = () => {
            if (!S.podeGravar()) return S.bloqueioGravacao();
            const d = def();
            const lista = arr(d.global).slice();
            const idx = new Map(lista.map((x, i) => [d.chaveExist(x), i]));
            let novos = 0, atual = 0;
            st.res.forEach(x => {
                if (x.acao === 'novo') { const o = d.montar(x.r, null); idx.set(d.chave(x.r), lista.length); lista.push(o); novos++; }
                else if (x.acao === 'atualizar') { const i = idx.get(d.chave(x.r)); if (i != null) { lista[i] = d.montar(x.r, lista[i]); atual++; } }
            });
            if (!confirm(`Gravar no cadastro de ${d.t}: ${novos} novo(s) e ${atual} atualizado(s)?`)) return;
            window[d.global] = lista;
            try { if (typeof window.saveAll === 'function') window.saveAll(true); } catch (e) { console.error('[Importar] gravar', e); }
            try { if (typeof window.renderCadastros === 'function') window.renderCadastros(); if (typeof window.renderProductsView === 'function' && st.tipo === 'produtos') window.renderProductsView(); } catch (e) { /* telas antigas */ }
            const erros = st.res.filter(x => x.erros.length);
            upsert('importacoes', { id: newId('IMP'), data: nowBR(), por: user(), tipo: st.tipo, arquivo: st.arquivo, linhas: st.res.length, novos, atualizados: atual, ignorados: st.res.filter(x => x.acao === 'ignorar').length, comErro: erros.length, erros: erros.slice(0, 300).map(x => ({ linha: x.n, msg: x.erros.join('; '), valor: x.r[d.campos[0].k] })) });
            closeModal(); T.forcar();
            toast(`${d.t}: ${novos} novo(s), ${atual} atualizado(s)${erros.length ? `, ${erros.length} linha(s) com erro ficaram de fora` : ''}.`, erros.length ? 'warn' : 'ok');
        };
        pintar();
    }
    function modelo(tipo) {
        const d = TIPOS[tipo];
        S.xlsx('modelo-' + tipo, d.campos.map(c => c.t), d.exemplo, d.t);
    }
    function exportar(tipo, formato) {
        const d = TIPOS[tipo];
        const lista = arr(d.global);
        if (!lista.length) return toast('O cadastro está vazio.', 'warn');
        const head = d.colunasExport.map(c => c[1]);
        const rows = lista.map(x => d.colunasExport.map(c => { const v = c[0] === 'numero' ? (x.numero || x.placa) : c[0] === 'doc' ? (x.doc || x.cpf) : x[c[0]]; return v == null ? '' : String(v); }));
        if (formato === 'csv') S.csv(d.t + ' ' + today(), head, rows); else S.xlsx(d.t + ' ' + today(), head, rows, d.t);
        toast(`${lista.length} registro(s) exportado(s).`, 'ok');
    }

    // ---------------------------------------------------------------------
    // Tela
    // ---------------------------------------------------------------------
    const T = S.tela({
        id: 'importar', modulo: 'importar', title: 'Importar e Exportar', menu: 'Importar planilhas', group: 'Cadastros', icon: 'fa-file-import',
        desc: 'Cadastros por Excel ou CSV com validação e relatório de erros', base: ['cadastros', 'produtos'], after: 'menuProdutos',
        colecoes: ['importacoes'],
        modos: [{ id: 'cad', t: 'Cadastros' }, { id: 'hist', t: 'Importações feitas' }],
        filtros(modo) {
            return modo === 'hist'
                ? '<div class="mk-note">Cada importação fica registrada com quem fez, o arquivo e as linhas com erro (dá para baixar de novo).</div>'
                : `<div class="mk-note">Selecione o cadastro e use Importar. Baixe o modelo para ver as colunas. A planilha pode ter as colunas em qualquer ordem: o sistema reconhece pelo nome.<br><br>Validações: CNPJ (inclusive o novo alfanumérico) e CPF com dígito, placa antiga e Mercosul, EAN, campos obrigatórios e linhas repetidas.<br><br>Atalho: Ctrl+Shift+E exporta para Excel a grade de qualquer tela.</div>`;
        },
        linhas(modo) {
            if (modo === 'hist') return all('importacoes').slice().sort((a, b) => String(b.data).localeCompare(String(a.data)));
            return Object.keys(TIPOS).map(k => {
                const ult = all('importacoes').filter(i => i.tipo === k).sort((a, b) => String(b.data).localeCompare(String(a.data)))[0];
                return { id: k, t: TIPOS[k].t, icon: TIPOS[k].icon, n: arr(TIPOS[k].global).length, ult };
            });
        },
        colunas(modo) {
            if (modo === 'hist') return [
                { h: 'Quando', v: i => fmtDT(i.data), csv: i => String(i.data || '').slice(0, 16).replace('T', ' ') },
                { h: 'Por', v: i => esc(String(i.por || '').toUpperCase()), csv: i => i.por },
                { h: 'Cadastro', v: i => esc((TIPOS[i.tipo] || {}).t || i.tipo), csv: i => (TIPOS[i.tipo] || {}).t || i.tipo },
                { h: 'Arquivo', cls: 'mk-clip', v: i => esc(i.arquivo), csv: i => i.arquivo },
                { h: 'Linhas', num: true, v: i => i.linhas, csv: i => i.linhas },
                { h: 'Novos', num: true, v: i => `<span class="sx-st ok">${i.novos}</span>`, csv: i => i.novos },
                { h: 'Atualizados', num: true, v: i => i.atualizados, csv: i => i.atualizados },
                { h: 'Com erro', num: true, v: i => (i.comErro ? `<span class="sx-st danger">${i.comErro}</span>` : '0'), csv: i => i.comErro }
            ];
            return [
                { h: 'Cadastro', v: r => `<i class="fas ${esc(r.icon)} st-ico"></i> <b>${esc(r.t)}</b>`, csv: r => r.t },
                { h: 'Registros', num: true, v: r => esc(fmtN(r.n)), csv: r => r.n },
                { h: 'Última importação', v: r => (r.ult ? `${fmtDT(r.ult.data)} <small class="mk-sub">${esc(String(r.ult.por || '').toUpperCase())} · ${r.ult.novos} novo(s)</small>` : '<span class="mk-sub">nunca</span>'), csv: r => (r.ult ? String(r.ult.data).slice(0, 16).replace('T', ' ') : '') }
            ];
        },
        acoes(modo) {
            if (modo === 'hist') return [
                { id: 'err', txt: 'Baixar erros', icon: 'fa-file-excel', sel: true, ativo: (r) => r && r.comErro, fn: (r) => S.xlsx('erros-' + r.tipo + '-' + String(r.data).slice(0, 10), ['Linha', 'Valor', 'Erro'], (r.erros || []).map(e => [e.linha, e.valor || '', e.msg]), 'Erros') }
            ];
            return [
                { id: 'imp', txt: 'Importar', icon: 'fa-file-import', cls: 'green', so: podeImportar, fn: (r) => assistente(r ? r.id : 'fornecedores') },
                { id: 'mod', txt: 'Baixar modelo', icon: 'fa-download', sel: true, fn: (r) => modelo(r.id) },
                { id: 'xls', txt: 'Exportar Excel', icon: 'fa-file-excel', sel: true, fn: (r) => exportar(r.id, 'xlsx') },
                { id: 'csv', txt: 'Exportar CSV', icon: 'fa-file-csv', sel: true, fn: (r) => exportar(r.id, 'csv') }
            ];
        },
        abrir: (r, modo) => { if (modo === 'cad' && podeImportar()) assistente(r.id); },
        vazio: (modo) => (modo === 'hist' ? 'Nenhuma importação feita ainda.' : '')
    });

    // ---------------------------------------------------------------------
    // Botão "Exportar para Excel" nas grades das outras telas
    // ---------------------------------------------------------------------
    function botoesExport() {
        if (document.hidden) return;
        const sec = document.querySelector('.view-section.active');
        if (!sec || sec.id === 'view-mapas' || sec.querySelector('.st-screen')) return;
        sec.querySelectorAll('.sx-toolbar').forEach(tb => {
            if (tb.querySelector('.st-gridexp')) return;
            let main = tb.parentElement, n = 0;
            while (main && main !== sec && n < 3 && !main.querySelector('table')) { main = main.parentElement; n++; }
            if (!main || !main.querySelector('table')) return;
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'sx-tb st-gridexp'; b.title = 'Exportar a grade para Excel (Ctrl+Shift+E)';
            b.innerHTML = '<i class="fas fa-file-excel"></i>';
            b.addEventListener('click', () => {
                const t = main.querySelector('table.sx-grid, table.sk-grid, table');
                const { head, rows } = S.gradeParaLinhas(t);
                if (!rows.length) return toast('A grade está vazia.', 'warn');
                S.xlsx((($('pageTitle') && $('pageTitle').textContent) || 'grade') + ' ' + today(), head, rows);
                toast(`${rows.length} linha(s) exportada(s).`, 'ok');
            });
            const grow = tb.querySelector('.sx-grow');
            tb.insertBefore(b, grow || null);
        });
    }

    AW.importar = { assistente, exportar, modelo, parseCsv, parseXlsx, lerArquivo, TIPOS };

    function init() { setInterval(botoesExport, 1500); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
