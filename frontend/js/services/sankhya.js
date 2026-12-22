// =========================================================================
// CONTROLADORIA AW — MODELO DE DADOS NO PADRÃO SANKHYA (v1)
//
// Os registros do sistema ganham os mesmos códigos e campos do Sankhya:
//
//   Parceiro  (TGFPAR)  fornecedores, transportadoras e motoristas -> CODPARC
//   Produto   (TGFPRO)  catálogo                                    -> CODPROD, CODVOL, REFERENCIA
//   Veículo   (TGFVEI)  placas                                      -> CODVEICULO, PLACA
//   Cabeçalho (TGFCAB)  pedido de compra (TIPMOV 'O') e entrada (TIPMOV 'C')
//                       -> NUNICO (número único daqui), NUNOTA (número único do Sankhya),
//                          NUMNOTA, CODPARC, CODEMP, CODTIPOPER, DTNEG, CHAVENFE, VLRNOTA
//   Item      (TGFITE)  -> SEQUENCIA, CODPROD, QTDNEG, QTDENTREGUE, CODVOL, VLRUNIT, VLRTOT
//   Ligação   (TGFVAR)  item da entrada x item do pedido -> NUNOTAORIG, SEQUENCIAORIG
//   Produto x Parceiro  código do produto no fornecedor -> CODPARC, CODPROD, CODPROPARC
//
// Campos próprios deste sistema seguem a regra do Sankhya para campos
// adicionais: prefixo AD_ (ex.: AD_QTDCONFERIDA, AD_PLACA).
//
// Os códigos criados aqui são sequenciais. Ao importar do Sankhya, o
// código de lá passa a valer (o casamento é por CNPJ, código ou barras).
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};
    const digits = (s) => String(s == null ? '' : s).replace(/\D+/g, '');
    const toNum = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isNaN(n) ? 0 : n; };
    const arr = (name) => (Array.isArray(window[name]) ? window[name] : []);

    // ---------------------------------------------------------------------
    // Configuração da empresa no Sankhya (fica junto da config de integração)
    // ---------------------------------------------------------------------
    const CFG_KEY = 'aw_sankhya_cfg';
    const defaults = {
        ativo: false,          // liga o conector (precisa das variáveis no servidor)
        CODEMP: 1,             // empresa
        TOP_PEDIDO: 1,         // tipo de operação do pedido de compra
        TOP_ENTRADA: 200,      // tipo de operação da nota de compra (entrada)
        CODTIPVENDA: 0,        // tipo de negociação
        CODNAT: 0,             // natureza
        CODCENCUS: 0,          // centro de resultado
        enviarAoLancarMapa: false,
        camposAD: false
    };
    const cfg = {
        get() { try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); } catch (e) { return Object.assign({}, defaults); } },
        set(patch) { const n = Object.assign(cfg.get(), patch || {}); localStorage.setItem(CFG_KEY, JSON.stringify(n)); return n; }
    };

    // ---------------------------------------------------------------------
    // Sequências (o próximo código é o maior que existe + 1)
    // ---------------------------------------------------------------------
    function maxOf(lists, field) {
        let m = 0;
        lists.forEach(l => l.forEach(x => { const n = parseInt(x && x[field], 10); if (!isNaN(n) && n > m) m = n; }));
        return m;
    }
    const seq = {
        CODPARC: () => maxOf([arr('suppliersData'), arr('carriersData'), arr('driversData')], 'CODPARC') + 1,
        CODPROD: () => maxOf([arr('productsData')], 'CODPROD') + 1,
        CODVEICULO: () => maxOf([arr('platesData')], 'CODVEICULO') + 1,
        NUNICO: () => maxOf([arr('mapData'), arr('pedidosData'), arr('patioData')], 'NUNICO') + 1
    };

    // Preenche os códigos que faltam. Só acrescenta campos: não apaga nada.
    // Retorna quantos registros mudaram.
    function ensureCodes() {
        let changed = 0;
        let nextParc = seq.CODPARC(), nextProd = seq.CODPROD(), nextVei = seq.CODVEICULO(), nextUnico = seq.NUNICO();
        const parc = (list, flag) => list.forEach(x => {
            if (!x) return;
            if (!x.CODPARC) { x.CODPARC = nextParc++; changed++; }
            if (x[flag] !== 'S') { x[flag] = 'S'; changed++; }
        });
        parc(arr('suppliersData'), 'FORNECEDOR');
        parc(arr('carriersData'), 'TRANSPORTADORA');
        parc(arr('driversData'), 'MOTORISTA');

        const usados = new Set(arr('productsData').map(p => parseInt(p.CODPROD, 10)).filter(n => !isNaN(n)));
        arr('productsData').forEach(p => {
            if (!p || p.CODPROD) return;
            const c = parseInt(p.codigo, 10);
            if (!isNaN(c) && String(c) === String(p.codigo).trim() && !usados.has(c)) p.CODPROD = c;
            else { while (usados.has(nextProd)) nextProd++; p.CODPROD = nextProd++; }
            usados.add(p.CODPROD);
            if (!p.CODVOL) p.CODVOL = 'UN';
            changed++;
        });
        arr('platesData').forEach(v => { if (v && !v.CODVEICULO) { v.CODVEICULO = nextVei++; changed++; } });

        // Mapas cegos = cabeçalho da entrada. O caminhão herda o número do mapa.
        arr('mapData').slice().sort((a, b) => String(a.id).localeCompare(String(b.id))).forEach(m => {
            if (m && !m.NUNICO) { m.NUNICO = nextUnico++; changed++; }
        });
        const porId = new Map(arr('mapData').map(m => [m.id, m]));
        arr('patioData').forEach(t => {
            if (!t || t.NUNICO) return;
            const m = porId.get(t.id);
            if (m) { t.NUNICO = m.NUNICO; changed++; }
        });
        arr('pedidosData').forEach(p => { if (p && !p.NUNICO) { p.NUNICO = nextUnico++; changed++; } });
        return changed;
    }

    // ---------------------------------------------------------------------
    // Buscas por código / CNPJ / barras
    // ---------------------------------------------------------------------
    const find = {
        parceiroPorCnpj(cnpj, lista) {
            const d = digits(cnpj);
            if (!d) return null;
            return arr(lista || 'suppliersData').find(x => digits(x.cnpj || x.CGC_CPF) === d) || null;
        },
        parceiroPorCod(cod) {
            const c = parseInt(cod, 10);
            return [arr('suppliersData'), arr('carriersData'), arr('driversData')].map(l => l.find(x => parseInt(x.CODPARC, 10) === c)).find(Boolean) || null;
        },
        produtoPorCod(cod) { const c = parseInt(cod, 10); return arr('productsData').find(p => parseInt(p.CODPROD, 10) === c) || null; },
        produtoPorBarras(ean) { const e = digits(ean); return e ? arr('productsData').find(p => digits(p.CODBARRA) === e || (p.barras || []).includes(e)) || null : null; },
        // Item do XML -> produto do catálogo: relação produto x parceiro, depois código de barras
        produtoDoItem(codparc, item) {
            const rel = arr('produtoParceiroData').find(r => String(r.CODPARC) === String(codparc) && String(r.CODPROPARC) === String(item.codigo));
            if (rel) return find.produtoPorCod(rel.CODPROD);
            return find.produtoPorBarras(item.ean) || find.produtoPorBarras(item.eanTrib) || null;
        }
    };

    function vincularProduto(codparc, codproparc, codprod, unidadeParc) {
        if (!AW.store || !codparc || !codproparc) return null;
        const id = `${codparc}_${codproparc}`;
        if (!codprod) { AW.store.remove('produtoParceiro', id); return null; }
        return AW.store.upsert('produtoParceiro', { id, CODPARC: parseInt(codparc, 10), CODPROPARC: String(codproparc), CODPROD: parseInt(codprod, 10), UNIDADEPARC: unidadeParc || '' });
    }

    // ---------------------------------------------------------------------
    // Conversões: sistema -> Sankhya
    // ---------------------------------------------------------------------
    const hoje = () => { const d = new Date(); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };
    const dataBR = (iso) => { if (!iso) return ''; const p = String(iso).slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso; };
    const dataISO = (br) => { if (!br) return ''; const s = String(br); if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10); const p = s.slice(0, 10).split('/'); return p.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : ''; };

    const r0chave = (rows) => !!(rows[0] && rows[0].chave);

    const toSankhya = {
        parceiro(x, tipo) {
            const cnpj = digits(x.cnpj || x.doc || x.CGC_CPF);
            return {
                CODPARC: x.CODPARC || null,
                NOMEPARC: (x.apelido || x.nome || '').toUpperCase(),
                RAZAOSOCIAL: (x.nome || '').toUpperCase(),
                CGC_CPF: cnpj,
                TIPPESSOA: cnpj.length === 11 ? 'F' : 'J',
                FORNECEDOR: tipo === 'fornecedor' || x.FORNECEDOR === 'S' ? 'S' : 'N',
                TRANSPORTADORA: tipo === 'transportadora' || x.TRANSPORTADORA === 'S' ? 'S' : 'N',
                MOTORISTA: tipo === 'motorista' || x.MOTORISTA === 'S' ? 'S' : 'N',
                ATIVO: x.ATIVO || 'S'
            };
        },
        produto(p) {
            return { CODPROD: p.CODPROD || null, DESCRPROD: (p.nome || '').toUpperCase(), REFERENCIA: p.codigo || '', CODVOL: p.CODVOL || 'UN', CODBARRA: p.CODBARRA || '', ATIVO: p.ATIVO || 'S' };
        },
        veiculo(v) {
            const mot = arr('driversData').find(d => d.id === v.driverId);
            return { CODVEICULO: v.CODVEICULO || null, PLACA: (v.numero || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), CODMOTORISTA: mot ? mot.CODPARC || null : null, ATIVO: 'S' };
        },
        // Pedido de compra -> cabeçalho TIPMOV 'O' + itens
        pedido(p) {
            const c = cfg.get();
            const forn = find.parceiroPorCnpj(p.fornecedor && p.fornecedor.cnpj) || arr('suppliersData').find(s => (s.nome || '') === (p.fornecedor && p.fornecedor.nome));
            return {
                cabecalho: {
                    NUNOTA: p.NUNOTA || null, AD_NUNICO: p.NUNICO, NUMNOTA: toNum(p.numero) || 0, TIPMOV: 'O',
                    CODEMP: p.CODEMP || c.CODEMP, CODTIPOPER: p.CODTIPOPER || c.TOP_PEDIDO, CODPARC: p.CODPARC || (forn && forn.CODPARC) || null,
                    CODTIPVENDA: c.CODTIPVENDA, CODNAT: c.CODNAT, CODCENCUS: c.CODCENCUS,
                    DTNEG: dataBR(p.emissao) || hoje(), DTPREVENT: dataBR(p.previsao), OBSERVACAO: p.obs || '',
                    PENDENTE: p.status === 'ATENDIDO' || p.status === 'CANCELADO' ? 'N' : 'S'
                },
                itens: (p.itens || []).map((i, idx) => ({
                    SEQUENCIA: i.SEQUENCIA || idx + 1, CODPROD: i.CODPROD || (find.produtoPorCod(i.codigo) || {}).CODPROD || null,
                    QTDNEG: toNum(i.quantidade), QTDENTREGUE: toNum(i.recebido), CODVOL: i.unidade || 'UN',
                    VLRUNIT: toNum(i.valorUnit), PENDENTE: toNum(i.recebido) >= toNum(i.quantidade) ? 'N' : 'S'
                }))
            };
        },
        // Mapa cego lançado -> uma nota de compra (TIPMOV 'C') por NF do caminhão.
        // Quantidade da NF em QTDNEG, contagem em AD_QTDCONFERIDA e a ligação
        // com o pedido em NUNOTAORIG/SEQUENCIAORIG.
        entradas(m) {
            const c = cfg.get();
            const linhas = (m.rows || []).filter(r => r.desc && String(r.desc).trim());
            const grupos = new Map();
            linhas.forEach(r => { const k = r.chave || ('NF' + (r.nf || '')); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(r); });
            return Array.from(grupos.entries()).map(([k, rows]) => {
                const n = r0chave(rows) && AW.store ? AW.store.get('nfe', rows[0].chave) : null;
                const forn = (n && find.parceiroPorCnpj(n.emitente && n.emitente.cnpj))
                    || (rows[0].CODPARC && find.parceiroPorCod(rows[0].CODPARC))
                    || arr('suppliersData').find(s => (s.nome || '') === rows[0].forn);
                return {
                    ref: k,
                    cabecalho: {
                        NUNOTA: (m.NUNOTAS && m.NUNOTAS[k]) || null, AD_NUNICO: m.NUNICO,
                        NUMNOTA: toNum((n && n.numero) || rows[0].nf) || 0, SERIENOTA: (n && n.serie) || '',
                        TIPMOV: 'C', CODEMP: c.CODEMP, CODTIPOPER: c.TOP_ENTRADA, CODPARC: (forn && forn.CODPARC) || null,
                        CODTIPVENDA: c.CODTIPVENDA, CODNAT: c.CODNAT, CODCENCUS: c.CODCENCUS,
                        DTNEG: dataBR(m.date) || hoje(), DTENTSAIC: dataBR(m.date) || hoje(),
                        CHAVENFE: (n && n.chave) || '', VLRNOTA: n ? toNum(n.totais && n.totais.nota) : 0,
                        AD_PLACA: m.placa || '', AD_SETOR: m.setor || '',
                        AD_DIVERGENCIA: rows.some(r => toNum(r.qty) !== toNum(r.qty_nf)) ? 'S' : 'N'
                    },
                    itens: rows.map((r, idx) => {
                        const ped = r.pedido ? arr('pedidosData').find(p => String(p.numero) === String(r.pedido) || String(p.NUNOTA) === String(r.pedido)) : null;
                        const temPed = !!(ped && ped.NUNOTA);
                        return {
                            SEQUENCIA: idx + 1, CODPROD: r.CODPROD || (find.produtoPorBarras(r.ean) || {}).CODPROD || null,
                            QTDNEG: toNum(r.qty_nf), AD_QTDCONFERIDA: toNum(r.qty), CODVOL: r.un || 'UN',
                            AD_CODPROPARC: r.cod || '', AD_DESCRXML: r.desc,
                            NUNOTAORIG: temPed ? ped.NUNOTA : null, SEQUENCIAORIG: temPed && r.itemPedido ? toNum(r.itemPedido) : null
                        };
                    })
                };
            });
        }
    };

    // ---------------------------------------------------------------------
    // Conversões: Sankhya -> sistema
    // ---------------------------------------------------------------------
    const fromSankhya = {
        parceiro(r) {
            return { CODPARC: toNum(r.CODPARC), nome: r.RAZAOSOCIAL || r.NOMEPARC || '', apelido: r.NOMEPARC || '', cnpj: AW.nfe ? AW.nfe.fmtCnpj(r.CGC_CPF) : r.CGC_CPF, FORNECEDOR: r.FORNECEDOR, TRANSPORTADORA: r.TRANSPORTADORA, MOTORISTA: r.MOTORISTA, ATIVO: r.ATIVO || 'S', origem: 'Sankhya' };
        },
        produto(r) {
            return { CODPROD: toNum(r.CODPROD), nome: (r.DESCRPROD || '').toUpperCase(), codigo: String(r.REFERENCIA || r.CODPROD || ''), CODVOL: r.CODVOL || 'UN', CODBARRA: r.CODBARRA || '', ATIVO: r.ATIVO || 'S', origem: 'Sankhya' };
        },
        veiculo(r) { return { CODVEICULO: toNum(r.CODVEICULO), numero: String(r.PLACA || '').toUpperCase(), origem: 'Sankhya' }; },
        pedido(cab, itens) {
            const forn = find.parceiroPorCod(cab.CODPARC);
            const lista = (itens || []).map(i => {
                const prod = find.produtoPorCod(i.CODPROD);
                return { SEQUENCIA: toNum(i.SEQUENCIA), CODPROD: toNum(i.CODPROD), codigo: prod ? prod.codigo || String(prod.CODPROD) : String(i.CODPROD), descricao: prod ? prod.nome : (i.DESCRPROD || ''), unidade: i.CODVOL || 'UN', quantidade: toNum(i.QTDNEG), recebido: toNum(i.QTDENTREGUE), valorUnit: toNum(i.VLRUNIT), item: toNum(i.SEQUENCIA) };
            });
            const done = lista.length && lista.every(i => i.recebido >= i.quantidade);
            return {
                id: 'SK_' + cab.NUNOTA, NUNOTA: toNum(cab.NUNOTA), numero: String(cab.NUMNOTA && toNum(cab.NUMNOTA) ? cab.NUMNOTA : cab.NUNOTA),
                CODPARC: toNum(cab.CODPARC), CODEMP: toNum(cab.CODEMP), CODTIPOPER: toNum(cab.CODTIPOPER),
                fornecedor: { nome: forn ? forn.nome : (cab.NOMEPARC || ''), cnpj: forn ? forn.cnpj : '' },
                emissao: dataISO(cab.DTNEG), previsao: dataISO(cab.DTPREVENT), obs: cab.OBSERVACAO || '',
                status: cab.PENDENTE === 'N' ? 'ATENDIDO' : (lista.some(i => i.recebido > 0) ? (done ? 'ATENDIDO' : 'PARCIAL') : 'ABERTO'),
                itens: lista, origem: 'Sankhya'
            };
        }
    };

    // Junta a lista importada com a local: casa por código, CNPJ ou barras e mantém o id daqui
    function mesclar(globalName, vindos, chaveFn) {
        if (!Array.isArray(window[globalName])) window[globalName] = [];
        const local = window[globalName];
        let novos = 0, atualizados = 0;
        vindos.forEach(v => {
            const alvo = local.find(x => chaveFn(x, v));
            if (alvo) { Object.assign(alvo, v, { id: alvo.id }); atualizados++; }
            else { local.push(Object.assign({ id: 'SK' + Date.now() + Math.floor(Math.random() * 1e5) }, v)); novos++; }
        });
        return { novos, atualizados };
    }

    AW.sankhya = Object.assign(AW.sankhya || {}, {
        cfg, seq, ensureCodes, sankhyaCfgEmp: () => cfg.get().CODEMP, find, vincularProduto, toSankhya, fromSankhya, mesclar,
        util: { digits, toNum, dataBR, dataISO }
    });
})();
