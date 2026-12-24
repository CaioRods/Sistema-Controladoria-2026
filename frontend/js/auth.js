// =====================================================================
//  AUTENTICAÇÃO — Supabase Auth
//  Login, sessão, troca de senha e gestão de contas.
//  Carregar DEPOIS de supabase.js e config.js.
//
//  Cada pessoa entra com o nome de usuário de sempre ("Balanca"); por
//  baixo, o Supabase usa um e-mail interno ("balanca@controladoria-aw.local").
//  A mesma regra está em supabase/migrations/001_auth_perfis.sql
//  (função username_to_email). Se mudar uma, mude a outra.
//
//  Várias empresas (migração 004): cada empresa tem o seu domínio interno
//  ("balanca@acme.controladoria-aw.local"). A empresa vem do código digitado
//  na tela de login, do endereço (?empresa= ou subdomínio) ou da lembrada
//  neste computador (ver js/erp-tenant.js). Sem código = empresa padrão
//  (Wilson), com o domínio de sempre: ninguém da Wilson precisa mudar nada.
//
//  Acesso (migração 015, rodada 4): "Esqueci a senha" (link no e-mail de
//  contato, via /api/usuarios), nova senha ao voltar do link, Google e
//  Microsoft só para quem já é usuário (identidade ligada antes), registro
//  das entradas, prazo da sessão sem uso e evento 'aw:sair' antes de sair.
//  Sem a 015 tudo continua só com usuário e senha, como antes.
// =====================================================================

