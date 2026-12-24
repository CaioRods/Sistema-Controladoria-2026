import { supabaseAdmin, emailValido, dinheiro } from '../billing/_comum.js';

// =========================================================================
// E-mails transacionais do SaaS (biblioteca; NÃO é rota: a pasta "_lib"
// não vira função na Vercel)
//
// Uso (outras funções):
//   import { enviarEmail } from '../_lib/email.js'
//   await enviarEmail({ tipo: 'boas_vindas', para, dados, tenantId })
//
// Modelos:
//   - os do comercial ficam aqui (MODELOS, formato { assunto, linhas, botao });
//   - os de outros tópicos ficam em ./email-modelos/<topico>.js, que exportam
//     `modelos = { '<tipo>': (dados) => ({ assunto, html, texto }) }`
//     (HTML já com escape). São carregados com import() e podem não existir.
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
    }),
    cancelamento_confirmado: (d) => ({
        assunto: `Cancelamento da assinatura confirmado — ${produto()}`,
        linhas: [`A assinatura da empresa ${d.empresa || ''} foi cancelada${d.por ? ' por ' + d.por : ''}.`,
            d.fim_em ? `O acesso continua normal até ${dataBR(d.fim_em)}. Depois disso o sistema fica em somente leitura: dá para consultar e exportar os dados.` : 'O sistema fica em somente leitura: dá para consultar e exportar os dados.',
            'Nenhuma nova cobrança será gerada. Para voltar, basta assinar de novo na área "Minha assinatura".'],
        botao: { texto: 'Minha assinatura', url: appUrl() + '/pages/conta.html' }
    }),
    assinatura_encerrada: (d) => ({
        assunto: `Assinatura encerrada — ${produto()}`,
        linhas: [`O ciclo pago da empresa ${d.empresa || ''} terminou e a assinatura estava cancelada. O sistema agora está em somente leitura.`,
            'Os dados continuam guardados: dá para consultar e exportar. Para voltar a gravar, assine de novo na área "Minha assinatura".'],
        botao: { texto: 'Minha assinatura', url: appUrl() + '/pages/conta.html' }
    }),
    exclusao_agendada: (d) => ({
        assunto: `Exclusão dos dados agendada para ${dataBR(d.exclusao_em)} — ${produto()}`,
        linhas: [`Recebemos o pedido de exclusão dos dados da empresa ${d.empresa || ''}${d.por ? ', feito por ' + d.por : ''}.`,
            `Os dados serão apagados de forma definitiva em ${dataBR(d.exclusao_em)}. Até lá, exporte tudo o que precisar na área "Minha assinatura".`,
            'Se o pedido foi um engano, o administrador da empresa pode cancelar a exclusão na mesma tela até essa data.',
            'Ficam guardados apenas os registros exigidos por lei: faturas, assinatura, avisos de cobrança e os aceites dos termos.'],
        botao: { texto: 'Exportar ou cancelar', url: appUrl() + '/pages/conta.html' }
    }),
    exclusao_cancelada: (d) => ({
        assunto: `Exclusão dos dados cancelada — ${produto()}`,
        linhas: [`O pedido de exclusão dos dados da empresa ${d.empresa || ''} foi cancelado${d.por ? ' por ' + d.por : ''}. Nada foi apagado.`],
        botao: { texto: 'Entrar no sistema', url: appUrl() + '/login' }
    }),
    empresa_excluida: (d) => ({
        assunto: `Dados da empresa excluídos — ${produto()}`,
        linhas: [`Os dados da empresa ${d.empresa || ''} foram excluídos de forma definitiva em ${dataBR(d.excluida_em)}, como pedido.`,
            'Guardamos apenas o mínimo exigido por lei (faturas, assinatura, avisos de cobrança e aceites dos termos). As cópias de segurança expiram no ciclo normal de 30 dias.']
    })
};

// --------------------------------------------- modelos de outros tópicos
// Arquivos opcionais em ./email-modelos/: cada um exporta `modelos`.
export const MODELOS_EXTRAS_ARQUIVOS = ['acesso', 'avisos'];
let _extras = null;
export async function carregarModelos({ recarregar = false } = {}) {
    if (_extras && !recarregar) return _extras;
    const todos = {};
    for (const nome of MODELOS_EXTRAS_ARQUIVOS) {
        try {
            const m = await import('./email-modelos/' + nome + '.js');
            if (m && m.modelos && typeof m.modelos === 'object') Object.assign(todos, m.modelos);
        } catch (e) { /* o tópico ainda não criou o arquivo: segue sem ele */ }
    }
    _extras = todos;
    return _extras;
}
export function tiposDeEmail() { return Object.keys(Object.assign({}, MODELOS, _extras || {})); }

// Modelo de outro tópico (já carregado por carregarModelos) devolve
// { assunto, html, texto } pronto; os do comercial passam pela moldura abaixo.
export function montarEmail(tipo, dados) {
    const x = _extras && _extras[tipo];
    if (typeof x === 'function') {
        const r = x(dados || {}) || {};
        if (!r.assunto || (!r.html && !r.texto)) throw new Error('Modelo de e-mail incompleto: ' + tipo);
        return { assunto: String(r.assunto), html: r.html || ('<pre>' + esc(r.texto) + '</pre>'), texto: r.texto || '' };
    }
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
        await carregarModelos();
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
