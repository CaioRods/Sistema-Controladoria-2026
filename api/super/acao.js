import { supabaseAdmin, contexto, lerCorpo, erro, ipDe, asaasClient, STATUS_EMPRESA } from '../billing/_comum.js';
import { criarEmpresa } from '../onboarding.js';

// =========================================================================
// Painel do dono do SaaS — ações (todas registradas em super_acoes)
//
// POST /api/super/acao  (Authorization: Bearer <JWT>; só platform_admins)
//   { acao: "status",  tenant_id, status, travar?: bool, motivo }
//   { acao: "plano",   tenant_id, plano_id, valor_mensal?, motivo? }
//   { acao: "estender_teste", tenant_id, dias, motivo? }
//   { acao: "isentar", tenant_id, isento: bool, motivo }
//   { acao: "suporte", tenant_id, motivo, chamado_id? }
//        -> abre um acesso de suporte de 1 hora (registrado e visível ao
//           administrador da empresa) e devolve o endereço para entrar.
//   { acao: "criar_empresa", empresa, cnpj, responsavel, email, telefone?, setor?,
//     usuario, senha, plano, modalidade: "teste"|"piloto" }
//        -> cria a empresa, o primeiro administrador e a assinatura (sem cobrar).
//           Os aceites dos termos ficam para o administrador da empresa.
//   { acao: "excluir", tenant_id, confirmar_slug, motivo? }
//        -> apaga AGORA os dados da empresa (migração 014,
//           platform_tenant_excluir_agora). Exige digitar o código da empresa.
//           Cancela antes a assinatura no Asaas. Guarda só o mínimo fiscal.
//
// Só a ação "excluir" apaga dados de cliente, e só com a confirmação.
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return erro(res, 405, 'Use POST.');
    const sb = supabaseAdmin();
    if (!sb) return erro(res, 503, 'Servidor sem as variáveis do Supabase.');
    const ctx = await contexto(req, sb);
    if (!ctx || !ctx.user) return erro(res, 401, 'Entre no sistema.');
    if (!ctx.isPlatformAdmin) return erro(res, 403, 'Área restrita ao dono do sistema.');

    const b = lerCorpo(req);
    const motivo = String(b.motivo || '').trim().slice(0, 500);

    // Criar empresa não tem tenant_id ainda: trata antes da conferência abaixo
    if (b.acao === 'criar_empresa') {
        const r = await criarEmpresa(b, { sb, peloPainel: true });
        if (!r.ok) return erro(res, r.http || 400, r.erro || 'Não foi possível criar a empresa.');
        const nova = (await sb.from('tenants').select('id').eq('slug', r.slug).maybeSingle()).data;
        await sb.from('super_acoes').insert({ admin_id: ctx.user.id, admin_email: ctx.user.email, tenant_id: nova ? nova.id : null, acao: 'criar_empresa',
            antes: null, depois: { slug: r.slug, plano: r.plano, modalidade: r.modalidade, usuario: r.usuario }, motivo: motivo || null, ip: ipDe(req) });
        return res.status(201).json(r);
    }
    const tid = String(b.tenant_id || '');
    if (!/^[0-9a-f-]{36}$/i.test(tid)) return erro(res, 400, 'Empresa inválida.');
    const t = (await sb.from('tenants').select('*').eq('id', tid).maybeSingle()).data;
    if (!t) return erro(res, 404, 'Empresa não encontrada.');
    const a = (await sb.from('assinaturas').select('*').eq('tenant_id', tid).maybeSingle()).data;

    const log = (acao, antes, depois) => sb.from('super_acoes').insert({
        admin_id: ctx.user.id, admin_email: ctx.user.email, tenant_id: tid, acao, antes, depois, motivo: motivo || null, ip: ipDe(req)
    });

    try {
        switch (b.acao) {
            case 'status': {
                if (!STATUS_EMPRESA.includes(b.status)) return erro(res, 400, 'Status inválido.');
                if (!motivo) return erro(res, 400, 'Informe o motivo.');
                await sb.from('tenants').update({ status: b.status }).eq('id', tid).throwOnError();
                if (a) await sb.from('assinaturas').update({ status_travado: !!b.travar, atualizado_em: new Date().toISOString() }).eq('tenant_id', tid).throwOnError();
                await log('status', { status: t.status, travado: a && a.status_travado }, { status: b.status, travado: !!b.travar });
                return res.status(200).json({ ok: true });
            }
            case 'plano': {
                const p = (await sb.from('planos').select('*').eq('id', String(b.plano_id || '')).maybeSingle()).data;
                if (!p) return erro(res, 400, 'Plano inválido.');
                const valor = b.valor_mensal != null && b.valor_mensal !== '' ? Number(b.valor_mensal) : Number(p.preco_mensal);
                if (!(valor >= 0)) return erro(res, 400, 'Valor inválido.');
                await sb.from('tenants').update({ plano: p.id, modulos: p.modulos, limites: p.limites }).eq('id', tid).throwOnError();
                if (a) await sb.from('assinaturas').update({ plano_id: p.id, valor_mensal: valor, atualizado_em: new Date().toISOString() }).eq('tenant_id', tid).throwOnError();
                else await sb.from('assinaturas').insert({ tenant_id: tid, plano_id: p.id, valor_mensal: valor, status: 'teste' }).throwOnError();
                let asaasOk = null;
                if (a && a.asaas_subscription_id) {
                    const cli = asaasClient();
                    if (cli) { await cli.atualizarAssinatura(a.asaas_subscription_id, { value: valor, description: `Assinatura ${p.nome} — ${t.razao_social || t.nome}`, updatePendingPayments: true }); asaasOk = true; }
                    else asaasOk = false;
                }
                await log('plano', { plano: t.plano, valor: a && a.valor_mensal }, { plano: p.id, valor });
                return res.status(200).json({ ok: true, asaas_atualizado: asaasOk });
            }
            case 'estender_teste': {
                const dias = Math.max(1, Math.min(90, parseInt(b.dias, 10) || 0));
                const base = t.teste_ate && Date.parse(t.teste_ate) > Date.now() ? new Date(t.teste_ate) : new Date();
                const nova = new Date(base.getTime() + dias * 86400000).toISOString();
                const mud = { teste_ate: nova };
                if (a && ['teste', 'piloto'].includes(a.status) && ['somente_leitura', 'suspenso'].includes(t.status)) mud.status = 'teste';
                await sb.from('tenants').update(mud).eq('id', tid).throwOnError();
                await log('estender_teste', { teste_ate: t.teste_ate, status: t.status }, mud);
                return res.status(200).json({ ok: true, teste_ate: nova });
            }
            case 'isentar': {
                if (!motivo) return erro(res, 400, 'Informe o motivo.');
                if (a) await sb.from('assinaturas').update({ isento: !!b.isento, status: b.isento ? 'isenta' : 'ativa', atualizado_em: new Date().toISOString() }).eq('tenant_id', tid).throwOnError();
                else await sb.from('assinaturas').insert({ tenant_id: tid, plano_id: t.plano || 'essencial', isento: !!b.isento, status: b.isento ? 'isenta' : 'teste' }).throwOnError();
                if (b.isento && t.status !== 'ativo') await sb.from('tenants').update({ status: 'ativo' }).eq('id', tid).throwOnError();
                await log('isentar', { isento: !!(a && a.isento) }, { isento: !!b.isento });
                return res.status(200).json({ ok: true });
            }
            case 'suporte': {
                if (motivo.length < 5) return erro(res, 400, 'Descreva o motivo do acesso (fica visível para a empresa).');
                const fim = new Date(Date.now() + 3600000).toISOString();
                const r = await sb.from('suporte_acessos').insert({
                    tenant_id: tid, admin_id: ctx.user.id, admin_email: ctx.user.email, motivo,
                    chamado_id: b.chamado_id ? Number(b.chamado_id) : null, fim, ip: ipDe(req)
                }).select('id').single();
                if (r.error) throw r.error;
                // Mesmo mecanismo do 004 (platform_entrar_empresa): o dono passa a "estar" na empresa
                await sb.from('platform_admins').update({ tenant_ativo: tid }).eq('user_id', ctx.user.id).throwOnError();
                await log('suporte', null, { acesso: r.data.id, ate: fim });
                return res.status(200).json({ ok: true, acesso: r.data.id, ate: fim, url: '/pages/home.html?suporte=' + encodeURIComponent(t.slug) });
            }
            case 'sair_suporte': {
                await sb.from('platform_admins').update({ tenant_ativo: null }).eq('user_id', ctx.user.id).throwOnError();
                await sb.from('suporte_acessos').update({ fim: new Date().toISOString() }).eq('admin_id', ctx.user.id).eq('tenant_id', tid).gt('fim', new Date().toISOString());
                await log('sair_suporte', null, null);
                return res.status(200).json({ ok: true });
            }
            case 'excluir': {
                if (String(b.confirmar_slug || '').trim().toLowerCase() !== t.slug) return erro(res, 400, `Digite o código da empresa (${t.slug}) para confirmar.`);
                if (t.padrao) return erro(res, 400, 'A empresa principal não pode ser excluída.');
                if (!ctx.sb) return erro(res, 503, 'Servidor sem VITE_SUPABASE_ANON_KEY para agir como o dono do sistema.');
                let asaasOk = null;
                if (a && a.asaas_subscription_id && a.status !== 'cancelada') {
                    const cli = asaasClient();
                    if (!cli) return erro(res, 503, 'Cancele a assinatura no Asaas antes (cobrança não configurada neste servidor).');
                    await cli.cancelarAssinatura(a.asaas_subscription_id); asaasOk = true;
                }
                const r = await ctx.sb.rpc('platform_tenant_excluir_agora', { p_tenant: tid, p_confirmar_slug: String(b.confirmar_slug).trim().toLowerCase() });
                if (r.error) {
                    if (/could not find the function|does not exist|schema cache/i.test(r.error.message || '') || ['PGRST202', '42883'].includes(r.error.code)) return erro(res, 409, 'Rode a migração 014 antes de excluir empresas.');
                    return erro(res, 400, r.error.message);
                }
                return res.status(200).json({ ok: true, asaas_cancelado: asaasOk, resultado: r.data });
            }
            default:
                return erro(res, 400, 'Ação desconhecida.');
        }
    } catch (e) {
        return erro(res, 500, 'Falha: ' + (e && e.message));
    }
}
