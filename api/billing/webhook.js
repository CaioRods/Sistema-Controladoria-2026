import { supabaseAdmin, repoSupabase, processarEventoAsaas, lerCorpo, iguais, erro } from './_comum.js';
import { criarAvisador } from './_avisos.js';

// =========================================================================
// Webhook do Asaas
//
// POST /api/billing/webhook
//   Cabeçalho: asaas-access-token: <ASAAS_WEBHOOK_TOKEN>  (o token que você
//   digitou ao criar o webhook no painel do Asaas; NÃO é a chave da API)
//   Corpo: { id: "evt_...", event: "PAYMENT_RECEIVED", payment: {...} }
//
// - Cada aviso é gravado em billing_eventos pelo id: se o Asaas mandar o
//   mesmo aviso de novo, ele não é processado outra vez.
// - Atualiza faturas, assinatura e o status da empresa (régua 10/20/30).
// - Responde 200 rápido; erro interno devolve 500 para o Asaas tentar de novo.
//
// Variáveis: ASAAS_WEBHOOK_TOKEN, VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

export function criarHandler(deps = {}) {
    return async function handler(req, res) {
        res.setHeader('Cache-Control', 'no-store');
        if (req.method !== 'POST') return erro(res, 405, 'Use POST.');
        const esperado = deps.token != null ? deps.token : process.env.ASAAS_WEBHOOK_TOKEN;
        if (!esperado || String(esperado).length < 32) return erro(res, 503, 'Webhook sem ASAAS_WEBHOOK_TOKEN (mínimo 32 caracteres).');
        if (!iguais(req.headers['asaas-access-token'], esperado)) return erro(res, 401, 'Token do webhook inválido.');

        const sb = deps.repo ? null : supabaseAdmin();
        const repo = deps.repo || (sb && repoSupabase(sb));
        if (!repo) return erro(res, 503, 'Servidor sem as variáveis do Supabase.');

        const evt = lerCorpo(req);
        if (!evt || !evt.id || !evt.event) return erro(res, 400, 'Aviso sem "id" ou "event".');
        try {
            const r = await processarEventoAsaas(evt, { repo, agora: deps.agora, avisar: deps.avisar !== undefined ? deps.avisar : (sb ? criarAvisador(sb) : null) });
            return res.status(200).json(Object.assign({ recebido: true }, r));
        } catch (e) {
            console.error('[billing/webhook]', evt.event, e && e.message);
            return erro(res, 500, 'Falha ao processar; o Asaas vai reenviar.');
        }
    };
}

export default criarHandler();
