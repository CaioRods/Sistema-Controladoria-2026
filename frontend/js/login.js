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

function irParaHome() {
    if (window.location.protocol === 'file:') {
        window.location.href = 'home.html';
    } else {
        window.location.href = '/home';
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

    // Já está logado? Vai direto para o sistema.
    if (window.supabaseClient) {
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
