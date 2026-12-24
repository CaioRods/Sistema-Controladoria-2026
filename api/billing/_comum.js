import { createClient } from '@supabase/supabase-js';

// =========================================================================
// Cobrança do SaaS — peças comuns (não é rota: arquivos com "_" na frente
// não viram função na Vercel).
//
//   - asaasClient(): cliente da API do Asaas (sandbox por padrão)
//   - calcularStatusEmpresa(): régua de inadimplência 10/20/30 dias
//   - processarEventoAsaas(): o que fazer com cada aviso do webhook
//   - aplicarRegua(): rotina diária (api/_tarefas/comercial.js, tarefa comercial.regua)
//   - cancelarAssinatura(): o cliente cancela sozinho (api/conta.js?acao=cancelar)
//   - repoSupabase(): leitura/gravação no banco (service role, só servidor)
//   - contexto(req): quem está chamando (usa api/_lib/tenant.js se existir)
//
// Toda a lógica recebe "repo" e "asaas" por parâmetro para poder ser
// testada sem banco e sem Asaas (veja o relatório R3-COMERCIAL).
//
// Variáveis: ASAAS_API_KEY, ASAAS_ENV (sandbox | producao | simulado),
//            ASAAS_WEBHOOK_TOKEN, VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//
// Nunca passa dado de cartão por aqui: o cliente paga na fatura do Asaas.
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

export const DIA = 86400000;
export const PAGO = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
export const EM_ABERTO = ['PENDING', 'OVERDUE', 'AWAITING_RISK_ANALYSIS'];
export const STATUS_EMPRESA = ['teste', 'ativo', 'atrasado', 'somente_leitura', 'suspenso'];

// Régua: dias de atraso para cada degrau (ajustável por variável)
export const REGUA = {
    aviso: Number(process.env.REGUA_AVISO_DIAS || 10),
    somenteLeitura: Number(process.env.REGUA_LEITURA_DIAS || 20),
    suspensao: Number(process.env.REGUA_SUSPENSAO_DIAS || 30),
    testeSuspensao: Number(process.env.REGUA_TESTE_SUSPENSAO_DIAS || 30)
};

// ------------------------------------------------------------------ util
export const hojeISO = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600000).toISOString().slice(0, 10); // dia em Brasília
export const somaDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const diasEntre = (deISO, ateISO) => Math.floor((Date.parse(ateISO + 'T12:00:00Z') - Date.parse(deISO + 'T12:00:00Z')) / DIA);
export const dinheiro = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function lerCorpo(req) {
    const b = req.body;
    if (b == null || b === '') return {};
    if (typeof b === 'string') { try { return JSON.parse(b); } catch (e) { return {}; } }
    if (Buffer.isBuffer(b)) { try { return JSON.parse(b.toString('utf8')); } catch (e) { return {}; } }
    return b;
}

export function ipDe(req) {
    const h = (req && req.headers) || {};
    return String(h['x-forwarded-for'] || h['x-real-ip'] || '').split(',')[0].trim() || null;
}

export function tokenDe(req) {
    const h = String(((req && req.headers) || {}).authorization || '');
    return /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '').trim() : null;
}

// Comparação em tempo constante (token do webhook / cron)
export function iguais(a, b) {
    a = String(a || ''); b = String(b || '');
    if (!a || !b || a.length !== b.length) return false;
    let r = 0;
    for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return r === 0;
}

export function erro(res, status, mensagem, extra) {
    return res.status(status).json(Object.assign({ erro: mensagem }, extra || {}));
}

// ------------------------------------------------------------- validação
export const soDigitos = (s) => String(s || '').replace(/\D/g, '');

