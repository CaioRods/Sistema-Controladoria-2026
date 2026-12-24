import { supabaseAdmin, lerCorpo, erro, ipDe, cnpjValido, emailValido, soDigitos, hojeISO, somaDias } from './billing/_comum.js';
import { enviarEmail } from './_lib/email.js';

// =========================================================================
// Cadastro de empresa nova (página pública cadastro.html)
//
// POST /api/onboarding
//   { empresa, razao_social?, cnpj, setor?, responsavel, email, telefone?,
//     usuario, senha, plano: "essencial"|"profissional"|"corporativo",
//     modalidade: "teste"|"piloto",
//     aceites: { termos: true, privacidade: true, dpa: true } }
//
// Cria, nesta ordem (desfaz tudo se algo falhar):
//   1. a empresa (tenants) em status "teste" — 14 dias de teste ou 30 de piloto
//   2. o primeiro administrador no Supabase Auth + perfil "admin" da empresa
//   3. a assinatura (status "teste" ou "piloto"), sem cobrar nada ainda
//   4. o registro dos aceites (termos, privacidade e DPA) com data, IP e navegador
//   5. o e-mail de boas-vindas (e aviso ao comercial)
//
// A senha vai direto para o Supabase Auth (nunca é gravada em tabela nossa).
//
// Proteção contra robôs (opcional): Cloudflare Turnstile.
//   TURNSTILE_SITE_KEY (pública, vai para a página) e TURNSTILE_SECRET (só
//   servidor). Com as duas, o cadastro exige { turnstile: "<token>" }.
//   Sem elas, funciona como antes (campo-armadilha + limite por IP).
// GET /api/onboarding?acao=config -> { turnstile: "<site key>" | "" }
//
// Variáveis: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, TESTE_DIAS (14),
//            PILOTO_DIAS (30), COMERCIAL_EMAIL (aviso de nova empresa),
//            TURNSTILE_SITE_KEY, TURNSTILE_SECRET
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const DOCS = ['termos', 'privacidade', 'dpa'];
const RESERVADOS = ['wilson', 'admin', 'api', 'www', 'app', 'suporte', 'demo', 'teste', 'login', 'super', 'vendas'];

export function slugDe(nome) {
    return String(nome || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/\b(ltda|me|epp|s\/?a|eireli|industria|comercio)\b/g, ' ')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, '') || 'empresa';
}

export function validarCadastro(b, { semAceites = false } = {}) {
    const e = [];
    const empresa = String(b.empresa || '').trim();
    if (empresa.length < 2) e.push('Informe o nome da empresa.');
    if (!cnpjValido(b.cnpj)) e.push('CNPJ inválido.');
    if (String(b.responsavel || '').trim().length < 3) e.push('Informe o nome do responsável.');
    if (!emailValido(b.email)) e.push('E-mail inválido.');
    const usuario = String(b.usuario || '').trim();
    if (!/^[A-Za-z0-9._-]{3,30}$/.test(usuario)) e.push('Usuário: 3 a 30 letras, números, ponto, hífen ou sublinhado, sem espaço.');
    const senha = String(b.senha || '');
    if (senha.length < 8 || !/[A-Za-z]/.test(senha) || !/\d/.test(senha)) e.push('A senha precisa ter pelo menos 8 caracteres, com letras e números.');
    if (!['essencial', 'profissional', 'corporativo'].includes(b.plano)) e.push('Escolha um plano.');
    if (!['teste', 'piloto'].includes(b.modalidade || 'teste')) e.push('Modalidade inválida.');
    const ac = b.aceites || {};
    if (!semAceites && !DOCS.every(d => ac[d] === true)) e.push('É preciso aceitar os Termos de Uso, a Política de Privacidade e o Acordo de Tratamento de Dados.');
    return e;
}

