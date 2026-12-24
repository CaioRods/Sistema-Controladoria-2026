import { enviarEmail } from '../_lib/email.js';

// Monta a função "avisar(tipo, tenant, assinatura, extra)" usada pelo
// webhook, pela rotina diária e pela área do cliente (api/conta.js):
// manda o e-mail ao contato da empresa.
const EXTRAS = ['faltam', 'fim_em', 'por', 'exclusao_em', 'excluida_em', 'motivo'];
export function criarAvisador(sb, deps = {}) {
    const enviar = deps.enviar || enviarEmail;
    return async function avisar(tipo, tenant, assinatura, extra) {
        if (!tenant || !tenant.email_contato) return { status: 'sem_destinatario' };
        const dados = Object.assign({
            empresa: tenant.nome, slug: tenant.slug, teste_ate: tenant.teste_ate,
            vencida_desde: assinatura && assinatura.vencida_desde
        }, extra && extra.value != null ? { valor: extra.value } : {});
        if (extra) EXTRAS.forEach(k => { if (extra[k] != null) dados[k] = extra[k]; });
        return enviar({ tipo, para: tenant.email_contato, dados, tenantId: tenant.id }, { sb });
    };
}
