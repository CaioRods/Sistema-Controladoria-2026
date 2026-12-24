// Tarefas agendadas da INTEGRACOES (despachadas por api/sistema.js?r=cron).
//   integracoes.webhooks (sempre): envia as entregas de webhook vencidas da fila
//     (webhook_entregas, migração 013) com assinatura HMAC e reenvio com espera.
//     Sem a 013, pula.
//   integracoes.limpeza (diario): apaga entregas concluídas com mais de 30 dias.
// O despachante dá 20 s por tarefa: a fila para de começar envios aos 11 s e
// devolve o resto para a próxima rodada (sem contar tentativa).
// Desenvolvido por Caio Victor Rodrigues.
import { semMigracao, adminClient } from '../_lib/tenant.js';
import { processarFila, repoSupabase } from '../_lib/outbox.js';

// o despachante passa a hora de início; cada entrega usa a hora real do envio
const agoraFn = (agora) => (typeof agora === 'function' ? agora : () => new Date());

export const tarefas = [
    {
        nome: 'integracoes.webhooks',
        quando: 'sempre',
        async executar({ sb, agora, log = () => {} } = {}) {
            const cliente = sb || adminClient();
            try {
                const r = await processarFila({ repo: repoSupabase(cliente), agora: agoraFn(agora), prazoMs: 11000, log });
                if (!r.reservadas) return { ok: true, resumo: 'nenhuma entrega de webhook na fila' };
                return {
                    ok: true,
                    resumo: `webhooks: ${r.entregues} entregue(s), ${r.reagendadas} para tentar de novo, ${r.falharam} desistida(s)`
                        + (r.liberadas ? `, ${r.liberadas} para a próxima rodada` : '')
                };
            } catch (e) {
                if (semMigracao(e)) return { ok: true, resumo: '013 não aplicada' };
                return { ok: false, resumo: 'fila de webhooks: ' + (e.message || e) };
            }
        },
    },
    {
        nome: 'integracoes.limpeza',
        quando: 'diario',
        async executar({ sb } = {}) {
            const cliente = sb || adminClient();
            try {
                const n = await repoSupabase(cliente).limpar();
                return { ok: true, resumo: `${n} entrega(s) antiga(s) de webhook apagada(s)` };
            } catch (e) {
                if (semMigracao(e)) return { ok: true, resumo: '013 não aplicada' };
                return { ok: false, resumo: e.message || String(e) };
            }
        },
    },
];
