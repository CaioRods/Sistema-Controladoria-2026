// =====================================================================
//  TELA DE LOGIN — Controladoria AW
//  O login é feito pelo Supabase Auth (ver js/auth.js).
//  Não existem mais senhas no código nem contas de acesso rápido.
//
//  Empresa (multiempresa, migração 004): o código da empresa vem do
//  endereço (?empresa= ou subdomínio), do que ficou lembrado neste
//  computador, ou de "Entrar em outra empresa". Sem código = empresa padrão
//  (a Wilson entra como sempre, sem digitar nada). Se o banco ainda não tem
//  a 004, a opção nem aparece.
//
//  Acesso (migração 015): "Esqueci a senha", tela de senha nova ao voltar
//  do link (?redefinir=1), botões do Google/Microsoft só quando a empresa
//  ligou (acesso_metodos) e a volta deles (?oauth=google|azure). Sem a 015,
//  a tela fica igual a antes (só usuário e senha).
// =====================================================================

let loginEmAndamento = false;

function setLoginBusy(busy) {
    loginEmAndamento = busy;
    const btn = document.getElementById('btnEntrar');
    if (btn) {
        btn.disabled = busy;
        btn.textContent = busy ? 'ENTRANDO...' : 'ENTRAR';
    }
}

async function fazerLogin() {
    if (loginEmAndamento) return;

    const userIn = document.getElementById('loginUser').value.trim();
    const passIn = document.getElementById('loginPass').value;
    const empIn = empresaAtual();

    if (!userIn || !passIn) {
        alert('Preencha usuário e senha.');
        return;
    }

    if (!window.AWAuth) {
        alert('ERRO: Sistema de login não carregou. Recarregue a página.');
        return;
    }

    setLoginBusy(true);
    try {
        const user = await window.AWAuth.signIn(userIn, passIn, empIn);
        if (user.mustChangePassword) {
            sessionStorage.setItem('must_change_pw', user.username);
        } else {
            sessionStorage.removeItem('must_change_pw');
        }
        irParaHome();
    } catch (e) {
        document.getElementById('loginPass').value = '';
        alert('ERRO: ' + e.message);
    } finally {
        setLoginBusy(false);
    }
}

// Volta para a página de onde a pessoa veio (só caminhos internos do Modo campo); senão, a home
function destinoDepoisDoLogin() {
    try {
        const v = new URL(window.location.href).searchParams.get('volta') || '';
        if (/^\/campo(\/|\?|$)/.test(v)) return v;
    } catch (e) { /* endereço estranho: vai para a home */ }
    return '/home';
}

function irParaHome() {
    if (window.location.protocol === 'file:') {
        window.location.href = 'home.html';
    } else {
        window.location.href = destinoDepoisDoLogin();
    }
}

// --- EMPRESA ---

let empresaUi = null;   // { box, nome, campo, input } quando a opção está na tela

function empresaAtual() {
    if (empresaUi && empresaUi.input) return empresaUi.input.value.trim().toLowerCase();
    return (window.AWTenant && window.AWTenant.slugLogin && window.AWTenant.slugLogin()) || '';
}