// CNPJ numérico e alfanumérico (a partir de 2026): valor do caractere = código ASCII - 48
export function cnpjValido(v) {
    const c = String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(c) || /^(.)\1{13}$/.test(c)) return false;
    const val = (ch) => ch.charCodeAt(0) - 48;
    const dv = (base) => {
        let soma = 0, peso = 2;
        for (let i = base.length - 1; i >= 0; i--) { soma += val(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
        const r = soma % 11;
        return r < 2 ? 0 : 11 - r;
    };
    const d1 = dv(c.slice(0, 12));
    const d2 = dv(c.slice(0, 12) + d1);
    return c[12] === String(d1) && c[13] === String(d2);
}

export function cpfValido(v) {
    const c = soDigitos(v);
    if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
    const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
    return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

export const emailValido = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim());

// --------------------------------------------------------------- régua
// Devolve o status que a EMPRESA deve ter agora (ou null = não mexer).
export function calcularStatusEmpresa({ assinatura, tenant, agora = new Date() }) {
    if (!assinatura || !tenant) return null;
    if (assinatura.isento || assinatura.status_travado) return null;
    const hoje = hojeISO(agora);
    const st = assinatura.status;

    if (st === 'teste' || st === 'piloto') {
        const fim = tenant.teste_ate ? String(tenant.teste_ate).slice(0, 10) : null;
        if (!fim || hoje <= fim) return 'teste';
        return diasEntre(fim, hoje) >= REGUA.testeSuspensao ? 'suspenso' : 'somente_leitura';
    }
    if (st === 'cancelada') {
        // Cancelada pelo cliente: acesso normal até o fim do ciclo pago (fim_em).
        // Sem fim_em (cancelada no Asaas): somente leitura na hora.
        const fim = assinatura.fim_em ? String(assinatura.fim_em).slice(0, 10) : null;
        if (fim && hoje <= fim) return null;
        return 'somente_leitura';
    }
    if (st === 'simulada') return 'ativo';
    if (st === 'ativa' || st === 'vencida') {
        if (!assinatura.vencida_desde) return 'ativo';
        const d = diasEntre(String(assinatura.vencida_desde).slice(0, 10), hoje);
        if (d >= REGUA.suspensao) return 'suspenso';
        if (d >= REGUA.somenteLeitura) return 'somente_leitura';
        if (d >= REGUA.aviso) return 'atrasado';
        return 'ativo';
    }
    return null;
}

// Vencimento mais antigo ainda em aberto (passado de hoje)
export function vencidaDesde(faturas, agora = new Date()) {
    const hoje = hojeISO(agora);
    const abertas = (faturas || [])
        .filter(f => f && f.vencimento && EM_ABERTO.includes(f.status) && String(f.vencimento).slice(0, 10) < hoje)
        .map(f => String(f.vencimento).slice(0, 10))
        .sort();
    return abertas[0] || null;
}

// E-mail a mandar quando a empresa muda de status
export function emailDaMudanca(de, para, assinatura) {
    if (de === para) return null;
    if (para === 'somente_leitura' && assinatura && assinatura.status === 'cancelada') return 'assinatura_encerrada';
    return ({ atrasado: 'fatura_vencida', somente_leitura: 'somente_leitura', suspenso: 'suspenso', ativo: (de && de !== 'teste') ? 'reativado' : null })[para] || null;
}

// ------------------------------------------------------------- Asaas
export function asaasBase(env = process.env.ASAAS_ENV) {
    return String(env || 'sandbox').toLowerCase().startsWith('prod') ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3';
}

export function asaasClient({ apiKey = process.env.ASAAS_API_KEY, env = process.env.ASAAS_ENV, fetchFn = globalThis.fetch } = {}) {
    if (String(env || '').toLowerCase() === 'simulado' || !apiKey) {
        if (String(env || '').toLowerCase() === 'simulado') return asaasSimulado();
        return null; // sem chave: cobrança não configurada
    }
    const base = asaasBase(env);
    async function chamar(metodo, caminho, corpo) {
        const r = await fetchFn(base + caminho, {
            method: metodo,
            headers: { 'Content-Type': 'application/json', 'access_token': apiKey, 'User-Agent': 'controladoria-saas' },
            body: corpo ? JSON.stringify(corpo) : undefined
        });
        const txt = await r.text();
        let j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = { bruto: txt }; }
        if (!r.ok) {
            const msg = (j && j.errors && j.errors.map(e => e.description).join(' ')) || ('Asaas respondeu ' + r.status);
            const e = new Error(msg); e.status = r.status; throw e;
        }
        return j;
    }
    return {
        modo: String(env || 'sandbox'),
        criarCliente: (d) => chamar('POST', '/customers', d),
        criarAssinatura: (d) => chamar('POST', '/subscriptions', d),
        atualizarAssinatura: (id, d) => chamar('PUT', '/subscriptions/' + encodeURIComponent(id), d),
        cancelarAssinatura: (id) => chamar('DELETE', '/subscriptions/' + encodeURIComponent(id)),
        pagamentosDaAssinatura: (id) => chamar('GET', '/subscriptions/' + encodeURIComponent(id) + '/payments?limit=20')
    };
}

