// =========================================================================
// Modelos de e-mail do tópico AVISOS (carregados por api/_lib/email.js)
//
//   'avisos.resumo'  avisos ainda não lidos de um usuário, num e-mail só
//                    dados = { nome, empresa, appUrl, avisos: [{ titulo, texto, link, criado_em }] }
//
// Devolve { assunto, html, texto } com todo texto variável escapado.
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const produto = () => process.env.PRODUTO_NOME || 'Controladoria';
const suporte = () => process.env.SUPORTE_EMAIL || '';
const linkSeguro = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || '')) ? String(u).replace(/\/$/, '') : '');
// Horário de Brasília para o e-mail (o criado_em vem do banco em UTC)
function quando(iso) {
    const t = Date.parse(iso);
    if (isNaN(t)) return '';
    const d = new Date(t - 3 * 3600e3).toISOString();
    return `${d.slice(8, 10)}/${d.slice(5, 7)} ${d.slice(11, 16)}`;
}

export const modelos = {
    'avisos.resumo': (d) => {
        const avisos = (Array.isArray(d.avisos) ? d.avisos : []).slice(0, 30);
        const extra = Math.max(0, (Array.isArray(d.avisos) ? d.avisos.length : 0) - avisos.length);
        const url = linkSeguro(d.appUrl) ? linkSeguro(d.appUrl) + '/pages/home.html' : '';
        const n = avisos.length + extra;
        const assunto = n === 1 ? `${avisos[0].titulo} - ${produto()}` : `${n} avisos pendentes - ${produto()}`;
        const ola = `Olá${d.nome ? ', ' + d.nome : ''}.`;
        const intro = `Há ${n === 1 ? 'um aviso' : n + ' avisos'} esperando por você${d.empresa ? ' na empresa ' + d.empresa : ''}:`;
        const texto = [ola, intro, ...avisos.map((a) => `- ${a.titulo}${a.texto ? ' (' + a.texto + ')' : ''} ${quando(a.criado_em)}`),
            extra ? `E mais ${extra} aviso(s).` : '', url ? 'Abrir o sistema: ' + url : '',
            'Para parar de receber estes e-mails, abra o sino de avisos no sistema e desligue em "Preferências".',
            `- ${produto()}` + (suporte() ? `\nSuporte: ${suporte()}` : '')].filter(Boolean).join('\n\n');
        const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#1e293b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:4px">
<tr><td style="padding:14px 20px;border-bottom:3px solid #c2413b;font-weight:bold;font-size:16px">${esc(produto())}</td></tr>
<tr><td style="padding:20px;font-size:14px;line-height:1.55">
<p style="margin:0 0 12px">${esc(ola)}</p><p style="margin:0 0 12px">${esc(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
${avisos.map((a) => `<tr><td style="padding:8px 0;border-top:1px solid #e2e8f0"><b>${esc(a.titulo)}</b>${a.texto ? `<br><span style="color:#475569;font-size:13px">${esc(a.texto)}</span>` : ''}<br><span style="color:#94a3b8;font-size:12px">${esc(quando(a.criado_em))}</span></td></tr>`).join('')}
</table>
${extra ? `<p style="margin:10px 0 0;color:#475569">E mais ${esc(extra)} aviso(s).</p>` : ''}
${url ? `<p style="margin:18px 0 4px"><a href="${esc(url)}" style="background:#c2413b;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:3px;display:inline-block">Abrir o sistema</a></p>` : ''}
<p style="margin:16px 0 0;font-size:12px;color:#64748b">Para parar de receber estes e-mails, abra o sino de avisos no sistema e desligue em "Preferências".</p>
</td></tr>
<tr><td style="padding:12px 20px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">Mensagem automática do ${esc(produto())}.${suporte() ? ' Suporte: ' + esc(suporte()) : ''}</td></tr>
</table></td></tr></table></body></html>`;
        return { assunto, html, texto };
    }
};
