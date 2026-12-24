// =========================================================================
// CONTROLADORIA AW — NF-e FISCAL (impostos, duplicatas e conferência)
//
// Carregar DEPOIS de services/aw-services.js. Não reescreve o leitor de XML:
// envolve o AW.nfe.parseXml original e acrescenta "resultado.fiscal" (compacto,
// só números e códigos, para não engordar a lista aw_nfe).
//
//   AW.nfe.lerFiscal(xmlTexto)             -> bloco fiscal sozinho
//   AW.fiscal.conferir(nota, opcoes)       -> lista de alertas (nunca é cálculo oficial)
//   AW.fiscal.regrasPadrao()               -> tolerâncias padrão
//   AW.fiscal.carregarRegras()             -> regras da empresa (tabela 012 ou app_data)
//   AW.fiscal.salvarRegra(regra)           -> grava (RPC 012 ou app_data)
//   AW.fiscal.salvarConferencia(chave, l)  -> nfe_divergencias (012), silencioso sem ela
//   AW.fiscal.resolver(nota, codigoItem, obs)
//   AW.fiscal.disponivel()                 -> true se a 012 está no banco
//
// As regras são ALERTAS PARA CONFERÊNCIA: o sistema não substitui o contador
// nem traz tabela legal de alíquotas. Cada empresa cadastra as suas.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};
    if (!AW.nfe || typeof AW.nfe.parseXml !== 'function') { try { console.warn('[Fiscal] AW.nfe não carregou; carregue depois de aw-services.js'); } catch (e) { /* sem console */ } return; }
    if (AW.nfe.__fiscal) return;

    // ---------------------------------------------------------------------
    // Leitura do XML (mesmos auxiliares do aw-services.js)
    // ---------------------------------------------------------------------
    function el(root, tag) {
        if (!root) return null;
        const list = root.getElementsByTagNameNS ? root.getElementsByTagNameNS('*', tag) : root.getElementsByTagName(tag);
        return list && list.length ? list[0] : null;
    }
    function txt(root, tag) {
        const e = el(root, tag);
        return e ? String(e.textContent || '').trim() : '';
    }
    function children(root, tag) {
        if (!root) return [];
        const list = root.getElementsByTagNameNS ? root.getElementsByTagNameNS('*', tag) : root.getElementsByTagName(tag);
        return Array.prototype.slice.call(list);
    }
    function filhos(root) {
        if (!root) return [];
        const c = root.children;
        if (c) return Array.prototype.slice.call(c);
        return Array.prototype.slice.call(root.childNodes || []).filter(n => n.nodeType === 1);
    }
    const nome = (n) => (n && (n.localName || String(n.nodeName || '').split(':').pop())) || '';
    function num(v) {
        if (v == null || v === '') return null;
        const n = parseFloat(String(v).replace(',', '.'));
        return isNaN(n) ? null : n;
    }
    const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

    // Monta o objeto só com o que tem valor (compacto)
    function compacto(o) {
        const out = {};
        Object.keys(o).forEach(k => {
            const v = o[k];
            if (v == null || v === '' || (typeof v === 'number' && !isFinite(v))) return;
            if (typeof v === 'object' && !Array.isArray(v)) { const c = compacto(v); if (Object.keys(c).length) out[k] = c; return; }
            if (Array.isArray(v) && !v.length) return;
            out[k] = v;
        });
        return out;
    }
    const nv = (root, tag) => num(txt(root, tag));

    function lerIcms(imposto) {
        const wrap = el(imposto, 'ICMS');
        const g = filhos(wrap)[0] || null;
        if (!g) return {};
        return {
            grupo: nome(g),
            orig: txt(g, 'orig'),
            cst: txt(g, 'CST'),
            csosn: txt(g, 'CSOSN'),
            modBC: txt(g, 'modBC'),
            vBC: nv(g, 'vBC'),
            pRedBC: nv(g, 'pRedBC'),
            pICMS: nv(g, 'pICMS'),
            vICMS: nv(g, 'vICMS'),
            vBCST: nv(g, 'vBCST'),
            pMVAST: nv(g, 'pMVAST'),
            pICMSST: nv(g, 'pICMSST'),
            vICMSST: nv(g, 'vICMSST'),
            vBCSTRet: nv(g, 'vBCSTRet'),
            vICMSSTRet: nv(g, 'vICMSSTRet'),
            vFCP: nv(g, 'vFCP'),
            vFCPST: nv(g, 'vFCPST'),
            pCredSN: nv(g, 'pCredSN'),
            vCredICMSSN: nv(g, 'vCredICMSSN'),
            vICMSDeson: nv(g, 'vICMSDeson')
        };
    }
    function lerIpi(imposto) {
        const ipi = el(imposto, 'IPI');
        if (!ipi) return null;
        return { cst: txt(ipi, 'CST'), vBC: nv(ipi, 'vBC'), pIPI: nv(ipi, 'pIPI'), vIPI: nv(ipi, 'vIPI') };
    }
    function lerPisCofins(imposto, tag) {
        const g = el(imposto, tag);
        if (!g) return null;
        return { cst: txt(g, 'CST'), vBC: nv(g, 'vBC'), p: nv(g, 'p' + tag), v: nv(g, 'v' + tag) };
    }

    const TOTAIS = ['vBC', 'vICMS', 'vICMSDeson', 'vFCP', 'vBCST', 'vST', 'vFCPST', 'vFCPSTRet', 'vProd', 'vFrete', 'vSeg', 'vDesc', 'vII', 'vIPI', 'vIPIDevol', 'vPIS', 'vCOFINS', 'vOutro', 'vNF', 'vTotTrib'];

    function lerFiscalDoc(doc) {
        const inf = el(doc, 'infNFe');
        if (!inf) return null;
        const ide = el(inf, 'ide');
        const emit = el(inf, 'emit');
        const dest = el(inf, 'dest');
        const tot = el(inf, 'ICMSTot');
        const cobr = el(inf, 'cobr');
        const fat = el(cobr, 'fat');
        const infAdic = el(inf, 'infAdic');
        const totais = {};
        TOTAIS.forEach(k => { const v = nv(tot, k); if (v != null) totais[k] = v; });

        const itens = children(inf, 'det').map(det => {
            const p = el(det, 'prod');
            const imposto = el(det, 'imposto');
            return compacto({
                n: parseInt(det.getAttribute('nItem') || '0', 10),
                cest: txt(p, 'CEST'),
                vDesc: nv(p, 'vDesc'), vFrete: nv(p, 'vFrete'), vSeg: nv(p, 'vSeg'), vOutro: nv(p, 'vOutro'),
                icms: lerIcms(imposto),
                ipi: lerIpi(imposto),
                pis: lerPisCofins(imposto, 'PIS'),
                cofins: lerPisCofins(imposto, 'COFINS')
            });
        });

        const duplicatas = children(cobr, 'dup').map(d => compacto({ n: txt(d, 'nDup'), venc: txt(d, 'dVenc'), v: nv(d, 'vDup') }));
        const pagamentos = children(el(inf, 'pag'), 'detPag').map(d => compacto({ tPag: txt(d, 'tPag'), v: nv(d, 'vPag') }));
        const cpl = txt(infAdic, 'infCpl');
        return compacto({
            v: 1,
            tpNF: txt(ide, 'tpNF'),
            finNFe: txt(ide, 'finNFe'),
            idDest: txt(ide, 'idDest'),
            indFinal: txt(ide, 'indFinal'),
            crt: txt(emit, 'CRT'),
            emitUF: txt(el(emit, 'enderEmit'), 'UF'),
            destUF: txt(el(dest, 'enderDest'), 'UF'),
            destIE: txt(dest, 'IE'),
            refNFe: children(ide, 'refNFe').map(r => String(r.textContent || '').trim()).filter(Boolean),
            totais,
            itens,
            fatura: fat ? { nFat: txt(fat, 'nFat'), vOrig: nv(fat, 'vOrig'), vDesc: nv(fat, 'vDesc'), vLiq: nv(fat, 'vLiq') } : null,
            duplicatas,
            pagamentos,
            infAdic: { fisco: txt(infAdic, 'infAdFisco').slice(0, 1000), cpl: cpl.length > 2000 ? cpl.slice(0, 2000) + '...' : '' }
        });
    }

    function lerFiscal(xmlText) {
        const doc = new DOMParser().parseFromString(String(xmlText || '').replace(/^\uFEFF/, ''), 'application/xml');
        if (el(doc, 'parsererror')) return null;
        return lerFiscalDoc(doc);
    }

    // ---------------------------------------------------------------------
    // Envolve o leitor original (o original continua intacto)
    // ---------------------------------------------------------------------
    const parseOriginal = AW.nfe.parseXml;
    function parseXml(xmlText) {
        const r = parseOriginal(xmlText);
        try {
            const f = lerFiscal(xmlText);
            if (f) r.fiscal = f;
        } catch (e) { /* o fiscal nunca impede a importação */ }
        // XML original fica fora do JSON (não vai para o app_data)
        try { Object.defineProperty(r, '_xmlOriginal', { value: String(xmlText || ''), enumerable: false, configurable: true, writable: true }); } catch (e) { /* objeto congelado */ }
        return r;
    }
    AW.nfe.parseXml = parseXml;
    AW.nfe.lerFiscal = lerFiscal;
    AW.nfe.__fiscal = true;
    // O readFile original chama o leitor interno; troca por um que passa pelo novo
    AW.nfe.readFile = function (file) {
        return new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => { try { resolve(parseXml(r.result)); } catch (e) { reject(e); } };
            r.onerror = () => reject(new Error('Não consegui ler o arquivo ' + (file && file.name)));
            r.readAsText(file, 'utf-8');
        });
    };
    if (AW.nfeProvider && typeof AW.nfeProvider.fetchByChave === 'function' && AW.config && AW.http) {
        AW.nfeProvider.fetchByChave = async function (chave) {
            const url = AW.config.get().nfeLookupUrl;
            if (!url) throw new Error('Nenhuma API de consulta de NF-e configurada.');
            const final = url.includes('{chave}') ? url.replace('{chave}', chave) : url.replace(/\/+$/, '') + '/' + chave;
            const data = await AW.http.request(final, { timeout: 20000 });
            const xml = typeof data === 'string' ? data : (data && (data.xml || data.XML || data.conteudo));
            if (!xml) throw new Error('A API respondeu sem o XML da nota.');
            return parseXml(xml);
        };
    }

    // ---------------------------------------------------------------------
    // Motor de conferência
    // ---------------------------------------------------------------------
    const dig = (s) => String(s == null ? '' : s).replace(/\D/g, '');
    const norm = (s) => String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const n0 = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; };
    const fmt = (n, d) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d });
    const pct = (n) => fmt(n, 2) + '%';
    const moeda = (n) => 'R$ ' + fmt(n, 2);

    // CST/CSOSN que trazem ou indicam substituição tributária
    const CST_ST = ['10', '30', '60', '70', '90'];
    const CSOSN_ST = ['201', '202', '203', '500', '900'];
    // CFOP de devolução / retorno mais comuns (saída do fornecedor)
    const CFOP_DEVOLUCAO = /^[56](20[1-9]|21[0-1]|41[0-3]|503|553|555|556|660|661|662|918|919)$/;

    function regrasPadrao() {
        return [
            { id: 'padrao-tol-preco', tipo: 'tolerancia', chave: 'preco', valor: { percentual: 2 }, ativo: true, padrao: true },
            { id: 'padrao-tol-qtd', tipo: 'tolerancia', chave: 'quantidade', valor: { percentual: 0 }, ativo: true, padrao: true },
            { id: 'padrao-tol-total', tipo: 'tolerancia', chave: 'total', valor: { valor: 0.05 }, ativo: true, padrao: true },
            { id: 'padrao-tol-venc', tipo: 'tolerancia', chave: 'vencimento', valor: { dias: 3 }, ativo: true, padrao: true }
        ];
    }

    function tolerancias(regras) {
        const t = { preco: 2, quantidade: 0, total: 0.05, vencimento: 3 };
        regrasPadrao().concat(regras || []).forEach(r => {
            if (!r || r.ativo === false || r.tipo !== 'tolerancia') return;
            const v = r.valor || {};
            if (r.chave === 'preco' && v.percentual != null) t.preco = n0(v.percentual);
            if (r.chave === 'quantidade' && v.percentual != null) t.quantidade = n0(v.percentual);
            if (r.chave === 'total' && v.valor != null) t.total = n0(v.valor);
            if (r.chave === 'vencimento' && v.dias != null) t.vencimento = n0(v.dias);
        });
        return t;
    }

    // Regra mais específica para o item: NCM mais longo e, na ICMS, UF igual
    function regraPara(regras, tipo, item, uf) {
        const ncm = dig(item.ncm);
        let melhor = null, pontos = -1;
        (regras || []).forEach(r => {
            if (!r || r.ativo === false || r.tipo !== tipo) return;
            const v = r.valor || {};
            let p = 0;
            if (tipo === 'icms') {
                const ch = String(r.chave || '*').toUpperCase();
                if (ch !== '*' && ch !== String(uf || '').toUpperCase()) return;
                if (ch !== '*') p += 100;
                const pre = dig(v.ncm);
                if (pre) { if (!ncm.startsWith(pre)) return; p += pre.length; }
            } else {
                const pre = dig(r.chave);
                if (r.chave !== '*' && (!pre || !ncm.startsWith(pre))) return;
                p += pre.length;
                if (v.uf && String(v.uf).toUpperCase() !== String(uf || '').toUpperCase()) return;
                if (v.uf) p += 100;
            }
            if (p > pontos) { pontos = p; melhor = r; }
        });
        return melhor;
    }

    function produtoDoItem(item, produtos, vinculos, codparc) {
        const ps = produtos || [];
        if (item.ean) { const p = ps.find(x => x && (dig(x.ean) === item.ean || dig(x.codigoBarras) === item.ean)); if (p) return p; }
        const rel = (vinculos || []).find(v => v && String(v.CODPROPARC) === String(item.codigo) && (!codparc || !v.CODPARC || String(v.CODPARC) === String(codparc)));
        if (rel) { const p = ps.find(x => x && String(x.CODPROD) === String(rel.CODPROD)); if (p) return p; }
        const porCod = ps.find(x => x && x.codigo && String(x.codigo) === String(item.codigo));
        if (porCod) return porCod;
        const d = norm(item.descricao);
        return d ? ps.find(x => x && norm(x.nome || x.descricao) === d) || null : null;
    }

    function itensDoPedido(pedidos) {
        const out = [];
        (pedidos || []).forEach(p => (p && Array.isArray(p.itens) ? p.itens : []).forEach((it, i) => out.push({ it, idx: i + 1, pedido: p })));
        return out;
    }
    function itemPedidoDe(item, linhas, produto) {
        if (!linhas.length) return null;
        if (item.pedido && item.itemPedido) {
            const x = linhas.find(l => String(l.pedido.numero) === String(item.pedido) && (String(l.idx) === String(parseInt(item.itemPedido, 10)) || String(l.it.SEQUENCIA) === String(parseInt(item.itemPedido, 10))));
            if (x) return x;
        }
        if (produto && produto.CODPROD) { const x = linhas.find(l => l.it.CODPROD && String(l.it.CODPROD) === String(produto.CODPROD)); if (x) return x; }
        const x = linhas.find(l => l.it.codigo && (String(l.it.codigo) === String(item.codigo) || (produto && produto.codigo && String(l.it.codigo) === String(produto.codigo))));
        if (x) return x;
        const d = norm(item.descricao);
        return linhas.find(l => d && norm(l.it.descricao) === d) || null;
    }

    function diasEntre(a, b) {
        const x = Date.parse(String(a).slice(0, 10) + 'T12:00:00Z'), y = Date.parse(String(b).slice(0, 10) + 'T12:00:00Z');
        return isNaN(x) || isNaN(y) ? null : Math.round((y - x) / 86400000);
    }
    function prazosDoPedido(p) {
        if (!p) return null;
        // aceita: prazos [30, 60] | "30/60/90" | condicaoPagamento { dias: [...] } | condicaoPagamento "28/56"
        const c = p.condicaoPagamento != null ? p.condicaoPagamento : p.condicao;
        let lista = p.prazos != null ? p.prazos : c && Array.isArray(c.dias) ? c.dias : c;
        if (typeof lista === 'string') lista = lista.split(/[^\d]+/).filter(Boolean);
        if (!Array.isArray(lista)) return null;
        const d = lista.filter(x => x !== '' && x != null).map(n0).filter(n => n >= 0);
        return d.length ? d : null;
    }

    function conferir(nota, opcoes) {
        const o = opcoes || {};
        const out = [];
        const add = (codigo, gravidade, item, mensagem, esperado, encontrado, fonte) => out.push({ codigo, gravidade, item: item == null ? null : item, mensagem, esperado: esperado == null ? null : esperado, encontrado: encontrado == null ? null : encontrado, fonte: fonte || 'nota' });
        if (!nota) return out;
        const regras = (o.regras || []).filter(r => r && r.ativo !== false);
        const tol = tolerancias(regras);
        const f = nota.fiscal || {};
        const itens = Array.isArray(nota.itens) ? nota.itens : [];
        const fi = {}; (f.itens || []).forEach(x => { fi[x.n] = x; });
        const emitUF = String((nota.emitente && nota.emitente.uf) || f.emitUF || '').toUpperCase();
        const destUF = String(o.ufDestino || f.destUF || '').toUpperCase();
        const saidaFornecedor = nota.tipo !== 'ENTRADA' && f.tpNF !== '0';
        const pedidos = (Array.isArray(o.pedido) ? o.pedido : o.pedido ? [o.pedido] : []).filter(Boolean);
        const linhas = itensDoPedido(pedidos);
        const usado = new Map();

        // situação da autorização
        if (nota.situacao && !['100', '150'].includes(String(nota.situacao))) add('NOTA_NAO_AUTORIZADA', 'alta', null, `A nota não está autorizada na SEFAZ (situação ${nota.situacao}).`, '100', nota.situacao, 'nota');

        itens.forEach(it => {
            const n = it.item;
            const fx = fi[n] || {};
            const icms = fx.icms || {};
            const cfop = String(it.cfop || '');
            // ---- CFOP
            if (cfop) {
                if (saidaFornecedor && /^[123]/.test(cfop)) add('CFOP_ENTRADA_NA_SAIDA', 'media', n, `CFOP ${cfop} é de entrada, mas a nota do fornecedor é de saída.`, '5xxx ou 6xxx', cfop, 'nota');
                if (emitUF && destUF) {
                    if (cfop[0] === '6' && emitUF === destUF) add('CFOP_INTERESTADUAL_MESMA_UF', 'media', n, `CFOP ${cfop} é interestadual, mas emitente e destinatário são de ${emitUF}.`, '5xxx', cfop, 'nota');
                    if (cfop[0] === '5' && emitUF !== destUF) add('CFOP_INTERNO_OUTRA_UF', 'media', n, `CFOP ${cfop} é de operação interna, mas a nota vem de ${emitUF} para ${destUF}.`, '6xxx', cfop, 'nota');
                }
                if (cfop[0] === '7' && emitUF && emitUF !== 'EX') add('CFOP_EXTERIOR', 'baixa', n, `CFOP ${cfop} é de exportação/exterior. Confira a operação.`, null, cfop, 'nota');
                if (CFOP_DEVOLUCAO.test(cfop)) add('CFOP_DEVOLUCAO', 'baixa', n, `CFOP ${cfop} é de devolução ou retorno. Confira se a operação era esperada.`, null, cfop, 'nota');
                const rc = regras.find(r => r.tipo === 'cfop' && String(r.chave) === cfop && r.valor && r.valor.permitido === false);
                if (rc) add('CFOP_NAO_PERMITIDO', 'media', n, (rc.valor.mensagem ? String(rc.valor.mensagem) : `CFOP ${cfop} não é aceito pela empresa.`), 'outro CFOP', cfop, 'regra');
            }
            // ---- soma do item
            if (it.quantidade && it.valorUnit && it.valorTotal) {
                const calc = r2(it.quantidade * it.valorUnit);
                if (Math.abs(calc - it.valorTotal) > Math.max(tol.total, 0.01) + 1e-9) add('ITEM_TOTAL', 'media', n, `Quantidade x valor unitário (${moeda(calc)}) não bate com o total do item (${moeda(it.valorTotal)}).`, calc, it.valorTotal, 'nota');
            }
            // ---- cadastro do produto
            const prod = produtoDoItem(it, o.produtos, o.vinculos, o.codparc);
            if (prod) {
                const ncmCad = dig(prod.ncm || prod.NCM);
                if (ncmCad && dig(it.ncm) && ncmCad !== dig(it.ncm)) add('NCM_CADASTRO', 'media', n, `NCM da nota (${it.ncm}) é diferente do cadastro do produto (${ncmCad}).`, ncmCad, it.ncm, 'cadastro');
                const ipiCad = prod.aliqIpi != null ? prod.aliqIpi : prod.ipi != null ? prod.ipi : prod.pIPI;
                if (ipiCad != null && ipiCad !== '' && fx.ipi) {
                    const a = n0(fx.ipi.pIPI);
                    if (Math.abs(a - n0(ipiCad)) > 0.001) add('IPI_CADASTRO', 'media', n, `Alíquota de IPI da nota (${pct(a)}) é diferente do cadastro (${pct(n0(ipiCad))}).`, n0(ipiCad), a, 'cadastro');
                }
            }
            // ---- regras da empresa: IPI por NCM
            const rIpi = regraPara(regras, 'ipi', it, emitUF);
            if (rIpi && rIpi.valor && rIpi.valor.aliquota != null) {
                const a = n0(fx.ipi && fx.ipi.pIPI);
                if (Math.abs(a - n0(rIpi.valor.aliquota)) > 0.001) add('IPI_REGRA', 'media', n, `Alíquota de IPI ${pct(a)}; a regra da empresa para o NCM ${it.ncm} espera ${pct(n0(rIpi.valor.aliquota))}.`, n0(rIpi.valor.aliquota), a, 'regra');
            }
            // ---- regras da empresa: ICMS
            const rIcms = regraPara(regras, 'icms', it, emitUF);
            if (rIcms && rIcms.valor && rIcms.valor.aliquota != null && !icms.csosn) {
                const a = n0(icms.pICMS);
                if (Math.abs(a - n0(rIcms.valor.aliquota)) > 0.001) add('ICMS_ALIQUOTA', 'media', n, `Alíquota de ICMS ${pct(a)}; a regra da empresa (${rIcms.chave}${rIcms.valor.ncm ? ' / NCM ' + rIcms.valor.ncm : ''}) espera ${pct(n0(rIcms.valor.aliquota))}.`, n0(rIcms.valor.aliquota), a, 'regra');
            }
            // ---- regras da empresa: ST
            const rSt = regraPara(regras, 'st', it, destUF || emitUF);
            if (rSt && rSt.valor) {
                const temSt = n0(icms.vICMSST) > 0 || n0(icms.vICMSSTRet) > 0 || CST_ST.includes(icms.cst) || CSOSN_ST.includes(icms.csosn);
                if (rSt.valor.exige === true && !temSt) add('ST_AUSENTE', 'alta', n, `O NCM ${it.ncm} tem substituição tributária pela regra da empresa, mas o item não traz ST (CST ${icms.cst || icms.csosn || '---'}).`, 'com ST', 'sem ST', 'regra');
                if (rSt.valor.exige === false && n0(icms.vICMSST) > 0) add('ST_INDEVIDA', 'baixa', n, `O item traz ICMS-ST (${moeda(icms.vICMSST)}), mas a regra da empresa diz que o NCM ${it.ncm} não tem ST.`, 'sem ST', icms.vICMSST, 'regra');
                if (rSt.valor.mva != null && icms.pMVAST != null && Math.abs(n0(icms.pMVAST) - n0(rSt.valor.mva)) > 0.001) add('ST_MVA', 'media', n, `MVA da ST ${pct(icms.pMVAST)}; a regra da empresa espera ${pct(n0(rSt.valor.mva))}.`, n0(rSt.valor.mva), n0(icms.pMVAST), 'regra');
            }
            // ---- coerência do ICMS do próprio item
            if (icms.vBC != null && icms.pICMS != null && icms.vICMS != null) {
                const calc = r2(n0(icms.vBC) * n0(icms.pICMS) / 100);
                if (Math.abs(calc - n0(icms.vICMS)) > Math.max(0.05, tol.total)) add('ICMS_CALCULO', 'media', n, `Base x alíquota do ICMS dá ${moeda(calc)}, mas a nota traz ${moeda(icms.vICMS)}.`, calc, icms.vICMS, 'nota');
            }
            // ---- pedido
            if (linhas.length) {
                const lp = itemPedidoDe(it, linhas, prod);
                if (!lp) { add('ITEM_FORA_DO_PEDIDO', 'media', n, `O item "${it.descricao}" não foi encontrado no pedido.`, null, it.codigo, 'pedido'); return; }
                const pi = lp.it;
                const vu = n0(pi.valorUnit != null ? pi.valorUnit : pi.VLRUNIT);
                if (vu > 0 && it.valorUnit) {
                    const dif = (it.valorUnit - vu) / vu * 100;
                    if (Math.abs(dif) > tol.preco + 1e-9) add('PRECO_PEDIDO', Math.abs(dif) > tol.preco * 5 && dif > 0 ? 'alta' : 'media', n, `Preço unitário ${moeda(it.valorUnit)} difere do pedido ${lp.pedido.numero} (${moeda(vu)}): ${dif > 0 ? '+' : ''}${pct(dif)} (tolerância ${pct(tol.preco)}).`, vu, it.valorUnit, 'pedido');
                }
                const pedida = n0(pi.quantidade != null ? pi.quantidade : pi.QTDNEG);
                if (pedida > 0) {
                    const jaUsado = usado.get(lp) || 0;
                    const saldo = Math.max(0, pedida - n0(pi.recebido)) - jaUsado;
                    usado.set(lp, jaUsado + n0(it.quantidade));
                    if (n0(it.quantidade) > saldo * (1 + tol.quantidade / 100) + 1e-9) add('QTD_PEDIDO', 'media', n, `Quantidade ${fmt(it.quantidade, 3)} acima do saldo do pedido ${lp.pedido.numero} (${fmt(saldo, 3)}).`, saldo, it.quantidade, 'pedido');
                }
            }
        });

        // ---- totais da nota
        const t = f.totais || {};
        const somaItens = r2(itens.reduce((a, it) => a + n0(it.valorTotal), 0));
        const vProd = t.vProd != null ? t.vProd : nota.totais && nota.totais.produtos;
        if (itens.length && vProd != null && Math.abs(somaItens - n0(vProd)) > tol.total + 1e-9) add('TOTAL_PRODUTOS', 'alta', null, `A soma dos itens (${moeda(somaItens)}) não bate com o total dos produtos da nota (${moeda(vProd)}).`, somaItens, n0(vProd), 'nota');
        if (t.vNF != null && t.vProd != null) {
            const base = n0(t.vProd) - n0(t.vDesc) + n0(t.vST) + n0(t.vFCPST) + n0(t.vFrete) + n0(t.vSeg) + n0(t.vOutro) + n0(t.vII) + n0(t.vIPI) + n0(t.vIPIDevol);
            const ok = [base, base - n0(t.vICMSDeson)].some(v => Math.abs(r2(v) - n0(t.vNF)) <= tol.total + 1e-9);
            if (!ok) add('TOTAL_NOTA', 'alta', null, `Os componentes do total (${moeda(base)}) não somam o valor da nota (${moeda(t.vNF)}).`, r2(base), n0(t.vNF), 'nota');
        }
        const somaTot = (k, get) => r2((f.itens || []).reduce((a, x) => a + n0(get(x)), 0));
        if (t.vICMS != null && (f.itens || []).length) { const s = somaTot('vICMS', x => x.icms && x.icms.vICMS); if (Math.abs(s - n0(t.vICMS)) > tol.total + 1e-9) add('TOTAL_ICMS', 'media', null, `A soma do ICMS dos itens (${moeda(s)}) não bate com o total de ICMS (${moeda(t.vICMS)}).`, s, n0(t.vICMS), 'nota'); }
        if (t.vST != null && (f.itens || []).length) { const s = somaTot('vST', x => x.icms && x.icms.vICMSST); if (Math.abs(s - n0(t.vST)) > tol.total + 1e-9) add('TOTAL_ST', 'media', null, `A soma do ICMS-ST dos itens (${moeda(s)}) não bate com o total de ST (${moeda(t.vST)}).`, s, n0(t.vST), 'nota'); }
        if (t.vIPI != null && (f.itens || []).length) { const s = somaTot('vIPI', x => x.ipi && x.ipi.vIPI); if (Math.abs(s - n0(t.vIPI)) > tol.total + 1e-9) add('TOTAL_IPI', 'media', null, `A soma do IPI dos itens (${moeda(s)}) não bate com o total de IPI (${moeda(t.vIPI)}).`, s, n0(t.vIPI), 'nota'); }

        // ---- duplicatas
        const dups = f.duplicatas || [];
        if (dups.length) {
            const soma = r2(dups.reduce((a, d) => a + n0(d.v), 0));
            const alvo = f.fatura && f.fatura.vLiq != null ? n0(f.fatura.vLiq) : n0(t.vNF != null ? t.vNF : nota.totais && nota.totais.nota);
            if (alvo && Math.abs(soma - alvo) > tol.total + 1e-9) add('DUPLICATAS_TOTAL', 'media', null, `A soma das duplicatas (${moeda(soma)}) não bate com ${f.fatura && f.fatura.vLiq != null ? 'o líquido da fatura' : 'o total da nota'} (${moeda(alvo)}).`, alvo, soma, 'nota');
            const emissao = String(nota.emissao || '').slice(0, 10);
            dups.forEach((d, i) => { const dd = diasEntre(emissao, d.venc); if (dd != null && dd < 0) add('VENCIMENTO_ANTES_EMISSAO', 'media', null, `A duplicata ${d.n || i + 1} vence (${d.venc}) antes da emissão da nota.`, emissao, d.venc, 'nota'); });
            const prazos = prazosDoPedido(pedidos[0]);
            if (prazos && emissao) {
                const reais = dups.map(d => diasEntre(emissao, d.venc)).filter(x => x != null).sort((a, b) => a - b);
                const esper = prazos.slice().sort((a, b) => a - b);
                if (reais.length !== esper.length) add('VENCIMENTOS_PEDIDO', 'media', null, `A nota tem ${reais.length} parcela(s); a condição do pedido ${pedidos[0].numero} prevê ${esper.length}.`, esper.join('/') + ' dias', reais.join('/') + ' dias', 'pedido');
                else reais.forEach((d, i) => { if (Math.abs(d - esper[i]) > tol.vencimento) add('VENCIMENTOS_PEDIDO', 'media', null, `Parcela ${i + 1} vence em ${d} dias; a condição do pedido ${pedidos[0].numero} prevê ${esper[i]} dias.`, esper[i], d, 'pedido'); });
            }
        }
        const ordem = { alta: 0, media: 1, baixa: 2 };
        return out.sort((a, b) => ordem[a.gravidade] - ordem[b.gravidade] || (a.item || 0) - (b.item || 0));
    }

    // ---------------------------------------------------------------------
    // Banco (012) e lista em app_data (sem a 012)
    // ---------------------------------------------------------------------
    const COL = 'fiscalRegras', COL_KEY = 'aw_fiscal_regras', COL_GLOBAL = 'fiscalRegrasData';
    const isDemo = () => !!(window.AWDemo && window.AWDemo.active);
    const sb = () => window.supabaseClient || null;
    const semFuncao = (e) => !!e && (['PGRST202', 'PGRST205', '42883', '42P01'].includes(e.code) || e.status === 404 || /could not find the function|does not exist|schema cache/i.test(String(e.message || '')));
    let versao = null, detectando = null;

    function preview() {
        try { return String(window.location && window.location.port) === '5181'; } catch (e) { return false; }
    }
    function detectar() {
        if (detectando) return detectando;
        if (!isDemo() && !preview() && !sb()) { versao = 0; return Promise.resolve(0); } // tenta de novo quando o cliente existir
        detectando = (async () => {
            if (isDemo() || preview() || !sb() || typeof sb().rpc !== 'function') { versao = 0; return 0; }
            try {
                const r = await Promise.race([sb().rpc('aw_fiscal_versao'), new Promise(res => setTimeout(() => res({ error: { code: 'TIMEOUT' } }), 4000))]);
                versao = r && !r.error && r.data ? Number(r.data) || 0 : 0;
            } catch (e) { versao = 0; }
            return versao;
        })();
        return detectando;
    }
    const disponivel = () => versao > 0 && !isDemo();

    function listaLocal() {
        if (AW.store && AW.store.collections && AW.store.collections[COL]) return AW.store.all(COL);
        return Array.isArray(window[COL_GLOBAL]) ? window[COL_GLOBAL] : [];
    }
    function registrarColecao() {
        if (AW.setores && typeof AW.setores.colecao === 'function') AW.setores.colecao(COL, COL_KEY, COL_GLOBAL);
        else if (AW.store && AW.store.collections && !AW.store.collections[COL]) AW.store.collections[COL] = { key: COL_KEY, global: COL_GLOBAL, route: 'fiscal-regras' };
    }

    let cacheRegras = null;
    async function carregarRegras(forcar) {
        if (cacheRegras && !forcar) return cacheRegras;
        await detectar();
        if (disponivel()) {
            try {
                const r = await sb().from('fiscal_regras').select('id, tipo, chave, valor, ativo, atualizado_em, atualizado_por').order('tipo');
                if (!r.error && Array.isArray(r.data)) { cacheRegras = r.data; return cacheRegras; }
            } catch (e) { /* cai na lista local */ }
        }
        cacheRegras = listaLocal().filter(x => x && !x.__deleted);
        return cacheRegras;
    }
    function regrasEmCache() { return cacheRegras || listaLocal(); }

    function validarRegra(r) {
        const tipos = ['tolerancia', 'icms', 'st', 'ipi', 'cfop'];
        if (!r || !tipos.includes(r.tipo)) throw new Error('Tipo de regra inválido.');
        const chave = String(r.chave == null ? '' : r.chave).trim().toUpperCase();
        if (!chave) throw new Error('Informe a chave da regra.');
        if (chave.length > 20) throw new Error('Chave longa demais.');
        if (r.tipo === 'cfop' && !/^\d{4}$/.test(chave)) throw new Error('CFOP tem 4 dígitos.');
        if ((r.tipo === 'st' || r.tipo === 'ipi') && chave !== '*' && !/^\d{2,8}$/.test(chave)) throw new Error('Use o NCM (ou o começo dele, de 2 a 8 dígitos).');
        if (r.tipo === 'icms' && chave !== '*' && !/^[A-Z]{2}$/.test(chave)) throw new Error('Use a UF de origem (ex.: SP) ou *.');
        return { id: r.id || ('fr_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)), tipo: r.tipo, chave, valor: r.valor && typeof r.valor === 'object' ? r.valor : {}, ativo: r.ativo !== false };
    }

    async function salvarRegra(regra) {
        const r = validarRegra(regra);
        await detectar();
        if (disponivel()) {
            const x = await sb().rpc('fiscal_regra_salvar', { p: r });
            if (x.error) throw new Error(x.error.message || 'Não foi possível salvar a regra.');
        } else {
            registrarColecao();
            if (AW.store && AW.store.collections[COL]) AW.store.upsert(COL, Object.assign({}, r, { atualizado_em: new Date().toISOString(), atualizado_por: (window.loggedUser && window.loggedUser.username) || '' }));
        }
        cacheRegras = null;
        return r;
    }
    async function excluirRegra(id) {
        await detectar();
        if (disponivel()) {
            const x = await sb().rpc('fiscal_regra_salvar', { p: { id, excluir: true } });
            if (x.error) throw new Error(x.error.message || 'Não foi possível excluir a regra.');
        } else if (AW.store && AW.store.collections[COL]) AW.store.remove(COL, id);
        cacheRegras = null;
    }

    async function salvarConferencia(chave, alertas) {
        await detectar();
        if (!disponivel() || !chave) return { ok: false, modo: 'local' };
        try {
            const x = await sb().rpc('fiscal_conferencia_salvar', { p_chave: String(chave), p_divergencias: (alertas || []).map(a => ({ codigo: a.codigo, gravidade: a.gravidade, item: a.item, mensagem: a.mensagem, dados: { esperado: a.esperado, encontrado: a.encontrado, fonte: a.fonte } })) });
            if (x.error) { if (!semFuncao(x.error)) console.warn('[Fiscal] conferência não foi ao banco:', x.error.message); return { ok: false, modo: 'local' }; }
            return { ok: true, modo: 'servidor', abertas: x.data };
        } catch (e) { return { ok: false, modo: 'local' }; }
    }
    async function resolverNoBanco(chave, codigo, item, obs) {
        await detectar();
        if (!disponivel()) return false;
        try {
            const x = await sb().rpc('fiscal_divergencia_resolver', { p_chave: String(chave), p_codigo: codigo || null, p_item: item == null ? null : item, p_obs: obs || null });
            return !x.error;
        } catch (e) { return false; }
    }

    // Conferência completa de uma nota com o que está carregado na tela
    function contexto(nota) {
        const arr = (n) => (Array.isArray(window[n]) ? window[n] : []);
        const pedidos = AW.store && AW.store.collections && AW.store.collections.pedidos ? AW.store.all('pedidos') : arr('pedidosData');
        const ids = new Set(nota.pedidoIds || []);
        const nums = new Set((nota.pedidos || []).map(String));
        const peds = pedidos.filter(p => p && p.status !== 'CANCELADO' && (ids.has(p.id) || nums.has(String(p.numero)) || (p.NUNOTA && nums.has(String(p.NUNOTA)))));
        const forn = arr('suppliersData').find(s => s && s.id === nota.fornecedorId) || null;
        const ufEmpresa = (() => { try { const t = window.AWTenant; const m = t && (t.empresa || t.tenant || t.atual); return (m && (m.uf || (m.endereco && m.endereco.uf))) || ''; } catch (e) { return ''; } })();
        return { pedido: peds, produtos: arr('productsData'), vinculos: arr('produtoParceiroData'), codparc: forn && forn.CODPARC, regras: regrasEmCache(), ufDestino: (nota.fiscal && nota.fiscal.destUF) || ufEmpresa };
    }
    function conferirNota(nota) { return conferir(nota, contexto(nota)); }

    // Versão curta para guardar na nota (aw_nfe)
    function resumo(alertas) {
        return (alertas || []).map(a => ({ codigo: a.codigo, gravidade: a.gravidade, item: a.item, mensagem: a.mensagem, esperado: a.esperado, encontrado: a.encontrado, fonte: a.fonte }));
    }

    const agora = () => (typeof window.getBrazilTime === 'function' ? window.getBrazilTime() : new Date().toISOString());
    const mesmo = (a, b) => a.codigo === b.codigo && (a.item == null ? null : a.item) === (b.item == null ? null : b.item);
    // Confere e grava os alertas na própria nota (aw_nfe), mantendo o que já foi resolvido
    function aplicar(nota) {
        if (!nota) return [];
        const novos = resumo(conferirNota(nota));
        const antes = Array.isArray(nota.fiscalAlertas) ? nota.fiscalAlertas : [];
        novos.forEach(a => { const v = antes.find(x => x && x.resolvido && mesmo(x, a)); if (v) a.resolvido = v.resolvido; });
        nota.fiscalAlertas = novos;
        nota.fiscalConferidaEm = agora();
        return novos;
    }
    const abertos = (nota) => ((nota && nota.fiscalAlertas) || []).filter(a => a && !a.resolvido);
    function contagem(nota) {
        const c = { alta: 0, media: 0, baixa: 0, resolvidos: 0, total: 0 };
        ((nota && nota.fiscalAlertas) || []).forEach(a => { if (!a) return; c.total++; if (a.resolvido) c.resolvidos++; else if (c[a.gravidade] != null) c[a.gravidade]++; });
        return c;
    }
    // Marca como resolvido (na nota) e, com a 012, no banco
    function resolver(nota, alvo, obs) {
        const quem = (window.loggedUser && (window.loggedUser.username || window.loggedUser.fullname)) || 'sistema';
        let n = 0;
        ((nota && nota.fiscalAlertas) || []).forEach(a => {
            if (!a || a.resolvido) return;
            if (alvo && !mesmo(a, alvo)) return;
            a.resolvido = { por: quem, em: agora(), obs: String(obs || '').slice(0, 500) };
            n++;
        });
        if (n && nota.chave) resolverNoBanco(nota.chave, alvo ? alvo.codigo : null, alvo ? alvo.item : null, obs).catch(() => {});
        return n;
    }

    // ---------------------------------------------------------------------
    // Provedor de NF-e da empresa pelo servidor (/api/nfe). Sem ele, a
    // consulta por chave continua usando a URL configurada como hoje.
    // ---------------------------------------------------------------------
    const servidor = { estado: null };
    async function jwt() {
        try { const s = await sb().auth.getSession(); return (s && s.data && s.data.session && s.data.session.access_token) || ''; } catch (e) { return ''; }
    }
    async function chamarApi(qs) {
        const t = await jwt();
        if (!t) throw new Error('Faça login para consultar o provedor de NF-e.');
        const r = await fetch('/api/nfe?' + qs, { headers: { Authorization: 'Bearer ' + t, Accept: 'application/json' } });
        let d = {};
        try { d = await r.json(); } catch (e) { /* sem corpo */ }
        if (!r.ok) throw new Error(d.erro || ('Provedor de NF-e: erro ' + r.status));
        return d;
    }
    async function situacaoProvedor() {
        if (isDemo() || preview() || !sb() || !sb().auth) return null;
        try { servidor.estado = await chamarApi('acao=situacao'); } catch (e) { servidor.estado = null; }
        return servidor.estado;
    }
    if (AW.nfeProvider) {
        const isConfOriginal = AW.nfeProvider.isConfigured;
        const buscarUrl = AW.nfeProvider.fetchByChave;
        AW.nfeProvider.isConfigured = function () {
            let porUrl = false;
            try { porUrl = !!(isConfOriginal && isConfOriginal.call(AW.nfeProvider)); } catch (e) { porUrl = false; }
            return porUrl || !!(servidor.estado && servidor.estado.configurado);
        };
        AW.nfeProvider.fetchByChave = async function (chave) {
            let porUrl = false;
            try { porUrl = !!(isConfOriginal && isConfOriginal.call(AW.nfeProvider)); } catch (e) { porUrl = false; }
            if (porUrl || !(servidor.estado && servidor.estado.configurado)) return buscarUrl.call(AW.nfeProvider, chave);
            const d = await chamarApi('acao=baixar&chave=' + encodeURIComponent(String(chave).replace(/\D/g, '')));
            return parseXml(d.xml);
        };
        AW.nfeProvider.situacaoServidor = situacaoProvedor;
        AW.nfeProvider.consultarServidor = (cnpj, versao) => chamarApi('acao=consultar' + (cnpj ? '&cnpj=' + encodeURIComponent(cnpj) : '') + (versao ? '&versao=' + encodeURIComponent(versao) : ''));
    }

    AW.fiscal = {
        conferir, conferirNota, regrasPadrao, tolerancias, carregarRegras, regrasEmCache, salvarRegra, excluirRegra, validarRegra,
        salvarConferencia, resolverNoBanco, resumo, detectar, disponivel, lerFiscal,
        aplicar, abertos, contagem, resolver, situacaoProvedor,
        get versao() { return versao; },
        colecao: { nome: COL, chave: COL_KEY, global: COL_GLOBAL }
    };
    registrarColecao();
    // A detecção não bloqueia nada; roda quando o cliente do Supabase existir
    try {
        setTimeout(() => { detectar().then(() => carregarRegras()).catch(() => {}); }, 1500);
        // o login pode terminar depois: tenta a situação do provedor algumas vezes
        [2000, 8000, 30000].forEach(ms => setTimeout(() => { if (!servidor.estado) situacaoProvedor().catch(() => {}); }, ms));
    } catch (e) { /* sem timers */ }
})();
