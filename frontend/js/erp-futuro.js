// =========================================================================
// CONTROLADORIA AW — PROTEÇÃO DOS DADOS E SAÚDE DO SISTEMA (v1.0)
//
// Problemas que este arquivo antecipa (sem mudar o banco):
//   1. Salvamento silencioso: hoje, se o Supabase recusa ou a internet cai,
//      ninguém fica sabendo. Aqui há um indicador na barra de status
//      (salvando / salvo / não enviado), uma fila de reenvio que sobrevive
//      ao fechamento do navegador e um aviso ao sair com dados pendentes.
//   2. Dois usuários salvando a mesma lista: cada chave do app_data guarda a
//      lista inteira, então quem salva por último apaga o que o outro fez.
//      Antes de gravar, o sistema confere o updated_at da linha; se outra
//      pessoa gravou no meio, as duas versões são mescladas registro a
//      registro (pelo id) em vez de uma sobrescrever a outra.
//   3. Armazenamento do navegador cheio (~5 MB): o erro era engolido. Agora
//      aparece um aviso, e a tela "Saúde do sistema" mostra o uso por chave.
//   4. Versão antiga em cache no computador do pátio: o sistema confere de
//      tempos em tempos se publicaram uma versão nova e oferece recarregar.
//   + Trilha de atividade local (quem alterou o quê, neste computador) e
//     cópia de segurança completa em arquivo.
//
// Integra por fora: envolve window.saveToServer e o supabaseClient.from
// ('app_data'). Se qualquer parte daqui falhar, a função original é chamada.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};
    if (AW.futuro) return;

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const toast = (m, t) => { try { if (AW.toast) AW.toast(m, t); else console.warn('[Futuro]', m); } catch (e) { /* sem toast */ } };
    const userName = () => (window.loggedUser && (window.loggedUser.username || window.loggedUser.fullname)) || 'sistema';
    const pad = (n) => String(n).padStart(2, '0');
    const fmtDT = (t) => { if (!t) return '---'; const d = new Date(t); if (isNaN(d)) return '---'; return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
    const fmtHM = (t) => { const d = new Date(t); return isNaN(d) ? '--:--' : `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    const fmtBytes = (n) => { n = Number(n) || 0; if (n >= 1048576) return (n / 1048576).toFixed(2).replace('.', ',') + ' MB'; if (n >= 1024) return Math.round(n / 1024) + ' KB'; return n + ' B'; };
    const LOG = (...a) => console.log('[Futuro]', ...a);

    // ---------------------------------------------------------------------
    // Chaves conhecidas do app_data (nome amigável e variável global)
    // ---------------------------------------------------------------------
    const KEYS = {
        aw_caminhoes_v2:       ['Pátio (caminhões)', 'patioData'],
        mapas_cegos_v3:        ['Mapas cegos', 'mapData'],
        aw_materia_prima:      ['Pesagem', 'mpData'],
        aw_carregamento:       ['Carregamento', 'carregamentoData'],
        aw_requests:           ['Requisições', 'requests'],
        mapa_cego_users:       ['Usuários', 'usersData'],
        mapa_cego_groups:      ['Grupos de acesso', 'groupsData'],
        aw_chat_messages:      ['Chat: mensagens', 'chatMessagesData'],
        aw_chat_groups:        ['Chat: grupos', 'chatGroupsData'],
        aw_custom_easter_eggs: ['Personalizações', 'customEasterEggs'],
        aw_suppliers:          ['Fornecedores', 'suppliersData'],
        aw_carriers:           ['Transportadoras', 'carriersData'],
        aw_drivers:            ['Motoristas', 'driversData'],
        aw_plates:             ['Placas', 'platesData'],
        aw_products:           ['Produtos', 'productsData'],
        aw_agenda_cfg:         ['Agenda: configuração', null]
    };
    function storeCollections() {
        try { return (AW.store && AW.store.collections) || {}; } catch (e) { return {}; }
    }
    function keyInfo(key) {
        if (KEYS[key]) return { label: KEYS[key][0], global: KEYS[key][1], store: null };
        const C = storeCollections();
        const name = Object.keys(C).find(n => C[n] && C[n].key === key);
        if (name) {
            const pretty = { nfe: 'Notas fiscais', pedidos: 'Pedidos de compra', produtoParceiro: 'Produto x parceiro', sankhyaInbox: 'Caixa do Sankhya', agenda: 'Agenda de recebimento', ocorrencias: 'Ocorrências de qualidade', checklists: 'Checklists do veículo', mkDocas: 'Painel de docas', mkTol: 'Tolerâncias de peso', mkTrat: 'Tratativas de divergência' };
            return { label: pretty[name] || key, global: C[name].global, store: name };
        }
        return { label: key, global: null, store: null };
    }
    const label = (key) => keyInfo(key).label;
    function allKnownKeys() {
        const C = storeCollections();
        return Array.from(new Set(Object.keys(KEYS).concat(Object.keys(C).map(n => C[n] && C[n].key).filter(Boolean))));
    }

    // ---------------------------------------------------------------------
    // Estado
    // ---------------------------------------------------------------------
    const FILA_KEY = 'aw_fu_fila_v1';
    const AUD_KEY = 'aw_fu_atividade_v1';
    const BIG = 3500000;            // acima disto (caracteres) não guardamos cópias extras na memória
    const FILA_INLINE = 400000;     // até isto a fila guarda os dados junto; acima, usa o cache local da chave

    const st = {};                  // key -> { state, at, err, tries, bytes, conflicts }
    const knownAt = {};             // key -> updated_at visto no servidor
    const serverBase = {};          // key -> último JSON confirmado pelo servidor (base da mescla)
    const prevLocal = {};           // key -> último JSON salvo por este computador (base da trilha)
    const pending = {};             // key -> { data, base } esperando a conferência
    const writing = {};             // key -> hora em que uma gravação saiu e ainda não voltou
    let fila = {};                  // key -> { at, tries, err, base?, data? } (persistido)
    let recovered = {};             // key -> { data, base, at } recuperado do cache local ao abrir
    const startBase = {};           // key -> cópia local ao abrir (base quando não houve carga do servidor)
    let serverLoadedAt = null;
    let realtimeOk = null;
    let lastOkAt = null;
    let quotaErrAt = null;
    let quotaWarnShownAt = 0;
    let newVersion = false;
    let leaving = false;            // a pessoa já confirmou a recarga
    let origSave = null;            // window.saveToServer original (do data-sync)
    let origFrom = null;            // supabaseClient.from original
    let hookedClient = null;
    // A conferência de conflito só liga quando a carga do servidor mostrou a
    // coluna updated_at (sem ela, acrescentar select('key,updated_at') no upsert
    // faria a gravação falhar). null = ainda não sabemos.
    let hasUpdatedAt = null;
    // Função app_data_save no banco (003): grava só se ninguém gravou no meio.
    // null = ainda não testada; false = não existe (grava como antes).
    let rpcSave = null;
    const resolving = {};           // key -> mescla em andamento (outras gravações da chave esperam)
    // Modo demonstração: nada de conferência/mescla/reenvio contra o servidor real
    const isDemo = () => !!(window.AWDemo && window.AWDemo.active);
    // Empresa em somente leitura/suspensa (erp-tenant.js): não grava, só avisa
    const T = () => window.AWTenant || null;
    const readOnly = () => { const t = T(); return !!(t && typeof t.podeGravar === 'function' && !t.podeGravar()) && !isDemo(); };

    function loadFila() {
        try { fila = JSON.parse(localStorage.getItem(FILA_KEY) || '{}') || {}; } catch (e) { fila = {}; }
        // Antes que o data-sync troque o cache local pelo que está no servidor,
        // guardamos aqui o que este computador não conseguiu enviar da última vez.
        Object.keys(fila).forEach(k => {
            const f = fila[k];
            let raw = typeof f.data === 'string' ? f.data : null;
            if (!raw) { try { raw = localStorage.getItem(k); } catch (e) { raw = null; } }
            if (raw) recovered[k] = { data: raw, base: typeof f.base === 'string' ? f.base : null, at: f.at };
        });
        // base da trilha de atividade: o que está guardado neste computador
        allKnownKeys().forEach(k => {
            try {
                const raw = localStorage.getItem(k);
                if (raw && raw.length < BIG) prevLocal[k] = raw;
                // Sem pendência anterior, a cópia local é a última versão do servidor
                // que este computador viu: serve de base da mescla se ele abrir sem internet.
                if (raw && !fila[k] && raw.length <= FILA_INLINE / 2) startBase[k] = raw;
            } catch (e) { /* ignora */ }
        });
    }
    function saveFila() {
        const out = {};
        Object.keys(fila).forEach(k => {
            const f = fila[k];
            const o = { at: f.at, tries: f.tries || 0, err: f.err || '', user: f.user || '' };
            // só guarda os dados junto quando a lista não tem cópia local própria (evita ocupar a cota duas vezes)
            let hasLocal = false;
            try { hasLocal = localStorage.getItem(k) != null; } catch (e) { hasLocal = false; }
            if (typeof f.data === 'string' && f.data.length <= FILA_INLINE && !hasLocal) o.data = f.data;
            if (typeof f.base === 'string' && f.base.length <= FILA_INLINE / 2) o.base = f.base;
            out[k] = o;
        });
        try { origSetItem.call(localStorage, FILA_KEY, JSON.stringify(out)); }
        catch (e) {
            // sem espaço: guarda pelo menos quais chaves ficaram para trás
            try { origSetItem.call(localStorage, FILA_KEY, JSON.stringify(Object.fromEntries(Object.keys(out).map(k => [k, { at: out[k].at, tries: out[k].tries, err: out[k].err }])))); } catch (e2) { /* nada a fazer */ }
        }
    }

    // ---------------------------------------------------------------------
    // Mescla registro a registro (pelo id)
    // ---------------------------------------------------------------------
    const ID_FIELDS = ['id', 'uid', 'chave', 'username', 'key', 'codigo', 'code'];
    function idField(arrs) {
        const items = [];
        arrs.forEach(a => { if (Array.isArray(a)) a.forEach(x => items.push(x)); });
        if (!items.length) return 'id';
        for (const f of ID_FIELDS) {
            if (items.every(x => x && typeof x === 'object' && x[f] != null && x[f] !== '')) return f;
        }
        return null;
    }
    function mapBy(arr, f) {
        const m = new Map();
        (arr || []).forEach(x => { const k = String(x[f]); if (!m.has(k)) m.set(k, x); });
        return m;
    }
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    // base: versão em que as duas pessoas partiram (pode ser null = desconhecida)
    // theirs: o que está no servidor agora; mine: o que este computador quer gravar
    // preferTheirs: nos registros alterados pelos dois lados fica a versão do
    // servidor (usado na recuperação de alterações antigas, que podem estar velhas)
    function merge3(base, theirs, mine, preferTheirs) {
        if (!Array.isArray(theirs) || !Array.isArray(mine) || (base != null && !Array.isArray(base))) return null;
        const f = idField([base, theirs, mine]);
        if (!f) return null;
        const B = base ? mapBy(base, f) : null, T = mapBy(theirs, f), M = mapBy(mine, f);
        const out = [];
        let conflicts = 0, mineKept = 0, theirsKept = 0;
        const conflictIds = [];
        theirs.forEach(t => {
            const id = String(t[f]);
            if (M.has(id)) {
                const m = M.get(id);
                if (!B) { out.push(m); if (!same(m, t)) mineKept++; return; }
                const b = B.get(id);
                if (b !== undefined && same(m, b)) { out.push(t); if (!same(t, b)) theirsKept++; return; }
                if (b === undefined && preferTheirs && !same(m, t)) { out.push(t); conflicts++; conflictIds.push(id); return; }
                if (b === undefined || same(t, b) || same(m, t)) { out.push(m); if (!same(m, t)) mineKept++; return; }
                // os dois alteraram o mesmo registro: fica o deste computador
                // (ou o do servidor, na recuperação)
                conflicts++; conflictIds.push(id); out.push(preferTheirs ? t : m);
            } else if (B && B.has(id)) {
                // este computador excluiu
                if (same(t, B.get(id))) { mineKept++; return; }
                conflicts++; conflictIds.push(id); out.push(t); // o outro alterou: não perde a alteração
            } else {
                out.push(t); // registro novo do outro usuário
                theirsKept++;
            }
        });
        mine.forEach(m => {
            const id = String(m[f]);
            if (T.has(id)) return;
            if (B && B.has(id)) {
                // o outro excluiu
                if (same(m, B.get(id))) { theirsKept++; return; }
                conflicts++; conflictIds.push(id); out.push(m);
            } else { out.push(m); mineKept++; }
        });
        return { result: out, conflicts, conflictIds, mineKept, theirsKept, field: f };
    }

    // Diferença entre duas versões (para a trilha de atividade)
    function itemLabel(x) {
        if (!x || typeof x !== 'object') return '';
        const v = x.placa || x.plate || x.numero || x.nf || x.nome || x.name || x.razao || x.fornecedor || x.username || x.descricao || x.text || x.id;
        return String(v == null ? '' : v).slice(0, 40);
    }
    function diff(prevJson, nextArr) {
        let prev;
        try { prev = prevJson ? JSON.parse(prevJson) : null; } catch (e) { prev = null; }
        if (!Array.isArray(prev) || !Array.isArray(nextArr)) {
            return { add: 0, chg: Array.isArray(nextArr) ? 0 : 1, del: 0, sample: [], total: Array.isArray(nextArr) ? nextArr.length : null, known: Array.isArray(prev) };
        }
        const f = idField([prev, nextArr]);
        if (!f) return { add: 0, chg: 0, del: 0, sample: [], total: nextArr.length, known: false, delta: nextArr.length - prev.length };
        const P = mapBy(prev, f), N = mapBy(nextArr, f);
        let add = 0, chg = 0, del = 0;
        const sample = [];
        N.forEach((x, id) => {
            if (!P.has(id)) { add++; if (sample.length < 4) sample.push('+ ' + itemLabel(x)); }
            else if (!same(P.get(id), x)) { chg++; if (sample.length < 4) sample.push('~ ' + itemLabel(x)); }
        });
        P.forEach((x, id) => { if (!N.has(id)) { del++; if (sample.length < 4) sample.push('- ' + itemLabel(x)); } });
        return { add, chg, del, sample, total: nextArr.length, known: true };
    }

    // ---------------------------------------------------------------------
    // Trilha de atividade local
    // ---------------------------------------------------------------------
    let audit = [];
    try { audit = JSON.parse(localStorage.getItem(AUD_KEY) || '[]') || []; } catch (e) { audit = []; }
    let auditTimer = null;
    function pushAudit(entry) {
        audit.unshift(entry);
        if (audit.length > 400) audit.length = 400;
        clearTimeout(auditTimer);
        auditTimer = setTimeout(() => {
            try { origSetItem.call(localStorage, AUD_KEY, JSON.stringify(audit)); }
            catch (e) { audit.length = Math.min(audit.length, 100); try { origSetItem.call(localStorage, AUD_KEY, JSON.stringify(audit)); } catch (e2) { /* sem espaço */ } }
        }, 800);
        if (active) renderView();
    }

    // ---------------------------------------------------------------------
    // Armazenamento do navegador (cota ~5 MB)
    // ---------------------------------------------------------------------
    const origSetItem = Storage.prototype.setItem;
    if (!origSetItem.__awFuturo) {
        const wrappedSet = function (k, v) {
            try { return origSetItem.call(this, k, v); }
            catch (e) {
                const quota = e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014 || /quota/i.test(e.message || ''));
                if (quota && this === window.localStorage) {
                    quotaErrAt = Date.now();
                    if (Date.now() - quotaWarnShownAt > 10 * 60000) {
                        quotaWarnShownAt = Date.now();
                        setTimeout(() => showBanner('quota', 'warn', 'fa-hard-drive', 'O armazenamento deste navegador está cheio. Os dados podem não ficar guardados para uso sem internet.', [['Ver uso', () => openView('armazenamento')]]), 0);
                    }
                }
                throw e; // mantém o comportamento original
            }
        };
        wrappedSet.__awFuturo = true;
        Storage.prototype.setItem = wrappedSet;
    }
    function storageUsage() {
        const rows = [];
        let total = 0;
        try {
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                const v = localStorage.getItem(k) || '';
                const size = (k.length + v.length) * 2;
                total += size;
                rows.push({ key: k, size });
            }
        } catch (e) { /* sem acesso */ }
        rows.sort((a, b) => b.size - a.size);
        return { rows, total, quota: 5 * 1024 * 1024 * 2 }; // ~5 milhões de caracteres (UTF-16)
    }
    function keyInUse(k) {
        if (/^sb-/.test(k)) return 'Sessão de login';
        if (k === FILA_KEY) return 'Fila de reenvio';
        if (k === AUD_KEY) return 'Trilha de atividade';
        if (KEYS[k] || allKnownKeys().includes(k)) return 'Cópia local: ' + label(k);
        if (/^(aw_|mapa_cego|wilson|erp|theme|dark|sk_|awx|ap_|mk_|fu_|sidebar)/i.test(k) || /(_processed_presents|_chat_|_pinned|_nicknames)/i.test(k)) return 'Preferência / cache do sistema';
        return '';
    }

    // ---------------------------------------------------------------------
    // Interceptação do supabaseClient.from('app_data')
    // ---------------------------------------------------------------------
    function hookClient() {
        const c = window.supabaseClient;
        if (!c || typeof c.from !== 'function' || c.from.__awFuturo) return;
        const of = c.from;
        origFrom = (t) => of.call(c, t);
        hookedClient = c;
        const wrapped = function (table) {
            const qb = of.apply(this, arguments);
            if (table !== 'app_data' || !qb) return qb;
            try { decorate(qb); } catch (e) { console.warn('[Futuro] não interceptou app_data', e); }
            return qb;
        };
        wrapped.__awFuturo = true;
        c.from = wrapped;
        tapRealtime(c);
    }
    function decorate(qb) {
        if (typeof qb.upsert === 'function') {
            const up = qb.upsert;
            qb.upsert = function (values) {
                const rows = Array.isArray(values) ? values : [values];
                // Gravação com versão: uma lista por vez, com a versão que este computador conhece
                if (rpcSave !== false && hasUpdatedAt === true && !isDemo() && rows.length === 1 && rows[0] && rows[0].key
                    && hookedClient && typeof hookedClient.rpc === 'function') {
                    const self = this, args = arguments;
                    return saveWithVersion(rows[0], () => up.apply(self, args));
                }
                let fb = up.apply(this, arguments);
                const keys = rows.map(r => r && r.key).filter(Boolean);
                const sent = {};
                rows.forEach(r => { if (r && r.key) sent[r.key] = r.value; });
                // só pede o updated_at de volta quando a coluna existe (visto na carga)
                if (hasUpdatedAt === true && !isDemo()) {
                    try { if (fb && typeof fb.select === 'function') fb = fb.select('key,updated_at'); } catch (e) { /* segue sem o retorno */ }
                }
                keys.forEach(k => { markSaving(k); writing[k] = Date.now(); });
                observe(fb, (res) => onWriteResult(keys, sent, res));
                return fb;
            };
        }
        if (typeof qb.select === 'function') {
            const sel = qb.select;
            qb.select = function (cols) {
                const fb = sel.apply(this, arguments);
                if (cols === '*' || cols === undefined) observe(fb, onLoadResult); // carga inicial do data-sync
                return fb;
            };
        }
    }
    function saveWithVersion(row, fallback) {
        const k = row.key;
        const sent = {}; sent[k] = row.value;
        markSaving(k); writing[k] = Date.now();
        const p = Promise.resolve().then(() => hookedClient.rpc('app_data_save', { p_key: k, p_value: row.value, p_expected: knownAt[k] || null }))
            .then((res) => {
                const err = res && res.error;
                if (err) {
                    const msg = String(err.message || err.details || err.code || '');
                    // função ainda não criada no banco: volta para o jeito antigo
                    if (err.code === 'PGRST202' || err.code === '42883' || /app_data_save/i.test(msg)) {
                        rpcSave = false;
                        delete writing[k];
                        let fb = fallback();
                        try { if (fb && typeof fb.select === 'function') fb = fb.select('key,updated_at'); } catch (e) { /* sem retorno */ }
                        return Promise.resolve(fb).then((r) => { onWriteResult([k], sent, r || {}); return r || {}; },
                            (e) => { onWriteResult([k], sent, { error: e }); throw e; });
                    }
                    onWriteResult([k], sent, { error: err });
                    return { data: null, error: err };
                }
                rpcSave = true;
                const r0 = Array.isArray(res.data) ? res.data[0] : res.data;
                if (r0 && r0.ok === false) {
                    // outra pessoa gravou antes: junta as duas versões e grava de novo
                    delete writing[k];
                    resolving[k] = Date.now();
                    let json = null; try { json = JSON.stringify(row.value); } catch (e) { json = null; }
                    resolveConflict(k, { data: row.value, json, base: serverBase[k] || null }, r0.updated_at)
                        .catch((e) => { console.warn('[Futuro] mescla falhou', e); delete resolving[k]; })
                        .finally(() => { delete resolving[k]; });
                    return { data: null, error: null, conflict: true };
                }
                onWriteResult([k], sent, { data: [{ key: k, updated_at: r0 && r0.updated_at }], error: null });
                return { data: [{ key: k, updated_at: r0 && r0.updated_at }], error: null };
            }, (e) => { onWriteResult([k], sent, { error: e }); throw e; });
        return p;
    }
    function observe(fb, cb) {
        if (!fb || typeof fb.then !== 'function') return;
        const t = fb.then;
        let done = false;
        fb.then = function (onF, onR) {
            return t.call(this, (res) => { if (!done) { done = true; try { cb(res || {}); } catch (e) { console.warn('[Futuro]', e); } } return res; },
                (err) => { if (!done) { done = true; try { cb({ error: err }); } catch (e) { console.warn('[Futuro]', e); } } throw err; })
                .then(onF, onR);
        };
    }
    function onLoadResult(res) {
        if (res.error || !Array.isArray(res.data) || !res.data.some(r => r && 'value' in r)) return;
        if (!isDemo()) hasUpdatedAt = res.data.some(r => r && 'updated_at' in r);
        // só vale como "carga do servidor" se vier a tabela toda (sem filtro)
        res.data.forEach(row => {
            if (!row || !row.key) return;
            if (row.updated_at) knownAt[row.key] = row.updated_at;
            let s = null;
            try { s = JSON.stringify(row.value); } catch (e) { s = null; }
            if (s && s.length < BIG) { serverBase[row.key] = s; prevLocal[row.key] = s; }
        });
        serverLoadedAt = Date.now();
        setTimeout(checkRecovered, 400);
        refreshIndicator();
    }
    function onWriteResult(keys, sent, res) {
        const err = res && res.error;
        keys.forEach(k => {
            delete writing[k];
            const s = st[k] = st[k] || {};
            if (!err) {
                s.state = 'ok'; s.at = Date.now(); s.err = ''; s.tries = 0;
                hideBanner('cf-' + k); // uma gravação mais nova já decidiu o conflito
                lastOkAt = s.at;
                const row = Array.isArray(res.data) ? res.data.find(r => r && r.key === k) : null;
                if (row && row.updated_at) knownAt[k] = row.updated_at;
                try { const j = JSON.stringify(sent[k]); if (j.length < BIG) serverBase[k] = j; else delete serverBase[k]; } catch (e) { /* ignora */ }
                if (fila[k]) { delete fila[k]; saveFila(); }
                // sem carga do servidor, o que foi enviado era a própria cópia local
                if (!serverLoadedAt) delete recovered[k];
            } else {
                const msg = (err && (err.message || err.details || err.hint)) || String(err);
                if (/somente leitura/i.test(msg)) { try { T().avisarSomenteLeitura(); } catch (e) { /* sem aviso */ } }
                // banco sem a coluna updated_at: desliga a conferência (o reenvio vai sem o select)
                if (/updated_at/i.test(msg)) hasUpdatedAt = false;
                s.state = 'erro'; s.at = Date.now(); s.err = msg; s.tries = (s.tries || 0) + 1;
                let data = null;
                try { data = JSON.stringify(sent[k]); } catch (e) { data = null; }
                const prev = fila[k];
                fila[k] = { at: prev ? prev.at : Date.now(), tries: s.tries, err: msg, user: userName(), data, base: prev && prev.base != null ? prev.base : (serverBase[k] || (!serverLoadedAt && startBase[k]) || null) };
                saveFila();
                scheduleRetry();
                if (s.tries === 1) console.warn('[Futuro] não salvou ' + k + ':', msg);
            }
        });
        refreshIndicator();
        if (active) renderView();
    }
    function markSaving(k) {
        const s = st[k] = st[k] || {};
        s.state = 'saving'; s.startedAt = Date.now();
        refreshIndicator();
    }

    // Escuta o MESMO canal de tempo real que a home.html abre (em vez de abrir
    // um segundo canal, que dobraria o tráfego: cada aviso traz a lista inteira).
    function onRealtime(p) {
        if (isDemo()) return;
        const row = p && p.new;
        if (!row || !row.key) return;
        if (row.updated_at) knownAt[row.key] = row.updated_at;
        if (row.value !== undefined) {
            try { const s = JSON.stringify(row.value); if (s.length < BIG) { serverBase[row.key] = s; prevLocal[row.key] = s; } } catch (e) { /* ignora */ }
        }
    }
    function tapRealtime(c) {
        if (!c || typeof c.channel !== 'function' || c.channel.__awFuturo) return;
        const ch0 = c.channel;
        const w = function () {
            const ch = ch0.apply(this, arguments);
            try {
                if (ch && typeof ch.on === 'function' && !ch.__awFuturo) {
                    ch.__awFuturo = true;
                    let tapped = false;
                    const on0 = ch.on;
                    ch.on = function (type, filter, cb) {
                        if (type === 'postgres_changes' && filter && filter.table === 'app_data' && typeof cb === 'function') {
                            tapped = true;
                            // Várias empresas: só os avisos da empresa atual (o banco também
                            // só entrega o que a pessoa pode ler)
                            const t = T();
                            if (t && t.id && !filter.filter) arguments[1] = Object.assign({}, filter, { filter: 'tenant_id=eq.' + t.id });
                            const cb0 = cb;
                            arguments[2] = function (p) { try { onRealtime(p); } catch (e) { /* ignora */ } return cb0.apply(this, arguments); };
                        }
                        return on0.apply(this, arguments);
                    };
                    if (typeof ch.subscribe === 'function') {
                        const sub0 = ch.subscribe;
                        ch.subscribe = function (cb) {
                            const args = Array.prototype.slice.call(arguments);
                            args[0] = function (status) {
                                if (tapped) { realtimeOk = status === 'SUBSCRIBED'; refreshIndicator(); }
                                if (typeof cb === 'function') return cb.apply(this, arguments);
                            };
                            return sub0.apply(this, args);
                        };
                    }
                }
            } catch (e) { /* segue sem o indicador de tempo real */ }
            return ch;
        };
        Object.keys(ch0).forEach(k => { try { w[k] = ch0[k]; } catch (e) { /* só leitura */ } });
        w.__awFuturo = true;
        c.channel = w;
    }

    // ---------------------------------------------------------------------
    // Envoltório do window.saveToServer
    // ---------------------------------------------------------------------
    let checkTimer = null;
    function hookSave() {
        const cur = window.saveToServer;
        if (typeof cur !== 'function' || cur.__awFuturo) return;
        origSave = cur;
        const wrapped = function (key, data) {
            try {
                // Modo demonstração: segue direto (as gravações são descartadas pelo erp-demo)
                if (isDemo()) return cur.apply(this, arguments);
                if (readOnly()) { try { T().avisarSomenteLeitura(); } catch (e) { /* sem aviso */ } return; }
                if (!key || data === undefined || data === null || !window.isDataLoadedFromServer) return cur.apply(this, arguments);
                let json;
                try { json = JSON.stringify(data); } catch (e) { return cur.apply(this, arguments); }
                if (window.lastSyncedData && window.lastSyncedData[key] === json && !pending[key]) return cur.apply(this, arguments); // nada mudou
                recordAudit(key, json, data);
                // Sem Supabase (servidor local) ou sem base conhecida: segue o caminho de sempre
                // Banco sem updated_at (ou carga do servidor que não aconteceu): também.
                if (!hookedClient || window.supabaseClient !== hookedClient || !origFrom || hasUpdatedAt !== true) { st[key] = Object.assign(st[key] || {}, { lastData: json }); return cur.apply(this, arguments); }
                const p = pending[key];
                pending[key] = { data, json, base: p ? p.base : (fila[key] && fila[key].base != null ? fila[key].base : (serverBase[key] || null)) };
                markSaving(key);
                clearTimeout(checkTimer);
                checkTimer = setTimeout(flushPending, 120);
            } catch (e) {
                console.warn('[Futuro] envoltório de salvamento falhou, usando o original', e);
                return cur.apply(this, arguments);
            }
        };
        Object.keys(cur).forEach(k => { try { wrapped[k] = cur[k]; } catch (e) { /* só leitura */ } });
        wrapped.__awFuturo = true;
        window.saveToServer = wrapped;
    }
    function callOrig(key, data) {
        try { if (window.lastSyncedData) delete window.lastSyncedData[key]; } catch (e) { /* ignora */ }
        try { (origSave || window.saveToServer).call(window, key, data); }
        catch (e) { console.error('[Futuro] saveToServer original falhou', e); }
    }
    const bigSig = {};
    function recordAudit(key, json, data) {
        const prev = prevLocal[key] != null ? prevLocal[key] : (window.lastSyncedData && window.lastSyncedData[key]);
        if (json.length < BIG && (!prev || prev.length < BIG)) {
            const d = diff(prev, data);
            if (d.known && !d.add && !d.chg && !d.del) { prevLocal[key] = json; return; }
            pushAudit({ at: Date.now(), user: userName(), key, add: d.add, chg: d.chg, del: d.del, total: d.total, sample: d.sample, known: d.known });
            prevLocal[key] = json;
        } else {
            // lista grande: só registra quando o tamanho muda (não compara registro a registro)
            const sig = json.length + ':' + (Array.isArray(data) ? data.length : '');
            if (bigSig[key] === sig) return;
            bigSig[key] = sig;
            pushAudit({ at: Date.now(), user: userName(), key, add: 0, chg: 0, del: 0, total: Array.isArray(data) ? data.length : null, sample: ['lista grande (' + fmtBytes(json.length * 2) + '): sem detalhe'], known: false });
            delete prevLocal[key];
        }
    }
    function withTimeout(p, ms) {
        return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), ms))]);
    }
    const newer = (a, b) => { if (!a) return false; if (!b) return true; const x = Date.parse(a), y = Date.parse(b); if (!isNaN(x) && !isNaN(y) && x !== y) return x > y; return a !== b && String(a) > String(b); };

    async function flushPending() {
        // espera a gravação anterior da mesma lista voltar (senão a própria
        // gravação pareceria "de outra pessoa")
        const busy = Object.keys(pending).filter(k => resolving[k] || (writing[k] && Date.now() - writing[k] < 20000));
        const keys = Object.keys(pending).filter(k => !busy.includes(k));
        if (busy.length) { clearTimeout(checkTimer); checkTimer = setTimeout(flushPending, 300); }
        if (!keys.length) return;
        const batch = {};
        // Enquanto a conferência/mescla acontece, novas gravações destas listas
        // esperam (senão uma gravação sem a parte do outro usuário passaria na frente)
        keys.forEach(k => { batch[k] = pending[k]; delete pending[k]; resolving[k] = Date.now(); });
        const done = (k) => { const b = latestFor(k, batch[k]); delete resolving[k]; return b; };
        // Com a função do banco, a própria gravação confere a versão
        if (rpcSave === true) { keys.forEach(k => callOrig(k, done(k).data)); return; }
        let rows = null;
        try {
            const r = await withTimeout(origFrom('app_data').select('key,updated_at').in('key', keys), 6000);
            if (r && !r.error && Array.isArray(r.data)) rows = r.data;
        } catch (e) { rows = null; }
        if (!rows) { keys.forEach(k => callOrig(k, done(k).data)); return; } // sem conexão: o original tenta e a fila guarda
        const at = {};
        rows.forEach(r => { at[r.key] = r.updated_at; });
        for (const k of keys) {
            const serverAt = at[k];
            const conflict = serverAt && (knownAt[k] ? newer(serverAt, knownAt[k]) : true);
            if (!conflict) { callOrig(k, done(k).data); continue; }
            try { await resolveConflict(k, batch[k], serverAt); }
            catch (e) { console.warn('[Futuro] mescla falhou, gravando a versão local', e); callOrig(k, done(k).data); }
            finally { delete resolving[k]; }
        }
    }
    // Se chegou outra gravação da mesma lista durante a mescla, usa a mais nova
    function latestFor(key, b) {
        const p = pending[key];
        if (!p) return b;
        delete pending[key];
        return { data: p.data, json: p.json, base: b.base };
    }

    async function resolveConflict(key, b0, serverAt) {
        const r = await withTimeout(origFrom('app_data').select('key,value,updated_at').eq('key', key).maybeSingle(), 15000);
        const b = latestFor(key, b0);
        delete resolving[key];
        if (!r || r.error || !r.data) { callOrig(key, b.data); return; }
        const theirs = r.data.value;
        let base = null;
        try { base = b.base ? JSON.parse(b.base) : null; } catch (e) { base = null; }
        // Sem a versão de partida não dá para saber o que cada um excluiu:
        // não mescla sozinho, pergunta.
        const m = base ? merge3(base, theirs, b.data) : null;
        knownAt[key] = r.data.updated_at || serverAt;
        if (m) {
            applyLocal(key, m.result);
            try { const s = JSON.stringify(theirs); if (s.length < BIG) serverBase[key] = s; } catch (e) { /* ignora */ }
            callOrig(key, m.result);
            const st0 = st[key] = st[key] || {};
            st0.conflicts = (st0.conflicts || 0) + 1;
            pushAudit({ at: Date.now(), user: userName(), key, add: 0, chg: 0, del: 0, total: m.result.length, sample: [`mesclado com outro usuário: ${m.theirsKept} dele(s), ${m.mineKept} seu(s)` + (m.conflicts ? `, ${m.conflicts} em conflito` : '')], known: false, merge: true });
            if (m.conflicts) toast(`${label(key)}: outra pessoa alterou os mesmos registros ao mesmo tempo (${m.conflicts}). Ficou a sua versão neles; o resto foi juntado.`, 'warn');
            else toast(`${label(key)}: outra pessoa salvou ao mesmo tempo. As duas alterações foram juntadas.`, 'ok');
            return;
        }
        // Não dá para mesclar (registros sem identificador): pergunta
        askConflict(key, theirs, b.data);
    }
    function askConflict(key, theirs, mine) {
        const s = st[key] = st[key] || {};
        s.state = 'conflito'; s.at = Date.now();
        refreshIndicator();
        // Faixa (e não janela): uma janela por cima poderia fechar um formulário
        // que a pessoa está preenchendo.
        showBanner('cf-' + key, 'danger', 'fa-code-compare',
            `Outra pessoa salvou "${label(key)}" ao mesmo tempo e as versões não podem ser juntadas automaticamente. Escolha qual fica.`,
            [['Ficar com a do servidor', () => { hideBanner('cf-' + key); applyLocal(key, theirs); try { serverBase[key] = JSON.stringify(theirs); } catch (e) { /* ignora */ } s.state = 'ok'; refreshIndicator(); toast('Mantida a versão do servidor.', 'ok'); }],
             ['Gravar a minha por cima', () => { hideBanner('cf-' + key); s.state = 'ok'; callOrig(key, mine); refreshIndicator(); }]]);
    }
    // Coloca a versão mesclada na tela e no cache local
    function applyLocal(key, value) {
        const info = keyInfo(key);
        try {
            if (info.store && AW.store && typeof AW.store.applyRemote === 'function') {
                AW.store.applyRemote(key, value);
            } else if (info.global) {
                window[info.global] = value;
                if (typeof window.saveToLocalOnly === 'function') window.saveToLocalOnly();
            } else {
                try { origSetItem.call(localStorage, key, JSON.stringify(value)); } catch (e) { /* sem espaço */ }
            }
            try { prevLocal[key] = JSON.stringify(value); } catch (e) { /* ignora */ }
            if (typeof window.refreshCurrentView === 'function') window.refreshCurrentView();
        } catch (e) { console.warn('[Futuro] não aplicou a versão mesclada', e); }
    }

    // ---------------------------------------------------------------------
    // Reenvio da fila
    // ---------------------------------------------------------------------
    let retryTimer = null;
    function scheduleRetry() {
        clearTimeout(retryTimer);
        const tries = Math.max(1, ...Object.keys(fila).map(k => fila[k].tries || 1));
        const wait = Math.min(300000, 15000 * Math.pow(2, Math.min(tries - 1, 5)));
        retryTimer = setTimeout(() => retryAll(false), wait);
    }
    function retryAll(manual) {
        const keys = Object.keys(fila);
        if (!keys.length) { if (manual) toast('Nada pendente para enviar.', 'ok'); return; }
        if (isDemo()) { if (manual) toast('Modo demonstração: nada é enviado ao servidor.', 'warn'); return; }
        if (!window.isDataLoadedFromServer) { scheduleRetry(); return; }
        // Abriu sem o servidor (cópia local): reenviar sozinho gravaria esta cópia,
        // talvez de dias atrás, por cima do que outros computadores fizeram.
        // Não reenvia sozinho; pede para recarregar (aí a recuperação junta pelo id).
        if (!serverLoadedAt) {
            if (!manual) { offlineStartBanner(); return; }
            if (!window.confirm('Este computador abriu sem conexão com o servidor. Reenviar agora grava a cópia deste computador por cima da versão do servidor, e alterações feitas em outros computadores nesse meio tempo podem se perder.\n\nO mais seguro é recarregar a página: as alterações ficam guardadas e são juntadas registro a registro.\n\nReenviar por cima mesmo assim?')) return;
        }
        keys.forEach(k => {
            const f = fila[k];
            // alterações recuperadas depois de uma carga do servidor esperam a decisão do usuário
            if (recovered[k] && serverLoadedAt) return;
            let data = null;
            const info = keyInfo(k);
            // prefere o que está na memória agora (pode ter mudado depois da falha)
            if (info.global && Array.isArray(window[info.global])) data = window[info.global];
            else if (typeof f.data === 'string') { try { data = JSON.parse(f.data); } catch (e) { data = null; } }
            else if (recovered[k]) { try { data = JSON.parse(recovered[k].data); } catch (e) { data = null; } }
            if (data == null) return;
            if (window.lastSyncedData) delete window.lastSyncedData[k];
            window.saveToServer(k, data);
        });
        if (manual) toast('Reenviando ' + keys.length + ' lista(s)...', 'ok');
    }

    function offlineStartBanner() {
        if (isDemo() || serverLoadedAt || !Object.keys(fila).length || navigator.onLine === false) return;
        showBanner('offline-start', 'warn', 'fa-plug-circle-check',
            'Este computador abriu sem conexão com o servidor e tem alterações não enviadas. Recarregue para buscar a versão do servidor e juntar as alterações.',
            [['Recarregar e juntar', () => { leaving = true; location.reload(); }]]);
    }

    // Ao abrir: havia alterações que não chegaram ao servidor da última vez
    let recoveredShown = false;
    function checkRecovered() {
        if (recoveredShown || isDemo()) return;
        const keys = Object.keys(recovered);
        if (!keys.length) return;
        recoveredShown = true;
        const names = keys.map(label).join(', ');
        const when = fmtDT(Math.min(...keys.map(k => recovered[k].at || Date.now())));
        showBanner('recover', 'danger', 'fa-cloud-arrow-up',
            `Alterações feitas neste computador em ${when} não chegaram ao servidor: ${names}.`,
            [['Enviar agora (juntar)', sendRecovered], ['Baixar cópia', downloadRecovered], ['Descartar', discardRecovered]]);
    }
    function downloadRecovered() {
        const out = { geradoEm: new Date().toISOString(), por: userName(), tipo: 'alteracoes-nao-enviadas', chaves: {} };
        Object.keys(recovered).forEach(k => { try { out.chaves[k] = JSON.parse(recovered[k].data); } catch (e) { /* ignora */ } });
        const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'controladoria-aw-nao-enviadas-' + Date.now() + '.json';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    // Junta as alterações antigas com o servidor. Elas podem ter horas ou dias:
    // por isso, nos registros que os dois lados mudaram, fica a versão do
    // servidor; e sem a versão de partida (base) não junta nada sozinho.
    function sendRecovered() {
        let n = 0;
        const skipped = [];
        Object.keys(recovered).forEach(k => {
            const r = recovered[k];
            let mine = null, base = null;
            try { mine = JSON.parse(r.data); } catch (e) { mine = null; }
            try { base = r.base ? JSON.parse(r.base) : null; } catch (e) { base = null; }
            if (mine == null) return;
            const info = keyInfo(k);
            const theirs = info.global ? window[info.global] : null;
            const m = base && Array.isArray(theirs) ? merge3(base, theirs, mine, true) : null;
            if (!m) { skipped.push(k); return; }
            if (fila[k]) fila[k].base = null;
            applyLocal(k, m.result);
            if (window.lastSyncedData) delete window.lastSyncedData[k];
            window.saveToServer(k, m.result);
            delete recovered[k];
            n++;
        });
        if (skipped.length) {
            // continua na faixa: a pessoa pode baixar a cópia e conferir à mão
            showBanner('recover', 'danger', 'fa-cloud-arrow-up',
                `Não foi possível juntar sozinho: ${skipped.map(label).join(', ')} (falta a versão de partida). Baixe a cópia para conferir e depois descarte.`,
                [['Baixar cópia', downloadRecovered], ['Descartar', discardRecovered]]);
        } else hideBanner('recover');
        if (n) toast(n + ' lista(s) juntada(s) com o que está no servidor e reenviada(s).', 'ok');
    }
    function discardRecovered() {
        if (!window.confirm('Descartar as alterações que não foram enviadas? Se ainda não baixou, use "Baixar cópia" antes.')) return;
        Object.keys(recovered).forEach(k => { delete fila[k]; });
        recovered = {};
        saveFila();
        hideBanner('recover');
        refreshIndicator();
    }

    // ---------------------------------------------------------------------
    // Versão nova publicada
    // ---------------------------------------------------------------------
    const ASSET_RE = /(?:src|href)\s*=\s*["']([^"'#]+\.(?:js|css)(?:\?[^"']*)?)["']/gi;
    function localAssets(html) {
        const out = new Set();
        let m;
        ASSET_RE.lastIndex = 0;
        while ((m = ASSET_RE.exec(html))) { if (!/^(https?:)?\/\//i.test(m[1])) out.add(m[1]); }
        return out;
    }
    function domAssets() {
        const out = new Set();
        document.querySelectorAll('script[src],link[href]').forEach(e => { const v = e.getAttribute('src') || e.getAttribute('href'); if (v) out.add(v); });
        return out;
    }
    let lastVersionCheck = 0;
    async function checkVersion() {
        if (newVersion || location.protocol === 'file:' || Date.now() - lastVersionCheck < 60000) return;
        lastVersionCheck = Date.now();
        try {
            const res = await withTimeout(fetch(location.pathname + '?fuv=' + Date.now(), { cache: 'no-store' }), 10000);
            if (!res.ok) return;
            const html = await res.text();
            const dom = domAssets();
            const novos = [...localAssets(html)].filter(a => !dom.has(a));
            if (novos.length) {
                newVersion = true;
                LOG('versão nova publicada:', novos);
                showBanner('version', 'info', 'fa-rotate', 'Uma versão nova do sistema foi publicada. Recarregue a página para usar a versão nova.', [['Recarregar agora', reloadSafely]]);
                refreshIndicator();
            }
        } catch (e) { /* sem internet: tenta depois */ }
    }
    function reloadSafely() {
        if (Object.keys(fila).length || Object.keys(pending).length) {
            if (!window.confirm('Há alterações que ainda não chegaram ao servidor. Elas ficam guardadas e serão reenviadas depois de recarregar. Recarregar mesmo assim?')) return;
        }
        leaving = true;
        location.reload();
    }

    // ---------------------------------------------------------------------
    // Faixas de aviso (topo da área de trabalho)
    // ---------------------------------------------------------------------
    function bannerHost() {
        let h = $('fuBanners');
        if (h) return h;
        h = document.createElement('div');
        h.id = 'fuBanners';
        h.className = 'fu-banners';
        document.body.appendChild(h);
        return h;
    }
    function showBanner(id, tone, icon, text, actions) {
        if (!document.body) return;
        const host = bannerHost();
        let b = $('fuBn-' + id);
        if (!b) { b = document.createElement('div'); b.id = 'fuBn-' + id; host.appendChild(b); }
        b.className = 'fu-banner ' + tone;
        b.innerHTML = `<i class="fas ${icon}"></i><span class="fu-bn-tx">${esc(text)}</span><span class="fu-bn-act"></span><button class="fu-bn-x" title="Fechar"><i class="fas fa-xmark"></i></button>`;
        const act = b.querySelector('.fu-bn-act');
        (actions || []).forEach(([t, fn]) => { const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = t; btn.onclick = fn; act.appendChild(btn); });
        b.querySelector('.fu-bn-x').onclick = () => hideBanner(id);
    }
    function hideBanner(id) { const b = $('fuBn-' + id); if (b) b.remove(); }

    // ---------------------------------------------------------------------
    // Indicador na barra de status
    // ---------------------------------------------------------------------
    function summary() {
        const keys = Object.keys(st);
        const saving = keys.filter(k => st[k].state === 'saving' && Date.now() - (st[k].startedAt || 0) < 30000);
        const conflict = keys.filter(k => st[k].state === 'conflito');
        const queued = Object.keys(fila);
        const online = navigator.onLine !== false;
        if (isDemo()) return { tone: 'warn', icon: 'fa-flask', text: 'Demonstração', tip: 'Modo demonstração: as alterações ficam só neste navegador e nada é gravado no servidor.' };
        if (readOnly()) return { tone: 'warn', icon: 'fa-lock', text: 'Somente leitura', tip: 'Esta empresa está em modo somente leitura (assinatura pendente): as alterações não são gravadas.' + (queued.length ? ' Há ' + queued.length + ' lista(s) esperando envio.' : '') };
        if (conflict.length) return { tone: 'danger', icon: 'fa-code-compare', text: 'Conflito ao salvar', tip: conflict.map(label).join(', ') };
        if (queued.length) {
            const names = queued.slice(0, 4).map(label).join(', ') + (queued.length > 4 ? ' e mais ' + (queued.length - 4) : '');
            return { tone: 'danger', icon: 'fa-cloud-arrow-up', text: queued.length + ' não enviada' + (queued.length > 1 ? 's' : ''), tip: 'Não chegaram ao servidor: ' + names + '. O sistema tenta de novo sozinho.' };
        }
        if (!online) return { tone: 'warn', icon: 'fa-wifi', text: 'Sem internet', tip: 'As alterações ficam neste computador e são enviadas quando a conexão voltar.' };
        if (saving.length) return { tone: 'info', icon: 'fa-spinner fa-spin', text: 'Salvando...', tip: 'Enviando: ' + saving.slice(0, 4).map(label).join(', ') + (saving.length > 4 ? ' e mais ' + (saving.length - 4) : '') + '.' };
        if (lastOkAt) return { tone: 'ok', icon: 'fa-cloud', text: 'Salvo ' + fmtHM(lastOkAt), tip: 'Tudo enviado ao servidor.' };
        return { tone: 'muted', icon: 'fa-cloud', text: 'Sem alterações', tip: 'Nenhuma alteração enviada nesta sessão.' };
    }
    let indTimer = null;
    function refreshIndicator() {
        clearTimeout(indTimer);
        indTimer = setTimeout(paintIndicator, 60);
    }
    function paintIndicator() {
        const bar = document.querySelector('.erp-statusbar');
        if (!bar) return;
        let el = $('fuSaveInd');
        if (!el) {
            el = document.createElement('button');
            el.type = 'button';
            el.id = 'fuSaveInd';
            const conn = $('sbConn');
            if (conn && conn.nextSibling) bar.insertBefore(el, conn.nextSibling); else bar.appendChild(el);
            el.addEventListener('click', () => openView('salvamento'));
        }
        const s = summary();
        el.className = 'sb-item fu-ind ' + s.tone;
        el.title = s.tip + ' Clique para ver a saúde do sistema.';
        el.innerHTML = `<i class="fas ${s.icon}"></i> <span>${esc(s.text)}</span>` + (newVersion ? ' <span class="fu-ind-new">versão nova</span>' : '');
        const qa = $('fuStatusTxt'); if (qa) qa.textContent = s.text;
    }

    // ---------------------------------------------------------------------
    // Cópia de segurança completa (arquivo .json)
    // ---------------------------------------------------------------------
    function backupAll() {
        const t = T();
        const out = { geradoEm: new Date().toISOString(), por: userName(), origem: location.host, empresa: t ? { slug: t.slug, nome: t.nome, id: t.id } : null, chaves: {} };
        allKnownKeys().forEach(k => {
            const info = keyInfo(k);
            let v = info.global ? window[info.global] : undefined;
            if (v === undefined) { try { const raw = localStorage.getItem(k); if (raw) v = JSON.parse(raw); } catch (e) { v = undefined; } }
            if (v !== undefined && v !== null) out.chaves[k] = k === 'mapa_cego_users' && Array.isArray(v) ? v.map(u => { const { password, firstLogin, ...rest } = u || {}; return rest; }) : v;
        });
        const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        const d = new Date();
        a.download = `controladoria-${(t && t.slug) || 'aw'}-copia-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        toast('Cópia de segurança gerada (' + Object.keys(out.chaves).length + ' listas, ' + fmtBytes(blob.size) + ').', 'ok');
    }

    // ---------------------------------------------------------------------
    // Tela "Saúde do sistema"
    // ---------------------------------------------------------------------
    let active = false;
    const ui = { mode: 'salvamento', q: '', sel: null };
    function viewHtml() {
        return `
        <div class="sx-screen">
            <div class="sk-pane active">
                <div class="sx-layout fu-layout" id="fuLayout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Resumo</button>
                            <button class="sx-fbtn apply" id="fuRetry2">Reenviar</button>
                        </div>
                        <div class="sx-filter-head"><b>Situação deste computador</b></div>
                        <div class="sx-fbody fu-sum" id="fuSum"></div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder o resumo"><i class="fas fa-table-list"></i></button>
                            <span class="fu-seg">
                                <button class="sx-tbtxt" data-fumode="salvamento">Salvamento</button>
                                <button class="sx-tbtxt" data-fumode="atividade">Atividade</button>
                                <button class="sx-tbtxt" data-fumode="armazenamento">Armazenamento</button>
                            </span>
                            <button class="sx-tb" id="fuRetry" title="Reenviar o que não chegou ao servidor"><i class="fas fa-cloud-arrow-up"></i></button>
                            <button class="sx-tb" id="fuBackup" title="Baixar cópia de segurança completa (.json)"><i class="fas fa-download"></i></button>
                            <button class="sx-tb" id="fuExport" title="Exportar a grade (CSV)"><i class="fas fa-file-export"></i></button>
                            <button class="sx-tb" id="fuClean" title="Remover a chave selecionada do armazenamento do navegador"><i class="fas fa-broom"></i></button>
                            <button class="sx-tb" id="fuRefresh" title="Atualizar"><i class="fas fa-rotate"></i></button>
                            ${window.AWObserva ? '<button class="sx-tb" id="fuErros" title="Erros do navegador"><i class="fas fa-bug"></i></button>' : ''}
                            <span class="sx-count" id="fuCount">0</span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input id="fuBusca" placeholder="Pesquisar na grade"></div>
                        </div>
                        <div class="sx-gridwrap"><table class="sx-grid" id="fuGrid"><thead></thead><tbody></tbody></table></div>
                        <div class="sx-foot" id="fuFoot"></div>
                    </section>
                </div>
            </div>
        </div>`;
    }
    const chip = (tone, t) => `<span class="sk-chip ${tone}">${esc(t)}</span>`;
    function rowsFor(mode) {
        const q = (ui.q || '').toLowerCase();
        const match = (arr) => !q || arr.join(' ').toLowerCase().includes(q);
        if (mode === 'salvamento') {
            const keys = Array.from(new Set(allKnownKeys().concat(Object.keys(st), Object.keys(fila))));
            const rows = keys.map(k => {
                const s = st[k] || {};
                const f = fila[k];
                let tone = 'muted', t = 'Sem alterações';
                if (s.state === 'conflito') { tone = 'danger'; t = 'Conflito'; }
                else if (f) { tone = 'danger'; t = 'Não enviada'; }
                else if (s.state === 'saving') { tone = 'info'; t = 'Salvando'; }
                else if (s.state === 'ok') { tone = 'ok'; t = 'Salva'; }
                const info = keyInfo(k);
                const v = info.global ? window[info.global] : null;
                let size = 0;
                try { const raw = localStorage.getItem(k); size = raw ? raw.length * 2 : 0; } catch (e) { size = 0; }
                return { id: k, cells: [chip(tone, t), esc(label(k)), `<span class="mono">${esc(k)}</span>`, Array.isArray(v) ? v.length : '---', fmtBytes(size), f ? fmtDT(f.at) : (s.at ? fmtDT(s.at) : '---'), f ? (f.tries || 0) : (s.tries || 0), esc(knownAt[k] ? fmtDT(knownAt[k]) : '---'), (s.conflicts || 0) || '', esc((f && f.err) || s.err || '')],
                    sortKey: (f || s.state === 'conflito' ? '0' : s.state === 'saving' ? '1' : s.state === 'ok' ? '2' : '3') + label(k), text: [label(k), k, t, (f && f.err) || ''] };
            }).filter(r => match(r.text)).sort((a, b) => a.sortKey.localeCompare(b.sortKey));
            return { head: ['Situação', 'Lista', 'Chave', 'Registros', 'Cópia local', 'Última tentativa', 'Tentativas', 'Versão no servidor', 'Mesclas', 'Erro'], num: [3, 4, 6, 8], rows };
        }
        if (mode === 'atividade') {
            const rows = audit.map((a, i) => ({ id: 'a' + i, cells: [fmtDT(a.at), esc(a.user), esc(label(a.key)), a.add ? '+' + a.add : '', a.chg ? String(a.chg) : '', a.del ? '-' + a.del : '', a.total == null ? '---' : a.total, a.merge ? chip('warn', 'Mescla') : (a.known ? '' : chip('muted', 'Sem base')), esc((a.sample || []).join('   '))], text: [a.user, label(a.key), (a.sample || []).join(' ')] }))
                .filter(r => match(r.text));
            return { head: ['Quando', 'Usuário', 'Lista', 'Incluídos', 'Alterados', 'Excluídos', 'Total', 'Obs.', 'Exemplos'], num: [3, 4, 5, 6], rows };
        }
        const u = storageUsage();
        const rows = u.rows.map(r => {
            const use = keyInUse(r.key);
            return { id: r.key, cells: [`<span class="mono">${esc(r.key)}</span>`, use ? esc(use) : chip('muted', 'Outra chave'), fmtBytes(r.size), (r.size / u.quota * 100).toFixed(1).replace('.', ',') + '%'], text: [r.key, use] };
        }).filter(r => match(r.text));
        return { head: ['Chave', 'Uso', 'Tamanho', '% da cota'], num: [2, 3], rows, usage: u };
    }
    function renderView() {
        const g = $('fuGrid');
        if (!g) return;
        document.querySelectorAll('[data-fumode]').forEach(b => b.classList.toggle('on', b.dataset.fumode === ui.mode));
        const data = rowsFor(ui.mode);
        g.querySelector('thead').innerHTML = '<tr>' + data.head.map((h, i) => `<th class="${data.num.includes(i) ? 'num' : ''}">${esc(h)}</th>`).join('') + '</tr>';
        g.querySelector('tbody').innerHTML = data.rows.length
            ? data.rows.map(r => `<tr data-id="${esc(r.id)}" class="${r.id === ui.sel ? 'sel' : ''}">` + r.cells.map((c, i) => `<td class="${data.num.includes(i) ? 'num' : ''}">${c}</td>`).join('') + '</tr>').join('')
            : `<tr class="empty"><td colspan="${data.head.length}">${ui.mode === 'atividade' ? 'Nenhuma alteração registrada neste computador ainda.' : 'Nada para mostrar.'}</td></tr>`;
        $('fuCount').textContent = data.rows.length;
        const clean = $('fuClean'); if (clean) clean.style.display = ui.mode === 'armazenamento' ? '' : 'none';
        const foot = $('fuFoot');
        if (ui.mode === 'armazenamento') {
            const u = data.usage, pct = u.total / u.quota * 100;
            foot.innerHTML = `<span>Usado: <b>${fmtBytes(u.total)}</b> de ~${fmtBytes(u.quota)} (${pct.toFixed(1).replace('.', ',')}%)</span><span class="fu-meter ${pct > 85 ? 'danger' : pct > 65 ? 'warn' : ''}"><i style="width:${Math.min(100, pct).toFixed(1)}%"></i></span>` + (quotaErrAt ? `<span class="fu-bad">Cota estourou em ${fmtDT(quotaErrAt)}</span>` : '');
        } else if (ui.mode === 'atividade') {
            foot.innerHTML = `<span>${audit.length} registro(s) guardados neste navegador (máximo 400).</span><span>Incluídos/alterados/excluídos são contados pelo identificador de cada registro.</span>`;
        } else {
            foot.innerHTML = `<span>Fila de reenvio: <b>${Object.keys(fila).length}</b></span><span>Último envio bem-sucedido: <b>${lastOkAt ? fmtDT(lastOkAt) : '---'}</b></span><span>Tempo real: <b>${realtimeOk == null ? '---' : realtimeOk ? 'conectado' : 'desconectado'}</b></span>`;
        }
        renderSummary();
    }
    function renderSummary() {
        const box = $('fuSum');
        if (!box) return;
        const s = summary();
        const u = storageUsage();
        const pct = u.total / u.quota * 100;
        const big = allKnownKeys().map(k => { let n = 0; try { const raw = localStorage.getItem(k); n = raw ? raw.length * 2 : 0; } catch (e) { n = 0; } return [k, n]; }).filter(x => x[1] > 1024 * 1024);
        box.innerHTML = `
            <div class="fu-card ${s.tone}"><i class="fas ${s.icon}"></i><div><b id="fuStatusTxt">${esc(s.text)}</b><small>${esc(s.tip)}</small></div></div>
            <dl class="fu-dl">
                <dt>Internet</dt><dd>${navigator.onLine === false ? chip('danger', 'Sem conexão') : chip('ok', 'Conectado')}</dd>
                <dt>Carga do servidor</dt><dd>${serverLoadedAt ? fmtDT(serverLoadedAt) : chip('warn', 'Usando cópia local')}</dd>
                <dt>Tempo real</dt><dd>${realtimeOk == null ? '---' : realtimeOk ? chip('ok', 'Conectado') : chip('warn', 'Desconectado')}</dd>
                <dt>Não enviadas</dt><dd>${Object.keys(fila).length ? chip('danger', String(Object.keys(fila).length)) : '0'}</dd>
                <dt>Armazenamento</dt><dd>${pct.toFixed(0)}% <span class="fu-meter sm ${pct > 85 ? 'danger' : pct > 65 ? 'warn' : ''}"><i style="width:${Math.min(100, pct).toFixed(1)}%"></i></span></dd>
                <dt>Versão</dt><dd>${newVersion ? chip('warn', 'Nova versão disponível') : 'Atual'}</dd>
            </dl>
            ${big.length ? `<div class="fu-note warn"><i class="fas fa-triangle-exclamation"></i> Listas grandes (acima de 1 MB): ${big.map(b => esc(label(b[0])) + ' ' + fmtBytes(b[1])).join(', ')}. Cada alteração envia a lista inteira; vale arquivar registros antigos.</div>` : ''}
            ${newVersion ? '<button class="btn btn-save fu-full" id="fuReload"><i class="fas fa-rotate"></i> Recarregar na versão nova</button>' : ''}
            <div class="fu-note">As alterações são conferidas antes de gravar: se outra pessoa salvou a mesma lista ao mesmo tempo, as duas versões são juntadas registro a registro.</div>`;
        const r = $('fuReload'); if (r) r.onclick = reloadSafely;
    }
    function exportCsv() {
        const data = rowsFor(ui.mode);
        const strip = (h) => String(h).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
        const lines = [data.head.join(';')].concat(data.rows.map(r => r.cells.map(c => '"' + strip(c).replace(/"/g, '""') + '"').join(';')));
        const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = 'saude-sistema-' + ui.mode + '.csv';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    function cleanSelected() {
        if (ui.mode !== 'armazenamento') return;
        const k = ui.sel;
        if (!k) { toast('Selecione uma chave na grade.', 'warn'); return; }
        const use = keyInUse(k);
        if (/^sb-/.test(k)) { toast('Esta chave é a sessão de login e não pode ser removida aqui.', 'danger'); return; }
        if (fila[k]) { toast('Esta lista tem alterações não enviadas. Reenvie antes de limpar.', 'danger'); return; }
        if (allKnownKeys().includes(k)) { toast('Esta é a cópia local de uma lista em uso; ela é recriada a cada salvamento.', 'warn'); return; }
        const msg = use ? `Remover "${k}" (${use}) do armazenamento deste navegador? Preferências guardadas nela voltam ao padrão.` : `Remover "${k}" do armazenamento deste navegador? Esta chave não é usada por esta versão do sistema.`;
        if (!window.confirm(msg)) return;
        try { localStorage.removeItem(k); } catch (e) { /* ignora */ }
        if (k === AUD_KEY) audit = [];
        ui.sel = null;
        renderView();
        toast('Chave removida do navegador.', 'ok');
    }
    function bindView(sec) {
        sec.addEventListener('click', (e) => {
            const m = e.target.closest('[data-fumode]');
            if (m) { ui.mode = m.dataset.fumode; ui.sel = null; renderView(); return; }
            const tr = e.target.closest('#fuGrid tbody tr[data-id]');
            if (tr) { ui.sel = tr.dataset.id; sec.querySelectorAll('#fuGrid tbody tr.sel').forEach(x => x.classList.remove('sel')); tr.classList.add('sel'); return; }
            const id = e.target.closest('button') && e.target.closest('button').id;
            if (id === 'fuRetry' || id === 'fuRetry2') retryAll(true);
            else if (id === 'fuBackup') backupAll();
            else if (id === 'fuExport') exportCsv();
            else if (id === 'fuClean') cleanSelected();
            else if (id === 'fuRefresh') { checkVersion(); renderView(); }
            else if (id === 'fuErros' && window.AWObserva) window.AWObserva.abrir();
        });
        const inp = sec.querySelector('#fuBusca');
        if (inp) inp.addEventListener('input', () => { ui.q = inp.value; renderView(); });
    }
    function openView(mode) {
        if (mode) ui.mode = mode;
        if (typeof window.navTo === 'function') window.navTo('saude-sistema');
    }

    const VIEW = {
        title: 'Saúde do sistema', group: 'Sistema', icon: 'fa-heart-pulse',
        desc: 'Salvamento, fila de reenvio, atividade e armazenamento',
        base: ['patio', 'mapas', 'materia-prima', 'carregamento', 'configuracoes', 'admin', 'dashboard', 'pedidos', 'portal-xml'],
        html: viewHtml,
        bind: bindView,
        render: () => { active = true; renderView(); }
    };
    if (AW.extras && AW.extras.views && !AW.extras.views['saude-sistema']) AW.extras.views['saude-sistema'] = VIEW;

    // marca a tela como inativa quando outra é aberta
    function watchActive() {
        const sec = $('view-saude-sistema');
        if (!sec || sec.__fuObs) return;
        sec.__fuObs = true;
        new MutationObserver(() => { active = sec.classList.contains('active'); }).observe(sec, { attributes: true, attributeFilter: ['class'] });
    }

    // ---------------------------------------------------------------------
    // Inicialização
    // ---------------------------------------------------------------------
    loadFila();

    function hookAll() {
        try { hookClient(); } catch (e) { console.warn('[Futuro] cliente', e); }
        try { hookSave(); } catch (e) { console.warn('[Futuro] salvamento', e); }
        watchActive();
    }
    hookAll(); // o cliente do Supabase já existe (config.js); o saveToServer vem depois (módulo)

    function init() {
        hookAll();
        paintIndicator();
        if (Object.keys(fila).length) scheduleRetry();
        window.addEventListener('online', () => { refreshIndicator(); setTimeout(() => retryAll(false), 1500); });
        window.addEventListener('offline', refreshIndicator);
        window.addEventListener('beforeunload', (e) => {
            if (leaving || isDemo()) return; // já confirmou / demonstração
            if (Object.keys(pending).length || Object.keys(st).some(k => st[k].state === 'saving' && Date.now() - (st[k].startedAt || 0) < 15000) || Object.keys(fila).some(k => !recovered[k])) {
                e.preventDefault();
                e.returnValue = 'Há alterações que ainda não chegaram ao servidor.';
                return e.returnValue;
            }
        });
        document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });
        setInterval(() => { if (!document.hidden) checkVersion(); }, 5 * 60000);
        setTimeout(checkVersion, 20000);
        // empresa mudou de situação (ex.: voltou a ficar em dia): atualiza o indicador
        document.addEventListener('aw:tenant', () => refreshIndicator());
        // carga sem servidor (offline): a fila continua, sem perguntar
        setInterval(() => { refreshIndicator(); if (active) renderSummary(); }, 30000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
    window.addEventListener('load', () => { hookAll(); setTimeout(hookAll, 1600); });

    // AW.dados gravou UM registro no servidor (migração 009): se ninguém mais
    // gravou a lista no meio (o updated_at anterior é o que este computador
    // conhecia), a versão nova passa a ser a conhecida e a próxima gravação da
    // lista inteira não dá conflito falso. Se alguém gravou no meio, nada muda
    // aqui: a próxima gravação detecta o conflito e junta como sempre.
    const mesmaHora = (a, b) => !!a && !!b && (a === b || (!isNaN(Date.parse(a)) && Date.parse(a) === Date.parse(b)));
    function registrarVersao(key, infoV) {
        if (isDemo() || !key || !infoV || !infoV.updated_at) return false;
        const antes = knownAt[key];
        if (antes && !mesmaHora(antes, infoV.anterior)) return false;
        knownAt[key] = infoV.updated_at;
        if (typeof infoV.json === 'string' && infoV.json.length < BIG) { serverBase[key] = infoV.json; prevLocal[key] = infoV.json; }
        const s = st[key] = st[key] || {};
        s.state = 'ok'; s.at = Date.now(); s.err = ''; s.tries = 0;
        lastOkAt = s.at;
        refreshIndicator();
        return true;
    }

    AW.futuro = {
        registrarVersao,
        status:() => ({ resumo: summary(), fila: JSON.parse(JSON.stringify(fila, (k, v) => (k === 'data' || k === 'base') ? (v ? '[' + v.length + ' caracteres]' : v) : v)), st, knownAt, realtimeOk, serverLoadedAt, newVersion }),
        retry: () => retryAll(true),
        backup: backupAll,
        open: openView,
        checkVersion: () => { lastVersionCheck = 0; return checkVersion(); },
        merge3,
        label, versionedSave: () => rpcSave,
        diff,
        rehook: hookAll
    };
})();