// Asaas de mentira (ASAAS_ENV=simulado e testes): guarda tudo em memória
export function asaasSimulado() {
    const s = { clientes: [], assinaturas: [], seq: 0 };
    const id = (p) => p + '_' + (++s.seq).toString().padStart(6, '0');
    return {
        modo: 'simulado', estado: s,
        async criarCliente(d) { const c = Object.assign({ id: id('cus') }, d); s.clientes.push(c); return c; },
        async criarAssinatura(d) {
            const a = Object.assign({ id: id('sub'), status: 'ACTIVE' }, d);
            a.pagamentos = [{ id: id('pay'), status: 'PENDING', value: d.value, dueDate: d.nextDueDate, invoiceUrl: '/pages/conta.html?fatura=simulada', billingType: d.billingType }];
            s.assinaturas.push(a); return a;
        },
        async atualizarAssinatura(sid, d) { const a = s.assinaturas.find(x => x.id === sid); if (!a) throw new Error('assinatura não encontrada'); Object.assign(a, d); if (d.value && d.updatePendingPayments) a.pagamentos.forEach(p => { if (p.status === 'PENDING') p.value = d.value; }); return a; },
        async cancelarAssinatura(sid) { const a = s.assinaturas.find(x => x.id === sid); if (a) a.status = 'INACTIVE'; return { deleted: true, id: sid }; },
        async pagamentosDaAssinatura(sid) { const a = s.assinaturas.find(x => x.id === sid); return { data: a ? a.pagamentos : [] }; }
    };
}

// ------------------------------------------------- webhook do Asaas
// evt = corpo do aviso: { id, event, payment?, subscription? }
// Devolve { ok, duplicado?, tenant_id?, status? }
export async function processarEventoAsaas(evt, { repo, agora = new Date(), avisar } = {}) {
    if (!evt || !evt.id || !evt.event) return { ok: false, erro: 'aviso sem id/event' };
    const pay = evt.payment || null;
    const sub = evt.subscription || null;
    const subId = (pay && pay.subscription) || (sub && sub.id) || null;

    const reg = await repo.registrarEvento({
        id: String(evt.id), evento: String(evt.event),
        payment_id: pay ? pay.id : null, subscription_id: subId, payload: evt
    });
    if (reg === 'processado') return { ok: true, duplicado: true };

    try {
        let a = null;
        if (subId) a = await repo.assinaturaPorSubscription(subId);
        const ref = (pay && pay.externalReference) || (sub && sub.externalReference);
        if (!a && ref) a = await repo.assinaturaPorTenant(ref);
        const cus = (pay && pay.customer) || (sub && sub.customer);
        if (!a && cus) a = await repo.assinaturaPorCustomer(cus);
        if (!a) { await repo.concluirEvento(evt.id, { erro: 'empresa não encontrada para este aviso' }); return { ok: true, ignorado: true }; }

        const tenantId = a.tenant_id;
        const mud = {};

        if (pay) {
            const status = evt.event === 'PAYMENT_DELETED' ? 'DELETED' : (pay.status || null);
            await repo.salvarFatura({
                tenant_id: tenantId,
                asaas_payment_id: pay.id,
                asaas_subscription_id: pay.subscription || null,
                valor: pay.value != null ? pay.value : null,
                valor_liquido: pay.netValue != null ? pay.netValue : null,
                vencimento: pay.dueDate || null,
                status,
                forma: pay.billingType || null,
                link: pay.invoiceUrl || null,
                boleto_link: pay.bankSlipUrl || null,
                pago_em: pay.paymentDate || pay.clientPaymentDate || pay.confirmedDate || null,
                descricao: pay.description || null
            });
            if (PAGO.includes(status) && pay.dueDate) {
                if (!a.pago_ate || String(pay.dueDate) > String(a.pago_ate)) mud.pago_ate = pay.dueDate;
                if (a.status !== 'cancelada') mud.status = 'ativa';
            }
        }
        if (sub && (evt.event === 'SUBSCRIPTION_DELETED' || evt.event === 'SUBSCRIPTION_INACTIVATED')) mud.status = 'cancelada';
        if (sub && sub.nextDueDate) mud.proximo_vencimento = sub.nextDueDate;

        // Recalcula atraso a partir das faturas guardadas
        const faturas = await repo.faturasDoTenant(tenantId);
        mud.vencida_desde = vencidaDesde(faturas, agora);
        const stAss = mud.status || a.status;
        if (stAss === 'ativa' && mud.vencida_desde) mud.status = 'vencida';
        if (stAss === 'vencida' && !mud.vencida_desde) mud.status = 'ativa';
        if (evt.event === 'PAYMENT_OVERDUE' && (stAss === 'ativa' || stAss === 'vencida')) mud.status = 'vencida';

        const nova = Object.assign({}, a, mud);
        await repo.atualizarAssinatura(tenantId, mud);

        const tenant = await repo.tenant(tenantId);
        const st = calcularStatusEmpresa({ assinatura: nova, tenant, agora });
        let mudou = false;
        if (st && tenant && st !== tenant.status) {
            const de = tenant.status;
            await repo.atualizarTenant(tenantId, { status: st });
            mudou = true;
            const tipo = emailDaMudanca(de, st, nova);
            if (tipo && avisar) await avisar(tipo, tenant, nova).catch(() => {});
        }
        if (avisar && pay && PAGO.includes(pay.status) && evt.event === 'PAYMENT_RECEIVED') await avisar('pagamento_confirmado', tenant, nova, pay).catch(() => {});

        await repo.concluirEvento(evt.id, { tenant_id: tenantId });
        return { ok: true, tenant_id: tenantId, status: st || (tenant && tenant.status), mudou };
    } catch (e) {
        await repo.concluirEvento(evt.id, { erro: String(e.message || e), falhou: true }).catch(() => {});
        throw e;
    }
}

