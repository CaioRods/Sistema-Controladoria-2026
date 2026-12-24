// Acesso (rodada 4): api/usuarios.js com Supabase Auth falso e auth.js no navegador falso.
// Nenhuma chamada real ao Supabase, Google ou Microsoft.
// Desenvolvido por Caio Victor Rodrigues.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const { navegador } = require('./helpers/navegador');

const RAIZ = path.join(__dirname, '..');
let U = null, M = null, motivo = '';
const pronto = (async () => {
    try {
        U = await import(pathToFileURL(path.join(RAIZ, 'api', 'usuarios.js')).href);
        M = await import(pathToFileURL(path.join(RAIZ, 'api', '_lib', 'email-modelos', 'acesso.js')).href);
    } catch (e) { motivo = 'não carregou (rode npm install): ' + e.message.split('\n')[0]; }
})();

// ---- Supabase falso (só o que a rota usa) ----
function fakeSb({ tenants = [], profiles = [], logins = [], emails = [], rpc = {}, semColunaEmail = false, semTenants = false } = {}) {
    const tabelas = { tenants, profiles, acesso_logins: logins, emails_enviados: emails };
    const links = [];
    function consulta(nome) {
        const filtros = [];
        let head = false, unico = false;
        const q = {
            select(_c, opt) { if (opt && opt.head) head = true; return q; },
            eq(k, v) { filtros.push(r => r[k] === v); return q; },
            gte(k, v) { filtros.push(r => String(r[k]) >= String(v)); return q; },
            order() { return q; }, limit() { return q; },
            maybeSingle() { unico = true; return q; },
            insert(linha) { tabelas[nome].push(Object.assign({ quando: new Date().toISOString(), criado_em: new Date().toISOString() }, linha)); return Promise.resolve({ error: null }); },
            then(ok, fail) {
                let r;
                if ((nome === 'tenants' && semTenants)) r = { data: null, error: { code: '42P01', message: 'relation "public.tenants" does not exist' } };
                else if (nome === 'profiles' && semColunaEmail) r = { data: null, error: { code: '42703', message: 'column profiles.email_contato does not exist' } };
                else {
                    const linhas = (tabelas[nome] || []).filter(l => filtros.every(f => f(l)));
                    r = head ? { count: linhas.length, error: null } : unico ? { data: linhas[0] || null, error: null } : { data: linhas, error: null };
                }
                return Promise.resolve(r).then(ok, fail);
            }
        };
        return q;
    }
    return {
        tabelas, links,
        from: consulta,
        rpc: async (nome, args) => (rpc[nome] ? rpc[nome](args) : { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }),
        auth: {
            admin: {
                getUserById: async (id) => { const p = profiles.find(x => x.id === id); return { data: { user: p ? { id, email: p.username.toLowerCase() + '@controladoria-aw.local' } : null }, error: null }; },
                generateLink: async (o) => { links.push(o); return { data: { properties: { action_link: 'https://sb.example/auth/v1/verify?token=abc&type=recovery&redirect_to=' + encodeURIComponent(o.options.redirectTo) } }, error: null }; }
            }
        }
    };
}
const WILSON = { id: 't1', slug: 'wilson', nome: 'Alimentos Wilson', email_dominio: 'controladoria-aw.local', status: 'ativo', padrao: true };
const enviados = () => { const lista = []; const fn = async (m) => { lista.push(m); return { status: 'enviado' }; }; fn.lista = lista; return fn; };

test('recuperar: com e-mail manda o link para o e-mail real e responde genérico', async (t) => {
    await pronto; if (!U) return t.skip(motivo);
    const sb = fakeSb({ tenants: [WILSON], profiles: [{ id: 'u1', tenant_id: 't1', username: 'Balanca', full_name: 'Balança', active: true, email_contato: 'balanca@empresa.com.br' }] });
    const enviar = enviados();
    const r = await U.recuperar({ usuario: 'balanca' }, { sb, ip: '1.1.1.1', enviar, limitador: U.criarLimitador(), urlBase: 'https://app.example' });
    assert.equal(r.http, 200);
    assert.equal(r.corpo.mensagem, U.MENSAGEM_GENERICA);
    assert.equal(enviar.lista.length, 1);
    assert.equal(enviar.lista[0].tipo, 'acesso.recuperar');
    assert.equal(enviar.lista[0].para, 'balanca@empresa.com.br');
    assert.match(enviar.lista[0].dados.link, /^https:\/\/sb\.example/);
    assert.equal(sb.links[0].type, 'recovery');
    assert.equal(sb.links[0].email, 'balanca@controladoria-aw.local', 'link para o login interno');
    assert.equal(sb.links[0].options.redirectTo, 'https://app.example/login?redefinir=1');
    assert.equal(sb.tabelas.acesso_logins.length, 1);
    assert.equal(sb.tabelas.acesso_logins[0].ok, true);
});