function montarEmpresaUi() {
    const T = window.AWTenant;
    const userField = document.getElementById('loginUser');
    if (!T || !userField || document.getElementById('awEmpresaBox')) return;
    const label = document.querySelector('label[for="loginUser"]');
    const anchor = label || userField.closest('.auth-field') || userField;

    if (!document.getElementById('awEmpresaCss')) {
        const css = document.createElement('style');
        css.id = 'awEmpresaCss';
        css.textContent = '.aw-emp{margin:0 0 10px;font-size:12px}'
            + '.aw-emp-linha{display:flex;align-items:center;gap:6px;flex-wrap:wrap;color:var(--text-muted,#6b6b6b)}'
            + '.aw-emp-linha b{color:var(--text-main,inherit)}'
            + '.aw-emp a{cursor:pointer;color:var(--soft-red,#c2413b);text-decoration:underline}'
            + '.aw-emp-dica{display:block;margin-top:4px;color:var(--text-muted,#6b6b6b)}'
            + 'body.dark-mode .aw-emp a{color:var(--soft-red,#d9645d)}';
        document.head.appendChild(css);
    }

    const box = document.createElement('div');
    box.id = 'awEmpresaBox';
    box.className = 'aw-emp';
    box.innerHTML = '<div class="aw-emp-linha" id="awEmpresaLinha"></div>'
        + '<div id="awEmpresaCampo" hidden>'
        + '<label class="auth-label" for="loginEmpresa">Código da empresa</label>'
        + '<div class="auth-field"><i class="fas fa-building"></i>'
        + '<input type="text" id="loginEmpresa" placeholder="Ex.: minhaempresa" autocomplete="organization" autocapitalize="none" spellcheck="false" maxlength="40"></div>'
        + '<small class="aw-emp-dica">Informado pela sua empresa. Deixe em branco para a empresa padrão.</small>'
        + '</div>';
    anchor.parentNode.insertBefore(box, anchor);

    const linha = box.querySelector('#awEmpresaLinha');
    const campo = box.querySelector('#awEmpresaCampo');
    const input = box.querySelector('#loginEmpresa');
    empresaUi = { box, linha, campo, input };
    const travado = !!(T.slugTravado && T.slugTravado());
    input.value = T.slugLogin() || '';
    if (travado) input.readOnly = true;

    function mostrarLinha(nome) {
        linha.textContent = '';
        if (nome) {
            const i = document.createElement('i'); i.className = 'fas fa-building';
            const t = document.createElement('span'); t.textContent = 'Empresa: ';
            const b = document.createElement('b'); b.textContent = nome;
            t.appendChild(b);
            linha.appendChild(i); linha.appendChild(t);
        }
        if (!travado) {
            const a = document.createElement('a');
            a.textContent = nome ? 'trocar' : 'Entrar em outra empresa';
            a.onclick = () => { campo.hidden = false; a.remove(); input.focus(); input.select(); };
            linha.appendChild(a);
        }
    }

    async function conferirNome() {
        const slug = input.value.trim().toLowerCase();
        atualizarMetodos();
        if (!slug) { mostrarLinha(''); return; }
        try {
            const info = await T.resolverLogin(slug);
            mostrarLinha(info.nome);
            input.setCustomValidity('');
        } catch (e) {
            mostrarLinha('');
            campo.hidden = false;
            input.setCustomValidity(e.message);
        }
    }
    input.addEventListener('change', conferirNome);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') fazerLogin(); });
    conferirNome();
}

// --- AVISOS NA TELA ---

function avisoLogin(msg, tipo) {
    const el = document.getElementById('awLoginAviso');
    if (!el) { if (msg) alert(msg); return; }
    el.textContent = msg || '';
    el.className = 'aw-login-aviso' + (tipo ? ' ' + tipo : '');
    el.hidden = !msg;
}

function parametros() {
    const q = new URLSearchParams(window.location.search || '');
    // erros do Supabase Auth podem vir na query ou no fragmento (#error_description=...)
    const h = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
    return {
        q,
        erro: q.get('error_description') || h.get('error_description') || q.get('error') || h.get('error') || '',
        tipoHash: h.get('type') || ''
    };
}

// Tira os parâmetros de volta (redefinir, oauth, erro) do endereço, sem recarregar
function limparEndereco() {
    try {
        const u = new URL(window.location.href);
        ['redefinir', 'convite', 'oauth', 'expirou', 'error', 'error_code', 'error_description'].forEach(k => u.searchParams.delete(k));
        u.hash = '';
        window.history.replaceState(null, '', u.pathname + (u.search || ''));
    } catch (e) { /* navegador antigo */ }
}

// --- ESQUECI A SENHA ---

function abrirRecuperar() {
    const m = document.getElementById('modalRecuperar');
    if (!m) return;
    const u = document.getElementById('recUser');
    const atual = document.getElementById('loginUser');
    if (u && atual && atual.value.trim() && !u.value) u.value = atual.value.trim();
    const msg = document.getElementById('recMsg'); if (msg) { msg.textContent = ''; msg.className = 'aw-acesso-msg'; }
    m.style.display = 'flex';
    setTimeout(() => { if (u) u.focus(); }, 30);
}

function fecharRecuperar() {
    const m = document.getElementById('modalRecuperar');
    if (m) m.style.display = 'none';
}

async function enviarRecuperacao(e) {
    if (e) e.preventDefault();
    const u = document.getElementById('recUser');
    const msg = document.getElementById('recMsg');
    const btn = document.getElementById('btnRecuperar');
    const usuario = u ? u.value.trim() : '';
    if (!usuario) { msg.textContent = 'Informe o seu usuário.'; return; }
    if (!window.AWAuth || typeof window.AWAuth.recuperarSenha !== 'function') { msg.textContent = 'O sistema de login não carregou. Recarregue a página.'; return; }
    btn.disabled = true;
    msg.className = 'aw-acesso-msg';
    msg.textContent = 'Enviando...';
    try {
        const texto = await window.AWAuth.recuperarSenha({ empresa: empresaAtual(), usuario });
        msg.className = 'aw-acesso-msg ok';
        msg.textContent = texto;
    } catch (err) {
        msg.className = 'aw-acesso-msg';
        msg.textContent = err.message || String(err);
    } finally {
        btn.disabled = false;
    }
}