// -------------------------------------------------- rotina diária
export async function aplicarRegua({ repo, agora = new Date(), avisar } = {}) {
    const lista = await repo.assinaturasComTenant();
    const hoje = hojeISO(agora);
    const resumo = { conferidas: 0, mudancas: [], avisos_teste: 0 };
    for (const { assinatura, tenant } of lista) {
        resumo.conferidas++;
        if (!tenant || assinatura.isento) continue;
        let a = assinatura;
        if (a.status === 'ativa' || a.status === 'vencida') {
            const vd = vencidaDesde(await repo.faturasDoTenant(tenant.id), agora);
            const stA = vd ? 'vencida' : 'ativa';
            if (vd !== (a.vencida_desde ? String(a.vencida_desde).slice(0, 10) : null) || stA !== a.status) {
                await repo.atualizarAssinatura(tenant.id, { vencida_desde: vd, status: stA });
                a = Object.assign({}, a, { vencida_desde: vd, status: stA });
            }
        }
        const st = calcularStatusEmpresa({ assinatura: a, tenant, agora });
        if (st && st !== tenant.status) {
            const de = tenant.status;
            await repo.atualizarTenant(tenant.id, { status: st });
            resumo.mudancas.push({ empresa: tenant.slug, de, para: st });
            const tipo = emailDaMudanca(de, st, a);
            if (tipo && avisar) await avisar(tipo, tenant, a).catch(() => {});
        }
        // Aviso de teste acabando (3 dias antes, uma vez)
        if ((a.status === 'teste' || a.status === 'piloto') && tenant.teste_ate) {
            const faltam = diasEntre(hoje, String(tenant.teste_ate).slice(0, 10));
            if (faltam >= 0 && faltam <= 3 && avisar && repo.emailJaEnviado && !(await repo.emailJaEnviado(tenant.id, 'teste_acabando'))) {
                await avisar('teste_acabando', tenant, a, { faltam }).catch(() => {});
                resumo.avisos_teste++;
            }
        }
    }
    return resumo;
}

// ------------------------------------------ cancelamento pelo cliente
const somaMes = (iso) => { const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); };

