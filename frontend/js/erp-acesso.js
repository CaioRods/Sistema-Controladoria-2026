// =========================================================================
// CONTROLADORIA AW - ACESSOS (rodada 4, tópico ACESSO)
//
// Tela "Acessos" (menu depois de Configurações), feita com AW.setores.tela:
//   - Meu acesso (todos): usuário e senha, Google, Microsoft (ligar/desligar
//     com auth.linkIdentity), e-mail de contato (para "Esqueci a senha") e a
//     verificação em duas etapas.
//   - Usuários (admin): e-mail de contato de cada um e "Convidar por e-mail"
//     (/api/usuarios?acao=convidar).
//   - Entradas (admin): últimos logins (quando, quem, método, IP, navegador).
//   - Configurar (admin): métodos de entrada da empresa, prazo da sessão sem
//     uso e 2FA obrigatório para todos.
//
// E, para todo mundo: se a empresa exige 2FA e a pessoa ainda não ativou, abre
// a ativação obrigatória (a mesma janela do AW.perm.mfa).
//
// Precisa da migração 015 (detecta por aw_acesso_versao). Sem ela, na
// demonstração ou na prévia, a tela só explica o que falta e nada muda.
//
//   AW.acesso = { pronto, disponivel(), config(), recarregar(), convidar(dados),
//                 salvarEmail(usuario, email), salvarConfig(p) }
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function () {
    'use strict';
    const W = window, D = document;
    const AW = W.AW = W.AW || {};
    if (AW.acesso) return;

    const $ = (id) => D.getElementById(id);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const client = () => W.supabaseClient || null;
    const isDemo = () => !!(W.AWDemo && W.AWDemo.active);
    const toast = (m, t) => { try { if (AW.toast) return AW.toast(m, t); } catch (e) { /* segue */ } console.log('[Acessos]', m); };
    const me = () => W.loggedUser || {};
    const isAdmin = () => {
        try { if (AW.perm && typeof AW.perm.isAdmin === 'function') return !!AW.perm.isAdmin(me()); } catch (e) { /* segue */ }
        return me().role === 'admin' || !!W.isAdmin;
    };
    const comTempo = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), ms))]);
    const semFuncao = (e) => !!e && (e.code === 'PGRST202' || e.code === '42883' || e.code === 'PGRST205' || e.code === '42P01' || e.code === '42703' || e.status === 404
        || /could not find|does not exist|schema cache/i.test(String(e.message || '')));
    const PROV = { google: { t: 'Google', i: 'fa-google' }, azure: { t: 'Microsoft', i: 'fa-microsoft' } };
    const METODO_TXT = { senha: 'Usuário e senha', google: 'Google', azure: 'Microsoft', recuperar: 'Pedido de senha nova', convite: 'Convite', outro: 'Outro' };
    const fmtDT = (s) => {
        if (!s) return '---';
        try { return new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return String(s); }
    };
    const navegador = (ua) => {
        const u = String(ua || '');
        if (!u) return '---';
        const nav = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Chrome\//.test(u) ? 'Chrome' : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : /Electron/.test(u) ? 'Aplicativo' : 'Outro';
        const so = /Windows/.test(u) ? 'Windows' : /Android/.test(u) ? 'Android' : /iPhone|iPad/.test(u) ? 'iOS' : /Mac OS/.test(u) ? 'macOS' : /Linux/.test(u) ? 'Linux' : '';
        return nav + (so ? ' · ' + so : '');
    };

    // ---------------------------------------------------------------------
    // Detecção da 015
    // ---------------------------------------------------------------------
    let versao = null;           // null = não sabe; 0 = sem a 015; 15 = aplicada
    let detectando = null;
    function detectar() {
        if (detectando) return detectando;
        detectando = (async () => {
            const c = client();
            if (!c || typeof c.rpc !== 'function' || isDemo() || location.protocol === 'file:') { versao = 0; return 0; }
            try {
                const r = await comTempo(c.rpc('aw_acesso_versao'), 6000);
                versao = (r && !r.error && Number(r.data) >= 15) ? Number(r.data) : 0;
            } catch (e) { versao = 0; }
            return versao;
        })();
        return detectando;
    }
    const disponivel = () => versao >= 15;

    // ---------------------------------------------------------------------
    // Dados
    // ---------------------------------------------------------------------
    const est = { cfg: null, meuEmail: null, emailColuna: true, ids: null, logins: [], usuarios: [], carregadoEm: {}, erro: '' };

    async function config() {
        if (!disponivel()) return null;
        try {
            const r = await comTempo(client().rpc('acesso_config'), 8000);
            if (r && !r.error && r.data) est.cfg = r.data;
        } catch (e) { /* mantém o último */ }
        return est.cfg;
    }

    async function carregarMeu() {
        est.erro = '';
        const c = client();
        try {
            const { data } = await c.auth.getUser();
            const uid = data && data.user && data.user.id;
            est.ids = (data && data.user && data.user.identities) || [];
            if (W.AWAuth && typeof W.AWAuth.identidades === 'function') { try { est.ids = await W.AWAuth.identidades(); } catch (e) { /* fica com o do getUser */ } }
            if (uid) {
                const r = await c.from('profiles').select('email_contato').eq('id', uid).maybeSingle();
                if (r.error) { est.emailColuna = !semFuncao(r.error) ? est.emailColuna : false; est.meuEmail = null; }
                else { est.emailColuna = true; est.meuEmail = (r.data && r.data.email_contato) || ''; }
            }
        } catch (e) { est.erro = 'Não foi possível consultar a sua conta agora.'; }
        await config();
        est.carregadoEm.meu = Date.now();
    }

    async function carregarLogins() {
        est.erro = '';
        try {
            const r = await comTempo(client().from('acesso_logins').select('id, quando, username, metodo, ip, ua, ok').order('quando', { ascending: false }).limit(500), 10000);
            if (r.error) throw r.error;
            est.logins = r.data || [];
        } catch (e) { est.logins = []; est.erro = 'Não foi possível ler as entradas: ' + (e.message || e); }
        est.carregadoEm.logins = Date.now();
    }

    async function carregarUsuarios() {
        est.erro = '';
        try {
            const r = await comTempo(client().from('profiles').select('id, username, full_name, role, sector, active, email_contato').order('username'), 10000);
            if (r.error) throw r.error;
            est.usuarios = r.data || [];
        } catch (e) { est.usuarios = []; est.erro = 'Não foi possível ler os usuários: ' + (e.message || e); }
        est.carregadoEm.usuarios = Date.now();
    }

    let carregando = null;
    async function recarregar(modo) {
        await detectar();
        if (!disponivel()) { if (tela) tela.forcar(); return; }
        const m = modo || (tela ? tela.modo() : 'meu');
        if (carregando) return carregando;
        carregando = (async () => {
            if (m === 'logins') await carregarLogins();
            else if (m === 'usuarios') await carregarUsuarios();
            else await carregarMeu();
            if (m !== 'meu' && !est.cfg) await config();
        })().finally(() => { carregando = null; if (tela) tela.forcar(); });
        return carregando;
    }

    // ---------------------------------------------------------------------
    // Ações
    // ---------------------------------------------------------------------
    async function salvarEmail(usuario, email) {
        const r = await comTempo(client().rpc('perfil_email_salvar', { p_username: usuario, p_email: email || '' }), 10000);
        if (r && r.error) throw new Error(r.error.message || 'Não foi possível salvar o e-mail.');
        return true;
    }

    async function salvarConfig(p) {
        const r = await comTempo(client().rpc('acesso_config_salvar', { p }), 10000);
        if (r && r.error) throw new Error(r.error.message || 'Não foi possível salvar.');
        est.cfg = r.data || est.cfg;
        return est.cfg;
    }

    async function convidar(dados) {
        const { data } = await client().auth.getSession();
        const token = data && data.session && data.session.access_token;
        if (!token) throw new Error('Sessão expirada. Entre novamente.');
        let r;
        try {
            r = await comTempo(fetch('/api/usuarios?acao=convidar', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
                body: JSON.stringify(dados || {})
            }), 20000);
        } catch (e) { throw new Error('Sem conexão com o servidor.'); }
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error((j && j.erro) || 'Não foi possível convidar (' + r.status + ').');
        return j;
    }

    const S = () => AW.setores;
    function modal(titulo, corpo, rodape) {
        if (S() && typeof S().modal === 'function') return S().modal(titulo, corpo, rodape);
        toast('A janela ainda não carregou. Tente de novo.', 'warn');
        return false;
    }
    const fechar = () => { if (S() && S().closeModal) S().closeModal(); };
    const somenteLeitura = () => !!(W.AWTenant && typeof W.AWTenant.podeGravar === 'function' && W.AWTenant.podeGravar() === false);

    function abrirEmail(usuario, atual, proprio) {
        const ok = modal(proprio ? 'Meu e-mail de contato' : 'E-mail de contato de ' + usuario, `
            <div class="sk-form one">
                <p class="ac-nota">${proprio
                    ? 'Usado só para mandar o link de "Esqueci a senha" e avisos do sistema. O login continua sendo o seu usuário.'
                    : 'Usado para o link de "Esqueci a senha" deste usuário. O login dele não muda.'}</p>
                <label class="sk-field"><span>E-mail</span><input id="acEmail" type="email" maxlength="200" value="${esc(atual || '')}" placeholder="nome@empresa.com.br" autocomplete="email"></label>
            </div>`,
            `<span style="flex:1"></span><button class="sk-btn" id="acCancelar">Cancelar</button><button class="sk-btn primary" id="acSalvar"><i class="fas fa-floppy-disk"></i> Salvar</button>`);
        if (!ok) return;
        $('acCancelar').onclick = fechar;
        $('acSalvar').onclick = async () => {
            const v = String($('acEmail').value || '').trim();
            if (v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return toast('E-mail inválido.', 'warn');
            $('acSalvar').disabled = true;
            try {
                await salvarEmail(usuario, v);
                fechar();
                toast(v ? 'E-mail de contato salvo.' : 'E-mail de contato removido.', 'ok');
                recarregar();
            } catch (e) { toast(e.message || String(e), 'danger'); $('acSalvar').disabled = false; }
        };
    }

    function abrirConfig() {
        if (somenteLeitura()) return toast('A empresa está em modo somente leitura.', 'warn');
        const c = est.cfg || { metodos: ['senha'], sessao_horas: 12, exigir_mfa: false };
        const tem = (m) => (c.metodos || []).includes(m);
        const ok = modal('Configurar acesso da empresa', `
            <div class="sk-form">
                <div class="sk-span2 ac-grupo"><b>Formas de entrar</b>
                    <label class="ac-check"><input type="checkbox" checked disabled> Usuário e senha (sempre ligado)</label>
                    <label class="ac-check"><input type="checkbox" id="acGoogle"${tem('google') ? ' checked' : ''}> Google (só para quem ligou a conta no perfil)</label>
                    <label class="ac-check"><input type="checkbox" id="acAzure"${tem('azure') ? ' checked' : ''}> Microsoft (só para quem ligou a conta no perfil)</label>
                </div>
                <label class="sk-field"><span>Encerrar a sessão depois de (horas sem uso)</span><input id="acHoras" type="number" min="0" max="720" step="1" value="${esc(c.sessao_horas == null ? 12 : c.sessao_horas)}"></label>
                <div class="sk-field ac-dica"><span>&nbsp;</span>0 = sem prazo. O painel do pátio (TV) aberto conta como uso.</div>
                <div class="sk-span2 ac-grupo"><b>Verificação em duas etapas</b>
                    <label class="ac-check"><input type="checkbox" id="acMfa"${c.exigir_mfa ? ' checked' : ''}> Obrigatória para todos os usuários da empresa</label>
                    <p class="ac-nota">Quem ainda não ativou será obrigado a ativar na próxima entrada. Sem o código do aplicativo, o servidor não libera os dados. Ative a sua antes de ligar.</p>
                </div>
            </div>`,
            `<span style="flex:1"></span><button class="sk-btn" id="acCancelar">Cancelar</button><button class="sk-btn primary" id="acSalvar"><i class="fas fa-floppy-disk"></i> Salvar</button>`);
        if (!ok) return;
        $('acCancelar').onclick = fechar;
        $('acSalvar').onclick = async () => {
            const horas = Number($('acHoras').value);
            if (!Number.isInteger(horas) || horas < 0 || horas > 720) return toast('O prazo vai de 0 a 720 horas.', 'warn');
            const metodos = ['senha'];
            if ($('acGoogle').checked) metodos.push('google');
            if ($('acAzure').checked) metodos.push('azure');
            $('acSalvar').disabled = true;
            try {
                const nova = await salvarConfig({ metodos, sessao_horas: horas, exigir_mfa: $('acMfa').checked });
                try { if (W.AWAuth && W.AWAuth.marcarUso) W.AWAuth.marcarUso(nova && nova.sessao_horas); } catch (e) { /* segue */ }
                fechar();
                toast('Configuração de acesso salva.', 'ok');
                recarregar();
            } catch (e) { toast(e.message || String(e), 'danger'); $('acSalvar').disabled = false; }
        };
    }

    const SETORES_LOGIN = { conferente: 'Conferência', recebimento: 'Recebimento', portaria: 'Portaria', almoxarifado: 'Almoxarifado', compras: 'Compras', expedicao: 'Expedição', qualidade: 'Qualidade', manutencao: 'Manutenção', administrativo: 'Administrativo' };
    function abrirConvite() {
        if (somenteLeitura()) return toast('A empresa está em modo somente leitura.', 'warn');
        const opt = (m) => Object.entries(m).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('');
        const ok = modal('Convidar usuário por e-mail', `
            <div class="sk-form">
                <label class="sk-field"><span>Usuário (para entrar)</span><input id="cvUsuario" maxlength="40" placeholder="Ex.: maria.souza" autocapitalize="none" spellcheck="false"></label>
                <label class="sk-field"><span>Nome completo</span><input id="cvNome" maxlength="120" placeholder="Ex.: Maria Souza"></label>
                <label class="sk-field sk-span2"><span>E-mail</span><input id="cvEmail" type="email" maxlength="200" placeholder="maria@empresa.com.br"></label>
                <label class="sk-field"><span>Tipo de conta</span><select id="cvPapel">${opt({ user: 'Funcionário', Encarregado: 'Encarregado', admin: 'Administrador' })}</select></label>
                <label class="sk-field"><span>Setor</span><select id="cvSetor">${opt(SETORES_LOGIN)}</select></label>
                <p class="sk-span2 ac-nota">A pessoa recebe um link para criar a própria senha. Ninguém vê essa senha. O limite de usuários do plano vale aqui também.</p>
            </div>`,
            `<span style="flex:1"></span><button class="sk-btn" id="acCancelar">Cancelar</button><button class="sk-btn primary" id="acSalvar"><i class="fas fa-paper-plane"></i> Convidar</button>`);
        if (!ok) return;
        $('acCancelar').onclick = fechar;
        $('acSalvar').onclick = async () => {
            const dados = { usuario: $('cvUsuario').value.trim(), nome: $('cvNome').value.trim(), email: $('cvEmail').value.trim(), papel: $('cvPapel').value, setor: $('cvSetor').value };
            if (!/^[A-Za-z0-9._-]{2,40}$/.test(dados.usuario)) return toast('Usuário: 2 a 40 letras, números, ponto, hífen ou sublinhado, sem espaço.', 'warn');
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(dados.email)) return toast('E-mail inválido.', 'warn');
            $('acSalvar').disabled = true;
            try {
                const r = await convidar(dados);
                fechar();
                toast(r.enviado ? 'Convite enviado para ' + dados.email + '.' : (r.aviso || 'Usuário criado.'), r.enviado ? 'ok' : 'warn');
                recarregar('usuarios');
            } catch (e) { toast(e.message || String(e), 'danger'); $('acSalvar').disabled = false; }
        };
    }

    async function ligar(prov) {
        try { await W.AWAuth.ligarProvedor(prov); } // o navegador vai para o Google/Microsoft
        catch (e) { toast(e.message || String(e), 'danger'); }
    }
    async function desligar(prov) {
        if (!confirm('Desligar a conta ' + PROV[prov].t + ' do seu usuário? Você continua entrando com usuário e senha.')) return;
        try { await W.AWAuth.desligarProvedor(prov); toast('Conta ' + PROV[prov].t + ' desligada.', 'ok'); recarregar('meu'); }
        catch (e) { toast(e.message || String(e), 'danger'); }
    }

    // ---------------------------------------------------------------------
    // Grade
    // ---------------------------------------------------------------------
    const chip = (t, cls) => `<span class="sx-st ${cls || ''}">${esc(t)}</span>`;
    function linhasMeu() {
        const metodos = (est.cfg && est.cfg.metodos) || ['senha'];
        const ids = est.ids || [];
        const linhas = [{ id: 'senha', item: 'Usuário e senha', estado: chip('Ligado', 'ok'), txt: 'Ligado', detalhe: String(me().username || '') }];
        Object.keys(PROV).forEach(p => {
            const id = ids.find(i => i.provider === p);
            const email = id && ((id.identity_data && id.identity_data.email) || id.email);
            const liberado = metodos.includes(p);
            linhas.push({
                id: p, prov: p, ligado: !!id, liberado,
                item: PROV[p].t,
                estado: id ? chip('Ligado', 'ok') : liberado ? chip('Não ligado', 'muted') : chip('Não liberado pela empresa', 'muted'),
                txt: id ? 'Ligado' : liberado ? 'Não ligado' : 'Não liberado pela empresa',
                detalhe: id ? (email || 'conta ligada') : liberado ? 'Ligue para entrar com um clique' : 'O administrador libera em Acessos > Configurar'
            });
        });
        linhas.push({
            id: 'email', item: 'E-mail de contato',
            estado: est.emailColuna ? (est.meuEmail ? chip('Cadastrado', 'ok') : chip('Não cadastrado', 'warn')) : chip('Indisponível', 'muted'),
            txt: est.meuEmail ? 'Cadastrado' : 'Não cadastrado',
            detalhe: est.meuEmail || 'Sem e-mail, "Esqueci a senha" não funciona para você'
        });
        const exigido = !!(est.cfg && est.cfg.exigir_mfa);
        linhas.push({ id: 'mfa', item: 'Verificação em duas etapas', estado: chip(exigido ? 'Obrigatória na empresa' : 'Opcional', exigido ? 'warn' : 'muted'), txt: exigido ? 'Obrigatória' : 'Opcional', detalhe: 'Ative ou confira na Área do Usuário (Perfil)' });
        return linhas;
    }
    function linhas(modo) {
        if (!disponivel()) return [];
        if (modo === 'logins') return est.logins.map(l => Object.assign({}, l, { id: String(l.id) }));
        if (modo === 'usuarios') return est.usuarios.map(u => Object.assign({}, u, { id: u.id || u.username }));
        return linhasMeu();
    }
    function colunas(modo) {
        if (modo === 'logins') return [
            { h: 'Quando', w: '150px', v: r => esc(fmtDT(r.quando)), csv: r => fmtDT(r.quando) },
            { h: 'Usuário', v: r => esc(r.username || '---'), csv: r => r.username || '' },
            { h: 'Forma', v: r => esc(METODO_TXT[r.metodo] || r.metodo), csv: r => METODO_TXT[r.metodo] || r.metodo },
            { h: 'Resultado', v: r => r.ok ? chip('Entrou', 'ok') : chip('Recusado', 'danger'), csv: r => r.ok ? 'Entrou' : 'Recusado' },
            { h: 'IP', v: r => esc(r.ip || '---'), csv: r => r.ip || '' },
            { h: 'Navegador', v: r => esc(navegador(r.ua)), csv: r => navegador(r.ua) }
        ];
        if (modo === 'usuarios') return [
            { h: 'Usuário', v: r => esc(r.username), csv: r => r.username },
            { h: 'Nome', v: r => esc(r.full_name || '---'), csv: r => r.full_name || '' },
            { h: 'Tipo', v: r => esc(r.role === 'admin' ? 'Administrador' : r.role === 'Encarregado' ? 'Encarregado' : 'Funcionário'), csv: r => r.role },
            { h: 'Setor', v: r => esc(r.sector || '---'), csv: r => r.sector || '' },
            { h: 'E-mail de contato', v: r => r.email_contato ? esc(r.email_contato) : chip('Sem e-mail', 'warn'), csv: r => r.email_contato || '' },
            { h: 'Situação', v: r => r.active === false ? chip('Desativado', 'muted') : chip('Ativo', 'ok'), csv: r => r.active === false ? 'Desativado' : 'Ativo' }
        ];
        return [
            { h: 'Item', w: '220px', v: r => (r.prov ? `<i class="fab ${PROV[r.prov].i}"></i> ` : '') + esc(r.item), csv: r => r.item },
            { h: 'Situação', w: '210px', v: r => r.estado, csv: r => r.txt },
            { h: 'Detalhe', v: r => esc(r.detalhe), csv: r => r.detalhe }
        ];
    }
    function acoes(modo) {
        const admin = () => isAdmin();
        if (modo === 'logins') return [{ id: 'cfg', icon: 'fa-sliders', txt: 'Configurar', t: 'Formas de entrar, prazo da sessão e 2FA', so: admin, fn: abrirConfig }];
        if (modo === 'usuarios') return [
            { id: 'convidar', icon: 'fa-paper-plane', txt: 'Convidar por e-mail', so: admin, fn: abrirConvite },
            { id: 'email', icon: 'fa-envelope', txt: 'E-mail de contato', sel: true, so: admin, fn: (r) => r && abrirEmail(r.username, r.email_contato, false) },
            { id: 'cfg', icon: 'fa-sliders', txt: 'Configurar', so: admin, fn: abrirConfig }
        ];
        return [
            { id: 'ligar', icon: 'fa-link', txt: 'Ligar conta', sel: true, ativo: (r) => !!(r && r.prov && !r.ligado && r.liberado), fn: (r) => r && ligar(r.prov) },
            { id: 'desligar', icon: 'fa-link-slash', txt: 'Desligar', sel: true, ativo: (r) => !!(r && r.prov && r.ligado), fn: (r) => r && desligar(r.prov) },
            { id: 'email', icon: 'fa-envelope', txt: 'Meu e-mail de contato', ativo: () => est.emailColuna, fn: () => abrirEmail(me().username, est.meuEmail, true) },
            { id: 'mfa', icon: 'fa-shield-halved', txt: '2 etapas', t: 'Abrir a Área do Usuário', fn: () => { if (typeof W.navTo === 'function') W.navTo('perfil'); } }
        ];
    }
    function topo(rows, modo) {
        if (!disponivel()) {
            return `<div class="ac-aviso"><b>Acessos ainda não estão ligados neste servidor.</b> ${isDemo() ? 'No modo demonstração esta tela não é usada.' : 'O administrador do sistema precisa rodar a migração 015 no Supabase (veja docs/ACESSO.md). Até lá, o login continua com usuário e senha, como sempre.'}</div>`;
        }
        const partes = [];
        if (est.erro) partes.push(`<div class="ac-aviso erro">${esc(est.erro)}</div>`);
        if (modo !== 'meu' && est.cfg) {
            const m = (est.cfg.metodos || ['senha']).map(x => METODO_TXT[x] || x).join(', ');
            partes.push(`<div class="ac-resumo"><span><b>Formas de entrar:</b> ${esc(m)}</span><span><b>Sessão:</b> ${est.cfg.sessao_horas > 0 ? esc(est.cfg.sessao_horas) + ' h sem uso' : 'sem prazo'}</span><span><b>2 etapas:</b> ${est.cfg.exigir_mfa ? 'obrigatória para todos' : 'opcional'}</span></div>`);
        }
        return partes.join('');
    }

    // ---------------------------------------------------------------------
    // Registro da tela
    // ---------------------------------------------------------------------
    let tela = null;
    function registrar() {
        if (tela || !S() || typeof S().tela !== 'function' || !W.loggedUser) return !!tela;
        const modos = [{ id: 'meu', t: 'Meu acesso' }];
        if (isAdmin()) modos.push({ id: 'usuarios', t: 'Usuários' }, { id: 'logins', t: 'Entradas' });
        tela = S().tela({
            id: 'acessos', title: 'Acessos', menu: 'Acessos', icon: 'fa-key', group: 'Gestão',
            desc: 'Senha, Google e Microsoft, e-mail de contato, convites e entradas no sistema',
            base: ['perfil'], modulo: 'perfil', after: 'menuConfiguracoes',
            modos, padrao: {}, limite: 500,
            colunas, linhas, acoes, topo,
            vazio: (modo) => !disponivel() ? 'Nada para mostrar até a migração 015.' : modo === 'logins' ? 'Nenhuma entrada registrada ainda.' : 'Nada encontrado.',
            aoAbrir: () => recarregar(),
            antesRender: () => {
                const m = tela ? tela.modo() : 'meu';
                if (disponivel() && !carregando && Date.now() - (est.carregadoEm[m] || 0) > 30000) recarregar(m);
            }
        });
        return true;
    }

    function estilo() {
        if ($('acCss')) return;
        const css = D.createElement('style');
        css.id = 'acCss';
        css.textContent = '.ac-aviso{margin:8px 10px;padding:9px 11px;border:1px solid #e0a050;background:#fff4e5;color:#6b3a00;border-radius:3px;font-size:12.5px;line-height:1.45}'
            + '.ac-aviso.erro{border-color:#e3a3a0;background:#fdecec;color:#7a1d1a}'
            + 'body.dark-mode .ac-aviso{background:#3a2c1c;color:#f3d9b5;border-color:#a8743a}'
            + 'body.dark-mode .ac-aviso.erro{background:#3a1f1f;color:#f3c4c1;border-color:#8a4440}'
            + '.ac-resumo{display:flex;flex-wrap:wrap;gap:6px 18px;margin:8px 10px;font-size:12.5px;color:var(--text-muted,#64748b)}'
            + '.ac-resumo b{color:var(--text-main,inherit)}'
            + '.ac-grupo{display:flex;flex-direction:column;gap:6px;font-size:12.5px}'
            + '.ac-check{display:flex;align-items:center;gap:8px;cursor:pointer}'
            + '.ac-check input{margin:0}'
            + '.ac-nota{margin:2px 0 0;font-size:12px;color:var(--text-muted,#64748b);line-height:1.45}'
            + '.ac-dica{font-size:12px;color:var(--text-muted,#64748b);align-self:end}';
        (D.head || D.documentElement).appendChild(css);
    }

    // ---------------------------------------------------------------------
    // 2FA obrigatório pela empresa (exigir_mfa) e volta do "Ligar conta"
    // ---------------------------------------------------------------------
    let portaoFeito = false;
    async function portaoMfa() {
        if (portaoFeito || !disponivel() || !W.loggedUser) return;
        portaoFeito = true;
        let info = null;
        try { info = W.AWAuth && W.AWAuth.acessoDaSessao ? W.AWAuth.acessoDaSessao() : null; } catch (e) { info = null; }
        const cfg = await config();
        const exige = !!((cfg && cfg.exigir_mfa) || (info && info.exigir_mfa));
        if (!exige) return;
        const P = AW.perm && AW.perm.mfa;
        if (!P || typeof P.estado !== 'function') return;
        const st = await P.estado();
        if (!st || !st.ok) return;
        if (!st.ativos.length && typeof P.abrirAtivacao === 'function') {
            const ok = await P.abrirAtivacao({ bloqueante: true, motivo: 'A empresa exige verificação em duas etapas para todos. Ative para continuar.' });
            if (ok) { toast('Verificação ativada. Carregando os dados...', 'ok'); setTimeout(() => location.reload(), 700); }
        }
        // quem já tem o fator e está sem o código nesta sessão: o AW.perm.mfa.portao pede
    }

    function voltaDoLigar() {
        let p = null;
        try { p = new URLSearchParams(location.search).get('ligado'); } catch (e) { p = null; }
        if (!p) return;
        const h = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
        const erro = h.get('error_description') || new URLSearchParams(location.search).get('error_description');
        try {
            const u = new URL(location.href);
            ['ligado', 'error', 'error_code', 'error_description'].forEach(k => u.searchParams.delete(k));
            history.replaceState(null, '', u.pathname + (u.search || ''));
        } catch (e) { /* segue */ }
        setTimeout(() => {
            if (erro) toast('Não foi possível ligar a conta: ' + erro, 'danger');
            else if (PROV[p]) toast('Conta ' + PROV[p].t + ' ligada. Na próxima vez, use "Entrar com ' + PROV[p].t + '".', 'ok');
        }, 1200);
    }

    // ---------------------------------------------------------------------
    // Início
    // ---------------------------------------------------------------------
    AW.acesso = {
        pronto: null,
        disponivel,
        config,
        recarregar,
        convidar,
        salvarEmail,
        salvarConfig
    };

    function iniciar() {
        estilo();
        registrar();
        voltaDoLigar();
    }
    AW.acesso.pronto = detectar().then(() => { if (tela) tela.forcar(); });
    if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', iniciar); else iniciar();
    W.addEventListener('load', () => {
        registrar();
        setTimeout(registrar, 1500);
        setTimeout(() => { AW.acesso.pronto.then(portaoMfa).catch(() => {}); }, 2500);
    });
})();