// deps: { sb (service role), agora, enviar, ip, ua }
// peloPainel: empresa criada pelo dono do sistema (painel). Os aceites ficam para
// o administrador da empresa (não registra aceite em nome do cliente) e não há
// limite por IP nem aviso ao comercial.
export async function criarEmpresa(b, { sb, agora = new Date(), enviar = enviarEmail, ip = null, ua = null, peloPainel = false } = {}) {
    const erros = validarCadastro(b, { semAceites: peloPainel });
    if (erros.length) return { http: 400, erro: erros.join(' '), erros };

    // Limite simples contra abuso: 3 empresas por IP por hora
    if (ip && !peloPainel) {
        const desde = new Date(agora.getTime() - 3600000).toISOString();
        const r = await sb.from('termos_aceites').select('id', { count: 'exact', head: true }).eq('ip', ip).eq('origem', 'cadastro').gte('aceito_em', desde);
        if ((r.count || 0) >= 9) return { http: 429, erro: 'Muitos cadastros seguidos deste endereço. Tente mais tarde ou fale com o comercial.' };
    }

    const cnpj = String(b.cnpj).toUpperCase().replace(/[^0-9A-Z]/g, '');
    const ja = await sb.from('tenants').select('id').eq('cnpj', cnpj).limit(1);
    if (ja.data && ja.data.length) return { http: 409, erro: 'Já existe uma empresa com este CNPJ. Fale com o suporte para recuperar o acesso.' };

    const plano = (await sb.from('planos').select('*').eq('id', b.plano).maybeSingle()).data;
    if (!plano) return { http: 400, erro: 'Plano indisponível.' };

    // Código da empresa (slug) único
    let base = slugDe(b.empresa);
    if (RESERVADOS.includes(base)) base = base + '-1';
    let slug = base;
    for (let i = 2; i < 50; i++) {
        const x = await sb.from('tenants').select('id').eq('slug', slug).limit(1);
        if (!x.data || !x.data.length) break;
        slug = (base.slice(0, 21) + '-' + i);
    }

    const piloto = b.modalidade === 'piloto';
    const dias = piloto ? Number(process.env.PILOTO_DIAS || 30) : Number(process.env.TESTE_DIAS || 14);
    const testeAte = somaDias(hojeISO(agora), dias); // data (último dia do teste)
    const nome = String(b.empresa).trim().slice(0, 120);
    const usuario = String(b.usuario).trim();
    const desfazer = [];

    try {
        // 1. empresa
        const t = await sb.from('tenants').insert({
            slug, nome, status: 'teste', plano: plano.id, modulos: plano.modulos, limites: plano.limites,
            marca: { nome }, teste_ate: testeAte,
            razao_social: String(b.razao_social || nome).trim().slice(0, 160), cnpj,
            email_contato: String(b.email).trim().toLowerCase(), telefone: String(b.telefone || '').slice(0, 30),
            responsavel: String(b.responsavel).trim().slice(0, 120), setor_atuacao: String(b.setor || '').slice(0, 80), origem: peloPainel ? 'painel' : 'cadastro'
        }).select('*').single();
        if (t.error) throw t.error;
        const tenant = t.data;
        desfazer.push(() => sb.from('tenants').delete().eq('id', tenant.id));

        // 2. administrador
        const em = await sb.rpc('comercial_email_login', { p_username: usuario, p_tenant: tenant.id });
        if (em.error) throw em.error;
        const u = await sb.auth.admin.createUser({
            email: em.data, password: String(b.senha), email_confirm: true,
            user_metadata: { nome: String(b.responsavel).trim(), email_contato: String(b.email).trim().toLowerCase() },
            app_metadata: { tenant_id: tenant.id, tenant_slug: slug }
        });
        if (u.error) {
            if (/already|registered|exists/i.test(u.error.message || '')) return await desfazerTudo(desfazer, { http: 409, erro: 'Este nome de usuário já existe. Escolha outro.' });
            throw u.error;
        }
        const userId = u.data.user.id;
        desfazer.push(() => sb.auth.admin.deleteUser(userId));

        const p = await sb.from('profiles').upsert({
            id: userId, username: usuario, role: 'admin', sector: 'recebimento', label: 'Administrador',
            full_name: String(b.responsavel).trim().slice(0, 120), active: true, must_change_password: false, tenant_id: tenant.id
        }, { onConflict: 'id' });
        if (p.error) {
            if (p.error.code === '23505') return await desfazerTudo(desfazer, { http: 409, erro: 'Este nome de usuário já existe. Escolha outro.' });
            throw p.error;
        }

        // 3. assinatura (sem cobrança ainda)
        const a = await sb.from('assinaturas').insert({
            tenant_id: tenant.id, plano_id: plano.id, status: piloto ? 'piloto' : 'teste', valor_mensal: plano.preco_mensal,
            observacao: piloto ? 'Piloto pago de 30 dias, abatido da implantação.' : null
        });
        if (a.error) throw a.error;

        // 4. aceites (pelo painel: o administrador da empresa aceita depois)
        if (!peloPainel) {
        const vers = (await sb.from('termos_versoes').select('documento, versao, publicado_em').eq('vigente', true)).data || [];
        const linhas = DOCS.map(d => {
            const v = vers.filter(x => x.documento === d).sort((x, y) => String(y.publicado_em).localeCompare(String(x.publicado_em)))[0];
            return { tenant_id: tenant.id, user_id: userId, email: String(b.email).trim().toLowerCase(), nome: String(b.responsavel).trim(),
                documento: d, versao: (v && v.versao) || String(b.versoes && b.versoes[d] || 'desconhecida'), ip, user_agent: ua ? String(ua).slice(0, 300) : null, origem: 'cadastro' };
        });
        const ac = await sb.from('termos_aceites').insert(linhas);
        if (ac.error) throw ac.error;
        }

        // 5. e-mails (não bloqueiam)
        await enviar({ tipo: 'boas_vindas', para: String(b.email).trim(), tenantId: tenant.id,
            dados: { nome: String(b.responsavel).trim(), empresa: nome, slug, usuario, teste_ate: testeAte, piloto } }, { sb }).catch(() => {});
        if (process.env.COMERCIAL_EMAIL && !peloPainel) {
            await enviar({ tipo: 'lead_recebido', para: process.env.COMERCIAL_EMAIL, tenantId: tenant.id,
                dados: { nome: b.responsavel, email: b.email, telefone: b.telefone, empresa: nome, interesse: piloto ? 'piloto (cadastro)' : 'teste (cadastro)' } }, { sb }).catch(() => {});
        }

        return { http: 201, ok: true, slug, usuario, teste_ate: testeAte, modalidade: piloto ? 'piloto' : 'teste', plano: plano.id };
    } catch (e) {
        console.error('[onboarding]', e && e.message);
        return await desfazerTudo(desfazer, { http: 500, erro: 'Não foi possível criar a empresa agora. Nada foi gravado. Tente de novo em instantes.' });
    }
}