// Até quando o cliente que cancela continua com acesso normal:
//   - em atraso: hoje (nada a mais foi pago);
//   - em teste/piloto: o último dia do teste;
//   - em dia: o próximo vencimento (o ciclo atual já foi pago) ou, sem ele,
//     um mês depois do último vencimento pago.
export function fimDoCiclo({ assinatura, tenant, agora = new Date() }) {
    const hoje = hojeISO(agora);
    const a = assinatura || {};
    const maior = (x) => (x && x > hoje ? x : hoje);
    if (a.vencida_desde) return hoje;
    if (a.status === 'teste' || a.status === 'piloto') return maior(tenant && tenant.teste_ate ? String(tenant.teste_ate).slice(0, 10) : null);
    if (a.proximo_vencimento) return maior(String(a.proximo_vencimento).slice(0, 10));
    if (a.pago_ate) return maior(somaMes(a.pago_ate));
    return hoje;
}

// O administrador da empresa cancela a assinatura.
// Devolve { http, ok?, fim_em?, erro? }. Não apaga nada.
export async function cancelarAssinatura({ ctx, body, repo, asaas, agora = new Date(), avisar = null }) {
    if (!ctx || !ctx.user) return { http: 401, erro: 'Entre no sistema.' };
    if (!ctx.isAdmin || !ctx.tenant || !ctx.tenant.id) return { http: 403, erro: 'Só o administrador da empresa pode cancelar a assinatura.' };
    const motivo = String((body && body.motivo) || '').trim().slice(0, 1000);
    if (motivo.length < 3) return { http: 400, erro: 'Conte o motivo do cancelamento (isso nos ajuda a melhorar).' };
    const tenantId = ctx.tenant.id;
    const [tenant, a] = await Promise.all([repo.tenant(tenantId), repo.assinaturaPorTenant(tenantId)]);
    if (!tenant) return { http: 404, erro: 'Empresa não encontrada.' };
    if (!a) return { http: 409, erro: 'Esta empresa não tem assinatura para cancelar.' };
    if (a.isento) return { http: 409, erro: 'Empresa isenta de cobrança: fale com o suporte para encerrar o contrato.' };
    if (a.status === 'cancelada') return { http: 200, ok: true, ja_cancelada: true, fim_em: a.fim_em || hojeISO(agora) };

    if (a.asaas_subscription_id) {
        if (!asaas) return { http: 503, erro: 'Cobrança não configurada no servidor: não foi possível cancelar no Asaas agora. Tente mais tarde ou abra um chamado.' };
        await asaas.cancelarAssinatura(a.asaas_subscription_id); // erro do Asaas sobe: nada é gravado
    }
    const fim = fimDoCiclo({ assinatura: a, tenant, agora });
    const mud = { status: 'cancelada', cancelada_em: agora.toISOString(), cancelamento_motivo: motivo, fim_em: fim };
    await repo.atualizarAssinatura(tenantId, mud);
    const nova = Object.assign({}, a, mud);
    const st = calcularStatusEmpresa({ assinatura: nova, tenant, agora });
    if (st && st !== tenant.status) await repo.atualizarTenant(tenantId, { status: st });
    if (avisar) {
        const por = (ctx.profile && (ctx.profile.full_name || ctx.profile.username)) || null;
        await avisar('cancelamento_confirmado', tenant, nova, { fim_em: fim, por }).catch(() => {});
    }
    return { http: 200, ok: true, fim_em: fim, status: st || tenant.status };
}

