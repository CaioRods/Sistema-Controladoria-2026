import { supabaseAdmin, repoSupabase, aplicarRegua, tokenDe, iguais, erro } from './_comum.js';
import { criarAvisador } from './_avisos.js';

// =========================================================================
// Rotina diária de cobrança (Vercel Cron)
//
// GET /api/billing/cron   — a Vercel manda "Authorization: Bearer <CRON_SECRET>"
//
// Para cada empresa com assinatura (menos as isentas e as travadas pelo
// dono do SaaS):
//   - fatura vencida há 10 dias  -> status "atrasado" (aviso no sistema)
//   - 20 dias                    -> "somente_leitura"
//   - 30 dias                    -> "suspenso"   (nenhum dado é apagado)
//   - teste vencido              -> "somente_leitura"; 30 dias depois, "suspenso"
//   - aviso por e-mail 3 dias antes do fim do teste
// Pagamento confirmado volta a empresa para "ativo" (pelo webhook e aqui).
//
// Variáveis: CRON_SECRET, VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

export function criarHandler(deps = {}) {
    return async function handler(req, res) {
        res.setHeader('Cache-Control', 'no-store');
        const segredo = deps.segredo != null ? deps.segredo : process.env.CRON_SECRET;
        if (!segredo) return erro(res, 503, 'Defina CRON_SECRET na Vercel.');
        if (!iguais(tokenDe(req), segredo)) return erro(res, 401, 'Não autorizado.');
        const sb = deps.repo ? null : supabaseAdmin();
        const repo = deps.repo || (sb && repoSupabase(sb));
        if (!repo) return erro(res, 503, 'Servidor sem as variáveis do Supabase.');
        try {
            const r = await aplicarRegua({ repo, agora: deps.agora, avisar: deps.avisar !== undefined ? deps.avisar : (sb ? criarAvisador(sb) : null) });
            return res.status(200).json(Object.assign({ ok: true }, r));
        } catch (e) {
            console.error('[billing/cron]', e && e.message);
            return erro(res, 500, 'Falha na rotina: ' + (e && e.message));
        }
    };
}

export default criarHandler();