// Confere o token do Turnstile na Cloudflare. Sem TURNSTILE_SECRET: não exige.
export async function conferirTurnstile(token, { env = process.env, ip = null, fetchFn = globalThis.fetch } = {}) {
    const segredo = env.TURNSTILE_SECRET || '';
    if (!segredo) return { ok: true, exigido: false };
    if (!token || String(token).length > 2048) return { ok: false, exigido: true, erro: 'Confirme que você não é um robô (caixa de verificação no fim do formulário).' };
    try {
        const corpo = new URLSearchParams({ secret: segredo, response: String(token) });
        if (ip) corpo.set('remoteip', ip);
        const r = await fetchFn('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: corpo.toString()
        });
        const j = await r.json().catch(() => ({}));
        if (j && j.success === true) return { ok: true, exigido: true };
        return { ok: false, exigido: true, erro: 'A verificação contra robôs falhou ou expirou. Marque a caixa de novo e envie.' };
    } catch (e) {
        return { ok: false, exigido: true, erro: 'Não foi possível conferir a verificação contra robôs agora. Tente de novo em instantes.' };
    }
}

async function desfazerTudo(passos, resposta) {
    for (const f of passos.reverse()) { try { await f(); } catch (e) { /* segue desfazendo */ } }
    return resposta;
}

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const acao = String((req.query && req.query.acao) || '');
    if (req.method === 'GET' && acao === 'config') {
        // Só a chave pública do Turnstile (e apenas se o segredo também existir)
        const ativo = !!(process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET);
        return res.status(200).json({ turnstile: ativo ? String(process.env.TURNSTILE_SITE_KEY) : '' });
    }
    if (req.method !== 'POST') return erro(res, 405, 'Use POST.');
    const sb = supabaseAdmin();
    if (!sb) return erro(res, 503, 'Cadastro indisponível: servidor sem as variáveis do Supabase.');
    const b = lerCorpo(req);
    if (b.site) return res.status(201).json({ ok: true }); // campo-armadilha para robôs
    const ts = await conferirTurnstile(b.turnstile, { ip: ipDe(req) });
    if (!ts.ok) return erro(res, 400, ts.erro);
    const r = await criarEmpresa(b, { sb, ip: ipDe(req), ua: req.headers['user-agent'] });
    const { http, ...resto } = r;
    return res.status(http).json(resto);
}