test('recuperar: sem e-mail, usuário inexistente ou sem a 015 -> mesma resposta e nada enviado', async (t) => {
    await pronto; if (!U) return t.skip(motivo);
    const casos = [
        fakeSb({ tenants: [WILSON], profiles: [{ id: 'u1', tenant_id: 't1', username: 'Balanca', active: true, email_contato: null }] }),
        fakeSb({ tenants: [WILSON], profiles: [] }),
        fakeSb({ tenants: [WILSON], profiles: [], semColunaEmail: true }),
        fakeSb({ semTenants: true, profiles: [{ id: 'u1', username: 'Balanca', active: true, email_contato: 'x@y.com' }], semColunaEmail: true })
    ];
    const respostas = [];
    for (const sb of casos) {
        const enviar = enviados();
        const r = await U.recuperar({ usuario: 'Balanca' }, { sb, ip: '2.2.2.2', enviar, limitador: U.criarLimitador(), urlBase: 'https://app.example' });
        assert.equal(enviar.lista.length, 0);
        respostas.push(JSON.stringify(r));
    }
    assert.equal(new Set(respostas).size, 1, 'todas as respostas iguais');
    const outra = await U.recuperar({ usuario: 'x', empresa: 'nao-existe' }, { sb: fakeSb({ tenants: [WILSON] }), enviar: enviados(), limitador: U.criarLimitador(), urlBase: 'https://a' });
    assert.equal(JSON.stringify(outra), respostas[0], 'empresa inexistente também');
});

test('recuperar: limite por usuário e por IP (sem enviar além do limite)', async (t) => {
    await pronto; if (!U) return t.skip(motivo);
    const sb = fakeSb({ tenants: [WILSON], profiles: [{ id: 'u1', tenant_id: 't1', username: 'Balanca', active: true, email_contato: 'b@e.com' }] });
    const enviar = enviados();
    const lim = U.criarLimitador();
    for (let i = 0; i < 6; i++) {
        const r = await U.recuperar({ usuario: 'Balanca' }, { sb, ip: '3.3.3.' + i, enviar, limitador: lim, urlBase: 'https://a' });
        assert.equal(r.corpo.mensagem, U.MENSAGEM_GENERICA);
    }
    assert.equal(enviar.lista.length, U.LIMITES.usuarioMax, 'por usuário');
    const enviar2 = enviados();
    const sb2 = fakeSb({ tenants: [WILSON], profiles: [] });
    const lim2 = U.criarLimitador();
    for (let i = 0; i < 15; i++) await U.recuperar({ usuario: 'u' + i }, { sb: sb2, ip: '9.9.9.9', enviar: enviar2, limitador: lim2, urlBase: 'https://a' });
    assert.equal(sb2.tabelas.acesso_logins.length, U.LIMITES.ipMax, 'IP parou de consultar depois do limite');
    // limite do banco (entre instâncias): limitador novo, mas registros recentes já no banco
    const r = await U.recuperar({ usuario: 'u99' }, { sb: sb2, ip: '9.9.9.9', enviar: enviar2, limitador: U.criarLimitador(), urlBase: 'https://a' });
    assert.equal(r.corpo.mensagem, U.MENSAGEM_GENERICA);
    assert.equal(sb2.tabelas.acesso_logins.length, U.LIMITES.ipMax);
});

function ctxAdmin(opts = {}) {
    const chamadas = [];
    const perfis = opts.perfis || [{ id: 'a', username: 'Admin', active: true }];
    const sbUser = fakeSb({ profiles: perfis, rpc: {
        admin_save_user: (a) => { chamadas.push(['admin_save_user', a]); return opts.erroSave ? { data: null, error: { message: opts.erroSave } } : { data: 'novo-id', error: null }; },
        perfil_email_salvar: (a) => { chamadas.push(['perfil_email_salvar', a]); return { data: null, error: null }; }
    } });
    return { chamadas, ctx: { isAdmin: opts.isAdmin !== false, tenant: Object.assign({ id: 't1', slug: 'wilson', nome: 'Wilson', padrao: true, status: 'ativo', limites: {} }, opts.tenant || {}), profile: { username: 'Admin' }, sb: sbUser } };
}