(function () {
    const EMAIL_DOMAIN = 'controladoria-aw.local';
    const MIN_PASSWORD = 6;
    // Último uso do sistema neste navegador: { t: ms, h: horas da empresa }.
    // Nome sem "aw_" de propósito: não entra na separação por empresa do erp-tenant.
    const USO_KEY = 'awAcessoUso';
    const ACESSO_SS = 'aw_acesso';
    const ERRO_SEM_PERFIL = 'Esta conta não está ligada a nenhum usuário. Peça ao administrador.';
    const PROVEDORES = { google: 'Google', azure: 'Microsoft' };

    function client() {
        if (!window.supabaseClient) throw new Error('Supabase não configurado.');
        return window.supabaseClient;
    }

    function usernameToEmail(username, dominio) {
        const base = (username || '')
            .trim()
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9._-]/g, '_');
        return `${base}@${dominio || EMAIL_DOMAIN}`;
    }

    const tenant = () => window.AWTenant || null;

    // Une o perfil oficial (papel/setor vêm do banco, não do navegador)
    // com os dados visuais salvos na lista de usuários (avatar, apelido...).
    function buildSessionUser(profile, usersBlob) {
        const extras = (usersBlob || []).find(
            u => u && u.username && u.username.toLowerCase() === profile.username.toLowerCase()
        ) || {};
        const { password, firstLogin, ...safeExtras } = extras;
        return {
            ...safeExtras,
            username: profile.username,
            role: profile.role,
            sector: profile.sector,
            subType: profile.sub_type || null,
            label: profile.label || safeExtras.label || `${profile.role} - ${profile.username}`,
            fullname: profile.full_name || safeExtras.fullname,
            mustChangePassword: !!profile.must_change_password
        };
    }

    async function fetchProfile(userId) {
        const { data, error } = await client()
            .from('profiles')
            .select('*')
            .eq('id', userId)
            .maybeSingle();
        if (error) throw error;
        return data;
    }

    async function fetchUsersBlob() {
        const { data } = await client()
            .from('app_data')
            .select('value')
            .eq('key', 'mapa_cego_users')
            .maybeSingle();
        return (data && Array.isArray(data.value)) ? data.value : [];
    }

    function friendlyError(err) {
        const msg = (err && err.message) || String(err || '');
        if (/invalid login credentials/i.test(msg)) return 'Usuário ou senha incorretos.';
        if (/password should be at least/i.test(msg)) return `A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`;
        if (/same.*password|should be different/i.test(msg)) return 'A nova senha precisa ser diferente da atual.';
        if (/failed to fetch|network/i.test(msg)) return 'Sem conexão com o servidor. Verifique a internet.';
        if (/somente leitura/i.test(msg)) return 'Esta empresa está em modo somente leitura (assinatura pendente). Fale com o responsável pela assinatura.';
        if (/signups? not allowed|signup is disabled|user not found|identity.*not.*linked/i.test(msg)) return ERRO_SEM_PERFIL;
        if (/identity is already linked|already linked to another user/i.test(msg)) return 'Esta conta do Google ou da Microsoft já está ligada a outro usuário.';
        if (/manual linking is disabled/i.test(msg)) return 'Ligar contas do Google ou da Microsoft ainda não está liberado neste servidor. Fale com o suporte.';
        if (/provider is not enabled|unsupported provider/i.test(msg)) return 'Este tipo de entrada não está liberado neste servidor. Fale com o suporte.';
        if (/expired|invalid.*(token|link)|otp/i.test(msg)) return 'O link venceu ou já foi usado. Peça outro em "Esqueci a senha".';
        return msg;
    }

    // Função ou tabela da migração ainda não existe no banco
    const semFuncao = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || e.code === 'PGRST205' || e.code === '42P01' || e.status === 404
        || /could not find the function|function .* does not exist|schema cache/i.test(String(e.message || '')));
    const comTempo = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), ms))]);
    const isDemo = () => !!(window.AWDemo && window.AWDemo.active);

    // ------------------------------------------------------------------
    // Prazo da sessão sem uso (tenants.sessao_horas, 015)
    // ------------------------------------------------------------------
    function lerUso() {
        try { const r = JSON.parse(localStorage.getItem(USO_KEY) || 'null'); return r && typeof r.t === 'number' ? r : null; } catch (e) { return null; }
    }
    // horas: undefined = mantém o prazo já guardado; 0/null = sem prazo
    function marcarUso(horas) {
        try {
            const r = lerUso() || {};
            if (horas !== undefined) r.h = Number(horas) > 0 ? Number(horas) : 0;
            r.t = Date.now();
            localStorage.setItem(USO_KEY, JSON.stringify(r));
        } catch (e) { /* sem armazenamento */ }
    }
    function sessaoVencida(agora) {
        const r = lerUso();
        if (!r || !(r.h > 0)) return false;
        return (agora || Date.now()) - r.t > r.h * 3600000;
    }
    // Painel do pátio (TV) aberto conta como uso: ninguém mexe nele, mas ele está em uso.
    const painelAberto = () => { try { const tv = document.getElementById('awxTv'); return !!(tv && !tv.hidden); } catch (e) { return false; } };
    // Na home: clique/tecla marca o uso (no máximo 1 vez por minuto) e, a cada
    // minuto, confere o prazo. Vencido: sai como o botão "Sair" faria.
    let vigiando = false;
    function vigiarUso(loginUrl) {
        if (vigiando || typeof document === 'undefined' || !document.addEventListener) return;
        vigiando = true;
        let ultimo = 0;
        const uso = () => { const t = Date.now(); if (t - ultimo > 60000) { ultimo = t; if (!sessaoVencida(t)) marcarUso(); } };
        ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(ev => document.addEventListener(ev, uso, { passive: true, capture: true }));
        setInterval(async () => {
            if (painelAberto()) { marcarUso(); return; }
            if (!sessaoVencida()) return;
            vigiando = false;
            if (typeof window.logout === 'function') { try { sessionStorage.setItem('aw_saida_motivo', 'expirou'); } catch (e) { /* segue */ } window.logout(); return; }
            try { await limparAoSair({ motivo: 'sessao_vencida' }); } catch (e) { /* segue */ }
            await signOut();
            window.location.href = String(loginUrl || '/login') + '?expirou=1';
        }, 60000);
    }

    // ------------------------------------------------------------------
    // Saída: avisa os módulos ('aw:sair'), espera até 2 s e apaga os bancos
    // locais (IndexedDB "aw-*"). Quem ainda tem algo a enviar pode pedir para
    // manter o seu banco: evento.detail.manter('aw-campo-...').
    // ------------------------------------------------------------------
    async function avisarSaida(motivo, ms) {
        const esperas = [];
        const manter = new Set();
        const detail = {
            motivo: motivo || 'sair',
            esperar(p) { if (p && typeof p.then === 'function') esperas.push(p); },
            manter(nome) { if (nome) manter.add(String(nome)); }
        };
        try { document.dispatchEvent(new CustomEvent('aw:sair', { detail })); } catch (e) { /* navegador antigo */ }
        if (esperas.length) {
            await Promise.race([
                Promise.all(esperas.map(p => Promise.resolve(p).catch(() => null))),
                new Promise(r => setTimeout(r, ms == null ? 2000 : ms))
            ]);
        }
        return manter;
    }
    function apagarBanco(nome) {
        return new Promise((resolve) => {
            let fim = false;
            const ok = (v) => { if (!fim) { fim = true; resolve(v); } };
            try {
                const r = window.indexedDB.deleteDatabase(nome);
                r.onsuccess = () => ok(true);
                r.onerror = () => ok(false);
                r.onblocked = () => ok(false);
            } catch (e) { ok(false); }
            setTimeout(() => ok(false), 1500);
        });
    }
    // Apaga os IndexedDB do sistema (nome começando com "aw-"), menos os de `manter`
    // e, se vier `exceto(nome)`, os que ela disser para deixar.
    async function apagarBancosLocais(manter, exceto) {
        const idb = window.indexedDB;
        if (!idb || typeof idb.databases !== 'function') return [];
        let lista = [];
        try { lista = await comTempo(idb.databases(), 1500); } catch (e) { return []; }
        const alvos = (lista || []).map(d => d && d.name).filter(n => typeof n === 'string' && n.startsWith('aw-')
            && !(manter && manter.has(n)) && !(typeof exceto === 'function' && exceto(n)));
        const res = await Promise.all(alvos.map(apagarBanco));
        return alvos.filter((n, i) => res[i]);
    }
    // Chamado pelo logout (ui-initialization.js) ANTES de AWAuth.signOut().
    // opts: { motivo: 'sair'|'trocar_empresa'|'sessao_vencida', exceto(nome) }
    async function limparAoSair(opts) {
        const o = opts || {};
        const manter = await avisarSaida(o.motivo || 'sair');
        const apagados = await apagarBancosLocais(manter, o.exceto);
        return { apagados, mantidos: [...manter] };
    }

    // ------------------------------------------------------------------
    // Registro da entrada e configuração de acesso da empresa (015)
    // ------------------------------------------------------------------
    // Devolve { permitido, motivo, metodos, sessao_horas, exigir_mfa, tem_mfa } ou null (sem a 015)
    async function registrarEntrada(metodo) {
        if (isDemo()) return null;
        try {
            const r = await comTempo(client().rpc('acesso_registrar', { p_metodo: metodo || 'senha' }), 8000);
            if (r && r.error) return null;
            const info = (r && r.data) || null;
            if (info && typeof info === 'object') {
                try { sessionStorage.setItem(ACESSO_SS, JSON.stringify(info)); } catch (e) { /* segue */ }
                return info;
            }
        } catch (e) { /* sem conexão ou sem a 015: segue como antes */ }
        return null;
    }

    // Métodos de entrada ligados na empresa (tela de login). Sem a 015: só senha.
    async function metodosLogin(slug) {
        try {
            const c = window.supabaseClient;
            if (!c || typeof c.rpc !== 'function' || isDemo()) return ['senha'];
            const r = await comTempo(c.rpc('acesso_metodos', { p_slug: String(slug || '').trim().toLowerCase() || null }), 6000);
            if (r && !r.error && Array.isArray(r.data)) return r.data.filter(m => m === 'senha' || PROVEDORES[m]);
        } catch (e) { /* sem conexão */ }
        return ['senha'];
    }

    // Configuração de acesso da empresa atual (null sem a 015)
    async function configAcesso() {
        try {
            const r = await comTempo(client().rpc('acesso_config'), 8000);
            if (r && !r.error && r.data && typeof r.data === 'object') return r.data;
        } catch (e) { /* segue */ }
        return null;
    }

    // ------------------------------------------------------------------
    // Esqueci a senha / nova senha
    // ------------------------------------------------------------------
    function urlApi(caminho) {
        const base = (typeof window.API_BASE_URL === 'string' && /^https?:/.test(window.API_BASE_URL) && window.location.protocol === 'file:') ? window.API_BASE_URL : '';
        return base + caminho;
    }
    // Sempre responde com a mesma mensagem (não revela se o usuário existe)
    async function recuperarSenha({ empresa, usuario }) {
        const sep = separarEmpresa(usuario, empresa);
        if (!sep.usuario) throw new Error('Informe o seu usuário.');
        if (isDemo()) throw new Error('No modo demonstração não há troca de senha.');
        let r;
        try {
            r = await comTempo(fetch(urlApi('/api/usuarios?acao=recuperar'), {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ empresa: sep.empresa || '', usuario: sep.usuario })
            }), 15000);
        } catch (e) { throw new Error('Sem conexão com o servidor. Verifique a internet.'); }
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error((j && j.erro) || 'Não foi possível pedir o link agora. Tente de novo em alguns minutos.');
        return (j && j.mensagem) || 'Se o usuário tiver um e-mail cadastrado, enviamos um link para criar uma senha nova.';
    }

    // Tela "nova senha" (voltando do link do e-mail): há sessão de recuperação?
    async function sessaoDeRecuperacao() {
        try {
            const { data } = await comTempo(client().auth.getSession(), 8000);
            return !!(data && data.session);
        } catch (e) { return false; }
    }
    async function definirNovaSenha(novaSenha) {
        if (!novaSenha || novaSenha.length < MIN_PASSWORD) throw new Error(`A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`);
        const { data } = await client().auth.getSession();
        if (!data || !data.session) throw new Error('O link venceu ou já foi usado. Peça outro em "Esqueci a senha".');
        const { error } = await client().auth.updateUser({ password: novaSenha });
        if (error) throw new Error(friendlyError(error));
        try { await client().rpc('clear_must_change'); } catch (e) { /* segue */ }
        // Sai: a pessoa entra de novo com o usuário e a senha nova (passa pelo 2FA e pelo registro)
        try { await client().auth.signOut(); } catch (e) { /* segue */ }
        return true;
    }

    // ------------------------------------------------------------------
    // Google e Microsoft (Supabase OAuth: 'google' e 'azure')
    // Só entra quem já tem a identidade LIGADA ao usuário (linkIdentity).
    // Nunca cria conta: sem perfil ativo, sai na hora.
    // ------------------------------------------------------------------
    function voltaDoProvedor(provedor, empresa, destino) {
        const u = new URL(destino || '/login', window.location.origin);
        u.searchParams.set('oauth', provedor);
        if (empresa) u.searchParams.set('empresa', empresa);
        return u.toString();
    }
    async function entrarComProvedor(provedor, empresa) {
        if (!PROVEDORES[provedor]) throw new Error('Tipo de entrada desconhecido.');
        const slug = String(empresa || '').trim().toLowerCase();
        try { sessionStorage.setItem('aw_oauth_empresa', slug); } catch (e) { /* segue */ }
        const { error } = await client().auth.signInWithOAuth({
            provider: provedor,
            options: { redirectTo: voltaDoProvedor(provedor, slug), scopes: provedor === 'azure' ? 'email' : undefined }
        });
        if (error) throw new Error(friendlyError(error));
    }
    // Chamado na tela de login quando volta do Google/Microsoft (?oauth=...)
    async function concluirOAuth(provedor, empresa) {
        const { data } = await client().auth.getSession();
        const session = data && data.session;
        if (!session) throw new Error('Não foi possível entrar com ' + (PROVEDORES[provedor] || 'o provedor') + '. Tente de novo.');
        await segundoFator();
        let profile = null;
        try { profile = await fetchProfile(session.user.id); } catch (e) { profile = null; }
        if (!profile || !profile.active) {
            try { await client().auth.signOut(); } catch (e) { /* segue */ }
            throw new Error(ERRO_SEM_PERFIL);
        }
        const info = await registrarEntrada(PROVEDORES[provedor] ? provedor : 'outro');
        if (info && info.permitido === false) {
            try { await client().auth.signOut(); } catch (e) { /* segue */ }
            throw new Error(info.motivo === 'metodo_desligado'
                ? 'A sua empresa não liberou a entrada com ' + (PROVEDORES[provedor] || 'este provedor') + '. Use o usuário e a senha.'
                : ERRO_SEM_PERFIL);
        }
        const slug = String(empresa || (sessionStorage.getItem('aw_oauth_empresa') || '')).trim().toLowerCase();
        try { sessionStorage.removeItem('aw_oauth_empresa'); } catch (e) { /* segue */ }
        const T = tenant();
        if (T && typeof T.aposLogin === 'function') {
            await T.aposLogin(slug);
            if (T.status === 'suspenso' && profile.role !== 'admin' && !T.isSuperAdmin) {
                await client().auth.signOut();
                T.aoSair();
                throw new Error('O acesso desta empresa está suspenso. Fale com o responsável pela assinatura.');
            }
        }
        marcarUso(info ? info.sessao_horas : undefined);
        const user = buildSessionUser(profile, await fetchUsersBlob());
        user.mustChangePassword = false; // quem entra pelo Google/Microsoft não usa a senha provisória
        sessionStorage.setItem('loggedInUser', JSON.stringify(user));
        return user;
    }

    // Perfil do próprio usuário: identidades ligadas e ligar/desligar
    async function identidades() {
        const a = client().auth;
        if (typeof a.getUserIdentities === 'function') {
            const r = await a.getUserIdentities();
            if (r.error) throw new Error(friendlyError(r.error));
            return (r.data && r.data.identities) || [];
        }
        const u = await a.getUser();
        return (u.data && u.data.user && u.data.user.identities) || [];
    }
    async function ligarProvedor(provedor) {
        if (!PROVEDORES[provedor]) throw new Error('Tipo de entrada desconhecido.');
        const a = client().auth;
        if (typeof a.linkIdentity !== 'function') throw new Error('Esta versão do sistema não liga contas. Atualize a página.');
        const destino = new URL(window.location.pathname || '/home', window.location.origin);
        destino.searchParams.set('ligado', provedor);
        const { error } = await a.linkIdentity({ provider: provedor, options: { redirectTo: destino.toString() } });
        if (error) throw new Error(friendlyError(error));
    }
    async function desligarProvedor(provedor) {
        const lista = await identidades();
        const id = lista.find(i => i.provider === provedor);
        if (!id) return false;
        if (lista.length < 2) throw new Error('Não dá para desligar a única forma de entrada.');
        const { error } = await client().auth.unlinkIdentity(id);
        if (error) throw new Error(friendlyError(error));
        return true;
    }

    // "Balanca@acme" também escolhe a empresa (útil sem subdomínio).
    function separarEmpresa(username, empresa) {
        let u = String(username || '').trim();
        let e = String(empresa || '').trim().toLowerCase();
        const m = /^(.+)@([a-z0-9][a-z0-9-]{1,38}[a-z0-9])$/i.exec(u);
        if (m && !e) { u = m[1]; e = m[2].toLowerCase(); }
        return { usuario: u, empresa: e };
    }

    // Pede o código de 6 dígitos numa janela simples (texto só por textContent).
    // Pode ser trocada por window.AWAuthPedirCodigo = async () => 'codigo'.
    function pedirCodigo(msgErro) {
        if (typeof window.AWAuthPedirCodigo === 'function') return Promise.resolve(window.AWAuthPedirCodigo(msgErro));
        return new Promise((resolve) => {
            const ov = document.createElement('div');
            ov.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px';
            const box = document.createElement('div');
            box.style.cssText = 'background:var(--bg-card,#fff);color:var(--text-main,#111);border:1px solid var(--border-color,#ccc);border-radius:6px;padding:18px;width:100%;max-width:340px;font-family:Inter,Arial,sans-serif';
            const t = document.createElement('div'); t.style.cssText = 'font-weight:700;font-size:15px;margin-bottom:6px'; t.textContent = 'Verificação em duas etapas';
            const p = document.createElement('div'); p.style.cssText = 'font-size:13px;margin-bottom:10px;color:var(--text-muted,#555)'; p.textContent = 'Digite o código de 6 dígitos do aplicativo autenticador.';
            const er = document.createElement('div'); er.style.cssText = 'font-size:12.5px;color:#b42318;margin-bottom:8px'; er.textContent = msgErro || '';
            const inp = document.createElement('input');
            inp.type = 'text'; inp.inputMode = 'numeric'; inp.autocomplete = 'one-time-code'; inp.maxLength = 6;
            inp.style.cssText = 'width:100%;box-sizing:border-box;font-size:18px;letter-spacing:4px;padding:8px;border:1px solid var(--border-color,#bbb);border-radius:4px;background:var(--bg-input,#fff);color:inherit;text-align:center';
            const bar = document.createElement('div'); bar.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:12px';
            const estiloBtn = 'padding:8px 14px;border-radius:4px;font:600 13px Inter,Arial,sans-serif;cursor:pointer;';
            const bc = document.createElement('button'); bc.type = 'button'; bc.textContent = 'Cancelar';
            bc.style.cssText = estiloBtn + 'background:transparent;color:inherit;border:1px solid var(--border-color,#bbb)';
            const bo = document.createElement('button'); bo.type = 'button'; bo.textContent = 'Confirmar';
            bo.style.cssText = estiloBtn + 'background:var(--primary,#c2413b);color:#fff;border:1px solid var(--primary,#c2413b)';
            const fim = (v) => { ov.remove(); resolve(v); };
            bc.onclick = () => fim(null);
            bo.onclick = () => fim(inp.value.replace(/\D/g, ''));
            inp.onkeydown = (e) => { if (e.key === 'Enter') bo.onclick(); if (e.key === 'Escape') bc.onclick(); };
            bar.append(bc, bo); box.append(t, p, er, inp, bar); ov.appendChild(box);
            (document.body || document.documentElement).appendChild(ov);
            setTimeout(() => inp.focus(), 30);
        });
    }

    async function segundoFator() {
        const m = client().auth && client().auth.mfa;
        if (!m || typeof m.getAuthenticatorAssuranceLevel !== 'function') return;
        let nivel;
        try { nivel = await m.getAuthenticatorAssuranceLevel(); } catch (e) { return; }
        const d = nivel && nivel.data;
        if (!d || d.nextLevel !== 'aal2' || d.currentLevel === 'aal2') return;
        let fator = null;
        try {
            const f = await m.listFactors();
            const lista = (f && f.data && (f.data.totp || f.data.all)) || [];
            fator = lista.find(x => x.status === 'verified') || null;
        } catch (e) { fator = null; }
        if (!fator) return;
        let erro = '';
        for (let tentativa = 0; tentativa < 5; tentativa++) {
            const codigo = await pedirCodigo(erro);
            if (codigo == null) {
                try { await client().auth.signOut(); } catch (e) { /* segue */ }
                throw new Error('Entrada cancelada: falta o código da verificação em duas etapas.');
            }
            if (!/^\d{6}$/.test(codigo)) { erro = 'O código tem 6 dígitos.'; continue; }
            const r = await m.challengeAndVerify({ factorId: fator.id, code: codigo });
            if (!r || !r.error) return;
            erro = 'Código incorreto ou vencido. Tente de novo.';
        }
        try { await client().auth.signOut(); } catch (e) { /* segue */ }
        throw new Error('Muitas tentativas com código errado. Entre de novo.');
    }

    // Entra e devolve o usuário da sessão (ou lança erro com mensagem amigável).
    // empresa: código da empresa (opcional; vazio = empresa padrão).
    // Dono do sistema (tabela platform_admins). Sem a 004 ou sem linha: false.
    async function ehDonoDoSistema(uid) {
        try {
            const r = await client().from('platform_admins').select('user_id').eq('user_id', uid).maybeSingle();
            return !!(r && !r.error && r.data);
        } catch (e) { return false; }
    }

    // opcoes.soDono: entrada pela tela do produto (sem empresa). Só o dono do
    // sistema passa; qualquer outra conta sai e recebe o pedido do código da empresa.
    async function signIn(username, password, empresa, opcoes) {
        const soDono = !!(opcoes && opcoes.soDono);
        const emailDireto = soDono && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(username || '').trim());
        const sep = emailDireto ? { usuario: String(username).trim().toLowerCase(), empresa: '' } : separarEmpresa(username, empresa);
        const T = tenant();
        let dominio = EMAIL_DOMAIN;
        let empresaPadrao = !sep.empresa;
        if (emailDireto) { /* e-mail completo: entra com ele mesmo */ }
        else if (T && typeof T.resolverLogin === 'function') {
            const info = await T.resolverLogin(sep.empresa);
            dominio = info.dominio || EMAIL_DOMAIN;
            empresaPadrao = !!info.padrao || dominio === EMAIL_DOMAIN;
        } else if (sep.empresa && sep.empresa !== 'wilson') {
            throw new Error('Este endereço ainda não aceita código de empresa.');
        }

        let { data, error } = await client().auth.signInWithPassword({
            email: emailDireto ? sep.usuario : usernameToEmail(sep.usuario, dominio),
            password
        });
        // Dono do sistema entrando numa empresa cliente com a própria conta
        // (ex.: empresa "graos-vale", usuário Admin): confere a conta do dono e
        // passa a atender a empresa informada.
        let donoNaEmpresa = false;
        if (error && !soDono && sep.empresa && !empresaPadrao && !emailDireto) {
            const d = await client().auth.signInWithPassword({ email: usernameToEmail(sep.usuario, EMAIL_DOMAIN), password });
            if (!d.error && d.data && d.data.user && await ehDonoDoSistema(d.data.user.id)) {
                const ent = await client().rpc('platform_entrar_empresa', { p_slug: sep.empresa });
                if (!ent.error) { data = d.data; error = null; donoNaEmpresa = true; }
            }
            if (error && !d.error) { try { await client().auth.signOut(); } catch (e) { /* segue */ } }
        } else if (!error && !soDono && await ehDonoDoSistema(data.user.id)) {
            // Dono entrando com o código da própria empresa (ou da padrão): volta a ela
            try { await client().rpc('platform_entrar_empresa', { p_slug: empresaPadrao ? null : sep.empresa }); } catch (e) { /* segue */ }
        }
        if (error) {
            if (soDono && !emailDireto) {
                const er = new Error('Usuário ou senha inválidos. Se a sua conta é de uma empresa cliente, informe o código da empresa.');
                er.code = 'precisa_empresa'; throw er;
            }
            throw new Error(friendlyError(error));
        }

        if (soDono) {
            const dono = await ehDonoDoSistema(data.user.id);
            if (!dono) {
                try { await client().auth.signOut(); } catch (e) { /* segue */ }
                const er = new Error('Informe o código da sua empresa.'); er.code = 'precisa_empresa'; throw er;
            }
            // Pela tela do produto: deixa de atender qualquer empresa e vai ao painel
            try { await client().rpc('platform_entrar_empresa', { p_slug: null }); } catch (e) { /* segue */ }
            const perfilDono = await fetchProfile(data.user.id);
            if (!perfilDono || !perfilDono.active) {
                // Dono sem perfil em empresa: entra só no painel do sistema
                await segundoFator();
                sessionStorage.setItem('aw_dono_sistema', '1');
                return { dono: true, semPerfil: true, username: sep.usuario };
            }
        }

        // Verificação em duas etapas: quem ativou o aplicativo autenticador
        // confirma o código ANTES de baixar os dados (o banco só libera com aal2).
        await segundoFator();

        const profile = await fetchProfile(data.user.id);
        if (!profile || !profile.active) {
            await client().auth.signOut();
            throw new Error('Conta desativada ou sem perfil. Fale com o administrador.');
        }

        // Empresa da sessão (e limpeza de dados de outra empresa neste navegador)
        if (T && typeof T.aposLogin === 'function') {
            await T.aposLogin(sep.empresa);
            if (T.status === 'suspenso' && profile.role !== 'admin' && !T.isSuperAdmin) {
                await client().auth.signOut();
                T.aoSair();
                throw new Error('O acesso desta empresa está suspenso. Fale com o responsável pela assinatura.');
            }
        }

        // Registro da entrada e prazo da sessão (015). Sem a 015: null, segue como antes.
        const info = await registrarEntrada('senha');
        if (info && info.permitido === false && info.motivo === 'sem_perfil') {
            await client().auth.signOut();
            throw new Error('Conta desativada ou sem perfil. Fale com o administrador.');
        }
        marcarUso(info ? info.sessao_horas : 0);

        const user = buildSessionUser(profile, await fetchUsersBlob());
        sessionStorage.setItem('loggedInUser', JSON.stringify(user));
        if (soDono) { sessionStorage.setItem('aw_dono_sistema', '1'); return Object.assign({ dono: true }, user); }
        if (donoNaEmpresa) { try { sessionStorage.setItem('aw_suporte', sep.empresa); } catch (e) { /* segue */ } }
        return user;
    }

    // Confere se ainda existe sessão válida no Supabase. Se não houver,
    // limpa a sessão local e manda para o login.
    async function requireSession(loginUrl) {
        try {
            // Prazo da empresa sem uso (015): encerra e volta ao login avisando
            if (sessaoVencida()) {
                try { await limparAoSair({ motivo: 'sessao_vencida' }); } catch (e) { /* segue */ }
                await signOut();
                const destino = String(loginUrl || '/login');
                window.location.href = destino + (destino.includes('?') ? '&' : '?') + 'expirou=1';
                return null;
            }
            const { data } = await client().auth.getSession();
            const session = data && data.session;
            if (!session) throw new Error('sem sessão');
            marcarUso();
            vigiarUso(loginUrl);

            const profile = await fetchProfile(session.user.id);
            if (!profile || !profile.active) throw new Error('perfil inativo');
            const T = tenant();
            if (T && T.ready) await T.ready;
            if (T && T.status === 'suspenso' && profile.role !== 'admin' && !T.isSuperAdmin) {
                try { await client().auth.signOut(); } catch (e) { /* segue */ }
                if (typeof T.aoSair === 'function') T.aoSair();
                throw new Error('empresa suspensa');
            }

            // Corrige papel/setor caso alguém tenha mexido no sessionStorage.
            const stored = JSON.parse(sessionStorage.getItem('loggedInUser') || 'null');
            const fresh = buildSessionUser(profile, []);
            const merged = { ...(stored || {}), ...fresh };
            const tampered = !stored
                || stored.username !== fresh.username
                || stored.role !== fresh.role
                || stored.sector !== fresh.sector
                || (stored.subType || null) !== fresh.subType;
            sessionStorage.setItem('loggedInUser', JSON.stringify(merged));
            return { user: merged, reloadNeeded: tampered };
        } catch (e) {
            sessionStorage.removeItem('loggedInUser');
            window.location.href = loginUrl;
            return null;
        }
    }

    // Sai e tira do navegador os dados da empresa (computador compartilhado).
    // Alterações ainda não enviadas ficam guardadas para a próxima entrada.
    async function signOut() {
        try { await client().auth.signOut(); } catch (e) { /* segue mesmo offline */ }
        sessionStorage.removeItem('loggedInUser');
        sessionStorage.removeItem('aw_token');
        try { sessionStorage.removeItem(ACESSO_SS); localStorage.removeItem(USO_KEY); } catch (e) { /* segue */ }
        try { const T = tenant(); if (T && typeof T.aoSair === 'function') T.aoSair(); } catch (e) { /* segue */ }
    }

    // Troca a própria senha. Se currentPassword vier, confere antes.
    async function changeOwnPassword(newPassword, currentPassword) {
        if (!newPassword || newPassword.length < MIN_PASSWORD) {
            throw new Error(`A senha precisa ter pelo menos ${MIN_PASSWORD} caracteres.`);
        }
        const { data: sess } = await client().auth.getSession();
        const email = sess && sess.session && sess.session.user.email;
        if (!email) throw new Error('Sessão expirada. Entre novamente.');

        if (currentPassword !== undefined) {
            const { error: checkErr } = await client().auth.signInWithPassword({ email, password: currentPassword });
            if (checkErr) throw new Error('Senha atual incorreta.');
        }

        const { error } = await client().auth.updateUser({ password: newPassword });
        if (error) throw new Error(friendlyError(error));

        await client().rpc('clear_must_change');
        const stored = JSON.parse(sessionStorage.getItem('loggedInUser') || 'null');
        if (stored) {
            stored.mustChangePassword = false;
            sessionStorage.setItem('loggedInUser', JSON.stringify(stored));
        }
    }

    // Cria ou edita uma conta (admin, ou encarregado no próprio setor).
    async function saveUser({ username, password, role, sector, subType, label, fullName }) {
        const { error } = await client().rpc('admin_save_user', {
            p_username: username,
            p_password: password || null,
            p_role: role || 'user',
            p_sector: sector || 'conferente',
            p_sub_type: subType || null,
            p_label: label || null,
            p_full_name: fullName || null
        });
        if (error) throw new Error(friendlyError(error));
    }

    async function deleteUser(username) {
        const { error } = await client().rpc('admin_delete_user', { p_username: username });
        if (error) throw new Error(friendlyError(error));
    }

    async function listProfiles() {
        const { data, error } = await client()
            .from('profiles')
            .select('username, role, sector, sub_type, label, full_name, active, must_change_password, created_at')
            .order('username');
        if (error) throw new Error(friendlyError(error));
        return data || [];
    }

    // empresa: código da empresa (vazio = empresa padrão). Sem a migração 004
    // o banco só conhece os 5 campos antigos: manda sem a empresa.
    async function requestAccess({ fullName, displayName, username, roleRequested, sectorRequested, empresa }) {
        const args = {
            p_full_name: fullName,
            p_display_name: displayName || null,
            p_username: username,
            p_role_requested: roleRequested || null,
            p_sector_requested: sectorRequested || null
        };
        const slug = String(empresa || '').trim().toLowerCase();
        let { error } = await client().rpc('request_access', slug ? Object.assign({ p_tenant_slug: slug }, args) : args);
        if (error && slug && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''))) {
            if (slug !== 'wilson') throw new Error('Empresa não encontrada. Confira o código da empresa.');
            ({ error } = await client().rpc('request_access', args));
        }
        if (error) throw new Error(friendlyError(error));
    }

    async function listAccessRequests() {
        const { data, error } = await client()
            .from('access_requests')
            .select('*')
            .eq('status', 'pending')
            .order('created_at');
        if (error) throw new Error(friendlyError(error));
        return data || [];
    }

    async function setAccessRequestStatus(id, status) {
        const { error } = await client()
            .from('access_requests')
            .update({ status })
            .eq('id', id);
        if (error) throw new Error(friendlyError(error));
    }

    window.AWAuth = {
        MIN_PASSWORD,
        usernameToEmail,
        separarEmpresa,
        signIn,
        signOut,
        requireSession,
        changeOwnPassword,
        saveUser,
        deleteUser,
        listProfiles,
        requestAccess,
        listAccessRequests,
        setAccessRequestStatus,
        // acesso (015)
        PROVEDORES,
        ERRO_SEM_PERFIL,
        recuperarSenha,
        sessaoDeRecuperacao,
        definirNovaSenha,
        metodosLogin,
        configAcesso,
        registrarEntrada,
        entrarComProvedor,
        concluirOAuth,
        identidades,
        ligarProvedor,
        desligarProvedor,
        marcarUso,
        sessaoVencida,
        limparAoSair,
        apagarBancosLocais,
        acessoDaSessao: () => { try { return JSON.parse(sessionStorage.getItem(ACESSO_SS) || 'null'); } catch (e) { return null; } }
    };
})();
