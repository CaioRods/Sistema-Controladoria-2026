// =============================================================================
// Controladoria AW - Modo demonstração
// -----------------------------------------------------------------------------
// Liga um conjunto de dados fictícios (caminhões, notas, mapas, pesagens,
// pedidos, agenda, ocorrências...) para testar o sistema como se estivesse
// funcionando, SEM tocar nos dados reais:
//   - nada é gravado no Supabase (as gravações do app_data são descartadas);
//   - o cache do navegador fica separado (prefixo "awdemo:"), então o cache real
//     não é sujado;
//   - envios para /api (Sankhya) são bloqueados;
//   - com várias empresas (erp-tenant.js), cada empresa tem a sua demonstração
//     no navegador (o cache fica em "t:<empresa>:...").
// Usuários, grupos e chat continuam vindo do servidor (só leitura), para o login
// e as permissões funcionarem normalmente.
// Liga/desliga: Configurações > Modo demonstração, Ctrl+K "demonstração",
// ou ?demo=1 / ?demo=0 na URL.
// Precisa ser carregado logo depois de config.js (antes dos módulos).
// =============================================================================
(function () {
    'use strict';
    if (window.AWDemo) return;

    const FLAG = 'aw_demo_mode';
    const STORE = 'aw_demo_store_v1';
    const PREFIX = 'awdemo:';

    // Chaves do app_data que o modo demonstração substitui por dados fictícios
    const DEMO_KEYS = [
        'aw_caminhoes_v2', 'mapas_cegos_v3', 'aw_materia_prima', 'aw_carregamento', 'aw_requests',
        'aw_suppliers', 'aw_carriers', 'aw_drivers', 'aw_plates', 'aw_products',
        'aw_nfe', 'aw_pedidos', 'aw_produto_parceiro', 'aw_sankhya_inbox',
        'aw_agendamentos', 'aw_ocorrencias', 'aw_checklists',
        'aw_mk_tolerancias', 'aw_mk_docas', 'aw_mk_tratativas'
    ];
    // Chaves do navegador que seguem as reais (preferências, usuários, chat)
    const PASS = new Set([FLAG, STORE, 'aw_dark_mode', 'aw_fast_mode', 'aw_last_view', 'aw_tv_som', 'aw_dash_layout',
        'mapa_cego_users', 'mapa_cego_groups', 'aw_custom_easter_eggs', 'aw_chat_messages', 'aw_chat_groups', 'sidebar_collapsed']);

    const LS = window.localStorage;
    const rawGet = Storage.prototype.getItem;
    const rawSet = Storage.prototype.setItem;
    const rawRemove = Storage.prototype.removeItem;

    const active = (() => {
        try {
            const q = new URLSearchParams(location.search);
            if (q.get('demo') === '1') rawSet.call(LS, FLAG, '1');
            if (q.get('demo') === '0') rawRemove.call(LS, FLAG);
            return rawGet.call(LS, FLAG) === '1';
        } catch (e) { return false; }
    })();

    const isolated = (k) => typeof k === 'string' && !PASS.has(k) && /^(aw_|mapas_cegos|mapa_cego_)/.test(k);

    function clearDemoCache() {
        try {
            const keys = [];
            // com várias empresas, o cache fictício fica em "t:<empresa>:awdemo:..." (erp-tenant.js)
            for (let i = 0; i < LS.length; i++) { const k = LS.key(i); if (k && (k.startsWith(PREFIX) || /^t:[a-z0-9-]+:awdemo:/.test(k))) keys.push(k); }
            keys.forEach(k => rawRemove.call(LS, k));
            rawRemove.call(LS, STORE);
        } catch (e) { /* nada */ }
    }

    function enter() {
        if (!confirm('Ligar o modo demonstração?\n\nO sistema passa a mostrar dados fictícios para teste. Nada do que você fizer será gravado nos dados reais. Para voltar, use "Sair da demonstração".')) return;
        clearDemoCache();
        rawSet.call(LS, FLAG, '1');
        location.reload();
    }
    function exit() {
        clearDemoCache();
        rawRemove.call(LS, FLAG);
        const u = new URL(location.href); u.searchParams.delete('demo');
        location.href = u.toString();
    }
    function reset() {
        if (!confirm('Apagar o que foi feito na demonstração e gerar os dados fictícios de novo?')) return;
        clearDemoCache();
        location.reload();
    }

    window.AWDemo = { active, enter, exit, reset };
    // Fora da demonstração: apaga sobras do cache fictício (o navegador tem pouco espaço)
    if (!active) { clearDemoCache(); mountUi(); return; }

    // -------------------------------------------------------------------------
    // 1. Cache do navegador separado
    // -------------------------------------------------------------------------
    Storage.prototype.getItem = function (k) { return this === LS && isolated(k) ? rawGet.call(this, PREFIX + k) : rawGet.call(this, k); };
    Storage.prototype.setItem = function (k, v) { return this === LS && isolated(k) ? rawSet.call(this, PREFIX + k, v) : rawSet.call(this, k, v); };
    Storage.prototype.removeItem = function (k) { return this === LS && isolated(k) ? rawRemove.call(this, PREFIX + k) : rawRemove.call(this, k); };

    // -------------------------------------------------------------------------
    // 2. Dados fictícios (gerados uma vez e guardados à parte)
    // -------------------------------------------------------------------------
    let store = null;
    function getStore() {
        if (store) return store;
        try { store = JSON.parse(rawGet.call(LS, STORE) || 'null'); } catch (e) { store = null; }
        if (!store || !store.v) { store = generate(); saveStore(); }
        return store;
    }
    function saveStore() { try { rawSet.call(LS, STORE, JSON.stringify(store)); } catch (e) { /* sem espaço: segue só na memória */ } }

    // -------------------------------------------------------------------------
    // 3. Supabase: lê o fictício, descarta gravações
    // -------------------------------------------------------------------------
    function wrapClient() {
        const client = window.supabaseClient;
        if (!client || client.__awDemo) return;
        const realFrom = client.from.bind(client);
        client.from = function (table) {
            const q = realFrom(table);
            if (table !== 'app_data') return q;
            const origSelect = q.select.bind(q);
            q.select = function (cols, opts) {
                const real = origSelect.apply(null, arguments);
                if (cols !== '*' || opts) return real;          // consultas específicas (usuários, latência) seguem reais
                return {
                    then(ok, ko) {
                        return Promise.resolve(real).then(r => r, () => ({ data: [], error: null })).then(r => {
                            const s = getStore();
                            const rows = ((r && !r.error && r.data) || []).filter(x => !DEMO_KEYS.includes(x.key));
                            DEMO_KEYS.forEach(k => { if (s.data[k] !== undefined) rows.push({ key: k, value: s.data[k] }); });
                            setTimeout(() => { try { if (window.erpRenderHome) window.erpRenderHome(); } catch (e) { /* sem casca */ } }, 300);
                            return { data: rows, error: null };
                        }).then(ok, ko);
                    }
                };
            };
            q.upsert = function (row) {
                const rows = Array.isArray(row) ? row : [row];
                const s = getStore();
                // Só as listas fictícias são guardadas; o resto (usuários, chat,
                // personalizações) é descartado: além de não ir ao servidor, não
                // enche o armazenamento da demonstração.
                rows.forEach(x => { if (x && x.key && DEMO_KEYS.includes(x.key)) s.data[x.key] = x.value; });
                saveStore();
                const done = Promise.resolve({ data: null, error: null });
                // mesma forma do construtor do Supabase (upsert(...).select(...).then)
                const chain = { select: () => chain, then: (a, b) => done.then(a, b), catch: (b) => done.catch(b) };
                return chain;
            };
            q.delete = function () {
                const done = Promise.resolve({ data: null, error: null });
                const chain = { eq: () => chain, neq: () => chain, in: () => chain, then: (a, b) => done.then(a, b) };
                return chain;
            };
            return q;
        };
        // Tempo real: alterações REAIS das listas fictícias não podem trocar os
        // dados da demonstração (a home.html substitui a lista inteira ao receber).
        if (typeof client.channel === 'function') {
            const realChannel = client.channel;
            client.channel = function () {
                const ch = realChannel.apply(this, arguments);
                try {
                    if (ch && typeof ch.on === 'function') {
                        const on0 = ch.on;
                        ch.on = function (type, filter, cb) {
                            if (type === 'postgres_changes' && filter && filter.table === 'app_data' && typeof cb === 'function') {
                                const cb0 = cb;
                                arguments[2] = function (p) {
                                    const k = (p && ((p.new && p.new.key) || (p.old && p.old.key))) || '';
                                    if (DEMO_KEYS.includes(k)) return;      // fica com o fictício
                                    if (p && p.eventType === 'DELETE') return; // recarregaria tudo
                                    return cb0.apply(this, arguments);
                                };
                            }
                            return on0.apply(this, arguments);
                        };
                    }
                } catch (e) { /* segue */ }
                return ch;
            };
        }
        // Funções do servidor que gravam (rodada 4) não saem na demonstração.
        // aw_dados_versao e aw_regras_versao também não: AW.dados e AW.acao ficam no modo antigo.
        if (typeof client.rpc === 'function') {
            const realRpc = client.rpc;
            const BLOQ = /^(app_data_item_salvar|app_data_item_excluir|app_data_save|migrar_app_data_para_tabelas|aw_proximo_numero|compra_aprovar|requisicao_atender|mapa_reabrir|inventario_abrir|inventario_contar|inventario_aprovar|fiscal_regra_salvar|fiscal_conferencia_salvar|api_token_criar|api_token_revogar|webhook_salvar|aw_dados_versao|aw_regras_versao)$/;
            client.rpc = function (fn) {
                if (typeof fn === 'string' && BLOQ.test(fn)) {
                    const done = Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Modo demonstração: nada é gravado no servidor.' } });
                    const chain = { select: () => chain, single: () => chain, maybeSingle: () => chain, then: (a, b) => done.then(a, b), catch: (b) => done.catch(b) };
                    return chain;
                }
                return realRpc.apply(this, arguments);
            };
        }
        client.__awDemo = true;
    }
    wrapClient();

    // -------------------------------------------------------------------------
    // 4. Nada vai para a API (Sankhya)
    // -------------------------------------------------------------------------
    if (window.fetch && !window.fetch.__awDemo) {
        const realFetch = window.fetch.bind(window);
        window.fetch = function (input, init) {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (/\/api\//.test(url) && method !== 'GET') {
                const body = JSON.stringify({ ok: false, error: 'Modo demonstração: nada é enviado ao Sankhya nem ao servidor.' });
                return Promise.resolve(new Response(body, { status: 409, headers: { 'Content-Type': 'application/json' } }));
            }
            return realFetch(input, init);
        };
        window.fetch.__awDemo = true;
    }

    mountUi();

    // =========================================================================
    // Gerador
    // =========================================================================
    function generate() {
        let seed = 20261223;
        const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
        const pick = (a) => a[Math.floor(rnd() * a.length)];
        const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
        const pad = (n, l) => String(n).padStart(l, '0');

        // Datas no formato do sistema (horário de Brasília em ISO)
        const brtNow = new Date(Date.now() - 3 * 3600e3);
        const dayStr = (back) => { const d = new Date(brtNow); d.setUTCDate(d.getUTCDate() - back); return d.toISOString().slice(0, 10); };
        const at = (day, h, m) => `${day}T${pad(h, 2)}:${pad(m, 2)}:00.000Z`;
        const plus = (iso, min) => new Date(new Date(iso).getTime() + min * 60e3).toISOString();
        const nowH = brtNow.getUTCHours(), nowM = brtNow.getUTCMinutes();
        const nowIso = brtNow.toISOString();

        // CNPJ com dígitos válidos
        const cnpj = (base12) => {
            const d = base12.split('').map(Number);
            const calc = (arr) => { const w = arr.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const s = arr.reduce((a, x, i) => a + x * w[i], 0) % 11; return s < 2 ? 0 : 11 - s; };
            d.push(calc(d)); d.push(calc(d));
            return d.join('');
        };
        const fmtCnpj = (c) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
        const chaveNfe = (cnpjEmit, aamm, serie, numero, cnf) => {
            const base = '32' + aamm + cnpjEmit + '55' + pad(serie, 3) + pad(numero, 9) + '1' + pad(cnf, 8);
            let w = 2, s = 0;
            for (let i = base.length - 1; i >= 0; i--) { s += Number(base[i]) * w; w = w === 9 ? 2 : w + 1; }
            const r = s % 11;
            return base + (r < 2 ? 0 : 11 - r);
        };

        const FORN = [
            { nome: 'TOMATES DO VALE INDUSTRIA DE ALIMENTOS LTDA', fant: 'TOMATES DO VALE', uf: 'GO', mun: 'GOIANIA', kind: 'MP' },
            { nome: 'ACUCAR BOA SAFRA S.A.', fant: 'BOA SAFRA', uf: 'SP', mun: 'RIBEIRAO PRETO', kind: 'MP' },
            { nome: 'VINAGRE SERRANO LTDA', fant: 'SERRANO', uf: 'RS', mun: 'CAXIAS DO SUL', kind: 'MP' },
            { nome: 'GRAOS DO CERRADO COMERCIO LTDA', fant: 'GRAOS CERRADO', uf: 'MT', mun: 'RONDONOPOLIS', kind: 'MP' },
            { nome: 'PET NORTE EMBALAGENS PLASTICAS LTDA', fant: 'PET NORTE', uf: 'ES', mun: 'SERRA', kind: 'EMB' },
            { nome: 'ROTULAR ETIQUETAS E IMPRESSOS LTDA', fant: 'ROTULAR', uf: 'ES', mun: 'VILA VELHA', kind: 'EMB' },
            { nome: 'TAMPAS CAPIXABA INDUSTRIA LTDA', fant: 'TAMPAS CAPIXABA', uf: 'ES', mun: 'CARIACICA', kind: 'EMB' },
            { nome: 'CAIXAS ONDULADAS SUDESTE LTDA', fant: 'ONDULADAS SUDESTE', uf: 'MG', mun: 'CONTAGEM', kind: 'EMB' }
        ].map((f, i) => {
            const c = cnpj(pad(12345000 + i * 777, 8) + '0001');
            return Object.assign(f, { id: 'DEMO_F' + (i + 1), cnpj: c, CODPARC: 9001 + i });
        });

        const PROD = {
            'TOMATES DO VALE': [['POLPA DE TOMATE CONCENTRADA 28 BRIX TAMBOR 220KG', 'KG', 220, 9.8], ['TOMATE PELADO EM CUBOS BAG 1000KG', 'KG', 1000, 6.1]],
            'BOA SAFRA': [['ACUCAR CRISTAL SACO 50KG', 'KG', 50, 3.9], ['ACUCAR REFINADO SACO 25KG', 'KG', 25, 4.6]],
            'SERRANO': [['VINAGRE DE ALCOOL 4% GRANEL', 'L', 1000, 1.8], ['VINAGRE DE MACA 4% BOMBONA 50L', 'L', 50, 3.2]],
            'GRAOS CERRADO': [['SEMENTE DE MOSTARDA AMARELA SACO 25KG', 'KG', 25, 14.5], ['AMIDO DE MILHO MODIFICADO SACO 25KG', 'KG', 25, 7.4], ['SAL REFINADO SACO 25KG', 'KG', 25, 1.4]],
            'PET NORTE': [['FRASCO PET KETCHUP 400G', 'UN', 1, 0.42], ['FRASCO PET MOSTARDA 200G', 'UN', 1, 0.31], ['FRASCO PET MAIONESE 500G', 'UN', 1, 0.48]],
            'ROTULAR': [['ROTULO AD KETCHUP 400G FRENTE', 'UN', 1, 0.05], ['ROTULO AD MOSTARDA 200G FRENTE', 'UN', 1, 0.04], ['ROTULO AD MAIONESE 500G VERSO', 'UN', 1, 0.04]],
            'TAMPAS CAPIXABA': [['TAMPA FLIPTOP VERMELHA 38MM', 'UN', 1, 0.09], ['TAMPA FLIPTOP AMARELA 28MM', 'UN', 1, 0.08]],
            'ONDULADAS SUDESTE': [['CAIXA PAPELAO 12X400G', 'UN', 1, 1.65], ['CAIXA PAPELAO 24X200G', 'UN', 1, 1.42]]
        };
        let pc = 0;
        const products = [];
        FORN.forEach(f => PROD[f.fant].forEach(p => {
            pc++;
            const prod = { id: 'DEMO_P' + pc, nome: p[0], codigo: String(70000 + pc), CODPROD: 70000 + pc, un: p[1], fator: p[2], preco: p[3], forn: f.id, ean: '789' + pad(4200000 + pc * 37, 10) };
            products.push(prod);
        }));

        const CARRIERS = ['TRANSPORTES RODOVALE LTDA', 'EXPRESSO CAPIXABA CARGAS', 'LOGISTICA RIO DOCE LTDA', 'TRANSCERRADO TRANSPORTES'].map((n, i) => ({ id: 'DEMO_T' + (i + 1), nome: n, apelido: n.split(' ')[0], cnpj: fmtCnpj(cnpj(pad(54321000 + i * 313, 8) + '0001')), supplierIds: [] }));
        const MOTS = ['JOSE CARLOS PEREIRA', 'ANTONIO MARCOS SILVA', 'PAULO ROBERTO SOUZA', 'MARCIO ALVES DE LIMA', 'EDSON RIBEIRO COSTA', 'RENATO GOMES FARIAS', 'CLAUDIO MENDES ROCHA', 'WAGNER DIAS MOREIRA'];
        const drivers = MOTS.map((n, i) => ({ id: 'DEMO_M' + (i + 1), nome: n, cpf: '', supplierId: null }));
        const LET = 'ABCDEFGHJKLMNPRSTUVWXYZ';
        const plates = [];
        for (let i = 0; i < 26; i++) plates.push(`${pick(LET)}${pick(LET)}${pick(LET)}${int(0, 9)}${pick(LET)}${int(10, 99)}`);
        const placaFmt = (p) => p.slice(0, 3) + '-' + p.slice(3);

        const SET = [{ n: 'DOCA (ALM)', c: 'ALM' }, { n: 'DOCA (ALM)', c: 'ALM' }, { n: 'GAVA', c: 'GAVA' }, { n: 'OUTROS', c: 'OUT' }];
        const CONF = ['CONFERENTE DEMO 1', 'CONFERENTE DEMO 2'];

        const patio = [], maps = [], mp = [], nfe = [], pedidos = [], agenda = [], ocorr = [], checks = [];
        let nunico = 50001, nfNum = 45000, pedNum = 3100, truckN = 0;
        const supplierOf = (id) => FORN.find(f => f.id === id);

        // Pedidos de compra: alguns já atendidos, outros abertos para hoje/amanhã
        function novoPedido(f, emissaoBack, prevBack, status) {
            const prods = products.filter(p => p.forn === f.id);
            const itens = prods.slice(0, int(1, prods.length)).map((p, k) => ({
                SEQUENCIA: k + 1, codigo: p.codigo, CODPROD: p.CODPROD, descricao: p.nome, unidade: p.un,
                quantidade: p.un === 'UN' ? int(20, 80) * 500 : int(8, 40) * p.fator, recebido: 0
            }));
            const ped = {
                id: 'DEMO_PED' + (++pedNum), numero: String(pedNum), NUNICO: nunico++, TIPMOV: 'O', CODPARC: f.CODPARC,
                fornecedor: { nome: f.nome, cnpj: fmtCnpj(f.cnpj) }, emissao: dayStr(emissaoBack), previsao: dayStr(prevBack),
                status: status || 'ABERTO', itens, obs: '', criadoPor: 'DEMO', criadoEm: at(dayStr(emissaoBack), 9, 0)
            };
            pedidos.push(ped);
            return ped;
        }

        // Nota fiscal fictícia (mesmo formato que o leitor de XML gera)
        function novaNota(f, day, h, ped, placa, transp) {
            const prods = ped ? ped.itens.map(i => products.find(p => p.codigo === i.codigo)) : products.filter(p => p.forn === f.id).slice(0, int(1, 2));
            const numero = ++nfNum;
            const itens = prods.map((p, k) => {
                const pi = ped ? ped.itens[k] : null;
                const quantidade = pi ? pi.quantidade : (p.un === 'UN' ? int(10, 60) * 500 : int(6, 30) * p.fator);
                return {
                    item: k + 1, codigo: p.codigo, ean: p.ean, eanTrib: p.ean, descricao: p.nome, ncm: '21032010', cfop: '5101',
                    unidade: p.un, quantidade, valorUnit: p.preco, valorTotal: +(quantidade * p.preco).toFixed(2),
                    unidadeTrib: p.un, quantidadeTrib: quantidade, pedido: ped ? ped.numero : '', itemPedido: ped ? String(k + 1) : '',
                    lote: 'L' + day.replace(/-/g, '').slice(2) + pad(k + 1, 2), validade: dayStr(-int(90, 365))
                };
            });
            const total = +itens.reduce((a, i) => a + i.valorTotal, 0).toFixed(2);
            const peso = itens.reduce((a, i) => a + (i.unidade === 'UN' ? i.quantidade * 0.03 : i.quantidade), 0);
            const chave = chaveNfe(f.cnpj, day.slice(2, 4) + day.slice(5, 7), 1, numero, int(10000000, 99999999));
            return {
                id: chave, chave, numero: String(numero), serie: '1', modelo: '55', naturezaOperacao: 'VENDA DE MERCADORIA',
                emissao: at(dayStr(Math.max(0, daysBack(day) + 1)), 16, 30), tipo: 'SAIDA',
                emitente: { cnpj: f.cnpj, nome: f.nome, fantasia: f.fant, ie: '', municipio: f.mun, uf: f.uf },
                destinatario: { cnpj: '', nome: 'EMPRESA DEMONSTRACAO LTDA' },
                transporte: { modFrete: '0', cnpj: '', nome: transp || '', placa: placa || '', ufPlaca: 'ES', volumes: itens.length * 10, pesoLiquido: Math.round(peso), pesoBruto: Math.round(peso * 1.04) },
                totais: { produtos: total, nota: total }, protocolo: '1322600000' + pad(numero, 5), situacao: '100', infoComplementar: 'NOTA FICTICIA - MODO DEMONSTRACAO',
                pedidos: ped ? [ped.numero] : [], itens,
                status: 'AGUARDANDO', origem: 'DEMO', importadoEm: at(day, Math.max(6, h - 2), 10), importadoPor: 'DEMO',
                truckId: null, mapId: null, NUNICO: nunico++, fornecedorId: f.id, pedidoIds: ped ? [ped.id] : []
            };
        }
        function daysBack(day) { return Math.round((new Date(dayStr(0)) - new Date(day)) / 86400e3); }

        // Um caminhão completo: pátio + mapa cego + pesagem + nota
        function novoCaminhao(back, h, m, etapa) {
            const day = dayStr(back);
            const f = pick(FORN);
            const transp = pick(CARRIERS).nome;
            const placa = placaFmt(plates[truckN % plates.length]);
            const mot = MOTS[truckN % MOTS.length];
            const sec = f.kind === 'EMB' ? pick([SET[0], SET[3]]) : pick([SET[0], SET[2]]);
            const ped = rnd() < 0.7 ? novoPedido(f, back + int(5, 12), back, 'ABERTO') : null;
            const nota = novaNota(f, day, h, ped, placa, transp);
            truckN++;
            const id = 'DEMO_V' + truckN;
            const chegada = at(day, h, m);
            const liberado = ['LIBERADO', 'ENTROU', 'SAIU'].includes(etapa) ? plus(chegada, int(10, 50)) : null;
            const entrada = ['ENTROU', 'SAIU'].includes(etapa) ? plus(liberado, int(3, 15)) : null;
            const saida = etapa === 'SAIU' ? plus(entrada, int(35, 110)) : null;
            const divergente = etapa === 'SAIU' && rnd() < 0.12;
            const seq = patio.filter(t => t.chegada.startsWith(day)).length + 1;

            patio.push({
                id, empresa: transp, placa, local: sec.c, localSpec: sec.n, status: etapa, sequencia: seq,
                recebimentoNotified: true, saidaNotified: etapa === 'SAIU', comLaudo: f.kind === 'MP', releasedBy: liberado ? 'DEMO' : null,
                chegada, entrada, saida, chamadoEm: liberado, chamadoPor: liberado ? 'DEMO' : null, isProvisory: false,
                motorista: mot, transportadora: transp, supplierId: f.id, NUNICO: nunico++, CODPARC: f.CODPARC,
                nfeChaves: [nota.chave], origem: 'NFE',
                cargas: [{ numero: '1', produtos: nota.itens.map(it => ({ nome: it.descricao, qtd: '-', nf: nota.numero })) }]
            });

            const conferido = etapa === 'SAIU' || (etapa === 'ENTROU' && rnd() < 0.5);
            const rows = nota.itens.map((it, k) => {
                let qty = '';
                if (conferido) {
                    qty = it.quantidade;
                    if (divergente && k === 0) qty = it.unidade === 'UN' ? it.quantidade - int(1, 6) * 100 : it.quantidade - (nota.itens[0].unidade === 'KG' ? int(1, 3) * 25 : 50);
                }
                return {
                    id: `${id}_0_${k}`, desc: it.descricao, qty: qty === '' ? '' : String(qty), qty_nf: String(it.quantidade), nf: nota.numero,
                    forn: f.nome, owners: {}, cod: it.codigo, ean: it.ean, un: it.unidade, chave: nota.chave, pedido: it.pedido,
                    itemPedido: it.itemPedido, nItem: it.item, CODPARC: f.CODPARC, CODPROD: products.find(p => p.codigo === it.codigo).CODPROD, SEQUENCIA: k + 1
                };
            });
            const map = {
                id, date: day, rows, placa, setor: sec.n, launched: etapa === 'SAIU', signatures: {}, forceUnlock: false, divergence: null,
                origem: 'NFE', nfeChaves: [nota.chave], motorista: mot, criadoPor: 'DEMO', criadoEm: chegada, NUNICO: nunico++, CODPARC: f.CODPARC, TIPMOV: 'C'
            };
            if (etapa === 'SAIU') {
                map.signatures = { conf: pick(CONF), receb: 'RECEBIMENTO DEMO' };
                if (divergente) {
                    const r = rows[0];
                    map.divergence = { reporter: map.signatures.conf, reason: `${r.desc}: NF(${r.qty_nf}) vs Real(${r.qty}); `, date: plus(entrada, 30), status: rnd() < 0.5 ? 'PENDENTE' : 'RESOLVIDA' };
                }
            }
            maps.push(map);

            if (f.kind === 'MP' || rnd() < 0.3) {
                const pesoNF = nota.transporte.pesoLiquido;
                let tara = 0, bruto = 0, liq = 0, dif = 0, difP = 0;
                if (entrada) {
                    tara = int(13800, 16500);
                    const fator = rnd() < 0.1 ? (1 - (int(12, 25) / 1000)) : (1 + (int(-4, 4) / 1000));
                    liq = Math.round(pesoNF * fator);
                    bruto = tara + liq;
                    dif = liq - pesoNF;
                    difP = pesoNF ? +((dif / pesoNF) * 100).toFixed(2) : 0;
                }
                mp.push({
                    id, date: day, produto: rows[0].desc, empresa: f.nome, placa, local: sec.n, chegada, entrada, saida,
                    tara, bruto, liq, pesoNF, difKg: dif, difPerc: difP, nf: nota.numero, notes: 'Entrada por NF-e'
                });
            }

            Object.assign(nota, {
                status: etapa === 'SAIU' ? (divergente ? 'DIVERGENTE' : 'CONFERIDA') : 'NO_PATIO',
                truckId: id, mapId: id, chegadaEm: chegada, placa, conferidaEm: etapa === 'SAIU' ? plus(entrada, 30) : undefined
            });
            nfe.push(nota);

            if (ped && etapa === 'SAIU') {
                ped.itens.forEach((pi, k) => { pi.recebido = Number(rows[k] && rows[k].qty || 0); });
                const ok = ped.itens.every(pi => pi.recebido >= pi.quantidade);
                ped.status = ok ? 'ATENDIDO' : 'PARCIAL';
            }

            // Checklist do veículo para parte das entradas
            if (entrada && rnd() < 0.6) {
                const refrig = f.fant === 'TOMATES DO VALE';
                const temp = refrig ? (rnd() < 0.2 ? 9.5 : +(2 + rnd() * 4).toFixed(1)) : null;
                const itensCk = { lacre: 'S', bau: 'S', pragas: 'S', estrutura: rnd() < 0.15 ? 'N' : 'S', mistura: 'S', acond: rnd() < 0.1 ? 'N' : 'S', paletes: 'S', docs: 'S', motorista: 'S' };
                const tempFora = temp != null && temp > 7;
                const nao = Object.values(itensCk).includes('N');
                checks.push({
                    id: 'DEMO_CK' + (checks.length + 1), data: plus(entrada, 5), patioId: id, placa, fornecedor: f.nome,
                    carga: refrig ? 'REFRIGERADA' : 'SECA', temperatura: temp == null ? '' : String(temp), tempFora,
                    lacreNum: 'LC' + int(100000, 999999), itens: itensCk, resultado: tempFora ? 'REPROVADO' : nao ? 'RESSALVA' : 'APROVADO',
                    obs: tempFora ? 'Baú acima da faixa na abertura.' : '', criadoPor: pick(CONF)
                });
            }
            return { id, f, nota, placa, chegada, entrada, sec, divergente, ped };
        }

        // Histórico: últimos 20 dias úteis
        for (let back = 20; back >= 1; back--) {
            const dow = new Date(dayStr(back) + 'T12:00:00Z').getUTCDay();
            if (dow === 0) continue;
            const n = dow === 6 ? int(1, 3) : int(3, 6);
            for (let i = 0; i < n; i++) novoCaminhao(back, int(6, 15), int(0, 59), 'SAIU');
        }

        // Hoje: fila andando
        const hojeH = Math.max(8, Math.min(nowH, 17));
        const hoje = [];
        const etapas = ['SAIU', 'SAIU', 'SAIU', 'ENTROU', 'ENTROU', 'LIBERADO', 'FILA', 'FILA', 'FILA'];
        etapas.forEach((e, i) => {
            const h = Math.max(6, hojeH - (etapas.length - i) + 1);
            const mm = i >= 6 ? Math.min(nowM, 50) : int(0, 59);
            hoje.push(novoCaminhao(0, Math.min(h, nowH || h), mm, e));
        });

        // Notas importadas que ainda não chegaram (para testar o + do pátio)
        const pendentes = [];
        for (let i = 0; i < 4; i++) {
            const f = FORN[(i * 3 + 1) % FORN.length];
            const ped = novoPedido(f, int(4, 9), i < 2 ? 0 : -1, 'ABERTO');
            const nota = novaNota(f, dayStr(0), 7, ped, placaFmt(plates[(truckN + i + 3) % plates.length]), pick(CARRIERS).nome);
            nfe.push(nota);
            pendentes.push(nota);
        }
        // Pedidos sem nota ainda, com previsão nos próximos dias
        for (let i = 0; i < 3; i++) novoPedido(FORN[(i * 2 + 3) % FORN.length], int(2, 6), -int(1, 4), 'ABERTO');

        // Agenda de hoje: quem já chegou, quem está previsto e um atrasado
        const docas = ['DOCA 1', 'DOCA 2', 'DOCA 3', 'GAVA'];
        hoje.forEach((t, i) => {
            const h0 = new Date(t.chegada).getUTCHours();
            agenda.push({
                id: 'DEMO_AG' + (i + 1), data: dayStr(0), hora: pad(Math.max(6, h0 - (i % 3 === 0 ? 1 : 0)), 2) + ':00', doca: t.sec.c === 'GAVA' ? 'GAVA' : docas[i % 3],
                duracao: 60, fornecedor: t.f.nome, pedido: t.ped ? t.ped.numero : '', placa: t.placa, motorista: '', obs: '',
                status: 'PREVISTO', criadoPor: 'DEMO', criadoEm: at(dayStr(1), 15, 0)
            });
        });
        pendentes.forEach((n, i) => {
            const h = Math.min(18, Math.max(7, nowH + 1 + i));
            agenda.push({
                id: 'DEMO_AGP' + (i + 1), data: dayStr(i < 2 ? 0 : -1), hora: pad(i === 0 ? Math.max(6, nowH - 2) : h, 2) + ':00', doca: docas[i % 3],
                duracao: 60, fornecedor: n.emitente.nome, pedido: n.pedidos[0] || '', placa: '', motorista: '', obs: i === 0 ? 'Fornecedor avisou atraso na saída.' : '',
                status: 'PREVISTO', criadoPor: 'DEMO', criadoEm: at(dayStr(2), 10, 0)
            });
        });

        // Ocorrências de qualidade
        const saidos = patio.filter(t => t.status === 'SAIU');
        const ocBase = [
            { tipo: 'AVARIA', gravidade: 'MEDIA', descricao: 'Fardos de frascos amassados na lateral do baú.', acao: 'ACEITO_RESSALVA', status: 'ABERTA', qtd: '240', unidade: 'UN' },
            { tipo: 'TEMPERATURA', gravidade: 'ALTA', descricao: 'Polpa chegou com 9,5 °C no baú.', acao: 'BLOQUEADO', status: 'EM_TRATATIVA', temperatura: '9.5' },
            { tipo: 'FALTA', gravidade: 'BAIXA', descricao: 'Faltaram 2 sacos de açúcar em relação à nota.', acao: 'ACEITO_RESSALVA', status: 'ENCERRADA', qtd: '2', unidade: 'SC', tratativa: 'Fornecedor emitiu nota de débito.' }
        ];
        ocBase.forEach((o, i) => {
            const t = saidos[saidos.length - 1 - i * 3] || saidos[0];
            const n = nfe.find(x => x.truckId === t.id);
            ocorr.push(Object.assign({
                id: 'DEMO_OC' + (i + 1), numero: i + 1, data: plus(t.entrada, 20), patioId: t.id, placa: t.placa, nf: n ? n.numero : '',
                fornecedor: n ? n.emitente.nome : '', produto: n ? n.itens[0].descricao : '', lote: n ? n.itens[0].lote : '', validade: n ? n.itens[0].validade : '',
                qtd: '', unidade: 'UN', temperatura: '', responsavel: 'QUALIDADE DEMO', tratativa: '', fotos: [], criadoPor: pick(CONF)
            }, o, o.status === 'ENCERRADA' ? { encerradaEm: plus(t.entrada, 1440), encerradaPor: 'QUALIDADE DEMO' } : {}));
        });

        // Carregamento (expedição) de hoje
        const carreg = [
            { st: 'SAIU', h: Math.max(6, nowH - 4) }, { st: 'CARREGANDO', h: Math.max(6, nowH - 1) }, { st: 'AGUARDANDO', h: nowH }, { st: 'AGUARDANDO', h: nowH }
        ].map((c, i) => {
            const tara = int(14000, 16000), liq = c.st === 'SAIU' ? int(18000, 26000) : 0;
            return {
                id: 'DEMO_C' + (i + 1), date: dayStr(0), motorista: MOTS[(i + 3) % MOTS.length], cavalo: placaFmt(plates[(i + 15) % plates.length]),
                carretas: [placaFmt(plates[(i + 20) % plates.length])], tara: c.st === 'AGUARDANDO' ? 0 : tara, bruto: c.st === 'SAIU' ? tara + liq : 0, liq,
                status: c.st, checkin: at(dayStr(0), c.h, int(0, 50))
            };
        });

        return {
            v: 1,
            geradoEm: nowIso,
            pendentes: pendentes.map(n => ({ numero: n.numero, chave: n.chave, fornecedor: n.emitente.fantasia })),
            data: {
                aw_caminhoes_v2: patio, mapas_cegos_v3: maps, aw_materia_prima: mp, aw_carregamento: carreg, aw_requests: [],
                aw_suppliers: FORN.map(f => ({ id: f.id, nome: f.nome, apelido: f.fant, cnpj: fmtCnpj(f.cnpj), CODPARC: f.CODPARC })),
                aw_carriers: CARRIERS, aw_drivers: drivers, aw_plates: plates.map((p, i) => ({ id: 'DEMO_PL' + (i + 1), placa: placaFmt(p) })),
                aw_products: products.map(p => ({ id: p.id, nome: p.nome, codigo: p.codigo, CODPROD: p.CODPROD })),
                aw_nfe: nfe, aw_pedidos: pedidos, aw_produto_parceiro: [], aw_sankhya_inbox: [],
                aw_agendamentos: agenda, aw_ocorrencias: ocorr, aw_checklists: checks
            }
        };
    }

    // =========================================================================
    // Interface: faixa de aviso, Configurações e Ctrl+K
    // =========================================================================
    function mountUi() {
        const css = `
.aw-demo-bar{position:fixed;left:50%;bottom:30px;transform:translateX(-50%);z-index:9000;display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center;
 max-width:calc(100vw - 24px);padding:6px 8px 6px 12px;background:#2a1f1c;color:#f6e9e6;border:1px solid #d9645d;border-radius:4px;font-size:12px;box-shadow:0 6px 18px rgba(0,0,0,.25)}
.aw-demo-bar b{color:#ffb4ac;letter-spacing:.04em}
.aw-demo-bar .aw-demo-notes{color:#e8d2cd}
.aw-demo-bar button{height:24px;padding:0 9px;border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;border-radius:3px;font:inherit;cursor:pointer}
.aw-demo-bar button:hover{background:rgba(255,255,255,.12)}
.aw-demo-bar button.main{background:#d9645d;border-color:#d9645d}
.aw-demo-card .aw-demo-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
body:has(#apLive:not([hidden])) .aw-demo-bar{bottom:76px}
@media (max-width:700px){.aw-demo-bar{bottom:8px;font-size:11px}.aw-demo-bar .aw-demo-notes{display:none}body:has(#apLive:not([hidden])) .aw-demo-bar{bottom:52px}}
@media print{.aw-demo-bar{display:none}}`;
        const ready = (fn) => document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn) : fn();

        // Ação na busca Ctrl+K e nos atalhos (mecanismo do erp-extras)
        ready(() => {
            try {
                if (window.AW && AW.extras && AW.extras.views && !AW.extras.views['modo-demo']) {
                    AW.extras.views['modo-demo'] = {
                        title: active ? 'Sair da demonstração' : 'Modo demonstração', group: 'Sistema', icon: 'fa-flask',
                        desc: active ? 'Voltar aos dados reais' : 'Dados fictícios para testar o sistema', base: ['configuracoes', 'patio'],
                        action: () => (active ? exit() : enter())
                    };
                }
            } catch (e) { /* busca sem o atalho */ }
        });

        ready(() => {
            const st = document.createElement('style'); st.id = 'awDemoCss'; st.textContent = css; document.head.appendChild(st);

            // Cartão em Configurações
            const grid = document.querySelector('#view-configuracoes .settings-grid');
            if (grid && !document.getElementById('awDemoCard')) {
                const card = document.createElement('div');
                card.className = 'settings-card aw-demo-card';
                card.id = 'awDemoCard';
                card.innerHTML = active
                    ? '<h4><i class="fas fa-flask"></i> Modo demonstração</h4><p style="font-size:12px;margin:0;color:var(--text-muted)">Ligado. Os dados na tela são fictícios e nada é gravado nos dados reais.</p><div class="aw-demo-row"><button class="btn btn-save" id="awDemoExit">Sair da demonstração</button><button class="btn btn-edit" id="awDemoReset">Gerar dados de novo</button></div>'
                    : '<h4><i class="fas fa-flask"></i> Modo demonstração</h4><p style="font-size:12px;margin:0;color:var(--text-muted)">Mostra caminhões, notas, mapas, pesagens, pedidos, agenda e ocorrências fictícios para testar o sistema. Nada é gravado nos dados reais.</p><div class="aw-demo-row"><button class="btn btn-save" id="awDemoEnter">Ligar demonstração</button></div>';
                grid.appendChild(card);
                const b1 = document.getElementById('awDemoEnter'); if (b1) b1.onclick = enter;
                const b2 = document.getElementById('awDemoExit'); if (b2) b2.onclick = exit;
                const b3 = document.getElementById('awDemoReset'); if (b3) b3.onclick = reset;
            }

            if (!active) return;
            // Faixa fixa avisando que é demonstração
            const s = getStore();
            const notas = (s.pendentes || []).map(p => p.numero).join(', ');
            const bar = document.createElement('div');
            bar.className = 'aw-demo-bar';
            bar.setAttribute('role', 'status');
            bar.innerHTML = `<b>MODO DEMONSTRAÇÃO</b><span>Dados fictícios. Nada é gravado.</span>${notas ? `<span class="aw-demo-notes">Notas para testar o + do pátio: ${notas}</span>` : ''}<button type="button" id="awDemoBarReset" title="Apagar o que foi feito e gerar de novo">Gerar de novo</button><button type="button" class="main" id="awDemoBarExit">Sair</button>`;
            document.body.appendChild(bar);
            document.getElementById('awDemoBarExit').onclick = exit;
            document.getElementById('awDemoBarReset').onclick = reset;
            document.title = '[DEMO] ' + document.title;
        });
    }
})();