// ------------------------------------------- banco (service role)
export function supabaseAdmin() {
    const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return null;
    return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const chk = (r) => { if (r.error) throw r.error; return r.data; };
const COLUNAS_014 = ['cancelada_em', 'cancelamento_motivo', 'fim_em'];

export function repoSupabase(sb) {
    return {
        sb,
        async registrarEvento(e) {
            const ins = await sb.from('billing_eventos').insert({
                id: e.id, evento: e.evento, payment_id: e.payment_id, subscription_id: e.subscription_id, payload: e.payload
            });
            if (!ins.error) return 'novo';
            if (ins.error.code !== '23505') throw ins.error; // 23505 = já existe
            const r = chk(await sb.from('billing_eventos').select('processado, tentativas').eq('id', e.id).maybeSingle());
            if (r && r.processado) return 'processado';
            await sb.from('billing_eventos').update({ tentativas: ((r && r.tentativas) || 1) + 1 }).eq('id', e.id);
            return 'pendente';
        },
        async concluirEvento(id, { tenant_id, erro, falhou } = {}) {
            const d = { processado: !falhou, processado_em: new Date().toISOString(), erro: erro || null };
            if (tenant_id) d.tenant_id = tenant_id;
            chk(await sb.from('billing_eventos').update(d).eq('id', id));
        },
        assinaturaPorSubscription: async (id) => chk(await sb.from('assinaturas').select('*').eq('asaas_subscription_id', id).maybeSingle()),
        assinaturaPorTenant: async (id) => /^[0-9a-f-]{36}$/i.test(String(id)) ? chk(await sb.from('assinaturas').select('*').eq('tenant_id', id).maybeSingle()) : null,
        assinaturaPorCustomer: async (id) => chk(await sb.from('assinaturas').select('*').eq('asaas_customer_id', id).limit(1).maybeSingle()),
        async salvarFatura(f) { chk(await sb.from('faturas').upsert(Object.assign({ atualizado_em: new Date().toISOString() }, f), { onConflict: 'asaas_payment_id' })); },
        faturasDoTenant: async (t) => chk(await sb.from('faturas').select('asaas_payment_id, vencimento, status, valor').eq('tenant_id', t).order('vencimento', { ascending: false }).limit(200)) || [],
        async atualizarAssinatura(t, d) {
            if (!Object.keys(d).length) return;
            const r = await sb.from('assinaturas').update(Object.assign({ atualizado_em: new Date().toISOString() }, d)).eq('tenant_id', t);
            // Sem a 014 as colunas do cancelamento não existem: grava o resto.
            if (r.error && ['PGRST204', '42703'].includes(r.error.code) && COLUNAS_014.some(c => c in d)) {
                const sem = Object.assign({}, d); COLUNAS_014.forEach(c => delete sem[c]);
                return this.atualizarAssinatura(t, sem);
            }
            chk(r);
        },
        async criarAssinatura(d) { chk(await sb.from('assinaturas').upsert(d, { onConflict: 'tenant_id' })); },
        tenant: async (t) => chk(await sb.from('tenants').select('*').eq('id', t).maybeSingle()),
        async atualizarTenant(t, d) { chk(await sb.from('tenants').update(d).eq('id', t)); },
        plano: async (id) => chk(await sb.from('planos').select('*').eq('id', id).maybeSingle()),
        async assinaturasComTenant() {
            const as = chk(await sb.from('assinaturas').select('*')) || [];
            if (!as.length) return [];
            const ts = chk(await sb.from('tenants').select('*').in('id', as.map(a => a.tenant_id))) || [];
            return as.map(a => ({ assinatura: a, tenant: ts.find(t => t.id === a.tenant_id) || null }));
        },
        async emailJaEnviado(t, tipo) {
            const r = chk(await sb.from('emails_enviados').select('id').eq('tenant_id', t).eq('tipo', tipo).limit(1));
            return !!(r && r.length);
        },
        async usuariosAtivos(t) {
            const r = await sb.from('profiles').select('id', { count: 'exact', head: true }).eq('tenant_id', t).eq('active', true);
            if (r.error) throw r.error;
            return r.count || 0;
        }
    };
}

// ---------------------------------------- quem está chamando a API
// Usa api/_lib/tenant.js (agente PLATAFORMA) quando existir; senão valida
// o JWT do Supabase aqui mesmo, com o mesmo formato de resposta:
// { user, tenant, isAdmin, isPlatformAdmin }
let _lib = null;
export async function contexto(req, sb) {
    if (_lib === null) {
        try { _lib = await import('../_lib/tenant.js'); } catch (e) { _lib = false; }
    }
    if (_lib && typeof _lib.getContext === 'function') {
        try { return await _lib.getContext(req); } catch (e) { return null; }
    }
    const token = tokenDe(req);
    if (!token || !sb) return null;
    const u = await sb.auth.getUser(token);
    const user = u && u.data && u.data.user;
    if (!user) return null;
    const p = (await sb.from('profiles').select('*').eq('id', user.id).maybeSingle()).data;
    if (!p || p.active === false) return { user, tenant: null, isAdmin: false, isPlatformAdmin: false };
    const tenant = p.tenant_id ? (await sb.from('tenants').select('*').eq('id', p.tenant_id).maybeSingle()).data : null;
    const pa = (await sb.from('platform_admins').select('user_id').eq('user_id', user.id).maybeSingle()).data;
    return { user, profile: p, tenant, isAdmin: p.role === 'admin', isPlatformAdmin: !!pa };
}
