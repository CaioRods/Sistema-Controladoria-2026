import { supabaseAdmin, repoSupabase, asaasClient, contexto, lerCorpo, erro, hojeISO, somaDias, cnpjValido, cpfValido, soDigitos } from './_comum.js';

// =========================================================================
// Assinar ou trocar de plano (área "Minha assinatura")
//
// POST /api/billing/assinar  (Authorization: Bearer <JWT do Supabase>)
//   { "plano": "essencial" | "profissional", "cnpj"?: "...", "email_financeiro"?: "..." }
//
// - Só o administrador da empresa.
// - Primeira vez: cria o cliente e a assinatura MENSAL no Asaas com forma de
//   pagamento "UNDEFINED" (o cliente escolhe boleto, Pix ou cartão NA
//   FATURA DO ASAAS — nenhum dado de cartão passa pelo nosso servidor).
//   Devolve o link da primeira fatura.
// - Já assinante: troca o valor da assinatura (cobranças pendentes também).
// - Assinatura cancelada: assinar de novo cria uma assinatura nova no Asaas.
//   Rebaixar de plano exige estar dentro dos limites do plano novo.
// - Corporativo é negociado: devolve 409 pedindo contato comercial.
// - Sem ASAAS_API_KEY: responde 503 (ou simula, com ASAAS_ENV=simulado).
//
// Variáveis: ASAAS_API_KEY, ASAAS_ENV, VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const PLANOS_AUTOATENDIMENTO = ['essencial', 'profissional'];

