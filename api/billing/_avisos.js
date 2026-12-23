import { enviarEmail } from '../email.js';

// Monta a função "avisar(tipo, tenant, assinatura, extra)" usada pelo
// webhook e pela rotina diária: manda o e-mail ao contato da empresa.
export function criarAvisador(sb, deps = {}) {
    const enviar = deps.enviar || enviarEmail;
    return async function avisar(tipo, tenant, assinatura, extra) {
        if (!tenant || !tenant.email_contato) return { status: 'sem_destinatario' };
        const dados = Object.assign({
            empresa: tenant.nome, slug: tenant.slug, teste_ate: tenant.teste_ate,
            vencida_desde: assinatura && assinatura.vencida_desde
        }, extra && extra.value != null ? { valor: extra.value } : {}, extra && extra.faltam != null ? { faltam: extra.faltam } : {});
        return enviar({ tipo, para: tenant.email_contato, dados, tenantId: tenant.id }, { sb });
    };
}
