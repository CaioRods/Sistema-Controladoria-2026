/* =====================================================================
 * Controladoria — empresa atual (multiempresa)
 *
 * Implementa o contrato window.AWTenant (equipe/R3-CONTRATO.md):
 *   ready, id, slug, nome, status, plano, modulos, limites, marca,
 *   isSuperAdmin, temModulo(id), podeGravar(), on('mudou', fn)
 *   + evento DOM 'aw:tenant' quando carrega ou muda.
 *
 * Sem a migração 004 no banco, tudo funciona como antes: a empresa é a
 * padrão (Alimentos Wilson), com todos os módulos e gravação liberada.
 *
 * Também cuida do que fica guardado no navegador:
 *   - as listas e configurações de cada empresa ficam separadas
 *     ("t:<empresa>:<chave>"); as da empresa padrão continuam com o nome
 *     de sempre, então nada muda para a Wilson;
 *   - ao sair, os dados da empresa saem do navegador (computador
 *     compartilhado); ao trocar de empresa, sai tudo da empresa anterior.
 *
 * Carregar logo depois de config.js (antes de erp-demo.js e auth.js).
 * ===================================================================== */
(function () {
    'use strict';
    if (window.AWTenant && window.AWTenant.__aw) return;

    const SS_KEY = 'aw_tenant';           // sessionStorage: empresa desta sessão
    const LS_LOCAL = 'aw_tenant_local';   // localStorage: de qual empresa são os dados guardados aqui
    const LS_SLUG = 'aw_empresa_slug';    // localStorage: código de empresa lembrado para o login
    const DOMINIO_PADRAO = 'controladoria-aw.local';

    const PADRAO = Object.freeze({
        id: null, slug: 'wilson', nome: 'Alimentos Wilson', status: 'ativo', plano: 'corporativo',
        modulos: ['*'], limites: { usuarios: null, docas: null, unidades: null },
        marca: { nome: 'Alimentos Wilson', logoUrl: '../Imgs/logo-sf.png', cor: '#c2413b', rodape: 'Controladoria AW · Alimentos Wilson' },
        isSuperAdmin: false, padrao: true, podeGravarServidor: true, fuso: 'America/Sao_Paulo', testeAte: null
    });

    // ------------------------------------------------------------------
    // Armazenamento do navegador (métodos originais, antes de qualquer envoltório)
    // ------------------------------------------------------------------
    const LS = (() => { try { return window.localStorage; } catch (e) { return null; } })();
    const SS = (() => { try { return window.sessionStorage; } catch (e) { return null; } })();
    const rawGet = Storage.prototype.getItem;
    const rawSet = Storage.prototype.setItem;
    const rawRemove = Storage.prototype.removeItem;
    const rawKey = Storage.prototype.key;

    // Preferências do computador: valem para qualquer empresa
    const PREFS = new Set(['aw_dark_mode', 'aw_fast_mode', 'sidebar_collapsed', 'aw_last_view', 'aw_tv_som', 'aw_dash_layout',
        'aw_view_usage_v1', 'aw_view_recent_v1', 'aw_mapa_pref', 'aw_demo_mode', LS_LOCAL, LS_SLUG]);
    // Configurações da empresa neste computador: saem só na troca de empresa
    const CONFIG = new Set(['aw_integracao_cfg', 'aw_sankhya_cfg', 'aw_sankhya_log', 'aw_agenda_cfg', 'aw_ap_follow_v1',
        'aw_fu_atividade_v1', 'aw_fu_fila_v1']);
    const base = (k) => String(k).replace(/^t:[a-z0-9-]+:/, '').replace(/^awdemo:/, '');
    function daEmpresa(k) {
        if (typeof k !== 'string' || !k || /^t:/.test(k)) return false;
        const b = base(k);
        if (PREFS.has(b)) return false;
        return /^(aw_|mapas_cegos|mapa_cego_)/.test(b) || /_(chat_pinned|chat_nicknames|processed_presents)$/.test(b);
    }
    const ehConfig = (k) => { const b = base(k); return CONFIG.has(b) || /^aw_notif_lidas_/.test(b) || /_(chat_pinned|chat_nicknames|processed_presents)$/.test(b); };
    function rawKeys() {
        const out = [];
        if (!LS) return out;
        try { for (let i = 0; i < LS.length; i++) { const k = rawKey.call(LS, i); if (k != null) out.push(k); } } catch (e) { /* sem acesso */ }
        return out;
    }

    // ------------------------------------------------------------------
    // Estado
    // ------------------------------------------------------------------
    function readJson(store, k) { try { return JSON.parse((store && rawGet.call(store, k)) || 'null'); } catch (e) { return null; } }
    function normalizar(t) {
        if (!t || typeof t !== 'object' || !t.slug) return null;
        const m = Array.isArray(t.modulos) ? t.modulos.filter(x => typeof x === 'string') : PADRAO.modulos.slice();
        const lim = (t.limites && typeof t.limites === 'object') ? t.limites : {};
        const marca = (t.marca && typeof t.marca === 'object') ? t.marca : {};
        const padrao = t.padrao === true || (t.id == null && t.slug === PADRAO.slug);
        return {
            id: t.id || null,
            slug: String(t.slug).toLowerCase(),
            nome: String(t.nome || t.slug),
            cnpj: t.cnpj ? String(t.cnpj) : '',
            status: ['teste', 'ativo', 'atrasado', 'somente_leitura', 'suspenso'].includes(t.status) ? t.status : 'ativo',
            plano: ['essencial', 'profissional', 'corporativo'].includes(t.plano) ? t.plano : 'essencial',
            modulos: m.length ? m : (padrao ? ['*'] : []),
            limites: { usuarios: lim.usuarios == null ? null : Number(lim.usuarios), docas: lim.docas == null ? null : Number(lim.docas), unidades: lim.unidades == null ? null : Number(lim.unidades) },
            marca: padrao ? Object.assign({}, PADRAO.marca, marca) : Object.assign({ nome: String(t.nome || t.slug), logoUrl: '', cor: '', rodape: String(t.nome || t.slug) }, marca),
            isSuperAdmin: t.isSuperAdmin === true,
            padrao,
            podeGravarServidor: t.podeGravar !== false,
            fuso: t.fuso || PADRAO.fuso,
            testeAte: t.teste_ate || t.testeAte || null
        };
    }

    let st = normalizar(readJson(SS, SS_KEY)) || normalizar(PADRAO);
    let migrado = null;            // null = não sabemos; true = 004 aplicada; false = banco antigo
    const listeners = { mudou: new Set() };

    const prefixo = () => (st.padrao ? '' : 't:' + st.slug + ':');

    // ------------------------------------------------------------------
    // Chaves por empresa (transparente para o resto do sistema)
    // ------------------------------------------------------------------
    const pk = (k) => (daEmpresa(k) ? prefixo() + k : k);
    if (!Storage.prototype.getItem.__awTenant) {
        const g = function (k) { return this === LS ? rawGet.call(this, pk(k)) : rawGet.call(this, k); };
        const s = function (k, v) { return this === LS ? rawSet.call(this, pk(k), v) : rawSet.call(this, k, v); };
        const r = function (k) { return this === LS ? rawRemove.call(this, pk(k)) : rawRemove.call(this, k); };
        g.__awTenant = s.__awTenant = r.__awTenant = true;
        Storage.prototype.getItem = g;
        Storage.prototype.setItem = s;
        Storage.prototype.removeItem = r;
    }

    // Remove do navegador os dados de empresa.
    //   troca = true: tudo de todas as empresas (inclusive fila e configurações)
    //   troca = false (sair): só as listas da empresa atual, e só se não houver
    //   alterações esperando envio (senão elas se perderiam)
    function limparDadosLocais(troca) {
        if (!LS) return 0;
        const p = prefixo();
        if (!troca) {
            const fila = readJson(LS, p + 'aw_fu_fila_v1');
            if (fila && typeof fila === 'object' && Object.keys(fila).length) {
                console.warn('[Empresa] há alterações não enviadas: as listas ficam neste navegador até a próxima entrada.');
                return 0;
            }
        }
        let n = 0;
        rawKeys().forEach(k => {
            let alvo = false;
            if (troca) alvo = /^t:[a-z0-9-]+:/.test(k) || daEmpresa(k);
            else {
                const dono = /^t:[a-z0-9-]+:/.test(k) ? k.slice(0, k.indexOf(':', 2) + 1) : '';
                alvo = dono === p && daEmpresa(base(k)) && !ehConfig(k);
            }
            if (alvo) { try { rawRemove.call(LS, k); n++; } catch (e) { /* ignora */ } }
        });
        return n;
    }

    // Dados guardados aqui são de outra empresa? Limpa antes de qualquer módulo ler.
    function conferirDono() {
        if (!LS) return;
        const dono = rawGet.call(LS, LS_LOCAL);
        if (dono && dono !== st.slug) {
            const n = limparDadosLocais(true);
            console.log('[Empresa] dados da empresa anterior removidos deste navegador (' + n + ' chaves).');
        } else if (!dono && !st.padrao) {
            limparDadosLocais(true); // instalação antiga (Wilson) e agora outra empresa
        }
        try { rawSet.call(LS, LS_LOCAL, st.slug); } catch (e) { /* sem espaço */ }
    }
    conferirDono();

    // ------------------------------------------------------------------
    // Aplicar / avisar
    // ------------------------------------------------------------------
    function publicar() {
        Object.assign(api, { id: st.id, slug: st.slug, nome: st.nome, cnpj: st.cnpj, status: st.status, plano: st.plano,
            modulos: st.modulos.slice(), limites: Object.assign({}, st.limites), marca: Object.assign({}, st.marca),
            isSuperAdmin: st.isSuperAdmin, padrao: st.padrao, fuso: st.fuso, testeAte: st.testeAte, teste_ate: st.testeAte, migrado });
        try { if (document.body) document.body.classList.toggle('aw-somente-leitura', !podeGravar()); } catch (e) { /* sem corpo */ }
    }
    function emitir() {
        publicar();
        listeners.mudou.forEach(fn => { try { fn(api); } catch (e) { console.warn('[Empresa]', e); } });
        try { document.dispatchEvent(new CustomEvent('aw:tenant', { detail: api })); } catch (e) { /* navegador antigo */ }
    }
    function salvarSessao() {
        try { if (SS) rawSet.call(SS, SS_KEY, JSON.stringify(Object.assign({}, st, { podeGravar: st.podeGravarServidor, teste_ate: st.testeAte }))); } catch (e) { /* sem sessão */ }
    }
    function definir(t, opts) {
        const novo = normalizar(t);
        if (!novo) return false;
        const trocou = novo.slug !== st.slug;
        st = novo;
        salvarSessao();
        if (trocou) conferirDono();
        else { try { if (LS) rawSet.call(LS, LS_LOCAL, st.slug); } catch (e) { /* ignora */ } }
        if (!opts || opts.emitir !== false) emitir(); else publicar();
        return trocou;
    }

    const isDemo = () => !!(window.AWDemo && window.AWDemo.active);
    function podeGravar() {
        if (st.status === 'somente_leitura' || st.status === 'suspenso') return false;
        return st.podeGravarServidor !== false;
    }
    function temModulo(id) {
        const m = st.modulos || [];
        return m.includes('*') || m.includes(String(id));
    }

    let avisoEm = 0;
    function avisarSomenteLeitura() {
        if (Date.now() - avisoEm < 8000) return;
        avisoEm = Date.now();
        const msg = st.status === 'suspenso'
            ? 'O acesso desta empresa está suspenso. Nada foi gravado. Fale com o responsável pela assinatura.'
            : 'Esta empresa está em modo somente leitura (assinatura pendente). A alteração não foi gravada. Fale com o responsável pela assinatura.';
        try { if (window.AW && typeof window.AW.toast === 'function') { window.AW.toast(msg, 'warn'); return; } } catch (e) { /* segue */ }
        faixa(msg);
    }
    function faixa(msg) {
        if (!document.body) return;
        let el = document.getElementById('awTenantFaixa');
        if (!el) {
            el = document.createElement('div');
            el.id = 'awTenantFaixa';
            el.setAttribute('role', 'status');
            el.style.cssText = 'position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:9500;max-width:calc(100vw - 24px);padding:8px 12px;'
                + 'border-radius:4px;font:12px/1.4 inherit;background:#fff4e5;color:#6b3a00;border:1px solid #e0a050;box-shadow:0 4px 14px rgba(0,0,0,.18)';
            if (document.body.classList.contains('dark-mode')) el.style.cssText += ';background:#3a2c1c;color:#f3d9b5;border-color:#a8743a';
            document.body.appendChild(el);
        }
        el.textContent = msg;
        clearTimeout(el.__t);
        el.__t = setTimeout(() => el.remove(), 7000);
    }

    // ------------------------------------------------------------------
    // Servidor
    // ------------------------------------------------------------------
    const client = () => window.supabaseClient || null;
    const semFuncao = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || e.code === 'PGRST205' || e.status === 404
        || /could not find the function|function .* does not exist|schema cache/i.test(String(e.message || '')));
    const comTempo = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), ms))]);

    // Empresa do usuário logado (tenant_atual). Devolve true se carregou do servidor.
    async function carregar() {
        const c = client();
        if (!c || !c.auth || typeof c.rpc !== 'function') return false;
        try {
            const { data: s } = await comTempo(c.auth.getSession(), 6000);
            if (!s || !s.session) return false;
            const r = await comTempo(c.rpc('tenant_atual'), 8000);
            if (r && r.error) {
                if (semFuncao(r.error)) { migrado = false; if (!st.padrao) definir(PADRAO, { emitir: false }); return false; }
                return false;
            }
            migrado = true;
            if (r && r.data && typeof r.data === 'object') {
                const antes = st.slug;
                definir(r.data, { emitir: false });
                if (antes !== st.slug && /\/home|home\.html/.test(location.pathname)) {
                    // os dados na tela eram de outra empresa: recarrega já na certa
                    setTimeout(() => location.reload(), 50);
                }
                return true;
            }
        } catch (e) { /* sem conexão: fica com o que estava na sessão */ }
        return false;
    }

    // Código da empresa vindo da URL (?empresa=), do subdomínio ou lembrado neste computador.
    function slugDaUrl() {
        try {
            const q = new URLSearchParams(location.search).get('empresa');
            if (q && /^[a-z0-9-]{3,40}$/i.test(q.trim())) return q.trim().toLowerCase();
        } catch (e) { /* sem URL */ }
        return '';
    }
    function slugDoSubdominio() {
        const b = String(window.AW_DOMINIO_BASE || '').toLowerCase().replace(/^\.+/, '');
        const h = String(location.hostname || '').toLowerCase();
        if (!b || !h.endsWith('.' + b)) return '';
        const s = h.slice(0, -(b.length + 1));
        return /^[a-z0-9-]{3,40}$/.test(s) && !['www', 'app', 'login', 'admin', 'api'].includes(s) ? s : '';
    }
    function slugLogin() {
        return slugDaUrl() || slugDoSubdominio() || ((LS && rawGet.call(LS, LS_SLUG)) || '').toLowerCase();
    }
    const slugTravado = () => !!(slugDaUrl() || slugDoSubdominio());
    function lembrarSlug(slug) {
        try { if (!LS) return; if (slug) rawSet.call(LS, LS_SLUG, String(slug).toLowerCase()); else rawRemove.call(LS, LS_SLUG); } catch (e) { /* ignora */ }
    }

    // Tela de login: descobre o domínio interno do login da empresa (tenant_publico).
    // Sem a 004: só a empresa padrão existe.
    async function resolverLogin(slug) {
        slug = String(slug || '').trim().toLowerCase();
        if (slug && !/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) throw new Error('Código da empresa inválido. Use letras, números e hífen.');
        const c = client();
        const padrao = { slug: PADRAO.slug, nome: PADRAO.nome, dominio: DOMINIO_PADRAO, marca: Object.assign({}, PADRAO.marca), padrao: true };
        if (!c || typeof c.rpc !== 'function') {
            if (slug && slug !== PADRAO.slug) throw new Error('Sem conexão com o servidor para encontrar a empresa.');
            return padrao;
        }
        let r;
        // A empresa padrão é conhecida aqui: sem conexão ela continua reconhecida
        const ehPadrao = !slug || slug === PADRAO.slug;
        try { r = await comTempo(c.rpc('tenant_publico', { p_slug: slug || null }), 10000); }
        catch (e) { if (ehPadrao) return padrao; throw new Error('Sem conexão com o servidor. Verifique a internet.'); }
        if (r && r.error) {
            if (semFuncao(r.error)) {
                migrado = false;
                if (slug && slug !== PADRAO.slug) throw new Error('Empresa não encontrada. Confira o código da empresa.');
                return padrao;
            }
            if (/failed to fetch|network/i.test(String(r.error.message || ''))) {
                if (ehPadrao) return padrao;
                throw new Error('Sem conexão com o servidor. Verifique a internet.');
            }
            throw new Error(r.error.message || 'Não foi possível encontrar a empresa.');
        }
        migrado = true;
        const row = Array.isArray(r.data) ? r.data[0] : r.data;
        if (!row) throw new Error('Empresa não encontrada. Confira o código da empresa.');
        return { slug: row.slug, nome: row.nome, dominio: row.email_dominio || DOMINIO_PADRAO, marca: row.marca || {}, padrao: (row.email_dominio || '') === DOMINIO_PADRAO };
    }
    async function multiempresaDisponivel() {
        const c = client();
        if (!c || typeof c.rpc !== 'function') return false;
        try { await resolverLogin(''); } catch (e) { return migrado === true; }
        return migrado === true;
    }

    // Depois do login: grava a empresa na sessão (e limpa dados de outra empresa)
    async function aposLogin(slugInformado) {
        const ok = await carregar();
        if (!ok) definir(migrado === false ? PADRAO : Object.assign({}, PADRAO, { slug: slugInformado || PADRAO.slug, padrao: !slugInformado || slugInformado === PADRAO.slug }), { emitir: false });
        lembrarSlug(st.padrao && !slugInformado ? '' : st.slug);
        emitir();
        return api;
    }

    // Saída: dados da empresa saem do navegador
    function aoSair() {
        const n = limparDadosLocais(false);
        try { if (SS) rawRemove.call(SS, SS_KEY); } catch (e) { /* ignora */ }
        return n;
    }

    // Dono do sistema: atender outra empresa (ou voltar, com slug vazio)
    async function entrarEmpresa(slug) {
        const c = client();
        if (!c) throw new Error('Sem conexão com o servidor.');
        const r = await c.rpc('platform_entrar_empresa', { p_slug: slug || null });
        if (r.error) throw new Error(r.error.message);
        await carregar();
        emitir();
        setTimeout(() => location.reload(), 100);
        return api;
    }

    // ------------------------------------------------------------------
    // Objeto público
    // ------------------------------------------------------------------
    // Grava a marca da empresa (tenants.marca, só administrador). Só existe com a 004:
    // sem ela o erp-marca.js usa a chave aw_marca na app_data, como antes.
    async function salvarMarca(marca) {
        const c = client();
        if (!c || typeof c.rpc !== 'function') throw new Error('Sem conexão com o servidor.');
        if (!podeGravar()) { avisarSomenteLeitura(); throw new Error('A empresa está em modo somente leitura.'); }
        const r = await comTempo(c.rpc('tenant_salvar_marca', { p_marca: marca || {} }), 10000);
        if (r && r.error) throw new Error(r.error.message || 'Não foi possível gravar a marca.');
        st.marca = Object.assign({}, st.padrao ? PADRAO.marca : {}, (r && r.data) || marca || {});
        salvarSessao();
        emitir();
        return api.marca;
    }

    const api = {
        __aw: true,
        ready: null,
        temModulo, podeGravar,
        on(evento, fn) {
            if (!listeners[evento] || typeof fn !== 'function') return () => {};
            listeners[evento].add(fn);
            return () => listeners[evento].delete(fn);
        },
        // extras (além do contrato)
        carregar: async () => { const ok = await carregar(); emitir(); return ok; },
        avisarSomenteLeitura,
        chaveLocal: pk,
        limparDadosLocais: () => limparDadosLocais(true),
        aoSair, aposLogin, resolverLogin, multiempresaDisponivel,
        slugLogin, slugTravado, lembrarSlug, entrarEmpresa,
        dominioPadrao: DOMINIO_PADRAO,
        padraoInfo: () => normalizar(PADRAO),
        isDemo
    };
    Object.defineProperty(api, 'salvarMarca', { enumerable: true, get: () => (migrado === true ? salvarMarca : undefined) });
    publicar();
    window.AWTenant = api;

    // ready: resolve depois de saber a empresa (ou ficar no padrão). Nunca trava a tela.
    api.ready = new Promise((resolve) => {
        const fim = () => { emitir(); resolve(api); };
        const naLogin = /login/.test(location.pathname);
        if (naLogin || !client()) { setTimeout(fim, 0); return; }
        let feito = false;
        const t = setTimeout(() => { if (!feito) { feito = true; fim(); } }, 9000);
        carregar().finally(() => { if (!feito) { feito = true; clearTimeout(t); fim(); } });
    });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', publicar);
})();