test('convidar: cria com senha aleatória, guarda o e-mail e manda o link', async (t) => {
    await pronto; if (!U) return t.skip(motivo);
    const { ctx, chamadas } = ctxAdmin();
    const sb = fakeSb({ profiles: [] });
    const enviar = enviados();
    const r = await U.convidar({ usuario: 'maria.souza', email: 'Maria@Empresa.com', nome: 'Maria', papel: 'user', setor: 'conferente' }, { ctx, sb, enviar, urlBase: 'https://app.example' });
    assert.equal(r.http, 200);
    assert.equal(r.corpo.enviado, true);
    const save = chamadas.find(c => c[0] === 'admin_save_user')[1];
    assert.equal(save.p_username, 'maria.souza');
    assert.ok(save.p_password.length >= 20, 'senha forte aleatória');
    assert.deepEqual(chamadas.find(c => c[0] === 'perfil_email_salvar')[1], { p_username: 'maria.souza', p_email: 'maria@empresa.com' });
    assert.equal(enviar.lista[0].tipo, 'acesso.convite');
    assert.equal(sb.links[0].email, 'maria.souza@controladoria-aw.local');
    assert.match(sb.links[0].options.redirectTo, /redefinir=1&convite=1$/);
});

test('convidar: recusa acima do limite, nome repetido, não admin e e-mail inválido', async (t) => {
    await pronto; if (!U) return t.skip(motivo);
    const enviar = enviados();
    let x = ctxAdmin({ tenant: { limites: { usuarios: 1 } } });
    let r = await U.convidar({ usuario: 'novo', email: 'a@b.com' }, { ctx: x.ctx, sb: fakeSb(), enviar, urlBase: 'https://a' });
    assert.equal(r.http, 403); assert.match(r.corpo.erro, /Limite de 1/);
    assert.equal(x.chamadas.length, 0, 'nem tentou criar');
    x = ctxAdmin({ erroSave: 'Limite de 15 usuários do plano atingido. Fale com o suporte para ampliar.' });
    r = await U.convidar({ usuario: 'novo', email: 'a@b.com' }, { ctx: x.ctx, sb: fakeSb(), enviar, urlBase: 'https://a' });
    assert.equal(r.http, 403, 'limite do banco também recusa');
    x = ctxAdmin();
    r = await U.convidar({ usuario: 'admin', email: 'a@b.com' }, { ctx: x.ctx, sb: fakeSb(), enviar, urlBase: 'https://a' });
    assert.equal(r.http, 409, 'não reseta a senha de quem já existe');
    r = await U.convidar({ usuario: 'novo', email: 'a@b.com' }, { ctx: ctxAdmin({ isAdmin: false }).ctx, sb: fakeSb(), enviar, urlBase: 'https://a' });
    assert.equal(r.http, 403);
    r = await U.convidar({ usuario: 'novo', email: 'sem-arroba' }, { ctx: ctxAdmin().ctx, sb: fakeSb(), enviar, urlBase: 'https://a' });
    assert.equal(r.http, 400);
    r = await U.convidar({ usuario: 'novo', email: 'a@b.com' }, { ctx: ctxAdmin({ tenant: { status: 'somente_leitura' } }).ctx, sb: fakeSb(), enviar, urlBase: 'https://a' });
    assert.equal(r.http, 403);
    assert.equal(enviar.lista.length, 0);
});

test('rota: só POST, ação desconhecida e recuperar sem chave de serviço continua genérico', async (t) => {
    await pronto; if (!U) return t.skip(motivo);
    const res = () => { const o = { code: 0, body: null, headers: {} }; o.status = (c) => { o.code = c; return o; }; o.json = (b) => { o.body = b; return o; }; o.setHeader = (k, v) => { o.headers[k] = v; }; return o; };
    const h = U.criarHandler({ admin: () => { throw new Error('sem chave'); }, contexto: async () => ({}), env: {} });
    let r = res(); await h({ method: 'GET', query: {}, headers: {} }, r); assert.equal(r.code, 405);
    r = res(); await h({ method: 'POST', query: { acao: 'x' }, headers: {}, body: {} }, r); assert.equal(r.code, 400);
    r = res(); await h({ method: 'POST', query: { acao: 'recuperar' }, headers: {}, body: { usuario: 'a' } }, r);
    assert.equal(r.code, 200); assert.equal(r.body.mensagem, U.MENSAGEM_GENERICA);
});

