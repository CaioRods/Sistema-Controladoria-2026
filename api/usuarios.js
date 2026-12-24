import crypto from 'crypto';
import { getContext, adminClient, lerCorpo, semMigracao, podeGravar, HttpError } from './_lib/tenant.js';

// =========================================================================
// Usuários: recuperar a senha e convidar por e-mail (tópico ACESSO)
//
// POST /api/usuarios?acao=recuperar        (sem login)
//   { "empresa": "acme" | "", "usuario": "Balanca" }
//   Resposta SEMPRE a mesma ({ ok: true, mensagem }), exista o usuário ou não.
//   Se o usuário tiver e-mail de contato (profiles.email_contato, migração 015),
//   gera um link de recuperação do Supabase Auth para o login interno e manda
//   para o e-mail real (modelo 'acesso.recuperar'). Limite por IP e por usuário.
//
// POST /api/usuarios?acao=convidar         (Authorization: Bearer <JWT>, admin da empresa)
//   { "usuario": "maria.souza", "email": "maria@empresa.com.br", "nome": "Maria Souza",
//     "papel": "user"|"Encarregado"|"admin", "setor": "conferente", "subtipo": null, "rotulo": null }
//   Cria a conta como a tela de usuários faz (admin_save_user, com senha aleatória
//   que ninguém vê), grava o e-mail de contato e manda o link para criar a senha
//   (modelo 'acesso.convite'). Respeita o limite de usuários do plano.
//
// Variáveis: SUPABASE_SERVICE_ROLE_KEY e VITE_SUPABASE_URL (ver _lib/tenant.js),
//            APP_URL (endereço do sistema, para o link voltar à tela de login),
//            e-mail: EMAIL_PROVEDOR/RESEND_API_KEY/EMAIL_REMETENTE (ver _lib/email.js).
// O endereço "<APP_URL>/login" precisa estar em "Redirect URLs" no Supabase Auth.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

export const MENSAGEM_GENERICA = 'Se o usuário existir e tiver um e-mail cadastrado, enviamos um link para criar uma senha nova. Confira a caixa de entrada e o spam. Sem e-mail cadastrado, peça ao administrador para trocar a senha.';
export const LIMITES = { ipJanelaMin: 15, ipMax: 10, usuarioJanelaMin: 60, usuarioMax: 3, convitesDia: 50 };

const DOMINIO_PADRAO = 'controladoria-aw.local';
const emailValido = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim()) && String(e).length <= 200;
const slugValido = (s) => /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(s);

// O mesmo e-mail interno de frontend/js/auth.js (usernameToEmail)
export function emailInterno(username, dominio) {
    const base = String(username || '').trim().toLowerCase().normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9._-]/g, '_');
    return `${base}@${dominio || DOMINIO_PADRAO}`;
}

export function ipDe(req) {
    const h = (req && req.headers) || {};
    const x = String(h['x-forwarded-for'] || h['x-real-ip'] || '').split(',')[0].trim();
    return (x || (req.socket && req.socket.remoteAddress) || '').slice(0, 64);
}

// Senha aleatória forte (a pessoa troca pelo link; ninguém vê esta)
export function senhaAleatoria() {
    return crypto.randomBytes(24).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 24) + 'a1';
}

// ---- Limite em memória (por instância; o do banco vale entre instâncias) ----
export function criarLimitador(agora = () => Date.now()) {
    const mapa = new Map();
    return {
        // true = pode; false = passou do limite
        tentar(chave, max, janelaMs) {
            const t = agora();
            const lista = (mapa.get(chave) || []).filter((x) => t - x < janelaMs);
            if (lista.length >= max) { mapa.set(chave, lista); return false; }
            lista.push(t);
            mapa.set(chave, lista);
            if (mapa.size > 5000) mapa.delete(mapa.keys().next().value);
            return true;
        }
    };
}

// ---- E-mail: api/_lib/email.js (COMERCIAL); sem ele, envio próprio mínimo ----
async function enviarPadrao({ tipo, para, dados, tenantId }, { sb } = {}) {
    try {
        const mod = await import('./_lib/email.js');
        if (mod && typeof mod.enviarEmail === 'function') return await mod.enviarEmail({ tipo, para, dados, tenantId }, sb ? { sb } : undefined);
    } catch (e) { /* biblioteca do comercial ainda não existe: segue com o envio próprio */ }
    let status = 'registrado', erro = null;
    try {
        const { modelos } = await import('./_lib/email-modelos/acesso.js');
        const m = modelos[tipo](dados || {});
        const env = process.env;
        if (env.RESEND_API_KEY && env.EMAIL_REMETENTE) {
            const r = await globalThis.fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
                body: JSON.stringify({ from: env.EMAIL_REMETENTE, to: [para], subject: m.assunto, html: m.html, text: m.texto })
            });
            if (!r.ok) throw new Error('provedor respondeu ' + r.status);
            status = 'enviado';
        } else {
            console.log(`[usuarios] sem provedor de e-mail configurado: ${tipo} não saiu`);
        }
    } catch (e) { status = 'erro'; erro = String(e.message || e); }
    return { status, erro };
}

