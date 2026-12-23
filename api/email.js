import { supabaseAdmin, contexto, lerCorpo, erro, emailValido, dinheiro } from './billing/_comum.js';

// =========================================================================
// E-mails transacionais do SaaS
//
// Uso interno (outras funções): import { enviarEmail } from './email.js'
//   await enviarEmail({ tipo: 'boas_vindas', para, dados, tenantId })
//
// POST /api/email  (Authorization: Bearer <JWT do Supabase>)
//   Só o administrador da empresa, e só o modelo "convite":
//   { "tipo": "convite", "para": "pessoa@empresa.com", "nome": "Ana", "usuario": "ana" }
//   (limite de 50 convites por empresa por dia)
//
// Provedor por variável de ambiente:
//   EMAIL_PROVEDOR=resend  + RESEND_API_KEY + EMAIL_REMETENTE ("Controladoria <nao-responda@seudominio.com.br>")
//   Sem chave: o e-mail NÃO sai; fica só registrado em emails_enviados (status "registrado").
// Outras: PRODUTO_NOME (padrão "Controladoria"), APP_URL, SUPORTE_EMAIL.
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const produto = () => process.env.PRODUTO_NOME || 'Controladoria';
const appUrl = () => String(process.env.APP_URL || 'https://controladoria-seven.vercel.app').replace(/\/$/, '');
const suporte = () => process.env.SUPORTE_EMAIL || '';
const dataBR = (iso) => { const p = String(iso || '').slice(0, 10).split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : ''; };

// Cada modelo devolve { assunto, linhas: [parágrafos], botao: {texto, url} }
const MODELOS = {
    boas_vindas: (d) => ({
        assunto: `Bem-vindo ao ${produto()} — sua empresa está pronta`,
        linhas: [`Olá, ${d.nome || ''}.`,
            `A empresa ${d.empresa || ''} foi criada no ${produto()}. ${d.piloto ? 'O piloto' : 'O período de teste'} vai até ${dataBR(d.teste_ate)}.`,
            `Para entrar use o código da empresa ${d.slug || ''} e o usuário ${d.usuario || ''}.`,
            'Próximos passos: cadastre os usuários de cada setor, importe fornecedores e produtos e registre a primeira entrada na portaria.'],
        botao: { texto: 'Entrar no sistema', url: appUrl() + '/login' }
    }),
    convite: (d) => ({
        assunto: `${d.empresa || 'Sua empresa'} convidou você para o ${produto()}`,
        linhas: [`Olá, ${d.nome || ''}.`, `Você recebeu acesso ao ${produto()} da empresa ${d.empresa || ''}.`,
            `Código da empresa: ${d.slug || ''}. Usuário: ${d.usuario || ''}. A senha inicial é passada pelo administrador e deve ser trocada no primeiro acesso.`],
        botao: { texto: 'Entrar no sistema', url: appUrl() + '/login' }
    }),
    teste_acabando: (d) => ({
        assunto: `Seu teste do ${produto()} termina em ${d.faltam} dia(s)`,
        linhas: [`O período de teste da empresa ${d.empresa || ''} termina em ${dataBR(d.teste_ate)}.`,
            'Para continuar sem interrupção, escolha um plano na área "Minha assinatura". Seus dados ficam guardados.'],
        botao: { texto: 'Escolher plano', url: appUrl() + '/pages/conta.html' }
    }),
    fatura_vencida: (d) => ({
        assunto: `Fatura em atraso — ${produto()}`,
        linhas: [`Há uma fatura da empresa ${d.empresa || ''} vencida desde ${dataBR(d.vencida_desde)}.`,
            'Com 20 dias de atraso o sistema passa para somente leitura e com 30 dias o acesso é suspenso. Nenhum dado é apagado.'],
        botao: { texto: 'Ver faturas', url: appUrl() + '/pages/conta.html' }
    }),
    somente_leitura: (d) => ({
        assunto: `Acesso em somente leitura — ${produto()}`,
        linhas: [`A empresa ${d.empresa || ''} está em somente leitura: dá para consultar e exportar, mas não gravar.`,
            'Assim que o pagamento for confirmado o acesso volta ao normal automaticamente.'],
        botao: { texto: 'Regularizar', url: appUrl() + '/pages/conta.html' }
    }),
    suspenso: (d) => ({
        assunto: `Acesso suspenso — ${produto()}`,
        linhas: [`O acesso da empresa ${d.empresa || ''} foi suspenso por falta de pagamento.`,
            'Os dados continuam guardados. Ao regularizar, o acesso volta automaticamente. Em caso de dúvida, responda este e-mail.'],
        botao: { texto: 'Regularizar', url: appUrl() + '/pages/conta.html' }
    }),
    reativado: (d) => ({
        assunto: `Acesso normalizado — ${produto()}`,
        linhas: [`Pagamento identificado. O acesso da empresa ${d.empresa || ''} voltou ao normal.`],
        botao: { texto: 'Entrar no sistema', url: appUrl() + '/login' }
    }),
    pagamento_confirmado: (d) => ({
        assunto: `Pagamento recebido — ${produto()}`,
        linhas: [`Recebemos o pagamento de ${dinheiro(d.valor)} da empresa ${d.empresa || ''}. Obrigado.`,
            'A nota fiscal de serviço é enviada pelo sistema de cobrança.'],
        botao: { texto: 'Ver faturas', url: appUrl() + '/pages/conta.html' }
    }),
    lead_recebido: (d) => ({
        assunto: `Novo pedido de ${d.interesse || 'demonstração'}: ${d.empresa || ''}`,
        linhas: [`${d.nome || ''} (${d.email || ''}, ${d.telefone || 'sem telefone'}) da empresa ${d.empresa || ''} pediu ${d.interesse || 'demonstração'}.`, d.mensagem || ''],
        botao: { texto: 'Abrir painel', url: appUrl() + '/pages/superadmin.html' }
    })
};