export async function assinar({ ctx, body, repo, asaas, agora = new Date() }) {
    if (!ctx || !ctx.user) return { http: 401, erro: 'Entre no sistema.' };
    if (!ctx.isAdmin || !ctx.tenant) return { http: 403, erro: 'Só o administrador da empresa pode assinar ou trocar de plano.' };
    const planoId = String((body && body.plano) || '').toLowerCase();
    if (planoId === 'corporativo') return { http: 409, erro: 'O plano Corporativo é negociado com o comercial. Abra um chamado ou fale com vendas.' };
    if (!PLANOS_AUTOATENDIMENTO.includes(planoId)) return { http: 400, erro: 'Plano inválido.' };
    if (!asaas) return { http: 503, erro: 'Cobrança ainda não configurada no servidor (ASAAS_API_KEY).' };

    const tenantId = ctx.tenant.id;
    const [tenant, plano, atual] = await Promise.all([repo.tenant(tenantId), repo.plano(planoId), repo.assinaturaPorTenant(tenantId)]);
    if (!tenant) return { http: 404, erro: 'Empresa não encontrada.' };
    if (!plano || plano.ativo === false) return { http: 400, erro: 'Plano indisponível.' };
    if (atual && atual.isento) return { http: 409, erro: 'Esta empresa é isenta de cobrança.' };

    // Rebaixamento: confere limites
    const limUsu = plano.limites && plano.limites.usuarios;
    if (limUsu != null && repo.usuariosAtivos) {
        const n = await repo.usuariosAtivos(tenantId);
        if (n > limUsu) return { http: 409, erro: `O plano ${plano.nome} permite ${limUsu} usuários e a empresa tem ${n} ativos. Desative alguns antes de trocar.` };
    }

    const doc = soDigitos(body && body.cnpj) ? String(body.cnpj) : (tenant.cnpj || '');
    const docLimpo = String(doc).toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (!(cnpjValido(docLimpo) || cpfValido(docLimpo))) return { http: 400, erro: 'Informe um CNPJ válido para emitir a cobrança e a nota fiscal.' };
    const emailFin = (body && body.email_financeiro) || tenant.email_contato;
    const valor = Number(plano.preco_mensal);
    const descricao = `Assinatura ${plano.nome} — ${tenant.razao_social || tenant.nome}`;

    let customerId = atual && atual.asaas_customer_id;
    if (!customerId) {
        const c = await asaas.criarCliente({ name: tenant.razao_social || tenant.nome, cpfCnpj: docLimpo, email: emailFin,
            mobilePhone: soDigitos(tenant.telefone) || undefined, externalReference: tenantId, notificationDisabled: false });
        customerId = c.id;
    }

    const voltando = !!(atual && atual.status === 'cancelada');
    let subId = voltando ? null : (atual && atual.asaas_subscription_id);
    let acao;
    if (!subId) {
        // Primeira cobrança: no fim do teste (se ainda houver) ou em 3 dias
        const hoje = hojeISO(agora);
        const fimTeste = tenant.teste_ate ? String(tenant.teste_ate).slice(0, 10) : null;
        const venc = fimTeste && fimTeste > hoje ? fimTeste : somaDias(hoje, 3);
        const s = await asaas.criarAssinatura({ customer: customerId, billingType: 'UNDEFINED', value: valor, nextDueDate: venc,
            cycle: 'MONTHLY', description: descricao, externalReference: tenantId });
        subId = s.id;
        acao = voltando ? 'reativada' : 'criada';
    } else {
        await asaas.atualizarAssinatura(subId, { value: valor, description: descricao, updatePendingPayments: true });
        acao = 'alterada';
    }

    let link = null;
    try {
        const p = await asaas.pagamentosDaAssinatura(subId);
        const lista = (p && p.data) || [];
        const aberta = lista.find(x => x.status === 'OVERDUE') || lista.find(x => x.status === 'PENDING');
        link = aberta ? aberta.invoiceUrl : null;
    } catch (e) { /* o link também chega pelo webhook */ }

    const dadosAss = {
        tenant_id: tenantId, plano_id: planoId, valor_mensal: valor, asaas_customer_id: customerId, asaas_subscription_id: subId,
        forma_pagamento: 'UNDEFINED',
        status: atual && ['ativa', 'vencida', 'teste', 'piloto'].includes(atual.status) ? atual.status : (voltando ? 'ativa' : (asaas.modo === 'simulado' ? 'simulada' : 'teste')),
        atualizado_em: new Date().toISOString()
    };
    if (voltando) Object.assign(dadosAss, { cancelada_em: null, cancelamento_motivo: null, fim_em: null, vencida_desde: null });
    if (atual) await repo.atualizarAssinatura(tenantId, dadosAss);
    else await repo.criarAssinatura(dadosAss);

    // Plano novo vale já: módulos e limites da empresa
    const mudT = { plano: planoId, modulos: plano.modulos, limites: plano.limites };
    if (voltando && ['somente_leitura', 'suspenso'].includes(tenant.status)) mudT.status = 'ativo';
    if (!tenant.cnpj && docLimpo) mudT.cnpj = docLimpo;
    await repo.atualizarTenant(tenantId, mudT);

    return { http: 200, ok: true, acao, plano: planoId, valor, link, modo: asaas.modo };
}

export function criarHandler(deps = {}) {
    return async function handler(req, res) {
        res.setHeader('Cache-Control', 'no-store');
        if (req.method !== 'POST') return erro(res, 405, 'Use POST.');
        const sb = deps.repo ? null : supabaseAdmin();
        const repo = deps.repo || (sb && repoSupabase(sb));
        if (!repo) return erro(res, 503, 'Servidor sem as variáveis do Supabase.');
        try {
            const ctx = deps.ctx || await contexto(req, sb);
            const asaas = deps.asaas !== undefined ? deps.asaas : asaasClient();
            const r = await assinar({ ctx, body: lerCorpo(req), repo, asaas, agora: deps.agora });
            const { http, ...resto } = r;
            return res.status(http).json(resto);
        } catch (e) {
            console.error('[billing/assinar]', e && e.message);
            return erro(res, 502, 'Não foi possível falar com o sistema de cobrança: ' + (e && e.message));
        }
    };
}

export default criarHandler();
