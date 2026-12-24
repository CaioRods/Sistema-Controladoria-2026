// =========================================================================
// CONTROLADORIA AW — CAMADA DE SERVIÇOS (v1)
//
// Tudo que é dado novo (notas fiscais, pedidos de compra) passa por aqui.
// Hoje os dados ficam na tabela app_data do Supabase, como o resto do
// sistema. Quando existir uma API (ERP, Sankhya, SEFAZ via integrador),
// basta configurar a URL dela: as telas não precisam mudar.
//
//   AW.config      -> URL da API, endpoint de consulta de NF-e, token
//   AW.http        -> chamadas HTTP com tempo limite e token
//   AW.store       -> coleções (nfe, pedidos), cache local e sincronização
//   AW.nfe         -> leitura do XML da NF-e e da chave de acesso (44 dígitos)
//   AW.nfeProvider -> busca o XML pela chave numa API externa (quando houver)
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};

    // ---------------------------------------------------------------------
    // Configuração (fica no navegador; o administrador ajusta em Configurações)
    // Com várias empresas, esta e as demais chaves "aw_*" do navegador ficam
    // separadas por empresa automaticamente (erp-tenant.js).
    // ---------------------------------------------------------------------
    const CFG_KEY = 'aw_integracao_cfg';
    const defaults = {
        apiBaseUrl: '',       // ex.: https://api.suaempresa.com.br/v1  (vazio = usa o Supabase)
        nfeLookupUrl: '',     // ex.: https://api.suaempresa.com.br/v1/nfe/{chave}/xml
        apiToken: '',         // token Bearer da API (nunca a chave secreta do Supabase)
        autoCadastrarFornecedor: true
    };

    AW.config = {
        get() {
            try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); }
            catch (e) { return Object.assign({}, defaults); }
        },
        set(patch) {
            const next = Object.assign(this.get(), patch || {});
            localStorage.setItem(CFG_KEY, JSON.stringify(next));
            return next;
        },
        hasApi() { return !!this.get().apiBaseUrl; }
    };

    // ---------------------------------------------------------------------
    // HTTP
    // ---------------------------------------------------------------------
    AW.http = {
        async request(url, opts) {
            const o = Object.assign({ method: 'GET', timeout: 15000 }, opts || {});
            const cfg = AW.config.get();
            const headers = Object.assign({ 'Accept': 'application/json, application/xml, text/xml' }, o.headers || {});
            if (cfg.apiToken && !headers.Authorization) headers.Authorization = 'Bearer ' + cfg.apiToken;
            let body = o.body;
            if (body && typeof body === 'object' && !(body instanceof FormData)) {
                headers['Content-Type'] = 'application/json';
                body = JSON.stringify(body);
            }
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), o.timeout);
            try {
                const res = await fetch(url, { method: o.method, headers, body, signal: ctrl.signal });
                const type = res.headers.get('content-type') || '';
                const data = type.includes('json') ? await res.json() : await res.text();
                if (!res.ok) {
                    const err = new Error('HTTP ' + res.status);
                    err.status = res.status; err.data = data;
                    throw err;
                }
                return data;
            } finally {
                clearTimeout(timer);
            }
        },
        api(path, opts) {
            const base = AW.config.get().apiBaseUrl.replace(/\/+$/, '');
            if (!base) return Promise.reject(new Error('API não configurada'));
            return this.request(base + '/' + String(path).replace(/^\/+/, ''), opts);
        }
    };

    // ---------------------------------------------------------------------
    // Coleções
    // Cada coleção tem: chave no app_data, variável global e rota na API.
    // ---------------------------------------------------------------------
    const COLLECTIONS = {
        nfe:     { key: 'aw_nfe',     global: 'nfeData',     route: 'nfe' },
        pedidos: { key: 'aw_pedidos', global: 'pedidosData', route: 'pedidos' },
        produtoParceiro: { key: 'aw_produto_parceiro', global: 'produtoParceiroData', route: 'produtos-parceiro' },
        sankhyaInbox: { key: 'aw_sankhya_inbox', global: 'sankhyaInboxData', route: 'sankhya-inbox' }
    };
    const listeners = new Set();

    // Empresa em somente leitura/suspensa: não altera nem grava (só avisa).
    // Na demonstração nada vai ao servidor, então segue liberado.
    function bloqueado() {
        const T = window.AWTenant;
        if (!T || typeof T.podeGravar !== 'function' || T.podeGravar()) return false;
        if (window.AWDemo && window.AWDemo.active) return false;
        if (typeof T.avisarSomenteLeitura === 'function') T.avisarSomenteLeitura();
        return true;
    }

    function list(name) {
        const c = COLLECTIONS[name];
        if (!Array.isArray(window[c.global])) window[c.global] = [];
        return window[c.global];
    }

    function emit(name) {
        listeners.forEach(fn => { try { fn(name); } catch (e) { console.error('[AW.store]', e); } });
    }

    function persistLocal(name) {
        const c = COLLECTIONS[name];
        try { localStorage.setItem(c.key, JSON.stringify(list(name))); } catch (e) { /* sem espaço */ }
    }

    function persistRemote(name, changed) {
        const c = COLLECTIONS[name];
        if (AW.config.hasApi()) {
            // API própria: envia só o registro alterado
            if (changed && changed.__deleted) {
                AW.http.api(c.route + '/' + encodeURIComponent(changed.id), { method: 'DELETE' })
                    .catch(e => console.warn('[AW.store] API DELETE falhou', e.message));
            } else if (changed) {
                AW.http.api(c.route + '/' + encodeURIComponent(changed.id), { method: 'PUT', body: changed })
                    .catch(e => console.warn('[AW.store] API PUT falhou', e.message));
            }
            return;
        }
        // Banco com a migração 009 (modo espelho): manda só o registro alterado.
        // AW.dados é conferido na hora da chamada (a ordem dos scripts não importa).
        const D = window.AW && window.AW.dados;
        if (changed && D && D.modo === 'espelho' && typeof D.salvar === 'function' && !(window.AWDemo && window.AWDemo.active)) {
            let json = null;
            try { json = JSON.stringify(list(name)); } catch (e) { json = null; }
            // a lista em memória já tem a mudança: o saveAll não precisa reenviar a lista inteira
            if (json && window.lastSyncedData) window.lastSyncedData[c.key] = json;
            const volta = () => {
                // sem conexão ou erro inesperado: grava a lista inteira como antes (o erp-futuro guarda na fila)
                try { if (window.lastSyncedData) delete window.lastSyncedData[c.key]; } catch (e) { /* ignora */ }
                if (typeof window.saveToServer === 'function') window.saveToServer(c.key, list(name));
            };
            const p = changed.__deleted ? D.excluir(name, changed.id) : D.salvar(name, changed, { manterData: true });
            p.catch(e => {
                const cod = e && e.codigo;
                if (cod === 'sem_permissao' || cod === 'somente_leitura' || cod === 'conflito') {
                    console.warn('[AW.store] ' + name + ' não gravado:', e.message);
                    try { if (AW.toast) AW.toast(e.message, 'warn'); } catch (x) { /* sem toast */ }
                    try { if (window.lastSyncedData) delete window.lastSyncedData[c.key]; } catch (x) { /* ignora */ }
                    return;
                }
                volta();
            });
            return;
        }
        if (typeof window.saveToServer === 'function') window.saveToServer(c.key, list(name));
    }

    AW.store = {
        collections: COLLECTIONS,
        all(name) { return list(name); },
        get(name, id) { return list(name).find(x => x.id === id) || null; },
        find(name, fn) { return list(name).find(fn) || null; },
        filter(name, fn) { return list(name).filter(fn); },
        upsert(name, item) {
            if (bloqueado()) return item;
            const arr = list(name);
            if (!item.id) item.id = name.toUpperCase() + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
            item.atualizadoEm = new Date().toISOString();
            const i = arr.findIndex(x => x.id === item.id);
            if (i > -1) arr[i] = Object.assign(arr[i], item); else arr.push(item);
            persistLocal(name);
            persistRemote(name, i > -1 ? arr[i] : item);
            emit(name);
            return item;
        },
        remove(name, id) {
            if (bloqueado()) return;
            const c = COLLECTIONS[name];
            window[c.global] = list(name).filter(x => x.id !== id);
            persistLocal(name);
            persistRemote(name, { id, __deleted: true });
            emit(name);
        },
        onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        // Avisa as telas que a coleção mudou (usado pelo AW.dados depois de gravar)
        emitir(name) { if (COLLECTIONS[name]) emit(name); },
        podeGravar() { const T = window.AWTenant; return !T || typeof T.podeGravar !== 'function' || T.podeGravar() || !!(window.AWDemo && window.AWDemo.active); },

        // Chamado pelo data-sync ao carregar tudo do Supabase
        hydrate(data) {
            Object.keys(COLLECTIONS).forEach(name => {
                const c = COLLECTIONS[name];
                if (data && Array.isArray(data[c.key])) window[c.global] = data[c.key];
                else if (!Array.isArray(window[c.global])) window[c.global] = [];
            });
            Object.keys(COLLECTIONS).forEach(emit);
        },
        // Sem conexão: usa o que ficou salvo no navegador
        hydrateLocal() {
            Object.keys(COLLECTIONS).forEach(name => {
                const c = COLLECTIONS[name];
                try { window[c.global] = JSON.parse(localStorage.getItem(c.key) || '[]'); }
                catch (e) { window[c.global] = []; }
            });
            Object.keys(COLLECTIONS).forEach(emit);
        },
        // Chamado pelo tempo real do Supabase. Retorna true se a chave é daqui.
        applyRemote(key, value) {
            const name = Object.keys(COLLECTIONS).find(n => COLLECTIONS[n].key === key);
            if (!name) return false;
            window[COLLECTIONS[name].global] = Array.isArray(value) ? value : [];
            if (window.lastSyncedData) window.lastSyncedData[key] = JSON.stringify(window[COLLECTIONS[name].global]);
            persistLocal(name);
            emit(name);
            return true;
        },
        // Chamado pelo saveAll()
        syncAll() {
            if (AW.config.hasApi()) return;
            const T = window.AWTenant;
            if (T && typeof T.podeGravar === 'function' && !T.podeGravar() && !(window.AWDemo && window.AWDemo.active)) return;
            Object.keys(COLLECTIONS).forEach(name => {
                if (typeof window.saveToServer === 'function') window.saveToServer(COLLECTIONS[name].key, list(name));
            });
        },
        saveLocalAll() { Object.keys(COLLECTIONS).forEach(persistLocal); },
        // Com API configurada, recarrega as coleções dela
        async pullFromApi() {
            if (!AW.config.hasApi()) return false;
            for (const name of Object.keys(COLLECTIONS)) {
                try {
                    const rows = await AW.http.api(COLLECTIONS[name].route);
                    if (Array.isArray(rows)) { window[COLLECTIONS[name].global] = rows; persistLocal(name); emit(name); }
                } catch (e) { console.warn('[AW.store] não carregou ' + name + ' da API:', e.message); }
            }
            return true;
        }
    };

    // ---------------------------------------------------------------------
    // NF-e: chave de acesso
    // ---------------------------------------------------------------------
    const UF = {
        11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE',
        24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA', 31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP',
        41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF'
    };

    function onlyDigits(s) { return String(s == null ? '' : s).replace(/\D+/g, ''); }

    function dvChave(base43) {
        let peso = 2, soma = 0;
        for (let i = base43.length - 1; i >= 0; i--) {
            soma += parseInt(base43[i], 10) * peso;
            peso = peso === 9 ? 2 : peso + 1;
        }
        const resto = soma % 11;
        return (resto === 0 || resto === 1) ? 0 : 11 - resto;
    }

    function fmtCnpj(c) {
        const d = onlyDigits(c);
        if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
        if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
        return c || '';
    }

    function decodeChave(input) {
        const chave = onlyDigits(input);
        if (chave.length !== 44) return { valida: false, chave, erro: 'A chave de acesso tem 44 números (lidos ' + chave.length + ').' };
        const dv = parseInt(chave[43], 10);
        const ok = dvChave(chave.slice(0, 43)) === dv;
        const aamm = chave.slice(2, 6);
        return {
            valida: ok,
            erro: ok ? null : 'Dígito verificador não confere. Leia o código de barras de novo.',
            chave,
            uf: UF[parseInt(chave.slice(0, 2), 10)] || chave.slice(0, 2),
            emissao: '20' + aamm.slice(0, 2) + '-' + aamm.slice(2, 4),
            cnpjEmitente: chave.slice(6, 20),
            cnpjEmitenteFmt: fmtCnpj(chave.slice(6, 20)),
            modelo: chave.slice(20, 22),
            serie: String(parseInt(chave.slice(22, 25), 10)),
            numero: String(parseInt(chave.slice(25, 34), 10)),
            tpEmis: chave.slice(34, 35),
            codigo: chave.slice(35, 43),
            dv
        };
    }

    function fmtChave(chave) {
        return onlyDigits(chave).replace(/(\d{4})(?=\d)/g, '$1 ');
    }

    // ---------------------------------------------------------------------
    // NF-e: leitura do XML (nfeProc, NFe ou só infNFe)
    // ---------------------------------------------------------------------
    function el(root, tag) {
        if (!root) return null;
        const list = root.getElementsByTagNameNS ? root.getElementsByTagNameNS('*', tag) : root.getElementsByTagName(tag);
        return list && list.length ? list[0] : null;
    }
    function txt(root, tag) {
        const e = el(root, tag);
        return e ? (e.textContent || '').trim() : '';
    }
    function num(v) {
        const n = parseFloat(String(v || '').replace(',', '.'));
        return isNaN(n) ? 0 : n;
    }
    function children(root, tag) {
        if (!root) return [];
        const list = root.getElementsByTagNameNS ? root.getElementsByTagNameNS('*', tag) : root.getElementsByTagName(tag);
        return Array.prototype.slice.call(list);
    }

    function parseXml(xmlText) {
        const doc = new DOMParser().parseFromString(String(xmlText || '').replace(/^\uFEFF/, ''), 'application/xml');
        if (el(doc, 'parsererror')) throw new Error('O arquivo não é um XML válido.');
        const inf = el(doc, 'infNFe');
        if (!inf) throw new Error('Este XML não é de uma NF-e (não tem o grupo infNFe).');

        const idAttr = inf.getAttribute('Id') || '';
        const chave = onlyDigits(txt(doc, 'chNFe')) || onlyDigits(idAttr);
        const ide = el(inf, 'ide');
        const emit = el(inf, 'emit');
        const dest = el(inf, 'dest');
        const transp = el(inf, 'transp');
        const transporta = el(transp, 'transporta');
        const veic = el(transp, 'veicTransp');
        const tot = el(inf, 'ICMSTot');
        const prot = el(doc, 'infProt');

        const volumes = children(transp, 'vol');
        let pesoL = 0, pesoB = 0, qVol = 0;
        volumes.forEach(v => { pesoL += num(txt(v, 'pesoL')); pesoB += num(txt(v, 'pesoB')); qVol += num(txt(v, 'qVol')); });

        const itens = children(inf, 'det').map(det => {
            const p = el(det, 'prod');
            const ean = txt(p, 'cEAN');
            return {
                item: parseInt(det.getAttribute('nItem') || '0', 10),
                codigo: txt(p, 'cProd'),
                ean: /^\d{8,14}$/.test(ean) ? ean : '',
                eanTrib: (/^\d{8,14}$/.test(txt(p, 'cEANTrib')) ? txt(p, 'cEANTrib') : ''),
                descricao: txt(p, 'xProd'),
                ncm: txt(p, 'NCM'),
                cfop: txt(p, 'CFOP'),
                unidade: txt(p, 'uCom'),
                quantidade: num(txt(p, 'qCom')),
                valorUnit: num(txt(p, 'vUnCom')),
                valorTotal: num(txt(p, 'vProd')),
                unidadeTrib: txt(p, 'uTrib'),
                quantidadeTrib: num(txt(p, 'qTrib')),
                pedido: txt(p, 'xPed'),
                itemPedido: txt(p, 'nItemPed'),
                lote: txt(det, 'nLote'),
                validade: txt(det, 'dVal')
            };
        });

        const dh = txt(ide, 'dhEmi') || txt(ide, 'dEmi');
        return {
            chave,
            numero: txt(ide, 'nNF'),
            serie: txt(ide, 'serie'),
            modelo: txt(ide, 'mod'),
            naturezaOperacao: txt(ide, 'natOp'),
            emissao: dh,
            tipo: txt(ide, 'tpNF') === '0' ? 'ENTRADA' : 'SAIDA',
            emitente: {
                cnpj: onlyDigits(txt(emit, 'CNPJ') || txt(emit, 'CPF')),
                nome: txt(emit, 'xNome'),
                fantasia: txt(emit, 'xFant'),
                ie: txt(emit, 'IE'),
                municipio: txt(el(emit, 'enderEmit'), 'xMun'),
                uf: txt(el(emit, 'enderEmit'), 'UF')
            },
            destinatario: {
                cnpj: onlyDigits(txt(dest, 'CNPJ') || txt(dest, 'CPF')),
                nome: txt(dest, 'xNome')
            },
            transporte: {
                modFrete: txt(transp, 'modFrete'),
                cnpj: onlyDigits(txt(transporta, 'CNPJ') || txt(transporta, 'CPF')),
                nome: txt(transporta, 'xNome'),
                placa: txt(veic, 'placa').toUpperCase(),
                ufPlaca: txt(veic, 'UF'),
                volumes: qVol,
                pesoLiquido: pesoL,
                pesoBruto: pesoB
            },
            totais: {
                produtos: num(txt(tot, 'vProd')),
                nota: num(txt(tot, 'vNF'))
            },
            protocolo: txt(prot, 'nProt'),
            situacao: txt(prot, 'cStat'),
            infoComplementar: txt(inf, 'infCpl'),
            pedidos: Array.from(new Set(itens.map(i => i.pedido).filter(Boolean))),
            itens
        };
    }

    AW.nfe = {
        onlyDigits,
        fmtCnpj,
        fmtChave,
        decodeChave,
        parseXml,
        // Lê um arquivo .xml escolhido ou arrastado
        readFile(file) {
            return new Promise((resolve, reject) => {
                const r = new FileReader();
                r.onload = () => {
                    try { resolve(parseXml(r.result)); } catch (e) { reject(e); }
                };
                r.onerror = () => reject(new Error('Não consegui ler o arquivo ' + file.name));
                r.readAsText(file, 'utf-8');
            });
        }
    };

    // ---------------------------------------------------------------------
    // Busca do XML pela chave numa API externa
    // O download direto na SEFAZ exige o certificado digital da empresa,
    // então isso fica num servidor/integrador. Aqui só chamamos a URL dele.
    // Resposta aceita: o XML em texto, ou JSON { xml: "<nfeProc ...>" }.
    // ---------------------------------------------------------------------
    AW.nfeProvider = {
        isConfigured() { return !!AW.config.get().nfeLookupUrl; },
        async fetchByChave(chave) {
            const url = AW.config.get().nfeLookupUrl;
            if (!url) throw new Error('Nenhuma API de consulta de NF-e configurada.');
            const final = url.includes('{chave}') ? url.replace('{chave}', chave) : url.replace(/\/+$/, '') + '/' + chave;
            const data = await AW.http.request(final, { timeout: 20000 });
            const xml = typeof data === 'string' ? data : (data && (data.xml || data.XML || data.conteudo));
            if (!xml) throw new Error('A API respondeu sem o XML da nota.');
            return parseXml(xml);
        }
    };
})();