// --- SENHA NOVA (volta do link) ---

function abrirNovaSenha(convite) {
    const m = document.getElementById('modalNovaSenha');
    if (!m) return;
    if (convite) {
        const t = document.getElementById('nsTitulo'); if (t) t.textContent = 'Criar a sua senha';
        const d = document.getElementById('nsDica'); if (d) d.textContent = 'Bem-vindo. Escolha a sua senha. Depois entre com o seu usuário e esta senha.';
    }
    m.style.display = 'flex';
    setTimeout(() => { const i = document.getElementById('nsSenha'); if (i) i.focus(); }, 30);
}

async function fecharNovaSenha() {
    const m = document.getElementById('modalNovaSenha');
    if (m) m.style.display = 'none';
    // Cancelou: não deixa a sessão do link aberta neste navegador
    try { if (window.supabaseClient) await window.supabaseClient.auth.signOut(); } catch (e) { /* segue */ }
}

async function salvarNovaSenha(e) {
    if (e) e.preventDefault();
    const a = document.getElementById('nsSenha').value;
    const b = document.getElementById('nsSenha2').value;
    const msg = document.getElementById('nsMsg');
    const btn = document.getElementById('btnNovaSenha');
    const min = (window.AWAuth && window.AWAuth.MIN_PASSWORD) || 6;
    msg.className = 'aw-acesso-msg';
    if (a.length < min) { msg.textContent = 'A senha precisa ter pelo menos ' + min + ' caracteres.'; return; }
    if (a !== b) { msg.textContent = 'As duas senhas não são iguais.'; return; }
    btn.disabled = true;
    msg.textContent = 'Salvando...';
    try {
        await window.AWAuth.definirNovaSenha(a);
        document.getElementById('formNovaSenha').reset();
        const m = document.getElementById('modalNovaSenha'); if (m) m.style.display = 'none';
        avisoLogin('Senha criada. Agora entre com o seu usuário e a senha nova.', 'ok');
        const p = document.getElementById('loginPass'); if (p) p.focus();
    } catch (err) {
        msg.textContent = err.message || String(err);
    } finally {
        btn.disabled = false;
    }
}

// --- GOOGLE / MICROSOFT ---

let metodosPedido = 0;
async function atualizarMetodos() {
    const box = document.getElementById('awOauth');
    if (!box || !window.AWAuth || typeof window.AWAuth.metodosLogin !== 'function') return;
    const pedido = ++metodosPedido;
    let metodos = ['senha'];
    try { metodos = await window.AWAuth.metodosLogin(empresaAtual()); } catch (e) { metodos = ['senha']; }
    if (pedido !== metodosPedido) return; // chegou uma resposta mais nova
    let algum = false;
    box.querySelectorAll('[data-oauth]').forEach(b => {
        const ligado = metodos.includes(b.dataset.oauth);
        b.hidden = !ligado;
        if (ligado) algum = true;
    });
    box.hidden = !algum;
}

async function entrarOauth(provedor, btn) {
    if (loginEmAndamento) return;
    if (btn) btn.disabled = true;
    try {
        await window.AWAuth.entrarComProvedor(provedor, empresaAtual());
        // o navegador vai para o Google/Microsoft
    } catch (e) {
        avisoLogin(e.message || String(e), 'erro');
        if (btn) btn.disabled = false;
    }
}

async function voltaDoOauth(provedor) {
    avisoLogin('Conferindo a sua conta...', '');
    setLoginBusy(true);
    try {
        const user = await window.AWAuth.concluirOAuth(provedor, empresaAtual());
        if (user.mustChangePassword) sessionStorage.setItem('must_change_pw', user.username);
        else sessionStorage.removeItem('must_change_pw');
        irParaHome();
        return true;
    } catch (e) {
        avisoLogin(e.message || String(e), 'erro');
        return false;
    } finally {
        setLoginBusy(false);
    }
}

// --- SOLICITAR ACESSO ---

function abrirRegistro() {
    document.getElementById('modalRegistro').style.display = 'flex';
}

function fecharRegistro() {
    document.getElementById('modalRegistro').style.display = 'none';
}

// --- INICIALIZAÇÃO ---