export function montarEmail(tipo, dados) {
    const m = MODELOS[tipo];
    if (!m) throw new Error('Modelo de e-mail desconhecido: ' + tipo);
    const c = m(dados || {});
    const texto = c.linhas.filter(Boolean).join('\n\n') + (c.botao ? `\n\n${c.botao.texto}: ${c.botao.url}` : '') +
        `\n\n— ${produto()}` + (suporte() ? `\nSuporte: ${suporte()}` : '');
    const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#1e293b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:4px">
<tr><td style="padding:14px 20px;border-bottom:3px solid #c2413b;font-weight:bold;font-size:16px">${esc(produto())}</td></tr>
<tr><td style="padding:20px;font-size:14px;line-height:1.55">
${c.linhas.filter(Boolean).map(l => `<p style="margin:0 0 12px">${esc(l)}</p>`).join('')}
${c.botao ? `<p style="margin:18px 0 4px"><a href="${esc(c.botao.url)}" style="background:#c2413b;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:3px;display:inline-block">${esc(c.botao.texto)}</a></p>` : ''}
</td></tr>
<tr><td style="padding:12px 20px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">Mensagem automática do ${esc(produto())}.${suporte() ? ' Suporte: ' + esc(suporte()) : ''}</td></tr>
</table></td></tr></table></body></html>`;
    return { assunto: c.assunto, html, texto };
}

// Envia (ou só registra, sem provedor configurado). Nunca lança: devolve o status.
export async function enviarEmail({ tipo, para, dados, tenantId = null }, { sb = supabaseAdmin(), fetchFn = globalThis.fetch, env = process.env } = {}) {
    let status = 'registrado', provedor = null, provedorId = null, falha = null, assunto = null;
    try {
        if (!emailValido(para)) throw new Error('destinatário inválido');
        const m = montarEmail(tipo, dados);
        assunto = m.assunto;
        const prov = String(env.EMAIL_PROVEDOR || (env.RESEND_API_KEY ? 'resend' : '')).toLowerCase();
        if (prov === 'resend' && env.RESEND_API_KEY && env.EMAIL_REMETENTE) {
            provedor = 'resend';
            const r = await fetchFn('https://api.resend.com/emails', {
                method: 'POST',
                headers: { 'Authorization': 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
                body: JSON.stringify({ from: env.EMAIL_REMETENTE, to: [para], subject: m.assunto, html: m.html, text: m.texto,
                    reply_to: env.SUPORTE_EMAIL || undefined })
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error((j && j.message) || ('provedor respondeu ' + r.status));
            status = 'enviado'; provedorId = j && j.id;
        } else {
            console.log(`[email] sem provedor configurado — registrado: ${tipo} para ${para}`);
        }
    } catch (e) {
        status = 'erro'; falha = String(e.message || e);
    }
    if (sb) {
        try {
            await sb.from('emails_enviados').insert({ tenant_id: tenantId, para: String(para || '').slice(0, 200), tipo, assunto, status, provedor, provedor_id: provedorId, erro: falha });
        } catch (e) { /* registro é melhor esforço */ }
    }
    return { status, erro: falha };
}

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return erro(res, 405, 'Use POST.');
    const sb = supabaseAdmin();
    if (!sb) return erro(res, 503, 'Servidor sem as variáveis do Supabase.');
    const ctx = await contexto(req, sb);
    if (!ctx || !ctx.user) return erro(res, 401, 'Entre no sistema.');
    if (!ctx.isAdmin || !ctx.tenant) return erro(res, 403, 'Só o administrador da empresa envia convites.');
    const b = lerCorpo(req);
    if (b.tipo !== 'convite') return erro(res, 400, 'Só o modelo "convite" pode ser enviado por aqui.');
    if (!emailValido(b.para)) return erro(res, 400, 'E-mail inválido.');
    const desde = new Date(Date.now() - 86400000).toISOString();
    const n = await sb.from('emails_enviados').select('id', { count: 'exact', head: true }).eq('tenant_id', ctx.tenant.id).eq('tipo', 'convite').gte('criado_em', desde);
    if ((n.count || 0) >= 50) return erro(res, 429, 'Limite de 50 convites por dia atingido.');
    const r = await enviarEmail({ tipo: 'convite', para: String(b.para).trim(), tenantId: ctx.tenant.id,
        dados: { nome: String(b.nome || '').slice(0, 120), usuario: String(b.usuario || '').slice(0, 60), empresa: ctx.tenant.nome, slug: ctx.tenant.slug } }, { sb });
    return res.status(r.status === 'erro' ? 502 : 200).json({ ok: r.status !== 'erro', status: r.status, erro: r.erro || undefined });
}
