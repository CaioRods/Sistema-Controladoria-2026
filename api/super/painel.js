import { supabaseAdmin, contexto, erro, hojeISO, PAGO } from '../billing/_comum.js';

// =========================================================================
// Painel do dono do SaaS — leitura
//
// GET /api/super/painel  (Authorization: Bearer <JWT>; só platform_admins)
// Devolve empresas (status, plano, valor, uso), métricas (MRR, inadimplência,
// teste, churn), chamados abertos, leads, acessos do suporte e avisos de
// cobrança com erro.
//
// Variáveis: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

export function calcularMetricas({ tenants = [], assinaturas = [], planos = [], faturas = [], agora = new Date() }) {
    const hoje = hojeISO(agora);
    const planoDe = (id) => planos.find(p => p.id === id) || {};
    const porStatus = { teste: 0, ativo: 0, atrasado: 0, somente_leitura: 0, suspenso: 0 };
    let mrr = 0, mrrPotencial = 0, isentas = 0;
    const empresas = tenants.map(t => {
        const a = assinaturas.find(x => x.tenant_id === t.id) || null;
        const valor = a ? Number(a.valor_mensal != null ? a.valor_mensal : (planoDe(a.plano_id).preco_mensal || 0)) : 0;
        if (porStatus[t.status] != null) porStatus[t.status]++;
        if (a && a.isento) isentas++;
        else if (a && ['ativa', 'vencida'].includes(a.status) && t.status !== 'suspenso') mrr += valor;
        else if (a && ['teste', 'piloto'].includes(a.status)) mrrPotencial += valor;
        const fs = faturas.filter(f => f.tenant_id === t.id);
        const emAtraso = fs.filter(f => (f.status === 'OVERDUE' || (f.status === 'PENDING' && String(f.vencimento) < hoje)));
        return {
            id: t.id, slug: t.slug, nome: t.nome, status: t.status, plano: (a && a.plano_id) || t.plano,
            assinatura: a ? a.status : null, isento: !!(a && a.isento), travado: !!(a && a.status_travado),
            valor, teste_ate: t.teste_ate, criado_em: t.criado_em, cnpj: t.cnpj, email: t.email_contato, responsavel: t.responsavel,
            vencida_desde: a && a.vencida_desde, em_atraso: emAtraso.reduce((s, f) => s + Number(f.valor || 0), 0),
            pago_total: fs.filter(f => PAGO.includes(f.status)).reduce((s, f) => s + Number(f.valor || 0), 0),
            padrao: !!t.padrao, exclusao_em: t.exclusao_em || null, excluida_em: t.excluida_em || null,
            cancelada_em: (a && a.cancelada_em) || null, fim_em: (a && a.fim_em) || null
        };
    });
    const inadimplencia = empresas.reduce((s, e) => s + e.em_atraso, 0);
    const pagantes = empresas.filter(e => !e.isento && ['ativa', 'vencida'].includes(e.assinatura)).length;
    return {
        empresas,
        metricas: {
            total: tenants.length, por_status: porStatus, isentas, pagantes,
            mrr: Math.round(mrr * 100) / 100, arr: Math.round(mrr * 12 * 100) / 100,
            mrr_em_teste: Math.round(mrrPotencial * 100) / 100,
            inadimplencia: Math.round(inadimplencia * 100) / 100,
            inadimplencia_pct: mrr ? Math.round((inadimplencia / mrr) * 1000) / 10 : 0,
            ticket_medio: pagantes ? Math.round((mrr / pagantes) * 100) / 100 : 0
        }
    };
}

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') return erro(res, 405, 'Use GET.');
    const sb = supabaseAdmin();
    if (!sb) return erro(res, 503, 'Servidor sem as variáveis do Supabase.');
    const ctx = await contexto(req, sb);
    if (!ctx || !ctx.user) return erro(res, 401, 'Entre no sistema.');
    if (!ctx.isPlatformAdmin) return erro(res, 403, 'Área restrita ao dono do sistema.');
    try {
        const noventa = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
        const [t, a, p, f, c, l, s, ev, pr] = await Promise.all([
            sb.from('tenants').select('*').order('criado_em', { ascending: false }),
            sb.from('assinaturas').select('*'),
            sb.from('planos').select('*').order('ordem'),
            sb.from('faturas').select('tenant_id, asaas_payment_id, valor, vencimento, status, link, pago_em').gte('vencimento', noventa),
            sb.from('chamados_suporte').select('*').order('criado_em', { ascending: false }).limit(200),
            sb.from('leads').select('*').order('criado_em', { ascending: false }).limit(200),
            sb.from('suporte_acessos').select('*').order('inicio', { ascending: false }).limit(50),
            sb.from('billing_eventos').select('id, evento, tenant_id, recebido_em, erro, processado, tentativas').not('erro', 'is', null).order('recebido_em', { ascending: false }).limit(50),
            sb.from('profiles').select('tenant_id, active')
        ]);
        for (const r of [t, a, p, f]) if (r.error) throw r.error;
        const out = calcularMetricas({ tenants: t.data || [], assinaturas: a.data || [], planos: p.data || [], faturas: f.data || [] });
        const usuarios = {};
        (pr.data || []).forEach(x => { if (x.active) usuarios[x.tenant_id] = (usuarios[x.tenant_id] || 0) + 1; });
        out.empresas.forEach(e => { e.usuarios = usuarios[e.id] || 0; });
        return res.status(200).json(Object.assign(out, {
            planos: p.data || [], chamados: c.data || [], leads: l.data || [], acessos: s.data || [], eventos_com_erro: ev.data || [],
            gerado_em: new Date().toISOString()
        }));
    } catch (e) {
        return erro(res, 500, 'Falha ao montar o painel: ' + (e && e.message));
    }
}