document.addEventListener('DOMContentLoaded', async () => {
    // Limpa restos do sistema antigo, que guardava senhas no navegador.
    localStorage.removeItem('mapa_cego_users');
    localStorage.removeItem('account_requests');
    Object.keys(sessionStorage)
        .filter(k => k.startsWith('aw_login_cache'))
        .forEach(k => sessionStorage.removeItem(k));

    // Enter no campo de senha faz login.
    ['loginUser', 'loginPass'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('keydown', e => {
                if (e.key === 'Enter') fazerLogin();
            });
        }
    });

    // Opção de empresa: só aparece se o banco já tem várias empresas (004)
    if (window.AWTenant && typeof window.AWTenant.multiempresaDisponivel === 'function') {
        // código já conhecido (URL, subdomínio ou lembrado): mostra na hora
        if (window.AWTenant.slugLogin()) montarEmpresaUi();
        else window.AWTenant.multiempresaDisponivel().then(ok => { if (ok) montarEmpresaUi(); }).catch(() => {});
    }

    // Acesso (015): botões, formulários e as voltas dos links
    const fr = document.getElementById('formRecuperar');
    if (fr) fr.addEventListener('submit', enviarRecuperacao);
    const fn = document.getElementById('formNovaSenha');
    if (fn) fn.addEventListener('submit', salvarNovaSenha);
    document.querySelectorAll('#awOauth [data-oauth]').forEach(b => b.addEventListener('click', () => entrarOauth(b.dataset.oauth, b)));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') { fecharRecuperar(); } });
    atualizarMetodos();

    let naoRedirecionar = false;
    const P = parametros();
    const provedorVolta = P.q.get('oauth');
    const veioDoLink = P.q.get('redefinir') === '1' || P.tipoHash === 'recovery' || P.tipoHash === 'invite';
    if (P.q.get('expirou') === '1') avisoLogin('A sua sessão terminou por falta de uso. Entre de novo.', '');
    if (P.erro) {
        const amigavel = /signups? not allowed|signup is disabled|user not found/i.test(P.erro)
            ? ((window.AWAuth && window.AWAuth.ERRO_SEM_PERFIL) || 'Esta conta não está ligada a nenhum usuário. Peça ao administrador.')
            : /expired|invalid/i.test(P.erro) ? 'O link venceu ou já foi usado. Peça outro em "Esqueci a senha".'
                : 'Não foi possível entrar: ' + P.erro;
        avisoLogin(amigavel, 'erro');
        try { if (window.supabaseClient) await window.supabaseClient.auth.signOut(); } catch (e) { /* segue */ }
        limparEndereco();
    } else if (veioDoLink && window.AWAuth && typeof window.AWAuth.sessaoDeRecuperacao === 'function') {
        const ok = await window.AWAuth.sessaoDeRecuperacao();
        limparEndereco();
        if (ok) abrirNovaSenha(P.q.get('convite') === '1' || P.tipoHash === 'invite');
        else avisoLogin('O link venceu ou já foi usado. Peça outro em "Esqueci a senha".', 'erro');
        naoRedirecionar = true;
    } else if (provedorVolta && window.AWAuth && typeof window.AWAuth.concluirOAuth === 'function') {
        limparEndereco();
        if (await voltaDoOauth(provedorVolta)) return;
    } else if (P.q.get('expirou')) {
        limparEndereco();
    }

    // Já está logado? Vai direto para o sistema.
    if (window.supabaseClient && !naoRedirecionar) {
        try {
            const { data } = await window.supabaseClient.auth.getSession();
            if (data && data.session && sessionStorage.getItem('loggedInUser')) {
                irParaHome();
                return;
            }
        } catch (e) { /* segue para o login */ }
    }

    const formRegistro = document.getElementById('formRegistro');
    if (formRegistro) {
        formRegistro.addEventListener('submit', async (e) => {
            e.preventDefault();
            const fullName = document.getElementById('regNome').value.trim();
            const displayEl = document.getElementById('regDisplay');
            const displayName = displayEl && displayEl.value.trim() ? displayEl.value.trim() : fullName;
            const username = document.getElementById('regUser').value.trim();
            const roleRequested = document.getElementById('regType').value;
            const sectorRequested = document.getElementById('regSetor').value;

            try {
                await window.AWAuth.requestAccess({ fullName, displayName, username, roleRequested, sectorRequested, empresa: empresaAtual() });
                alert('Solicitação enviada! O encarregado vai criar sua conta e te passar uma senha provisória.');
                formRegistro.reset();
                fecharRegistro();
            } catch (err) {
                alert('ERRO: Não foi possível enviar a solicitação. ' + err.message);
            }
        });
    }
});
