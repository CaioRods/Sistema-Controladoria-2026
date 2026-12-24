import { supabaseAdmin, repoSupabase, asaasClient, contexto, lerCorpo, erro, cancelarAssinatura } from './billing/_comum.js';
import { criarAvisador } from './billing/_avisos.js';

// =========================================================================
// Área do cliente: o administrador da empresa encerra o contrato sozinho
//
// (Authorization: Bearer <JWT do Supabase>; só o administrador da empresa)
//
// POST /api/conta?acao=cancelar   { motivo }
//   Cancela a assinatura no Asaas. O acesso continua normal até o fim do
//   ciclo pago (fim_em); depois a empresa fica em somente leitura. E-mail de
//   confirmação ao contato da empresa. Precisa da migração 014.
//
// GET  /api/conta?acao=exportar&parte=indice
//   -> { empresa, tabelas: [{ tabela, linhas }], gerado_em }
// GET  /api/conta?acao=exportar&tabela=<nome>&pagina=1&tamanho=500
//   -> { tabela, pagina, tamanho, linhas: [...], fim }
//   Toda tabela com tenant_id (inclusive registro_historico e chat_mensagens),
//   em páginas, para caber no limite de resposta da Vercel. A app_data o
//   navegador lê direto (as listas podem passar de 4 MB). Vale também em
//   somente leitura e com o acesso suspenso. Sem a 014: { legado: true }.
//
// POST /api/conta?acao=exclusao   { operacao: "pedir", motivo, confirmar_slug }
//                                 { operacao: "cancelar" }
//   Agenda a exclusão definitiva para daqui a 30 dias (a tarefa diária
//   comercial.exclusoes apaga) ou cancela o pedido. E-mail ao contato.
//
// Variáveis: VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
//            ASAAS_API_KEY, ASAAS_ENV
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const semMigracao = (e) => !!e && (['PGRST202', '42883', '42P01', 'PGRST205'].includes(e.code)
    || /could not find the function|does not exist|schema cache/i.test(String(e.message || '')));
const msg = (e) => String((e && e.message) || e || 'erro').replace(/^.*?ERROR:\s*/, '').slice(0, 300);

function quem(ctx) {
    return (ctx && ctx.profile && (ctx.profile.full_name || ctx.profile.username)) || null;
}

async function tem014(sb) {
    if (!sb) return false;
    const r = await sb.rpc('aw_comercial_versao');
    if (r.error) { if (semMigracao(r.error)) return false; throw r.error; }
    return !!(r.data && Number(r.data.versao) >= 14);
}

export async function acaoCancelar({ ctx, body, repo, asaas, sbAdmin, agora, avisar }) {
    if (!ctx || !ctx.user) return { http: 401, erro: 'Entre no sistema.' };
    if (!ctx.isAdmin || !ctx.tenant) return { http: 403, erro: 'Só o administrador da empresa pode cancelar a assinatura.' };
    if (!(await tem014(sbAdmin || (ctx && ctx.sb)))) {
        return { http: 409, erro: 'O cancelamento pela tela precisa da atualização 014 do servidor. Abra um chamado na categoria Financeiro e o suporte cancela para você.' };
    }
    return cancelarAssinatura({ ctx, body, repo, asaas, agora, avisar });
}

export async function acaoExportar({ ctx, query }) {
    if (!ctx || !ctx.user) return { http: 401, erro: 'Entre no sistema.' };
    if (!ctx.isAdmin || !ctx.tenant) return { http: 403, erro: 'Só o administrador da empresa exporta os dados.' };
    const sb = ctx.sb;
    if (!sb) return { http: 503, erro: 'Servidor sem as variáveis do Supabase.' };
    const tabela = String((query && query.tabela) || '');
    if (!tabela) {
        const r = await sb.rpc('tenant_exportar_indice');
        if (r.error) return semMigracao(r.error) ? { http: 200, legado: true } : { http: 400, erro: msg(r.error) };
        return Object.assign({ http: 200 }, r.data || {});
    }
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(tabela)) return { http: 400, erro: 'Tabela inválida.' };
    const pagina = Math.max(1, parseInt(query.pagina, 10) || 1);
    const tamanho = Math.max(1, Math.min(1000, parseInt(query.tamanho, 10) || 500));
    const r = await sb.rpc('tenant_exportar_tabela', { p_tabela: tabela, p_pagina: pagina, p_tamanho: tamanho });
    if (r.error) return semMigracao(r.error) ? { http: 200, legado: true } : { http: 400, erro: msg(r.error) };
    return Object.assign({ http: 200 }, r.data || {});
}