function appUrl(req, env) {
    const base = String(env.APP_URL || '').replace(/\/$/, '');
    if (base) return base;
    const host = String((req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '');
    return /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? 'https://' + host : 'https://controladoria-seven.vercel.app';
}

async function contarRecentes(sb, filtro, desdeIso) {
    let q = sb.from('acesso_logins').select('id', { count: 'exact', head: true }).eq('metodo', 'recuperar');
    Object.entries(filtro).forEach(([k, v]) => { q = q.eq(k, v); });
    const r = await q.gte('quando', desdeIso);
    if (r.error) return semMigracao(r.error) ? 0 : 0;
    return r.count || 0;
}

async function registrar(sb, linha) {
    try { await sb.from('acesso_logins').insert(linha); } catch (e) { /* sem a 015: nada a registrar */ }
}

// =========================================================================
// Recuperar a senha
// =========================================================================
export async function recuperar(body, { sb, ip = '', ua = '', enviar, limitador, agora = new Date(), urlBase }) {
    const generico = { http: 200, corpo: { ok: true, mensagem: MENSAGEM_GENERICA } };
    const usuario = String((body && body.usuario) || '').trim();
    const empresa = String((body && body.empresa) || '').trim().toLowerCase();
    if (!usuario || usuario.length > 60) return { http: 400, corpo: { erro: 'Informe o usuário.' } };
    if (empresa && !slugValido(empresa)) return { http: 400, corpo: { erro: 'Código da empresa inválido.' } };

    const chaveUsuario = (empresa || '-') + '/' + usuario.toLowerCase();
    // Limites em memória (rápidos) e no banco (valem entre instâncias)
    if (limitador) {
        if (ip && !limitador.tentar('ip:' + ip, LIMITES.ipMax, LIMITES.ipJanelaMin * 60000)) return generico;
        if (!limitador.tentar('u:' + chaveUsuario, LIMITES.usuarioMax, LIMITES.usuarioJanelaMin * 60000)) return generico;
    }
    if (ip) {
        const n = await contarRecentes(sb, { ip }, new Date(agora.getTime() - LIMITES.ipJanelaMin * 60000).toISOString());
        if (n >= LIMITES.ipMax) return generico;
    }

    // Empresa (sem a 004: só a empresa padrão)
    let tenant = null, multiempresa = true;
    {
        const cols = 'id, slug, nome, email_dominio, status, padrao';
        const r = empresa
            ? await sb.from('tenants').select(cols).eq('slug', empresa).maybeSingle()
            : await sb.from('tenants').select(cols).eq('padrao', true).maybeSingle();
        if (r.error) {
            if (!semMigracao(r.error)) return generico;
            multiempresa = false;
            if (empresa && empresa !== 'wilson') return generico;
        } else {
            tenant = r.data || null;
            if (!tenant || tenant.status === 'suspenso') return generico;
        }
    }

    // Usuário e e-mail de contato (sem a 015 a coluna não existe: nada a enviar)
    let q = sb.from('profiles').select('id, username, full_name, active, email_contato, tenant_id');
    if (multiempresa) q = q.eq('tenant_id', tenant.id);
    const pr = await q;
    if (pr.error) return generico;
    const perfil = (pr.data || []).find((p) => String(p.username || '').toLowerCase() === usuario.toLowerCase()) || null;
    const base = { tenant_id: tenant ? tenant.id : null, user_id: perfil ? perfil.id : null, username: perfil ? perfil.username : usuario.slice(0, 60), metodo: 'recuperar', ip: ip || null, ua: (ua || '').slice(0, 300) || null };

    if (perfil) {
        const n = await contarRecentes(sb, { user_id: perfil.id }, new Date(agora.getTime() - LIMITES.usuarioJanelaMin * 60000).toISOString());
        if (n >= LIMITES.usuarioMax) return generico;
    }
    if (!perfil || !perfil.active || !emailValido(perfil.email_contato)) {
        await registrar(sb, { ...base, ok: false });
        return generico;
    }

    // E-mail interno do login (o do Supabase Auth; se não achar, a regra do auth.js)
    let interno = '';
    try {
        const u = await sb.auth.admin.getUserById(perfil.id);
        interno = (u && u.data && u.data.user && u.data.user.email) || '';
    } catch (e) { interno = ''; }
    if (!interno) interno = emailInterno(perfil.username, tenant && tenant.email_dominio);

    const redirectTo = `${urlBase}/login?redefinir=1${tenant && !tenant.padrao ? '&empresa=' + encodeURIComponent(tenant.slug) : ''}`;
    let link = '';
    try {
        const g = await sb.auth.admin.generateLink({ type: 'recovery', email: interno, options: { redirectTo } });
        link = (g && g.data && g.data.properties && g.data.properties.action_link) || '';
        if (g && g.error) link = '';
    } catch (e) { link = ''; }
    if (!link) { await registrar(sb, { ...base, ok: false }); return generico; }

    const env = await enviar({
        tipo: 'acesso.recuperar', para: String(perfil.email_contato).trim(), tenantId: tenant ? tenant.id : null,
        dados: { nome: perfil.full_name || perfil.username, usuario: perfil.username, empresa: tenant ? tenant.nome : '', link }
    }, { sb });
    await registrar(sb, { ...base, ok: !!env && env.status !== 'erro' });
    return generico;
}

// =========================================================================
// Convidar usuário novo
// =========================================================================
const PAPEIS = { user: 'user', funcionario: 'user', encarregado: 'Encarregado', admin: 'admin' };

export async function convidar(body, { ctx, sb, enviar, urlBase, agora = new Date() }) {
    if (!ctx || !ctx.isAdmin) return { http: 403, corpo: { erro: 'Só o administrador da empresa convida usuários.' } };
    const tenant = ctx.tenant || {};
    if (!podeGravar(tenant)) return { http: 403, corpo: { erro: 'Empresa em modo somente leitura: não é possível criar usuários.' } };

    const b = body || {};
    const usuario = String(b.usuario || '').trim();
    const email = String(b.email || '').trim().toLowerCase();
    const nome = String(b.nome || '').trim().slice(0, 120);
    if (!/^[A-Za-z0-9._-]{2,40}$/.test(usuario)) return { http: 400, corpo: { erro: 'Usuário: 2 a 40 letras, números, ponto, hífen ou sublinhado, sem espaço.' } };
    if (!emailValido(email)) return { http: 400, corpo: { erro: 'E-mail inválido.' } };
    const papel = PAPEIS[String(b.papel || 'user').toLowerCase()] || 'user';
    const setor = String(b.setor || 'conferente').trim().toLowerCase().slice(0, 40) || 'conferente';

    // Já existe? (o admin_save_user trocaria a senha de quem já usa o sistema)
    const pr = await ctx.sb.from('profiles').select('id, username, active');
    if (pr.error) return { http: 502, corpo: { erro: 'Não foi possível ler os usuários.' } };
    const perfis = pr.data || [];
    if (perfis.some((p) => String(p.username || '').toLowerCase() === usuario.toLowerCase())) {
        return { http: 409, corpo: { erro: 'Já existe um usuário com esse nome nesta empresa. Use "Esqueci a senha" ou troque a senha pela tela de usuários.' } };
    }
    const limite = tenant.limites && tenant.limites.usuarios != null && tenant.limites.usuarios !== '' ? Number(tenant.limites.usuarios) : null;
    if (limite != null && !isNaN(limite) && perfis.filter((p) => p.active !== false).length >= limite) {
        return { http: 403, corpo: { erro: `Limite de ${limite} usuários do plano atingido. Fale com o suporte para ampliar.` } };
    }

    // Limite de convites por dia (registro de e-mails do comercial)
    if (sb && tenant.id) {
        try {
            const desde = new Date(agora.getTime() - 86400000).toISOString();
            const n = await sb.from('emails_enviados').select('id', { count: 'exact', head: true })
                .eq('tenant_id', tenant.id).eq('tipo', 'acesso.convite').gte('criado_em', desde);
            if (!n.error && (n.count || 0) >= LIMITES.convitesDia) return { http: 429, corpo: { erro: `Limite de ${LIMITES.convitesDia} convites por dia atingido.` } };
        } catch (e) { /* sem a tabela: segue */ }
    }

    // Cria a conta pelas regras do banco (permissão, empresa, limite do plano)
    const cria = await ctx.sb.rpc('admin_save_user', {
        p_username: usuario, p_password: senhaAleatoria(), p_role: papel, p_sector: setor,
        p_sub_type: b.subtipo || null, p_label: b.rotulo ? String(b.rotulo).slice(0, 80) : null, p_full_name: nome || null
    });
    if (cria.error) {
        const msg = String(cria.error.message || 'Não foi possível criar o usuário.');
        return { http: /limite/i.test(msg) ? 403 : /negado/i.test(msg) ? 403 : 400, corpo: { erro: msg } };
    }
    const userId = cria.data || null;

    // E-mail de contato (sem a 015 não há onde guardar: o convite sai mesmo assim)
    let emailGuardado = true;
    const pe = await ctx.sb.rpc('perfil_email_salvar', { p_username: usuario, p_email: email });
    if (pe.error) emailGuardado = false;

    // Link para criar a senha
    if (!sb) return { http: 200, corpo: { ok: true, usuario, enviado: false, aviso: 'Usuário criado, mas o servidor está sem a chave de serviço para gerar o link. Passe uma senha provisória pela tela de usuários.' } };
    let interno = '';
    if (userId) {
        try { const u = await sb.auth.admin.getUserById(userId); interno = (u && u.data && u.data.user && u.data.user.email) || ''; } catch (e) { interno = ''; }
    }
    if (!interno) interno = emailInterno(usuario, tenant.email_dominio || (tenant.padrao ? DOMINIO_PADRAO : (tenant.slug ? tenant.slug + '.' + DOMINIO_PADRAO : DOMINIO_PADRAO)));
    const redirectTo = `${urlBase}/login?redefinir=1&convite=1${tenant.slug && !tenant.padrao ? '&empresa=' + encodeURIComponent(tenant.slug) : ''}`;
    let link = '';
    try {
        const g = await sb.auth.admin.generateLink({ type: 'recovery', email: interno, options: { redirectTo } });
        link = (g && !g.error && g.data && g.data.properties && g.data.properties.action_link) || '';
    } catch (e) { link = ''; }
    if (!link) return { http: 200, corpo: { ok: true, usuario, enviado: false, aviso: 'Usuário criado, mas não foi possível gerar o link. Passe uma senha provisória pela tela de usuários.' } };

    const quem = (ctx.profile && (ctx.profile.full_name || ctx.profile.username)) || '';
    const r = await enviar({
        tipo: 'acesso.convite', para: email, tenantId: tenant.id || null,
        dados: { nome: nome || usuario, usuario, empresa: tenant.nome || '', slug: tenant.padrao ? '' : (tenant.slug || ''), convidadoPor: quem, link }
    }, { sb });
    const enviado = !!r && r.status === 'enviado';
    return {
        http: 200,
        corpo: {
            ok: true, usuario, enviado, emailGuardado,
            status: r ? r.status : 'erro',
            aviso: enviado ? undefined
                : r && r.status === 'registrado' ? 'Usuário criado. O servidor está sem provedor de e-mail: o convite não saiu. Passe uma senha provisória pela tela de usuários.'
                    : 'Usuário criado, mas o e-mail não saiu' + (r && r.erro ? ' (' + r.erro + ')' : '') + '. Passe uma senha provisória pela tela de usuários.'
        }
    };
}

// =========================================================================
// Rota
// =========================================================================
const limitadorGlobal = criarLimitador();

// deps (testes): { admin: () => cliente service role, contexto: (req) => ctx, enviar, agora: () => Date, env, limitador }
export function criarHandler(deps = {}) {
    const admin = deps.admin || (() => adminClient());
    const contexto = deps.contexto || ((req) => getContext(req));
    const enviar = deps.enviar || enviarPadrao;
    const agora = deps.agora || (() => new Date());
    const env = deps.env || process.env;
    const limitador = deps.limitador || limitadorGlobal;

    return async function handler(req, res) {
        res.setHeader('Cache-Control', 'no-store');
        if (req.method !== 'POST') return res.status(405).json({ erro: 'Use POST.' });
        const acao = String((req.query && req.query.acao) || '').toLowerCase();
        try {
            const body = lerCorpo(req);
            const urlBase = appUrl(req, env);
            if (acao === 'recuperar') {
                let sb;
                try { sb = admin(); } catch (e) { return res.status(200).json({ ok: true, mensagem: MENSAGEM_GENERICA }); }
                const ua = String((req.headers && req.headers['user-agent']) || '');
                const r = await recuperar(body, { sb, ip: ipDe(req), ua, enviar, limitador, agora: agora(), urlBase });
                return res.status(r.http).json(r.corpo);
            }
            if (acao === 'convidar') {
                const ctx = await contexto(req);
                let sb = null;
                try { sb = admin(); } catch (e) { sb = null; }
                const r = await convidar(body, { ctx, sb, enviar, urlBase, agora: agora() });
                return res.status(r.http).json(r.corpo);
            }
            return res.status(400).json({ erro: 'Ação desconhecida. Use ?acao=recuperar ou ?acao=convidar.' });
        } catch (e) {
            const status = (e instanceof HttpError && e.status) || (e && e.status) || 500;
            if (status >= 500) console.error('[usuarios]', e);
            return res.status(status).json({ erro: status >= 500 ? 'Erro interno.' : String(e.message || e) });
        }
    };
}

export default criarHandler();
