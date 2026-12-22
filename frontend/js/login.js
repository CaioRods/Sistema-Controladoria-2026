// =====================================================================
//  TELA DE LOGIN — Controladoria AW
//  O login é feito pelo Supabase Auth (ver js/auth.js).
//  Não existem mais senhas no código nem contas de acesso rápido.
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
        const user = await window.AWAuth.signIn(userIn, passIn);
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
                await window.AWAuth.requestAccess({ fullName, displayName, username, roleRequested, sectorRequested });
                alert('Solicitação enviada! O encarregado vai criar sua conta e te passar uma senha provisória.');
                formRegistro.reset();
                fecharRegistro();
            } catch (err) {
                alert('ERRO: Não foi possível enviar a solicitação. ' + err.message);
            }
        });
    }
});
