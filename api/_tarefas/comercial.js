import { repoSupabase, aplicarRegua } from '../billing/_comum.js';
import { criarAvisador } from '../billing/_avisos.js';

// =========================================================================
// Tarefas agendadas do comercial (não é rota: a pasta "_tarefas" começa
// com "_" e não vira função na Vercel). Quem chama é o despachante do
// api/sistema.js (?r=cron&diario=1), uma vez por dia.
//
//   comercial.regua      (diário) régua de inadimplência 10/20/30 dias, fim
//                        do teste, fim do ciclo de assinatura cancelada e
//                        aviso de teste acabando (era o api/billing/cron.js)
//   comercial.exclusoes  (diário) apaga as empresas cuja exclusão pedida
//                        venceu (30 dias depois do pedido). Precisa da 014.
//
// Formato: { nome, quando: 'sempre'|'diario', executar({ sb, agora, env, log }) -> { ok, resumo } }
// "sb" é o cliente com a chave de serviço (só no servidor).
// Para testes, o contexto aceita também { repo, avisar }.
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const semMigracao = (e) => !!e && (['PGRST202', '42883', '42P01', 'PGRST205'].includes(e.code)
    || /could not find the function|does not exist|schema cache/i.test(String(e.message || '')));

export async function regua({ sb, agora = new Date(), log = () => {}, repo = null, avisar } = {}) {
    const r = repo || (sb ? repoSupabase(sb) : null);
    if (!r) return { ok: false, resumo: 'sem banco' };
    const av = avisar !== undefined ? avisar : (sb ? criarAvisador(sb) : null);
    const res = await aplicarRegua({ repo: r, agora, avisar: av });
    if (res.mudancas.length) log('régua: ' + res.mudancas.map(m => `${m.empresa} ${m.de}->${m.para}`).join(', '));
    return { ok: true, resumo: res };
}

export async function exclusoes({ sb, agora = new Date(), log = () => {}, avisar } = {}) {
    if (!sb) return { ok: false, resumo: 'sem banco' };
    const r = await sb.rpc('comercial_processar_exclusoes', { p_agora: agora.toISOString() });
    if (r.error) {
        if (semMigracao(r.error)) return { ok: true, resumo: { excluidas: 0, aviso: 'migração 014 não aplicada' } };
        throw r.error;
    }
    const linhas = Array.isArray(r.data) ? r.data : [];
    const av = avisar !== undefined ? avisar : criarAvisador(sb);
    for (const x of linhas) {
        log('empresa excluída: ' + x.slug);
        if (av && x.email_contato) {
            await av('empresa_excluida', { id: null, nome: x.nome, slug: x.slug, email_contato: x.email_contato }, null,
                { excluida_em: String(x.excluida_em || agora.toISOString()).slice(0, 10) }).catch(() => {});
        }
    }
    return { ok: true, resumo: { excluidas: linhas.length, empresas: linhas.map(x => x.slug) } };
}

export const tarefas = [
    { nome: 'comercial.regua', quando: 'diario', executar: regua },
    { nome: 'comercial.exclusoes', quando: 'diario', executar: exclusoes }
];
