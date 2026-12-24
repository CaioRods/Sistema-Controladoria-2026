// =========================================================================
// Modelos de e-mail do tópico ACESSO (carregados por api/_lib/email.js)
//
//   'acesso.recuperar'  link para criar uma senha nova ("Esqueci a senha")
//   'acesso.convite'    convite de usuário novo, com link para definir a senha
//
// Cada modelo recebe os dados e devolve { assunto, html, texto } com todo o
// texto variável escapado. O link vem pronto do Supabase Auth (generateLink).
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const produto = () => process.env.PRODUTO_NOME || 'Controladoria';
const suporte = () => process.env.SUPORTE_EMAIL || '';
// Só links http(s): qualquer outra coisa vira vazio (sem "javascript:")
const linkSeguro = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || '')) ? String(u) : '');

function moldura({ assunto, linhas, botao, rodapeExtra }) {
    const url = botao ? linkSeguro(botao.url) : '';
    const texto = linhas.filter(Boolean).join('\n\n')
        + (url ? `\n\n${botao.texto}: ${url}` : '')
        + (rodapeExtra ? `\n\n${rodapeExtra}` : '')
        + `\n\n- ${produto()}` + (suporte() ? `\nSuporte: ${suporte()}` : '');
    const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#1e293b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:4px">
<tr><td style="padding:14px 20px;border-bottom:3px solid #c2413b;font-weight:bold;font-size:16px">${esc(produto())}</td></tr>
<tr><td style="padding:20px;font-size:14px;line-height:1.55">
${linhas.filter(Boolean).map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join('')}
${url ? `<p style="margin:18px 0 4px"><a href="${esc(url)}" style="background:#c2413b;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:3px;display:inline-block">${esc(botao.texto)}</a></p>
<p style="margin:12px 0 0;font-size:12px;color:#64748b">Se o botão não abrir, copie este endereço no navegador:<br><span style="word-break:break-all">${esc(url)}</span></p>` : ''}
${rodapeExtra ? `<p style="margin:16px 0 0;font-size:12px;color:#64748b">${esc(rodapeExtra)}</p>` : ''}
</td></tr>
<tr><td style="padding:12px 20px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">Mensagem automática do ${esc(produto())}.${suporte() ? ' Suporte: ' + esc(suporte()) : ''}</td></tr>
</table></td></tr></table></body></html>`;
    return { assunto, html, texto };
}

export const modelos = {
    'acesso.recuperar': (d = {}) => moldura({
        assunto: `Criar uma senha nova - ${produto()}`,
        linhas: [
            `Olá, ${d.nome || d.usuario || ''}.`,
            `Recebemos um pedido para criar uma senha nova para o usuário ${d.usuario || ''}${d.empresa ? ' da empresa ' + d.empresa : ''}.`,
            'Clique no botão abaixo para escolher a senha nova. O link vale por pouco tempo e só pode ser usado uma vez.'
        ],
        botao: { texto: 'Criar senha nova', url: d.link },
        rodapeExtra: 'Se você não pediu, ignore este e-mail: a sua senha atual continua valendo.'
    }),
    'acesso.convite': (d = {}) => moldura({
        assunto: `${d.empresa || 'Sua empresa'} convidou você para o ${produto()}`,
        linhas: [
            `Olá, ${d.nome || d.usuario || ''}.`,
            `${d.convidadoPor ? d.convidadoPor + ' liberou' : 'Foi liberado'} o seu acesso ao ${produto()}${d.empresa ? ' da empresa ' + d.empresa : ''}.`,
            `Usuário: ${d.usuario || ''}.${d.slug ? ' Código da empresa: ' + d.slug + '.' : ''}`,
            'Clique no botão abaixo para criar a sua senha. Depois é só entrar com o usuário e a senha escolhida.'
        ],
        botao: { texto: 'Criar minha senha', url: d.link },
        rodapeExtra: 'O link vale por pouco tempo. Se vencer, use "Esqueci a senha" na tela de entrada ou peça um convite novo ao administrador.'
    })
};