export async function acaoExclusao({ ctx, body, avisar }) {
    if (!ctx || !ctx.user) return { http: 401, erro: 'Entre no sistema.' };
    if (!ctx.isAdmin || !ctx.tenant) return { http: 403, erro: 'Só o administrador da empresa pede a exclusão dos dados.' };
    const sb = ctx.sb;
    if (!sb) return { http: 503, erro: 'Servidor sem as variáveis do Supabase.' };
    const op = String((body && body.operacao) || '');
    if (op === 'pedir') {
        const motivo = String(body.motivo || '').trim().slice(0, 1000);
        if (motivo.length < 3) return { http: 400, erro: 'Conte o motivo do pedido de exclusão.' };
        const slug = String(ctx.tenant.slug || '').toLowerCase();
        if (!slug || String(body.confirmar_slug || '').trim().toLowerCase() !== slug) {
            return { http: 400, erro: `Para confirmar, digite o código da empresa (${slug || 'código'}).` };
        }
        const r = await sb.rpc('tenant_exclusao_pedir', { p_motivo: motivo });
        if (r.error) {
            if (semMigracao(r.error)) return { http: 409, erro: 'A exclusão pela tela precisa da atualização 014 do servidor. Abra um chamado na categoria "Exclusão de dados".' };
            return { http: 400, erro: msg(r.error) };
        }
        const d = r.data || {};
        if (avisar) {
            await avisar('exclusao_agendada', { id: ctx.tenant.id, nome: d.nome || ctx.tenant.nome, slug: d.slug, email_contato: d.email_contato }, null,
                { exclusao_em: String(d.exclusao_em || '').slice(0, 10), por: quem(ctx) }).catch(() => {});
        }
        return { http: 200, ok: true, exclusao_em: d.exclusao_em, exclusao_pedida_em: d.exclusao_pedida_em };
    }
    if (op === 'cancelar') {
        const r = await sb.rpc('tenant_exclusao_cancelar');
        if (r.error) {
            if (semMigracao(r.error)) return { http: 409, erro: 'Recurso indisponível: falta a atualização 014 do servidor.' };
            return { http: 400, erro: msg(r.error) };
        }
        const d = r.data || {};
        if (avisar) {
            await avisar('exclusao_cancelada', { id: ctx.tenant.id, nome: d.nome || ctx.tenant.nome, slug: d.slug, email_contato: d.email_contato }, null,
                { por: quem(ctx) }).catch(() => {});
        }
        return { http: 200, ok: true, cancelado: true };
    }
    return { http: 400, erro: 'Operação inválida: use "pedir" ou "cancelar".' };
}

// deps (testes): { ctx, repo, asaas, sbAdmin, agora, avisar }
export function criarHandler(deps = {}) {
    return async function handler(req, res) {
        res.setHeader('Cache-Control', 'no-store');
        const query = req.query || {};
        const acao = String(query.acao || '');
        const sbAdmin = deps.sbAdmin !== undefined ? deps.sbAdmin : supabaseAdmin();
        try {
            const ctx = deps.ctx || await contexto(req, sbAdmin);
            const avisar = deps.avisar !== undefined ? deps.avisar : (sbAdmin ? criarAvisador(sbAdmin) : null);
            const agora = deps.agora instanceof Date ? deps.agora : (typeof deps.agora === 'function' ? deps.agora() : new Date());
            let r;
            if (acao === 'exportar') {
                if (req.method !== 'GET') return erro(res, 405, 'Use GET.');
                r = await acaoExportar({ ctx, query });
            } else if (acao === 'cancelar' || acao === 'exclusao') {
                if (req.method !== 'POST') return erro(res, 405, 'Use POST.');
                const body = lerCorpo(req);
                if (acao === 'cancelar') {
                    const repo = deps.repo || (sbAdmin && repoSupabase(sbAdmin));
                    if (!repo) return erro(res, 503, 'Servidor sem as variáveis do Supabase.');
                    const asaas = deps.asaas !== undefined ? deps.asaas : asaasClient();
                    r = await acaoCancelar({ ctx, body, repo, asaas, sbAdmin, agora, avisar });
                } else {
                    r = await acaoExclusao({ ctx, body, avisar });
                }
            } else {
                return erro(res, 400, 'Ação inválida: use acao=cancelar, exportar ou exclusao.');
            }
            const { http, ...resto } = r;
            return res.status(http).json(resto);
        } catch (e) {
            console.error('[conta]', acao, e && e.message);
            return erro(res, 502, 'Não foi possível concluir agora: ' + msg(e));
        }
    };
}

export default criarHandler();
