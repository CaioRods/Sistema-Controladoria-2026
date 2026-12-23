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
// =====================================================================

(function () {
    const EMAIL_DOMAIN = 'controladoria-aw.local';
    const MIN_PASSWORD = 6;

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
        return msg;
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
    async function signIn(username, password, empresa) {
        const sep = separarEmpresa(username, empresa);
        const T = tenant();
        let dominio = EMAIL_DOMAIN;
        if (T && typeof T.resolverLogin === 'function') {
            const info = await T.resolverLogin(sep.empresa);
            dominio = info.dominio || EMAIL_DOMAIN;
        } else if (sep.empresa && sep.empresa !== 'wilson') {
            throw new Error('Este endereço ainda não aceita código de empresa.');
        }

        const { data, error } = await client().auth.signInWithPassword({
            email: usernameToEmail(sep.usuario, dominio),
            password
        });
        if (error) throw new Error(friendlyError(error));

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

        const user = buildSessionUser(profile, await fetchUsersBlob());
        sessionStorage.setItem('loggedInUser', JSON.stringify(user));
        return user;
    }

    // Confere se ainda existe sessão válida no Supabase. Se não houver,
    // limpa a sessão local e manda para o login.
    async function requireSession(loginUrl) {
        try {
            const { data } = await client().auth.getSession();
            const session = data && data.session;
            if (!session) throw new Error('sem sessão');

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
        setAccessRequestStatus
    };
})();