test('modelos de e-mail: escapam o texto e só aceitam link http(s)', async (t) => {
    await pronto; if (!M) return t.skip(motivo);
    const m = M.modelos['acesso.convite']({ nome: '<b>Ana</b>', usuario: 'ana', empresa: 'X & Y', link: 'https://ok.example/a?b=1' });
    assert.ok(!m.html.includes('<b>Ana</b>'));
    assert.ok(m.html.includes('&lt;b&gt;Ana&lt;/b&gt;'));
    assert.ok(m.html.includes('X &amp; Y'));
    assert.ok(m.texto.includes('https://ok.example/a?b=1'));
    const ruim = M.modelos['acesso.recuperar']({ usuario: 'a', link: 'javascript:alert(1)' });
    assert.ok(!ruim.html.includes('javascript:'));
    assert.ok(ruim.assunto && ruim.texto);
});

// ---- auth.js no navegador falso ----
function clienteFalso({ perfil = null, sessao = true, rpc = {} } = {}) {
    const saidas = [];
    return {
        saidas,
        auth: {
            getSession: async () => ({ data: { session: sessao ? { user: { id: 'u1' }, access_token: 't' } : null } }),
            signOut: async () => { saidas.push(1); return { error: null }; },
            mfa: null
        },
        from: () => { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: perfil, error: null }) }; return q; },
        rpc: async (nome) => (rpc[nome] ? rpc[nome]() : { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })
    };
}

test('OAuth sem perfil ligado: sai na hora e mostra a mensagem (nunca cria conta)', async () => {
    const sb = clienteFalso({ perfil: null });
    const w = navegador('auth.js', { supabaseClient: sb });
    await assert.rejects(() => w.AWAuth.concluirOAuth('google', ''), /não está ligada a nenhum usuário/);
    assert.equal(sb.saidas.length, 1);
    assert.equal(w.sessionStorage.getItem('loggedInUser'), null);
});

test('OAuth com método desligado na empresa: sai', async () => {
    const sb = clienteFalso({ perfil: { id: 'u1', username: 'Balanca', role: 'user', sector: 'recebimento', active: true },
        rpc: { acesso_registrar: () => ({ data: { permitido: false, motivo: 'metodo_desligado' }, error: null }) } });
    const w = navegador('auth.js', { supabaseClient: sb });
    await assert.rejects(() => w.AWAuth.concluirOAuth('azure', ''), /não liberou a entrada com Microsoft/);
    assert.equal(sb.saidas.length, 1);
});

test('sem a 015: métodos = só senha e prazo da sessão desligado', async () => {
    const w = navegador('auth.js', { supabaseClient: clienteFalso() });
    assert.deepEqual([...await w.AWAuth.metodosLogin('wilson')], ['senha']);
    w.AWAuth.marcarUso(0);
    assert.equal(w.AWAuth.sessaoVencida(Date.now() + 1000 * 3600 * 1000), false);
    w.AWAuth.marcarUso(2);
    assert.equal(w.AWAuth.sessaoVencida(Date.now() + 3 * 3600 * 1000), true);
    assert.equal(w.AWAuth.sessaoVencida(Date.now() + 1 * 3600 * 1000), false);
});

test('saída: avisa "aw:sair", deixa manter um banco e apaga os outros "aw-*"', async () => {
    const apagados = [];
    let evento = null;
    const w = navegador('auth.js', {
        supabaseClient: clienteFalso(),
        indexedDB: {
            databases: async () => [{ name: 'aw-campo-t1' }, { name: 'aw-cache' }, { name: 'outro-db' }],
            deleteDatabase: (n) => { apagados.push(n); const r = {}; setTimeout(() => r.onsuccess && r.onsuccess(), 0); return r; }
        }
    });
    w.document.dispatchEvent = (e) => { evento = e; e.detail.manter('aw-campo-t1'); e.detail.esperar(new Promise(r => setTimeout(r, 10))); return true; };
    const r = await w.AWAuth.limparAoSair({ motivo: 'sair' });
    assert.equal(evento.type, 'aw:sair');
    assert.deepEqual(apagados, ['aw-cache']);
    assert.deepEqual([...r.mantidos], ['aw-campo-t1']);
});
