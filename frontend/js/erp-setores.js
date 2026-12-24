// =========================================================================
// CONTROLADORIA AW — NÚCLEO DOS MÓDULOS POR SETOR (v1.0)
//
// Base comum dos módulos Chamados/OS, Portaria de pessoas, Qualidade (RNC),
// Requisições e Compras, Expedição e Importação. Carregar ANTES deles.
//
//   AW.setores.tela(def)      -> tela padrão sx-* (filtro, barra, grade, rodapé)
//                                registrada em AW.extras.views
//   AW.setores.colecao(...)   -> coleção nova no AW.store (app_data)
//   AW.setores.numero(nome)   -> Promise do próximo número (banco pela 011 ou maior + 1)
//   AW.setores.valida         -> CPF, CNPJ (inclusive alfanumérico), placa
//                                antiga e Mercosul, chave de NF-e, e-mail
//   AW.setores.tpl(txt, dados)-> mini motor de modelos ({{a.b}} sempre escapado,
//                                {{{x}}}, {{#each}}, {{#if}}/{{else}}), sem eval
//   AW.setores.regras         -> avaliador de regras em JSON (=, !=, >, <, contem, em)
//   AW.setores.qr(txt)        -> QR Code em SVG feito aqui (sem serviço externo)
//   AW.setores.imprimir(...)  -> impressão A4, bobina 80 mm ou etiqueta, com a
//                                marca da empresa (AW.marca / AWTenant.marca)
//   AW.setores.csv/xlsx(...)  -> exportação (o .xlsx é montado aqui, sem biblioteca)
//
// Inspirado nos tutoriais "construa do zero" (build-your-own-x): template
// engine, interpretador pequeno, regex e QR Code.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';

    const AW = window.AW = window.AW || {};
    if (AW.setores) return;

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const nowBR = () => (typeof window.getBrazilTime === 'function' ? window.getBrazilTime() : new Date(Date.now() - 3 * 3600e3).toISOString());
    const today = () => nowBR().slice(0, 10);
    const fmtDate = (s) => { if (!s) return '---'; const d = String(s).slice(0, 10).split('-'); return d.length === 3 ? esc(`${d[2]}/${d[1]}/${d[0]}`) : esc(s); };
    const hm = (s) => (s ? esc(String(s).slice(11, 16)) : '--:--');
    const fmtDT = (s) => (s ? fmtDate(s) + ' ' + hm(s) : '---');
    const mins = (a, b) => { const x = Date.parse(a), y = Date.parse(b); return isNaN(x) || isNaN(y) ? null : Math.round((y - x) / 60000); };
    const fmtMin = (m) => { if (m == null || isNaN(m)) return '---'; const neg = m < 0; m = Math.abs(Math.round(m)); let t; if (m >= 1440) t = Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h'; else { const h = Math.floor(m / 60); t = h ? `${h}h ${String(m % 60).padStart(2, '0')}min` : `${m} min`; } return (neg ? '-' : '') + t; };
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
    const addDays = (d, n) => { const x = new Date(String(d).slice(0, 10) + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    const addMin = (iso, m) => new Date(Date.parse(iso) + m * 60000).toISOString();
    const num = (v) => { if (typeof v === 'number') return isFinite(v) ? v : 0; let t = String(v == null ? '' : v).trim(); if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); const n = parseFloat(t); return isNaN(n) ? 0 : n; };
    const fmtN = (n, d) => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: d || 0, maximumFractionDigits: d == null ? 2 : d });
    const fmtMoeda = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const me = () => window.loggedUser || {};
    const user = () => (me().username || me().fullname || 'sistema');
    const userNome = () => (me().fullname || me().username || 'sistema');
    const toast = (m, t) => { try { if (AW.toast) return AW.toast(m, t); } catch (e) { /* segue */ } console.log('[Setores]', m); };
    const isAdmin = () => { const u = me(); return !!window.isAdmin || u.role === 'admin' || String(u.username || '').toLowerCase() === 'admin'; };
    const isGestor = () => isAdmin() || !!window.isRecebimento || !!window.isEncarregado;
    const subTipo = () => String(me().subType || me().subtipo || '').toUpperCase();
    const setorUser = () => String(me().label || me().sector || '').toUpperCase();
    const newId = (p) => p + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
    const arr = (name) => (Array.isArray(window[name]) ? window[name] : []);
    const isDemo = () => !!(window.AWDemo && window.AWDemo.active);

    // ---------------------------------------------------------------------
    // Empresa (multiempresa) e permissões
    // ---------------------------------------------------------------------
    function modulo(id) {
        const t = window.AWTenant;
        if (!t || typeof t.temModulo !== 'function') return true;
        try { return t.temModulo(id) !== false; } catch (e) { return true; }
    }
    function podeGravar() {
        const t = window.AWTenant;
        if (!t || typeof t.podeGravar !== 'function') return true;
        try { return t.podeGravar() !== false; } catch (e) { return true; }
    }
    // Catálogo de permissões (agente SEGURANÇA). Sem ele, cai na regra local.
    function pode(mod, acao, fallback) {
        try {
            if (AW.perm && typeof AW.perm.pode === 'function') {
                const r = AW.perm.pode(mod, acao);
                if (r === true || r === false) return r;
            }
        } catch (e) { /* segue com a regra local */ }
        return typeof fallback === 'function' ? !!fallback() : fallback !== false;
    }
    function registrarPermissoes(mod, titulo, acoes) {
        try { if (AW.perm && typeof AW.perm.registrar === 'function') AW.perm.registrar(mod, { titulo, acoes }); } catch (e) { /* catálogo ainda não existe */ }
    }
    function bloqueioGravacao() {
        if (podeGravar()) return false;
        toast('A conta da empresa está somente para leitura. Fale com o administrador.', 'warn');
        return true;
    }

    // ---------------------------------------------------------------------
    // Coleções (app_data) pelo AW.store
    // ---------------------------------------------------------------------
    const owned = {};
    function colecao(name, key, global) {
        owned[name] = { key, global };
        if (!AW.store || !AW.store.collections) return false;
        const C = AW.store.collections;
        if (!C[name]) C[name] = { key, global, route: key.replace(/^aw_/, '').replace(/_/g, '-') };
        if (!Array.isArray(window[global])) { try { window[global] = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { window[global] = []; } }
        if (!Array.isArray(window[global])) window[global] = [];
        return true;
    }
    const hasStore = () => !!(AW.store && AW.store.collections);
    const all = (name) => {
        if (hasStore() && AW.store.collections[name]) return AW.store.all(name);
        const c = owned[name];
        return c ? arr(c.global) : [];
    };
    const get = (name, id) => all(name).find(x => x.id === id) || null;
    function upsert(name, item) {
        if (bloqueioGravacao()) return null;
        if (hasStore() && AW.store.collections[name]) return AW.store.upsert(name, item);
        const c = owned[name];
        if (!c) return item;
        const list = arr(c.global);
        const i = list.findIndex(x => x.id === item.id);
        if (i > -1) list[i] = Object.assign(list[i], item); else list.push(item);
        window[c.global] = list;
        try { localStorage.setItem(c.key, JSON.stringify(list)); } catch (e) { /* sem espaço */ }
        return item;
    }
    function remove(name, id) {
        if (bloqueioGravacao()) return;
        if (hasStore() && AW.store.collections[name]) return AW.store.remove(name, id);
    }
    function proximoNumero(name) { return all(name).reduce((m, x) => Math.max(m, Number(x.numero) || 0), 0) + 1; }
    // Número dado pelo banco (migração 011: dois computadores nunca recebem o
    // mesmo). Sem a 011, na demonstração ou sem conexão: maior número + 1.
    async function numero(name) {
        const local = proximoNumero(name);
        try {
            if (AW.acao && typeof AW.acao.numero === 'function') {
                const n = Math.floor(Number(await AW.acao.numero(name)));
                if (n > 0) return Math.max(n, local);
            }
        } catch (e) { /* segue com o número local */ }
        return local;
    }
    function historico(item, texto) {
        item.historico = Array.isArray(item.historico) ? item.historico.slice() : [];
        item.historico.push({ em: nowBR(), por: user(), texto: String(texto || '').slice(0, 600) });
        return item;
    }
    function histHtml(item) {
        const h = (item && item.historico) || [];
        if (!h.length) return '<div class="st-empty">Sem histórico ainda.</div>';
        return `<ol class="st-hist">${h.slice().reverse().map(x => `<li><span>${fmtDT(x.em)} · <b>${esc(String(x.por || '').toUpperCase())}</b></span>${esc(x.texto)}</li>`).join('')}</ol>`;
    }

    // Configuração dos setores (SLA, alçadas...) numa coleção de um item só
    colecao('setoresCfg', 'aw_setores_cfg', 'setoresCfgData');
    function cfg(parte, padrao) {
        const c = all('setoresCfg').find(x => x.id === 'cfg') || {};
        const v = c[parte];
        if (v == null) return JSON.parse(JSON.stringify(padrao));
        if (Array.isArray(padrao)) return Array.isArray(v) ? v : JSON.parse(JSON.stringify(padrao));
        if (padrao && typeof padrao === 'object') return Object.assign(JSON.parse(JSON.stringify(padrao)), v);
        return v;
    }
    function setCfg(parte, valor) {
        const c = Object.assign({ id: 'cfg' }, all('setoresCfg').find(x => x.id === 'cfg') || {});
        c[parte] = valor;
        return upsert('setoresCfg', c);
    }

    // ---------------------------------------------------------------------
    // Validações (expressões fixas + dígitos verificadores)
    // ---------------------------------------------------------------------
    const onlyDigits = (s) => String(s == null ? '' : s).replace(/\D+/g, '');
    const valida = {
        cpf(v) {
            const d = onlyDigits(v);
            if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
            const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
            return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
        },
        // CNPJ numérico e alfanumérico (IN RFB 2.229/2024: letras nas 12 primeiras posições, valor = código ASCII - 48)
        cnpj(v) {
            const s = String(v == null ? '' : v).toUpperCase().replace(/[.\-/\s]/g, '');
            if (!/^[0-9A-Z]{12}\d{2}$/.test(s) || /^(\d)\1{13}$/.test(s)) return false;
            const val = (c) => c.charCodeAt(0) - 48;
            const dv = (len) => {
                const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
                let t = 0; for (let i = 0; i < len; i++) t += val(s[i]) * w[i];
                const r = t % 11; return r < 2 ? 0 : 11 - r;
            };
            return dv(12) === Number(s[12]) && dv(13) === Number(s[13]);
        },
        documento(v) { const d = String(v || '').replace(/[.\-/\s]/g, ''); return d.length === 11 ? valida.cpf(d) : valida.cnpj(d); },
        placa(v) { return /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '')); },
        placaMercosul(v) { return /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/.test(String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '')); },
        chaveNfe(v) {
            const d = onlyDigits(v);
            if (d.length !== 44) return false;
            let w = 2, s = 0;
            for (let i = 42; i >= 0; i--) { s += Number(d[i]) * w; w = w === 9 ? 2 : w + 1; }
            const r = s % 11;
            return (r < 2 ? 0 : 11 - r) === Number(d[43]);
        },
        email(v) { return /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(String(v || '').trim()); },
        data(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !isNaN(Date.parse(v)); },
        fmtCpf(v) { const d = onlyDigits(v); return d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : String(v || ''); },
        fmtCnpj(v) { const s = String(v || '').toUpperCase().replace(/[.\-/\s]/g, ''); return s.length === 14 ? s.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5') : String(v || ''); },
        fmtDoc(v) { const s = String(v || '').replace(/[.\-/\s]/g, ''); return s.length === 11 && /^\d+$/.test(s) ? valida.fmtCpf(s) : s.length === 14 ? valida.fmtCnpj(s) : String(v || ''); },
        fmtPlaca(v) { const s = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return s.length === 7 ? s.slice(0, 3) + '-' + s.slice(3) : s; }
    };

    // ---------------------------------------------------------------------
    // Mini motor de modelos (template engine) — sem eval/new Function
    // ---------------------------------------------------------------------
    const TPL_RE = /\{\{\{\s*([\w.@]+)\s*\}\}\}|\{\{\s*(#each|#if|\/each|\/if|else)?\s*([\w.@]*)\s*\}\}/g;
    const tplCache = new Map();
    function tplParse(src) {
        if (tplCache.has(src)) return tplCache.get(src);
        const root = { kids: [] }; const stack = [root]; let last = 0; let m;
        TPL_RE.lastIndex = 0;
        while ((m = TPL_RE.exec(src))) {
            const top = stack[stack.length - 1];
            const cur = top.inElse ? top.els : top.kids;
            if (m.index > last) cur.push({ t: 'txt', v: src.slice(last, m.index) });
            last = TPL_RE.lastIndex;
            if (m[1]) cur.push({ t: 'raw', p: m[1] });
            else if (m[2] === '#each' || m[2] === '#if') { const n = { t: m[2].slice(1), p: m[3], kids: [], els: [] }; cur.push(n); stack.push(n); }
            else if (m[2] === 'else') { if (stack.length > 1) top.inElse = true; }
            else if (m[2] === '/each' || m[2] === '/if') { if (stack.length > 1) stack.pop(); }
            else if (m[3]) cur.push({ t: 'var', p: m[3] });
        }
        if (last < src.length) { const top = stack[stack.length - 1]; (top.inElse ? top.els : top.kids).push({ t: 'txt', v: src.slice(last) }); }
        if (tplCache.size > 200) tplCache.clear();
        tplCache.set(src, root);
        return root;
    }
    function tplLookup(scopes, path) {
        if (path === 'this') return scopes[0];
        const parts = path.replace(/^this\./, '').split('.');
        for (const s of scopes) {
            if (s == null || typeof s !== 'object' || !(parts[0] in s)) continue;
            let v = s;
            for (const p of parts) { if (v == null) return ''; v = Object.prototype.hasOwnProperty.call(v, p) ? v[p] : undefined; }
            return v;
        }
        return '';
    }
    function tplRun(nodes, scopes) {
        let out = '';
        for (const n of nodes) {
            if (n.t === 'txt') out += n.v;
            else if (n.t === 'var') { const v = tplLookup(scopes, n.p); out += esc(v == null ? '' : v); }
            else if (n.t === 'raw') { const v = tplLookup(scopes, n.p); out += v == null ? '' : String(v); }
            else if (n.t === 'if') { const v = tplLookup(scopes, n.p); const ok = Array.isArray(v) ? v.length > 0 : !!v; out += tplRun(ok ? n.kids : n.els, scopes); }
            else if (n.t === 'each') {
                const v = tplLookup(scopes, n.p);
                if (Array.isArray(v) && v.length) v.forEach((it, i) => { out += tplRun(n.kids, [Object.assign({ '@n': i + 1 }, typeof it === 'object' ? it : { valor: it }), ...scopes]); });
                else out += tplRun(n.els, scopes);
            }
        }
        return out;
    }
    const tpl = (src, dados) => tplRun(tplParse(String(src || '')).kids, [dados || {}]);

    // ---------------------------------------------------------------------
    // Regras em JSON (mini-interpretador): {"e":[...]}, {"ou":[...]}, {"nao":{}},
    // {"campo":"x","op":">","valor":2}. Operadores fixos, nada de eval.
    // ---------------------------------------------------------------------
    const OPS = {
        '=': (a, b) => String(a) === String(b), '!=': (a, b) => String(a) !== String(b),
        '>': (a, b) => num(a) > num(b), '>=': (a, b) => num(a) >= num(b), '<': (a, b) => num(a) < num(b), '<=': (a, b) => num(a) <= num(b),
        contem: (a, b) => norm(a).includes(norm(b)), em: (a, b) => (Array.isArray(b) ? b : String(b).split(',')).map(x => String(x).trim()).includes(String(a)),
        vazio: (a) => a == null || String(a).trim() === '', preenchido: (a) => !(a == null || String(a).trim() === '')
    };
    function regraAvaliar(r, ctx) {
        if (!r || typeof r !== 'object') return true;
        if (Array.isArray(r.e)) return r.e.every(x => regraAvaliar(x, ctx));
        if (Array.isArray(r.ou)) return r.ou.some(x => regraAvaliar(x, ctx));
        if (r.nao) return !regraAvaliar(r.nao, ctx);
        const f = OPS[r.op || '='];
        if (!f) return false;
        const v = String(r.campo || '').split('.').reduce((o, k) => (o == null ? undefined : o[k]), ctx);
        return f(v, r.valor);
    }
    const regras = { avaliar: regraAvaliar, operadores: Object.keys(OPS) };

    // ---------------------------------------------------------------------
    // QR Code (modo byte, correção M, versões 1 a 40) — gerado aqui
    // ---------------------------------------------------------------------
    const QR = (function () {
        const ECC = [
            [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
            [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
            [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
            [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
        ];
        const BLK = [
            [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
            [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
            [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
            [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
        ];
        const FMT = [1, 0, 3, 2]; // L, M, Q, H
        const rawModules = (v) => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; };
        const dataCw = (v, e) => Math.floor(rawModules(v) / 8) - ECC[e][v] * BLK[e][v];
        const gmul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 0xFF; };
        function rsDivisor(deg) {
            const r = new Array(deg).fill(0); r[deg - 1] = 1; let root = 1;
            for (let i = 0; i < deg; i++) { for (let j = 0; j < deg; j++) { r[j] = gmul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; } root = gmul(root, 2); }
            return r;
        }
        function rsRemainder(data, div) {
            const r = div.map(() => 0);
            for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= gmul(c, f); }); }
            return r;
        }
        function alignPos(v, size) {
            if (v === 1) return [];
            const n = Math.floor(v / 7) + 2;
            const step = Math.floor((v * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
            const out = [6];
            for (let p = size - 7; out.length < n; p -= step) out.splice(1, 0, p);
            return out;
        }
        function encode(text, eclName) {
            const e = { L: 0, M: 1, Q: 2, H: 3 }[eclName || 'M'];
            const bytes = Array.from(new TextEncoder().encode(String(text)));
            let ver = 1;
            for (; ver <= 40; ver++) { const cc = ver <= 9 ? 8 : 16; if (4 + cc + bytes.length * 8 <= dataCw(ver, e) * 8) break; }
            if (ver > 40) throw new Error('Texto grande demais para o QR Code');
            const bits = [];
            const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
            put(4, 4); put(bytes.length, ver <= 9 ? 8 : 16); bytes.forEach(b => put(b, 8));
            const cap = dataCw(ver, e) * 8;
            put(0, Math.min(4, cap - bits.length));
            put(0, (8 - bits.length % 8) % 8);
            for (let p = 0xEC; bits.length < cap; p ^= 0xEC ^ 0x11) put(p, 8);
            const data = [];
            for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; data.push(b); }
            // blocos + correção de erro + intercalação
            const nb = BLK[e][ver], el = ECC[e][ver], raw = Math.floor(rawModules(ver) / 8);
            const nShort = nb - raw % nb, shortLen = Math.floor(raw / nb), div = rsDivisor(el);
            const blocks = []; let k = 0;
            for (let i = 0; i < nb; i++) {
                const d = data.slice(k, k + shortLen - el + (i < nShort ? 0 : 1)); k += d.length;
                const ecc = rsRemainder(d, div);
                if (i < nShort) d.push(0);
                blocks.push(d.concat(ecc));
            }
            const all2 = [];
            for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - el || j >= nShort) all2.push(b[i]); });
            // matriz
            const size = ver * 4 + 17;
            const mod = Array.from({ length: size }, () => new Array(size).fill(false));
            const fn = Array.from({ length: size }, () => new Array(size).fill(false));
            const set = (x, y, d) => { mod[y][x] = d; fn[y][x] = true; };
            for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
            const finder = (x, y) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)), xx = x + dx, yy = y + dy; if (xx >= 0 && xx < size && yy >= 0 && yy < size) set(xx, yy, d !== 2 && d !== 4); } };
            finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
            const ap = alignPos(ver, size);
            ap.forEach((a, i) => ap.forEach((b, j) => {
                if ((i === 0 && j === 0) || (i === 0 && j === ap.length - 1) || (i === ap.length - 1 && j === 0)) return;
                for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(a + dx, b + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
            }));
            const drawFormat = (mask) => {
                const d = FMT[e] << 3 | mask; let r = d;
                for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
                const b = ((d << 10) | r) ^ 0x5412;
                const g = (i) => ((b >>> i) & 1) !== 0;
                for (let i = 0; i <= 5; i++) set(8, i, g(i));
                set(8, 7, g(6)); set(8, 8, g(7)); set(7, 8, g(8));
                for (let i = 9; i < 15; i++) set(14 - i, 8, g(i));
                for (let i = 0; i < 8; i++) set(size - 1 - i, 8, g(i));
                for (let i = 8; i < 15; i++) set(8, size - 15 + i, g(i));
                set(8, size - 8, true);
            };
            drawFormat(0);
            if (ver >= 7) {
                let r = ver; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
                const b = ver << 12 | r;
                for (let i = 0; i < 18; i++) { const bit = ((b >>> i) & 1) !== 0, a = size - 11 + i % 3, c = Math.floor(i / 3); set(a, c, bit); set(c, a, bit); }
            }
            let bi = 0;
            for (let right = size - 1; right >= 1; right -= 2) {
                if (right === 6) right = 5;
                for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
                    const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - v : v;
                    if (!fn[y][x] && bi < all2.length * 8) { mod[y][x] = ((all2[bi >>> 3] >>> (7 - (bi & 7))) & 1) !== 0; bi++; }
                }
            }
            const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
                (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
                (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0];
            const applyMask = (m) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) mod[y][x] = !mod[y][x]; };
            const penalty = () => {
                let p = 0, dark = 0;
                for (let y = 0; y < size; y++) {
                    let rx = 1, ry = 1;
                    for (let x = 0; x < size; x++) {
                        if (mod[y][x]) dark++;
                        if (x > 0) { if (mod[y][x] === mod[y][x - 1]) { rx++; if (rx === 5) p += 3; else if (rx > 5) p++; } else rx = 1; }
                        if (x > 0) { if (mod[x][y] === mod[x - 1][y]) { ry++; if (ry === 5) p += 3; else if (ry > 5) p++; } else ry = 1; }
                        if (x < size - 1 && y < size - 1) { const c = mod[y][x]; if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) p += 3; }
                    }
                }
                const tot = size * size;
                p += Math.ceil(Math.abs(dark * 20 - tot * 10) / tot - 1) * 10;
                return p;
            };
            let best = 0, bestP = Infinity;
            for (let m = 0; m < 8; m++) { applyMask(m); drawFormat(m); const p = penalty(); if (p < bestP) { bestP = p; best = m; } applyMask(m); }
            applyMask(best); drawFormat(best);
            return { size, mod };
        }
        function svg(text, opt) {
            const o = Object.assign({ px: 4, borda: 4, cor: '#000', fundo: '#fff' }, opt || {});
            const q = encode(text, o.ecl);
            const n = q.size + o.borda * 2;
            let d = '';
            for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.mod[y][x]) d += `M${x + o.borda},${y + o.borda}h1v1h-1z`;
            return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n * o.px}" height="${n * o.px}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${n}" height="${n}" fill="${esc(o.fundo)}"/><path d="${d}" fill="${esc(o.cor)}"/></svg>`;
        }
        return { encode, svg };
    })();

    // ---------------------------------------------------------------------
    // Marca e impressão
    // ---------------------------------------------------------------------
    function safeUrl(u) {
        const s = String(u || '').trim();
        if (/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[a-z0-9+/=]+$/i.test(s)) return s;
        if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
        if (/^(\.\.\/|\/)[\w./-]+$/.test(s)) return s;
        return '';
    }
    function marca() {
        const t = window.AWTenant || {};
        const m = t.marca || {};
        const prod = window.AW_PRODUTO || {};
        return {
            empresa: m.nome || t.nome || 'Alimentos Wilson',
            logo: safeUrl(m.logoUrl),
            cor: /^#[0-9a-f]{3,8}$/i.test(m.cor || '') ? m.cor : '#c2413b',
            rodape: m.rodape || '',
            produto: prod.nome || 'Controladoria'
        };
    }
    const PRINT_CSS = `
        *{box-sizing:border-box} body{font-family:Inter,Arial,sans-serif;color:#111;margin:12mm 11mm;font-size:12px}
        h1{font-size:16px;margin:0 0 2px} h2{font-size:13px;margin:14px 0 4px;border-bottom:1px solid #bbb;padding-bottom:2px}
        .sub{color:#555;margin-bottom:10px} .muted{color:#666}
        table{width:100%;border-collapse:collapse;margin-top:6px} td,th{border:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}
        th{background:#f1f1f1} .num{text-align:right} .ok{color:#15803d;font-weight:700} .bad{color:#b91c1c;font-weight:700}
        .pg-head{display:flex;align-items:center;gap:12px;border-bottom:2px solid var(--c);padding-bottom:6px;margin-bottom:10px}
        .pg-head img{max-height:38px;max-width:140px} .pg-head .em{font-weight:700;font-size:13px} .pg-head .pr{color:#666;font-size:10.5px}
        .pg-head .tt{margin-left:auto;text-align:right}
        .kv{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 16px} .kv div{border-bottom:1px dotted #ccc;padding:2px 0}
        .kv b{display:inline-block;min-width:110px;color:#444;font-weight:600}
        .sign{display:flex;gap:30px;margin-top:44px} .sign div{flex:1;border-top:1px solid #111;padding-top:4px;text-align:center}
        .foot{margin-top:20px;color:#777;font-size:10px;border-top:1px solid #ddd;padding-top:4px}
        .box{border:1px solid #bbb;padding:6px 8px;margin-top:6px;white-space:pre-wrap}
        body.bobina{width:72mm;margin:3mm;font-size:11px} body.bobina .kv{grid-template-columns:1fr} body.bobina .pg-head{flex-wrap:wrap}
        body.etiqueta{margin:0;width:90mm}
        @page{margin:0}`;
    function imprimir(titulo, corpo, opt) {
        const o = Object.assign({ formato: 'a4' }, opt || {});
        try {
            if (AW.marca && typeof AW.marca.imprimir === 'function') { AW.marca.imprimir(titulo, corpo, o); return; }
        } catch (e) { /* usa a impressão local */ }
        const mk = marca();
        let head = '';
        if (o.cabecalho !== false) {
            try { if (AW.marca && typeof AW.marca.cabecalhoImpressao === 'function') head = AW.marca.cabecalhoImpressao(titulo) || ''; } catch (e) { head = ''; }
            if (!head) head = `<div class="pg-head">${mk.logo ? `<img src="${esc(mk.logo)}" alt="">` : ''}<div><div class="em">${esc(mk.empresa)}</div><div class="pr">${esc(mk.produto)}</div></div><div class="tt"><h1>${esc(titulo)}</h1>${o.sub ? `<div class="sub">${o.sub}</div>` : ''}</div></div>`;
        }
        const f = document.createElement('iframe');
        f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
        document.body.appendChild(f);
        const d = f.contentDocument;
        d.open();
        d.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>:root{--c:${mk.cor}}${PRINT_CSS}${o.css || ''}</style></head><body class="${esc(o.formato)}">${head}${corpo}${o.rodape === false ? '' : `<div class="foot">${esc(mk.empresa)} · ${esc(mk.produto)} · impresso em ${fmtDT(nowBR())} por ${esc(userNome())}${mk.rodape ? ' · ' + esc(mk.rodape) : ''}</div>`}</body></html>`);
        d.close();
        const go = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('Não foi possível imprimir.', 'danger'); } setTimeout(() => f.remove(), 2000); };
        const imgs = [...d.images];
        if (!imgs.length) setTimeout(go, 200);
        else { let n = imgs.length; const one = () => { if (--n <= 0) setTimeout(go, 100); }; imgs.forEach(i => { if (i.complete) one(); else { i.onload = one; i.onerror = one; } }); setTimeout(() => { if (n > 0) { n = 0; go(); } }, 2500); }
    }

    // ---------------------------------------------------------------------
    // Exportação: CSV (;) e Excel .xlsx (ZIP sem compressão montado aqui)
    // ---------------------------------------------------------------------
    function baixar(nome, blob) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = nome;
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
    }
    const nomeArq = (s) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'planilha';
    function csv(nome, head, rows) {
        const q = (x) => { const s = String(x == null ? '' : x); return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
        const txt = '\ufeff' + [head].concat(rows).map(r => r.map(q).join(';')).join('\r\n');
        baixar(nomeArq(nome) + '.csv', new Blob([txt], { type: 'text/csv;charset=utf-8' }));
    }
    const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
    const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    function zip(files) {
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
        return new Blob(parts.concat(cen, [end]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }
    const xmlEsc = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
    function xlsx(nome, head, rows, aba) {
        const data = [head].concat(rows);
        const sheetRows = data.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
            const ref = colName(ci) + (ri + 1);
            const isNum = ri > 0 && typeof v === 'number' && isFinite(v);
            return isNum ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
        }).join('')}</row>`).join('');
        const widths = head.map((h, i) => Math.min(60, Math.max(8, ...data.slice(0, 300).map(r => String(r[i] == null ? '' : r[i]).length + 2))));
        const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${sheetRows}</sheetData>${data.length > 1 ? `<autoFilter ref="A1:${colName(head.length - 1)}${data.length}"/>` : ''}</worksheet>`;
        const abaNome = xmlEsc(String(aba || 'Dados').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
        baixar(nomeArq(nome) + '.xlsx', zip([
            { nome: '[Content_Types].xml', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
            { nome: '_rels/.rels', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
            { nome: 'xl/workbook.xml', dados: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${abaNome}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
            { nome: 'xl/_rels/workbook.xml.rels', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
            { nome: 'xl/styles.xml', dados: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>' },
            { nome: 'xl/worksheets/sheet1.xml', dados: sheet }
        ]));
    }
    // Lê a tabela HTML de uma grade sx-grid (para exportar qualquer tela)
    function gradeParaLinhas(table) {
        const txt = (c) => (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim();
        const head = [...table.querySelectorAll('thead th')].map(txt);
        const keep = head.map((h, i) => i).filter(i => !table.querySelectorAll('thead th')[i].querySelector('input[type=checkbox]'));
        const rows = [...table.querySelectorAll('tbody tr')].filter(tr => !tr.querySelector('.sx-empty, .st-empty') && tr.cells.length > 1).map(tr => keep.map(i => {
            const c = tr.cells[i]; if (!c) return '';
            const t = txt(c);
            const n = /^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d+(,\d+)?$/.test(t) ? Number(t.replace(/\./g, '').replace(',', '.')) : null;
            return n != null && isFinite(n) && !/^0\d/.test(t) ? n : t;
        }));
        return { head: keep.map(i => head[i]), rows };
    }

    // ---------------------------------------------------------------------
    // Fotos (Storage quando houver; senão base64 reduzida)
    // ---------------------------------------------------------------------
    const FOTO_PX = 1280, FOTO_Q = 0.72;
    function lerFoto(file) {
        return new Promise((resolve, reject) => {
            if (!file || !/^image\//.test(file.type)) return reject(new Error('não é imagem'));
            const r = new FileReader();
            r.onerror = reject;
            r.onload = () => {
                const img = new Image();
                img.onerror = reject;
                img.onload = () => {
                    const k = Math.min(1, FOTO_PX / Math.max(img.width, img.height));
                    const c = document.createElement('canvas');
                    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
                    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                    resolve(c.toDataURL('image/jpeg', FOTO_Q));
                };
                img.src = r.result;
            };
            r.readAsDataURL(file);
        });
    }
    async function anexar(file, pasta) {
        const data = await lerFoto(file);
        try {
            if (AW.anexos && typeof AW.anexos.upload === 'function') {
                const url = await AW.anexos.upload(data, pasta || 'setores');
                if (url) return url;
            }
        } catch (e) { /* fica em base64 */ }
        return data;
    }
    const fotoSegura = (s) => {
        const v = String(s || '');
        if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[a-z0-9+/=]+$/i.test(v)) return v;
        if (AW.anexos && AW.anexos.isStorageUrl && AW.anexos.isStorageUrl(v)) return v;
        if (/^https:\/\/[a-z0-9.-]+\/storage\/v1\/object\/public\/anexos\/[A-Za-z0-9/_.-]+$/i.test(v)) return v;
        return '';
    };
    // Campo de fotos reutilizável num formulário (miniaturas + remover)
    function campoFotos(idBase, fotos, max, pasta) {
        const state = { fotos: (fotos || []).map(fotoSegura).filter(Boolean) };
        const paint = () => {
            const box = $(idBase + 'Thumbs'); if (!box) return;
            box.innerHTML = state.fotos.map((f, i) => `<div class="st-photo"><img src="${esc(f)}" alt="Foto ${i + 1}"><button type="button" class="sk-icon" data-rmfoto="${i}" title="Remover foto"><i class="fas fa-xmark"></i></button></div>`).join('');
        };
        return {
            html: `<label class="sk-field"><span>Fotos (até ${max})</span><input type="file" id="${idBase}File" accept="image/*" capture="environment" multiple></label><div class="sk-span2 st-photos" id="${idBase}Thumbs"></div>`,
            bind() {
                paint();
                const box = $(idBase + 'Thumbs');
                if (box) box.onclick = (e) => { const b = e.target.closest('[data-rmfoto]'); if (b) { state.fotos.splice(Number(b.dataset.rmfoto), 1); paint(); } };
                const inp = $(idBase + 'File');
                if (inp) inp.onchange = async (e) => {
                    const files = [...e.target.files].slice(0, Math.max(0, max - state.fotos.length));
                    if (e.target.files.length > files.length) toast(`No máximo ${max} fotos.`, 'warn');
                    for (const f of files) { try { const u = fotoSegura(await anexar(f, pasta)); if (u) state.fotos.push(u); } catch (err) { toast('Não foi possível ler a foto ' + f.name, 'warn'); } }
                    e.target.value = '';
                    paint();
                };
            },
            get fotos() { return state.fotos.slice(); }
        };
    }

    // ---------------------------------------------------------------------
    // Janela (modal) e pequenos auxiliares de formulário
    // ---------------------------------------------------------------------
    function modal(title, body, foot, wide) {
        if (AW.openModal && $('skModal')) { AW.openModal(title, body, foot, wide); const b = $('skModal').querySelector('.sk-modal-box'); if (b) b.classList.add('st-modal'); return true; }
        toast('A janela de edição ainda não carregou. Tente de novo.', 'warn');
        return false;
    }
    const closeModal = () => { if (AW.closeModal) AW.closeModal(); };
    const modalOpen = () => !!($('skModal') && !$('skModal').hidden);
    function datalist(id, values) {
        const uniq = [...new Set(values.filter(Boolean).map(String))].slice(0, 1500);
        return `<datalist id="${id}">${uniq.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
    }
    const opts = (map, sel) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${String(k) === String(sel) ? ' selected' : ''}>${esc(typeof v === 'object' ? v.t : v)}</option>`).join('');
    const val = (id) => { const e = $(id); return e ? String(e.value == null ? '' : e.value).trim() : ''; };
    const chip = (st, map) => { const s = map[st] || { t: st || '---', cls: 'muted' }; return `<span class="sx-st ${s.cls || ''}">${esc(s.t)}</span>`; };
    const fornecedores = () => arr('suppliersData').map(s => s.nome).filter(Boolean);
    const produtos = () => arr('productsData').map(p => p.nome || p.descricao || p.desc).filter(Boolean);
    const usuarios = () => arr('usersData').map(u => String(u.username || u.fullname || '').toUpperCase()).filter(Boolean);
    const SETORES = ['ADMINISTRATIVO', 'ALMOXARIFADO', 'COMPRAS', 'DIRETORIA', 'EXPEDIÇÃO', 'FINANCEIRO', 'INFRAESTRUTURA', 'LOGÍSTICA', 'MANUTENÇÃO', 'PORTARIA', 'PRODUÇÃO', 'QUALIDADE', 'RECEBIMENTO', 'RH', 'SST', 'TI'];

    // ---------------------------------------------------------------------
    // TELA PADRÃO (sx-*) registrada em AW.extras.views
    // ---------------------------------------------------------------------
    const telas = {};
    const isActive = (id) => { const s = $('view-' + id); return !!(s && s.classList.contains('active')); };

    function telaHtml(id) {
        const d = telas[id];
        const segs = (d.modos || []).length > 1 ? `<span class="awx-seg st-seg">${d.modos.map(m => `<button class="sx-tbtxt" data-stmodo="${esc(m.id)}">${esc(m.t)}</button>`).join('')}</span>` : '';
        return `
        <div class="sx-screen st-screen" data-st="${esc(id)}">
            <div class="sk-pane active">
                <div class="sx-layout">
                    <aside class="sx-filter">
                        <div class="sx-filter-top">
                            <button class="sx-fbtn" data-ftoggle><i class="fas fa-filter"></i> Filtro</button>
                            <button class="sx-fbtn apply" data-stapply>Aplicar</button>
                        </div>
                        <div class="sx-filter-head"><b>Filtros rápidos</b><a href="#" data-stclear>Limpar</a></div>
                        <div class="sx-fbody" data-stfiltros></div>
                    </aside>
                    <section class="sx-main">
                        <div class="sx-toolbar">
                            <button class="sx-tb" data-ftoggle title="Mostrar/esconder filtros"><i class="fas fa-table-list"></i></button>
                            ${segs}
                            <span class="st-acts" data-stacoes></span>
                            <button class="sx-tb" data-stexport="xlsx" title="Exportar a grade para Excel"><i class="fas fa-file-excel"></i></button>
                            <button class="sx-tb" data-stexport="csv" title="Exportar a grade (CSV)"><i class="fas fa-file-csv"></i></button>
                            <button class="sx-tb" data-strefresh title="Atualizar"><i class="fas fa-rotate"></i></button>
                            <span class="sx-count" data-stcount>0</span>
                            <span class="sx-grow"></span>
                            <div class="sx-search"><i class="fas fa-magnifying-glass"></i><input data-stbusca placeholder="Pesquisar na grade"></div>
                        </div>
                        <div class="st-topo" data-sttopo hidden></div>
                        <div class="sx-gridwrap"><table class="sx-grid st-grid"><thead></thead><tbody></tbody></table></div>
                        <div class="sx-foot" data-stfoot></div>
                    </section>
                </div>
            </div>
        </div>`;
    }

    function telaFiltros(id) {
        const d = telas[id], st = d.st;
        const box = document.querySelector(`#view-${id} [data-stfiltros]`);
        if (!box) return;
        const key = st.modo;
        if (box.dataset.modo === key) return;
        box.dataset.modo = key;
        box.innerHTML = d.filtros ? d.filtros(st.modo, st.f) : '';
        box.querySelectorAll('[data-f]').forEach(el => {
            const k = el.dataset.f;
            if (el.type === 'checkbox') el.checked = !!st.f[k]; else if (st.f[k] != null) el.value = st.f[k];
        });
    }
    function lerFiltros(id) {
        const d = telas[id];
        document.querySelectorAll(`#view-${id} [data-stfiltros] [data-f]`).forEach(el => { d.st.f[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value; });
    }

    function telaLinhas(id) {
        const d = telas[id], st = d.st;
        const cols = d.colunas(st.modo).filter(c => !c.so || c.so());
        const q = norm(st.q);
        let rows = d.linhas(st.modo, st.f) || [];
        if (q) rows = rows.filter(r => norm(cols.map(c => (c.csv ? c.csv(r) : '')).join(' ') + ' ' + (d.busca ? d.busca(r, st.modo) : '')).includes(q));
        return { cols, rows };
    }

    function telaRender(id) {
        const d = telas[id];
        const sec = $('view-' + id);
        if (!d || !sec) return;
        const st = d.st;
        sec.querySelectorAll('[data-stmodo]').forEach(b => b.classList.toggle('on', b.dataset.stmodo === st.modo));
        telaFiltros(id);
        const { cols, rows } = telaLinhas(id);
        d.cache = rows;
        if (st.sel && !rows.some(r => r.id === st.sel)) st.sel = null;
        const sel = rows.find(r => r.id === st.sel) || null;
        // ações
        const acts = (d.acoes ? d.acoes(st.modo) : []).filter(a => !a.so || a.so());
        const ab = sec.querySelector('[data-stacoes]');
        const sig = st.modo + '|' + acts.map(a => a.id).join(',');
        if (ab.dataset.sig !== sig) {
            ab.dataset.sig = sig;
            ab.innerHTML = acts.map(a => a.txt
                ? `<button class="sx-tbtxt${a.cls ? ' ' + a.cls : ''}" data-stacao="${esc(a.id)}" title="${esc(a.t || a.txt)}">${a.icon ? `<i class="fas ${a.icon}"></i> ` : ''}${esc(a.txt)}</button>`
                : `<button class="sx-tb${a.cls ? ' ' + a.cls : ''}" data-stacao="${esc(a.id)}" title="${esc(a.t)}"><i class="fas ${a.icon}"></i></button>`).join('');
        }
        acts.forEach(a => { const b = ab.querySelector(`[data-stacao="${a.id}"]`); if (b) b.disabled = !!(a.sel && !sel) || !!(a.ativo && !a.ativo(sel)); });
        // grade
        const g = sec.querySelector('.st-grid');
        g.className = 'sx-grid st-grid' + (d.gridCls ? ' ' + d.gridCls(st.modo) : '');
        g.querySelector('thead').innerHTML = '<tr>' + cols.map(c => `<th${c.num ? ' class="num"' : ''}${c.w ? ` style="width:${c.w}"` : ''}>${esc(c.h)}</th>`).join('') + '</tr>';
        const tb = g.querySelector('tbody');
        const lim = d.limite || 800;
        if (!rows.length) tb.innerHTML = `<tr><td colspan="${cols.length}" class="sx-empty">${esc(d.vazio ? d.vazio(st.modo) : 'Nenhum registro encontrado.')}</td></tr>`;
        else tb.innerHTML = rows.slice(0, lim).map(r => `<tr data-stid="${esc(r.id)}" class="${r.id === st.sel ? 'sel' : ''}${d.rowCls ? ' ' + (d.rowCls(r, st.modo) || '') : ''}">${cols.map(c => `<td${c.num ? ' class="num"' : c.cls ? ` class="${c.cls}"` : ''}>${c.v(r)}</td>`).join('')}</tr>`).join('')
            + (rows.length > lim ? `<tr><td colspan="${cols.length}" class="sx-empty">Mostrando ${lim} de ${rows.length}. Use os filtros ou exporte a grade.</td></tr>` : '');
        const cnt = sec.querySelector('[data-stcount]'); if (cnt) cnt.textContent = rows.length;
        const topo = sec.querySelector('[data-sttopo]');
        const th = d.topo ? d.topo(rows, st.modo) : '';
        topo.hidden = !th; topo.innerHTML = th || '';
        const foot = sec.querySelector('[data-stfoot]'); if (foot) foot.innerHTML = d.rodape ? d.rodape(rows, st.modo) : `Registros: <b>${rows.length}</b>`;
    }

    function telaExport(id, tipo) {
        const d = telas[id];
        const { cols, rows } = telaLinhas(id);
        const c2 = cols.filter(c => c.csv);
        const head = c2.map(c => c.h);
        const data = rows.map(r => c2.map(c => { const v = c.csv(r); return typeof v === 'number' ? v : v == null ? '' : String(v); }));
        const modo = (d.modos || []).find(m => m.id === d.st.modo);
        const nome = d.title + (modo ? ' - ' + modo.t : '') + ' ' + today();
        if (tipo === 'xlsx') xlsx(nome, head, data, modo ? modo.t : d.title); else csv(nome, head, data);
    }

    function telaBind(id) {
        const sec = $('view-' + id);
        const d = telas[id];
        if (!sec || sec.__st) return;
        sec.__st = true;
        sec.addEventListener('click', (e) => {
            const m = e.target.closest('[data-stmodo]');
            if (m) { d.st.modo = m.dataset.stmodo; d.st.sel = null; telaRender(id); return; }
            const a = e.target.closest('[data-stacao]');
            if (a && !a.disabled) {
                const act = (d.acoes ? d.acoes(d.st.modo) : []).find(x => x.id === a.dataset.stacao);
                const sel = (d.cache || []).find(r => r.id === d.st.sel) || null;
                if (act) { try { act.fn(sel, d.st.modo); } catch (err) { console.error('[Setores] ação ' + act.id, err); toast('Não foi possível concluir a ação.', 'danger'); } }
                return;
            }
            const ex = e.target.closest('[data-stexport]');
            if (ex) return telaExport(id, ex.dataset.stexport);
            if (e.target.closest('[data-strefresh]')) { telaRender(id); toast('Atualizado.', 'ok'); return; }
            if (e.target.closest('[data-stapply]')) { lerFiltros(id); telaRender(id); return; }
            if (e.target.closest('[data-stclear]')) {
                e.preventDefault();
                d.st.f = JSON.parse(JSON.stringify(d.padrao || {}));
                const box = sec.querySelector('[data-stfiltros]'); if (box) box.dataset.modo = '';
                telaRender(id); return;
            }
            const inner = e.target.closest('[data-stclick]');
            if (inner && d.clique) { d.clique(inner.dataset.stclick, inner, e); return; }
            const tr = e.target.closest('tr[data-stid]');
            if (tr && !e.target.closest('input,button,a,select')) {
                d.st.sel = tr.dataset.stid;
                sec.querySelectorAll('.st-grid tbody tr.sel').forEach(x => x.classList.remove('sel'));
                tr.classList.add('sel');
                const sel = (d.cache || []).find(r => r.id === d.st.sel) || null;
                (d.acoes ? d.acoes(d.st.modo) : []).filter(x => !x.so || x.so()).forEach(x => { const b = sec.querySelector(`[data-stacao="${x.id}"]`); if (b) b.disabled = !!(x.sel && !sel) || !!(x.ativo && !x.ativo(sel)); });
            }
        });
        sec.addEventListener('dblclick', (e) => {
            const tr = e.target.closest('tr[data-stid]');
            if (!tr || !d.abrir) return;
            const r = (d.cache || []).find(x => x.id === tr.dataset.stid);
            if (r) d.abrir(r, d.st.modo);
        });
        sec.addEventListener('change', (e) => { if (e.target.closest('[data-stfiltros] [data-f]')) { lerFiltros(id); telaRender(id); } });
        sec.addEventListener('input', (e) => {
            if (e.target.matches('[data-stbusca]')) { d.st.q = e.target.value; clearTimeout(d.__qt); d.__qt = setTimeout(() => telaRender(id), 120); return; }
            if (e.target.matches('[data-stfiltros] input[type=text][data-f], [data-stfiltros] input:not([type])[data-f]')) { lerFiltros(id); clearTimeout(d.__ft); d.__ft = setTimeout(() => telaRender(id), 200); }
        });
        sec.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && e.target.closest('tr[data-stid]') && d.abrir) { const r = (d.cache || []).find(x => x.id === e.target.closest('tr').dataset.stid); if (r) d.abrir(r, d.st.modo); }
        });
    }

    function permitido(id) {
        const d = telas[id];
        if (!d || !modulo(d.modulo || id)) return false;
        const f = window.isViewAllowed;
        if (typeof f !== 'function') return true;
        return d.base.some(b => { try { return f.call(window, b); } catch (e) { return true; } });
    }

    function registrarTela(id) {
        const d = telas[id];
        if (!AW.extras || !AW.extras.views) return false;
        if (AW.extras.views[id] && AW.extras.views[id].__st) return true;
        const v = {
            title: d.title, group: d.group, icon: d.icon, desc: d.desc, __st: true,
            html: () => telaHtml(id),
            bind: () => { telaBind(id); if (d.aoAbrir) d.aoAbrir(); },
            render: () => { telaBind(id); if (d.antesRender) d.antesRender(); telaRender(id); }
        };
        // a lista de permissões fica vazia quando o plano da empresa não tem o módulo
        Object.defineProperty(v, 'base', { enumerable: true, get: () => (modulo(d.modulo || id) ? d.base : []) });
        AW.extras.views[id] = v;
        return true;
    }

    // Grupo "Setores" no menu lateral (antes de "Gestão")
    function menuGrupo() {
        let g = $('stMenuGrupo');
        if (g) return g;
        const ref = $('menuDashboard');
        const groupRef = ref ? ref.closest('.nav-group') : null;
        if (!groupRef) return null;
        g = document.createElement('div');
        g.className = 'nav-group st-navgroup';
        g.id = 'stMenuGrupo';
        g.innerHTML = '<div class="nav-group-label">Setores</div>';
        groupRef.parentNode.insertBefore(g, groupRef);
        return g;
    }
    function menuLinks() {
        Object.keys(telas).forEach(id => {
            const d = telas[id];
            let a = $('awxMenu-' + id);
            if (!a) {
                let parent = null, before = null;
                if (d.after && $(d.after)) { const ref = $(d.after); parent = ref.parentNode; before = ref.nextSibling; while (before && before.classList && before.classList.contains('awx-menu')) before = before.nextSibling; }
                else { parent = menuGrupo(); }
                if (!parent) return;
                a = document.createElement('a');
                a.className = 'menu-item awx-menu st-menu';
                a.id = 'awxMenu-' + id;
                a.dataset.title = d.title;
                a.setAttribute('onclick', `window.navTo('${id}', this)`);
                a.innerHTML = `<i class="fas ${esc(d.icon)}"></i> <span>${esc(d.menu || d.title)}</span>`;
                parent.insertBefore(a, before);
            }
            a.style.display = permitido(id) ? '' : 'none';
        });
        const g = $('stMenuGrupo');
        if (g) g.style.display = [...g.querySelectorAll('.st-menu')].some(a => a.style.display !== 'none') ? '' : 'none';
    }

    function tela(def) {
        const id = def.id;
        telas[id] = Object.assign({ base: ['perfil'], modos: [], padrao: {} }, def);
        const d = telas[id];
        d.st = { modo: (d.modos[0] && d.modos[0].id) || '', f: JSON.parse(JSON.stringify(d.padrao)), q: '', sel: null };
        registrarTela(id);
        menuLinks();
        return {
            id, def: d,
            render: () => { if (isActive(id) && !modalOpen()) telaRender(id); },
            forcar: () => { if (isActive(id)) telaRender(id); },
            ativa: () => isActive(id),
            estado: () => d.st,
            selecionado: () => (d.cache || []).find(r => r.id === d.st.sel) || null,
            modo: (m) => { if (m) { d.st.modo = m; d.st.sel = null; } return d.st.modo; },
            abrirTela: () => { if (typeof window.navTo === 'function') window.navTo(id); }
        };
    }

    // Atualiza as telas abertas quando as coleções mudam (de qualquer computador)
    function rerenderPorColecao(name) {
        Object.keys(telas).forEach(id => {
            const d = telas[id];
            if (!isActive(id) || modalOpen()) return;
            if (!d.colecoes || d.colecoes.includes(name)) telaRender(id);
        });
    }
    let storeHooked = false;
    function hookStore() {
        if (storeHooked || !AW.store || typeof AW.store.onChange !== 'function') return;
        storeHooked = true;
        AW.store.onChange((name) => rerenderPorColecao(name));
    }

    // Exporta em Excel/CSV a grade sx-grid que estiver na tela (atalho Ctrl+Shift+E)
    function exportarGradeAtiva(tipo) {
        const sec = document.querySelector('.view-section.active');
        const table = sec && sec.querySelector('table.sx-grid, table.sk-grid, table');
        if (!table) return toast('Nenhuma grade nesta tela para exportar.', 'warn');
        const { head, rows } = gradeParaLinhas(table);
        if (!rows.length) return toast('A grade está vazia.', 'warn');
        const nome = (($('pageTitle') && $('pageTitle').textContent) || 'grade') + ' ' + today();
        if (tipo === 'csv') csv(nome, head, rows); else xlsx(nome, head, rows);
        toast(`${rows.length} linha(s) exportada(s).`, 'ok');
    }

    function hookAll() {
        hookStore();
        Object.keys(telas).forEach(registrarTela);
        menuLinks();
    }

    AW.setores = {
        // utilidades
        $, esc, nowBR, today, fmtDate, fmtDT, hm, mins, fmtMin, norm, addDays, addMin, num, fmtN, fmtMoeda, user, userNome, me, toast, newId, arr, isDemo,
        isAdmin, isGestor, subTipo, setorUser, SETORES,
        // empresa e permissões
        modulo, podeGravar, pode, registrarPermissoes, bloqueioGravacao,
        // dados
        colecao, all, get, upsert, remove, proximoNumero, numero, historico, histHtml, cfg, setCfg,
        // motores
        valida, onlyDigits, tpl, regras, qr: QR.svg, qrEncode: QR.encode,
        // saída
        imprimir, marca, safeUrl, csv, xlsx, zip, gradeParaLinhas, exportarGradeAtiva, baixar, crc32,
        // formulário
        modal, closeModal, modalOpen, datalist, opts, val, chip, fornecedores, produtos, usuarios, lerFoto, anexar, fotoSegura, campoFotos,
        // telas
        tela, permitido, telaRender: (id) => telaRender(id), isActive, hookAll, menuLinks
    };

    hookAll();
    const init = () => {
        hookAll();
        document.addEventListener('keydown', (e) => {
            if (e.ctrlKey && e.shiftKey && (e.key === 'E' || e.key === 'e')) { e.preventDefault(); exportarGradeAtiva('xlsx'); }
        });
        document.addEventListener('aw:tenant', () => { menuLinks(); });
        setInterval(() => { if (document.hidden) return; Object.keys(telas).forEach(id => { const d = telas[id]; if (d.relogio && isActive(id) && !modalOpen()) telaRender(id); }); }, 30000);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
    window.addEventListener('load', () => { hookAll(); setTimeout(hookAll, 1800); setTimeout(hookAll, 5000); });
})();
