// Cobrança, e-mail, cadastro e painel do comercial (rodada 3, trazido para o repositório na rodada 4).
// Asaas falso e banco em memória: não precisa de rede nem de PGlite.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = (p) => import(pathToFileURL(path.join(RAIZ, 'api', p)).href);
let C, W, CR, AS, EM, ON, SP, motivo = '';
try {
    [C, W, CR, AS, EM, ON, SP] = await Promise.all(['billing/_comum.js', 'billing/webhook.js', '_tarefas/comercial.js', 'billing/assinar.js', '_lib/email.js', 'onboarding.js', 'super/painel.js'].map(imp));
} catch (e) { motivo = 'não carregou (rode npm install): ' + String(e.message).split('\n')[0]; }

test('comercial: cobrança, e-mail, cadastro e painel (59 casos da rodada 3)', { skip: motivo || false }, async (t) => {
const casos = [];
const ok = (c, m) => casos.push([!!c, m]);
// ---------- banco em memória com a mesma interface do repoSupabase ----------
function memRepo() {
    const db = { eventos: {}, assinaturas: {}, faturas: {}, tenants: {}, planos: {}, emails: [] };
    return {
        db,
        async registrarEvento(e) {
            const x = db.eventos[e.id];
            if (!x) { db.eventos[e.id] = Object.assign({ processado: false, tentativas: 1 }, e); return 'novo'; }
            if (x.processado) return 'processado';
            x.tentativas++; return 'pendente';
        },
        async concluirEvento(id, { tenant_id, erro, falhou } = {}) { Object.assign(db.eventos[id], { processado: !falhou, erro: erro || null, tenant_id }); },
        assinaturaPorSubscription: async (id) => Object.values(db.assinaturas).find(a => a.asaas_subscription_id === id) || null,
        assinaturaPorTenant: async (id) => db.assinaturas[id] || null,
        assinaturaPorCustomer: async (id) => Object.values(db.assinaturas).find(a => a.asaas_customer_id === id) || null,
        async salvarFatura(f) { db.faturas[f.asaas_payment_id] = Object.assign(db.faturas[f.asaas_payment_id] || {}, f); },
        faturasDoTenant: async (t) => Object.values(db.faturas).filter(f => f.tenant_id === t),
        async atualizarAssinatura(t, d) { Object.assign(db.assinaturas[t], d); },
        async criarAssinatura(d) { db.assinaturas[d.tenant_id] = Object.assign({}, d); },
        tenant: async (t) => db.tenants[t] || null,
        async atualizarTenant(t, d) { Object.assign(db.tenants[t], d); },
        plano: async (id) => db.planos[id] || null,
        assinaturasComTenant: async () => Object.values(db.assinaturas).map(a => ({ assinatura: a, tenant: db.tenants[a.tenant_id] })),
        emailJaEnviado: async (t, tipo) => db.emails.some(e => e.tenant === t && e.tipo === tipo),
        usuariosAtivos: async () => 7
    };
}
function resMock() {
    const r = { code: 0, body: null, headers: {} };
    r.status = (c) => { r.code = c; return r; };
    r.json = (b) => { r.body = b; return r; };
    r.setHeader = (k, v) => { r.headers[k] = v; };
    return r;
}
const T1 = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'x'.repeat(40);
const dia = (s) => new Date(s + 'T15:00:00Z');

// ---------- validações ----------
ok(C.cnpjValido('11.222.333/0001-81') && !C.cnpjValido('11.222.333/0001-82'), 'CNPJ numérico com dígito verificador');
ok(C.cnpjValido('12ABC34501DE35') && !C.cnpjValido('12ABC34501DE36'), 'CNPJ alfanumérico (2026)');
ok(C.cpfValido('529.982.247-25') && !C.cpfValido('111.111.111-11'), 'CPF');

// ---------- régua ----------
const ten = { status: 'ativo', teste_ate: '2026-12-01' };
const st = (vd, hoje, extra) => C.calcularStatusEmpresa({ assinatura: Object.assign({ status: 'vencida', vencida_desde: vd }, extra), tenant: ten, agora: dia(hoje) });
ok(st('2026-12-01', '2026-12-09') === 'ativo', 'régua: 8 dias de atraso continua ativo');
ok(st('2026-12-01', '2026-12-11') === 'atrasado', 'régua: 10 dias -> atrasado (aviso)');
ok(st('2026-12-01', '2026-12-21') === 'somente_leitura', 'régua: 20 dias -> somente leitura');
ok(st('2026-12-01', '2026-12-31') === 'suspenso', 'régua: 30 dias -> suspenso');
ok(st(null, '2026-12-31', { status: 'ativa' }) === 'ativo', 'régua: sem atraso -> ativo');
ok(st('2026-12-01', '2026-12-31', { isento: true }) === null, 'régua: isenta não muda');
ok(st('2026-12-01', '2026-12-31', { status_travado: true }) === null, 'régua: travada pelo dono não muda');
ok(C.calcularStatusEmpresa({ assinatura: { status: 'teste' }, tenant: { teste_ate: '2026-12-20' }, agora: dia('2026-12-20') }) === 'teste', 'teste: último dia ainda é teste');
ok(C.calcularStatusEmpresa({ assinatura: { status: 'teste' }, tenant: { teste_ate: '2026-12-20' }, agora: dia('2026-12-21') }) === 'somente_leitura', 'teste vencido -> somente leitura');
ok(C.calcularStatusEmpresa({ assinatura: { status: 'piloto' }, tenant: { teste_ate: '2026-11-01' }, agora: dia('2026-12-21') }) === 'suspenso', 'teste vencido há 30+ dias -> suspenso');

// ---------- webhook: token ----------
{
    const repo = memRepo();
    const h = W.criarHandler({ repo, token: TOKEN, avisar: null });
    let r = resMock(); await h({ method: 'POST', headers: { 'asaas-access-token': 'errado' }, body: {} }, r);
    ok(r.code === 401, 'webhook recusa token errado (401)');
    r = resMock(); await h({ method: 'POST', headers: {}, body: {} }, r);
    ok(r.code === 401, 'webhook recusa sem token (401)');
    r = resMock(); await W.criarHandler({ repo, token: 'curto', avisar: null })({ method: 'POST', headers: { 'asaas-access-token': 'curto' }, body: {} }, r);
    ok(r.code === 503, 'webhook exige token de pelo menos 32 caracteres');
    r = resMock(); await h({ method: 'GET', headers: {} }, r);
    ok(r.code === 405, 'webhook só aceita POST');
}

// ---------- webhook: fluxo completo e idempotência ----------
{
    const repo = memRepo();
    repo.db.tenants[T1] = { id: T1, slug: 'beta', nome: 'Beta', status: 'ativo', email_contato: 'fin@beta.com' };
    repo.db.assinaturas[T1] = { tenant_id: T1, plano_id: 'profissional', status: 'ativa', asaas_subscription_id: 'sub_1', asaas_customer_id: 'cus_1' };
    const avisos = [];
    const avisar = async (tipo) => { avisos.push(tipo); };
    let agora = dia('2026-12-05');
    const call = async (body) => { const r = resMock(); await W.criarHandler({ repo, token: TOKEN, avisar, get agora() { return agora; } })({ method: 'POST', headers: { 'asaas-access-token': TOKEN }, body }, r); return r; };
    const pay = (status, extra) => Object.assign({ id: 'pay_1', subscription: 'sub_1', customer: 'cus_1', value: 3490, dueDate: '2026-12-01', status, billingType: 'BOLETO', invoiceUrl: 'https://sandbox.asaas.com/i/abc' }, extra);

    let r = await call({ id: 'evt_1', event: 'PAYMENT_CREATED', payment: pay('PENDING') });
    ok(r.code === 200 && repo.db.faturas.pay_1 && repo.db.faturas.pay_1.link.includes('asaas'), 'PAYMENT_CREATED grava a fatura com o link do Asaas');

    r = await call({ id: 'evt_2', event: 'PAYMENT_OVERDUE', payment: pay('OVERDUE') });
    ok(repo.db.assinaturas[T1].status === 'vencida' && repo.db.assinaturas[T1].vencida_desde === '2026-12-01', 'PAYMENT_OVERDUE marca assinatura vencida desde o vencimento');
    ok(repo.db.tenants[T1].status === 'ativo', 'com 4 dias de atraso a empresa segue ativa');

    // repetido não duplica
    const antes = JSON.stringify(repo.db);
    r = await call({ id: 'evt_2', event: 'PAYMENT_OVERDUE', payment: pay('OVERDUE') });
    ok(r.code === 200 && r.body.duplicado === true && JSON.stringify(repo.db) === antes, 'webhook repetido (mesmo id) não processa de novo');
    ok(Object.keys(repo.db.eventos).length === 2, 'billing_eventos tem 1 registro por aviso');

    // cron avança a régua
    const cron = async () => (await CR.regua({ repo, avisar, agora })).resumo;
    let rc;
    ok(CR.tarefas.every(t => /^comercial\./.test(t.nome) && ['sempre', 'diario'].includes(t.quando) && typeof t.executar === 'function'), 'tarefas comercial.* no formato do despachante');
    agora = dia('2026-12-12');
    rc = { body: await cron() };
    ok(repo.db.tenants[T1].status === 'atrasado' && avisos.includes('fatura_vencida'), 'cron dia 11 de atraso -> atrasado + e-mail');
    agora = dia('2026-12-22');
    rc = { body: await cron() };
    ok(repo.db.tenants[T1].status === 'somente_leitura' && avisos.includes('somente_leitura'), 'cron dia 21 -> somente leitura + e-mail');
    agora = dia('2027-01-01');
    rc = { body: await cron() };
    ok(repo.db.tenants[T1].status === 'suspenso' && rc.body.mudancas.length === 1, 'cron dia 31 -> suspenso');
    rc = { body: await cron() };
    ok(rc.body.mudancas.length === 0, 'cron rodando 2x no mesmo dia não muda nada');

    // pagamento reativa
    r = await call({ id: 'evt_3', event: 'PAYMENT_RECEIVED', payment: pay('RECEIVED', { paymentDate: '2027-01-01' }) });
    ok(repo.db.tenants[T1].status === 'ativo' && repo.db.assinaturas[T1].status === 'ativa' && repo.db.assinaturas[T1].vencida_desde === null, 'PAYMENT_RECEIVED volta a empresa para ativo');
    ok(avisos.includes('reativado') && avisos.includes('pagamento_confirmado'), 'e-mails de reativação e pagamento');
    ok(repo.db.assinaturas[T1].pago_ate === '2026-12-01', 'pago_ate atualizado');

    // falha no meio: evento fica pendente e o reenvio processa
    const orig = repo.salvarFatura;
    repo.salvarFatura = async () => { throw new Error('banco fora'); };
    r = await call({ id: 'evt_4', event: 'PAYMENT_CREATED', payment: pay('PENDING', { id: 'pay_2', dueDate: '2027-02-01' }) });
    ok(r.code === 500 && repo.db.eventos.evt_4.processado === false, 'falha devolve 500 e deixa o aviso pendente');
    repo.salvarFatura = orig;
    r = await call({ id: 'evt_4', event: 'PAYMENT_CREATED', payment: pay('PENDING', { id: 'pay_2', dueDate: '2027-02-01' }) });
    ok(r.code === 200 && !r.body.duplicado && repo.db.faturas.pay_2 && repo.db.eventos.evt_4.processado && repo.db.eventos.evt_4.tentativas === 2, 'reenvio do Asaas processa o aviso pendente (sem duplicar)');

    // aviso de empresa desconhecida não trava a fila
    r = await call({ id: 'evt_5', event: 'PAYMENT_CREATED', payment: pay('PENDING', { id: 'pay_x', subscription: 'sub_x', customer: 'cus_x' }) });
    ok(r.code === 200 && r.body.ignorado && repo.db.eventos.evt_5.erro, 'aviso de empresa desconhecida é registrado e respondido com 200');

    // cancelamento
    r = await call({ id: 'evt_6', event: 'SUBSCRIPTION_DELETED', subscription: { id: 'sub_1', customer: 'cus_1' } });
    ok(repo.db.assinaturas[T1].status === 'cancelada' && repo.db.tenants[T1].status === 'somente_leitura', 'assinatura cancelada -> somente leitura (dados preservados)');
}

// ---------- teste acabando ----------
{
    const repo = memRepo();
    repo.db.tenants[T1] = { id: T1, slug: 'beta', nome: 'Beta', status: 'teste', teste_ate: '2026-12-24T23:59:59-03:00', email_contato: 'a@b.com' };
    repo.db.assinaturas[T1] = { tenant_id: T1, plano_id: 'essencial', status: 'teste' };
    const avisos = [];
    const avisar = async (tipo, t) => { avisos.push(tipo); repo.db.emails.push({ tenant: t.id, tipo }); };
    let r = await C.aplicarRegua({ repo, agora: dia('2026-12-22'), avisar });
    r = await C.aplicarRegua({ repo, agora: dia('2026-12-23'), avisar });
    ok(avisos.filter(x => x === 'teste_acabando').length === 1 && repo.db.tenants[T1].status === 'teste', 'aviso de teste acabando sai uma vez só');
    await C.aplicarRegua({ repo, agora: dia('2026-12-25'), avisar });
    ok(repo.db.tenants[T1].status === 'somente_leitura', 'teste vencido vira somente leitura no cron');
}

// ---------- assinar com Asaas simulado ----------
{
    const repo = memRepo();
    repo.db.planos = {
        essencial: { id: 'essencial', nome: 'Essencial', preco_mensal: 1490, limites: { usuarios: 15 }, modulos: ['patio'] },
        profissional: { id: 'profissional', nome: 'Profissional', preco_mensal: 3490, limites: { usuarios: 50 }, modulos: ['patio', 'docas'] }
    };
    repo.db.tenants[T1] = { id: T1, slug: 'beta', nome: 'Beta', status: 'teste', teste_ate: '2027-01-05T23:59:59-03:00', cnpj: '11222333000181', email_contato: 'fin@beta.com' };
    repo.db.assinaturas[T1] = { tenant_id: T1, plano_id: 'essencial', status: 'teste' };
    const asaas = C.asaasSimulado();
    const ctxAdm = { user: { id: 'u1' }, tenant: { id: T1 }, isAdmin: true };
    const h = AS.criarHandler({ repo, asaas, ctx: ctxAdm, agora: dia('2026-12-23') });
    let r = resMock(); await AS.criarHandler({ repo, asaas, ctx: { user: { id: 'u2' }, tenant: { id: T1 }, isAdmin: false } })({ method: 'POST', body: { plano: 'essencial' } }, r);
    ok(r.code === 403, 'só admin da empresa assina');
    r = resMock(); await h({ method: 'POST', body: { plano: 'corporativo' } }, r);
    ok(r.code === 409, 'Corporativo vai para o comercial');
    r = resMock(); await h({ method: 'POST', body: { plano: 'profissional' } }, r);
    ok(r.code === 200 && r.body.acao === 'criada' && r.body.link && asaas.estado.assinaturas[0].nextDueDate === '2027-01-05' && asaas.estado.assinaturas[0].billingType === 'UNDEFINED', 'cria cliente e assinatura; 1ª cobrança no fim do teste; forma escolhida na fatura do Asaas');
    ok(!JSON.stringify(asaas.estado).match(/card|cartao|creditCard/i), 'nenhum dado de cartão enviado');
    ok(repo.db.tenants[T1].plano === 'profissional' && repo.db.tenants[T1].modulos.includes('docas'), 'empresa recebe módulos do plano');
    r = resMock(); await h({ method: 'POST', body: { plano: 'essencial' } }, r);
    ok(r.code === 200 && r.body.acao === 'alterada' && asaas.estado.assinaturas.length === 1 && asaas.estado.assinaturas[0].value === 1490, 'trocar de plano altera a mesma assinatura');
    repo.usuariosAtivos = async () => 20;
    r = resMock(); await h({ method: 'POST', body: { plano: 'essencial' } }, r);
    ok(r.code === 409, 'rebaixar acima do limite de usuários é recusado');
    r = resMock(); await AS.criarHandler({ repo, asaas: null, ctx: ctxAdm })({ method: 'POST', body: { plano: 'essencial' } }, r);
    ok(r.code === 503, 'sem ASAAS_API_KEY responde 503 (não finge cobrança)');
    ok(C.asaasClient({ apiKey: '', env: 'sandbox' }) === null, 'sem chave não cria cliente do Asaas');
    ok(C.asaasBase('sandbox').includes('sandbox') && C.asaasBase(undefined).includes('sandbox') && !C.asaasBase('producao').includes('sandbox'), 'sandbox é o padrão');
}

// ---------- Asaas real com fetch falso (cabeçalhos) ----------
{
    const chamadas = [];
    const fetchFn = async (url, o) => { chamadas.push({ url, o }); return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'cus_9' }) }; };
    const cli = C.asaasClient({ apiKey: 'chave-de-teste', env: 'sandbox', fetchFn });
    await cli.criarCliente({ name: 'X' });
    ok(chamadas[0].url === 'https://api-sandbox.asaas.com/v3/customers' && chamadas[0].o.headers.access_token === 'chave-de-teste', 'cliente Asaas usa sandbox e cabeçalho access_token');
    const cliErr = C.asaasClient({ apiKey: 'k', env: 'sandbox', fetchFn: async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ errors: [{ description: 'CPF/CNPJ inválido' }] }) }) });
    let msg = ''; try { await cliErr.criarCliente({}); } catch (e) { msg = e.message; }
    ok(msg === 'CPF/CNPJ inválido', 'erro do Asaas chega em português ao usuário');
}

// ---------- e-mail ----------
{
    const reg = [];
    const sbFake = { from: () => ({ insert: async (x) => { reg.push(x); return {}; } }) };
    let r = await EM.enviarEmail({ tipo: 'boas_vindas', para: 'a@b.com', dados: { nome: '<script>x</script>', empresa: 'Beta' } }, { sb: sbFake, env: {} });
    ok(r.status === 'registrado' && reg[0].status === 'registrado', 'sem chave de provedor o e-mail só é registrado');
    const m = EM.montarEmail('boas_vindas', { nome: '<script>x</script>' });
    ok(!m.html.includes('<script>x') && m.html.includes('&lt;script&gt;'), 'e-mail escapa texto do usuário');
    let enviado = null;
    r = await EM.enviarEmail({ tipo: 'convite', para: 'a@b.com', dados: {} }, { sb: sbFake, env: { RESEND_API_KEY: 'k', EMAIL_REMETENTE: 'X <x@y.com>' }, fetchFn: async (u, o) => { enviado = { u, o }; return { ok: true, json: async () => ({ id: 'em_1' }) }; } });
    ok(r.status === 'enviado' && enviado.u.includes('resend') && reg[1].provedor_id === 'em_1', 'com RESEND_API_KEY envia pelo Resend');
    r = await EM.enviarEmail({ tipo: 'convite', para: 'invalido', dados: {} }, { sb: sbFake, env: {} });
    ok(r.status === 'erro', 'destinatário inválido vira erro registrado (não lança)');
}

// ---------- onboarding: validação e slug ----------
{
    const base = { empresa: 'Indústria Beta Ltda', cnpj: '11.222.333/0001-81', responsavel: 'Ana Souza', email: 'ana@beta.com', usuario: 'ana.souza', senha: 'senha1234', plano: 'profissional', modalidade: 'teste', aceites: { termos: true, privacidade: true, dpa: true } };
    ok(ON.validarCadastro(base).length === 0, 'cadastro válido passa');
    ok(ON.validarCadastro(Object.assign({}, base, { aceites: { termos: true } })).some(e => /aceitar/.test(e)), 'sem aceitar DPA/privacidade é recusado');
    ok(ON.validarCadastro(Object.assign({}, base, { senha: '1234' })).length === 1, 'senha fraca é recusada');
    ok(ON.validarCadastro(Object.assign({}, base, { aceites: {} }), { semAceites: true }).length === 0, 'pelo painel do dono não exige aceites');
    ok(ON.validarCadastro(Object.assign({}, base, { cnpj: '123' })).some(e => /CNPJ/.test(e)), 'CNPJ inválido é recusado');
    ok(ON.slugDe('Indústria Beta Ltda') === 'beta', 'código da empresa sem acento e sem "Ltda/Indústria"');
}

// ---------- métricas do super admin ----------
{
    const out = SP.calcularMetricas({
        tenants: [{ id: 'a', status: 'ativo' }, { id: 'b', status: 'atrasado' }, { id: 'c', status: 'teste' }, { id: 'w', status: 'ativo' }],
        assinaturas: [{ tenant_id: 'a', status: 'ativa', plano_id: 'profissional' }, { tenant_id: 'b', status: 'vencida', valor_mensal: 1490 },
            { tenant_id: 'c', status: 'teste', plano_id: 'essencial' }, { tenant_id: 'w', status: 'isenta', isento: true, plano_id: 'corporativo' }],
        planos: [{ id: 'profissional', preco_mensal: 3490 }, { id: 'essencial', preco_mensal: 1490 }, { id: 'corporativo', preco_mensal: 7900 }],
        faturas: [{ tenant_id: 'b', status: 'OVERDUE', valor: 1490, vencimento: '2026-12-01' }],
        agora: dia('2026-12-23')
    });
    ok(out.metricas.mrr === 4980 && out.metricas.mrr_em_teste === 1490 && out.metricas.isentas === 1, 'MRR soma ativas+vencidas, sem isentas; teste à parte');
    ok(out.metricas.inadimplencia === 1490 && out.metricas.inadimplencia_pct === 29.9 && out.metricas.ticket_medio === 2490, 'inadimplência, % e ticket médio');
}


for (const [c, m] of casos) await t.test(m, () => assert.ok(c, m));
});

// ------------------------------------------------- rodada 4: ciclo do cliente
let CT = null;
try { CT = await imp('conta.js'); } catch (e) { motivo = motivo || 'api/conta.js não carregou: ' + e.message; }
const dia4 = (s) => new Date(s + 'T15:00:00Z');
const T4 = '22222222-2222-4222-8222-222222222222';
function repo4() {
    const db = { tenants: {}, assinaturas: {} };
    return {
        db,
        tenant: async (t) => db.tenants[t] || null,
        assinaturaPorTenant: async (t) => db.assinaturas[t] || null,
        async atualizarAssinatura(t, d) { Object.assign(db.assinaturas[t], d); },
        async atualizarTenant(t, d) { Object.assign(db.tenants[t], d); },
        assinaturasComTenant: async () => Object.values(db.assinaturas).map(a => ({ assinatura: a, tenant: db.tenants[a.tenant_id] })),
        faturasDoTenant: async () => [], emailJaEnviado: async () => false
    };
}
const resp = () => { const r = { code: 0, body: null, setHeader() {} }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };
const sbRpc = (mapa) => ({ chamadas: [], async rpc(n, a) { this.chamadas.push([n, a]); const f = mapa[n]; if (!f) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function ' + n } }; return f(a); } });

test('comercial r4: fim do ciclo e cancelamento pelo cliente', { skip: motivo || false }, async () => {
    const hoje = dia4('2026-12-24');
    assert.equal(C.fimDoCiclo({ assinatura: { status: 'ativa', proximo_vencimento: '2027-01-10' }, tenant: {}, agora: hoje }), '2027-01-10');
    assert.equal(C.fimDoCiclo({ assinatura: { status: 'vencida', vencida_desde: '2026-12-01', proximo_vencimento: '2027-01-10' }, tenant: {}, agora: hoje }), '2026-12-24');
    assert.equal(C.fimDoCiclo({ assinatura: { status: 'teste' }, tenant: { teste_ate: '2027-01-02' }, agora: hoje }), '2027-01-02');
    assert.equal(C.fimDoCiclo({ assinatura: { status: 'ativa', pago_ate: '2026-12-10' }, tenant: {}, agora: hoje }), '2027-01-10');

    const repo = repo4();
    repo.db.tenants[T4] = { id: T4, slug: 'gama', nome: 'Gama', status: 'ativo', email_contato: 'fin@gama.com' };
    repo.db.assinaturas[T4] = { tenant_id: T4, status: 'ativa', proximo_vencimento: '2027-01-10', asaas_subscription_id: 'sub_9' };
    const asaas = C.asaasSimulado(); asaas.estado.assinaturas.push({ id: 'sub_9', status: 'ACTIVE', pagamentos: [] });
    const avisos = [];
    const avisar = async (tipo, t, a, extra) => { avisos.push([tipo, extra]); };
    const adm = { user: { id: 'u' }, tenant: { id: T4, slug: 'gama' }, isAdmin: true, profile: { full_name: 'Ana' } };
    let r = await C.cancelarAssinatura({ ctx: { user: { id: 'x' }, tenant: { id: T4 }, isAdmin: false }, body: { motivo: 'preço' }, repo, asaas, agora: hoje });
    assert.equal(r.http, 403, 'só admin cancela');
    r = await C.cancelarAssinatura({ ctx: adm, body: { motivo: '' }, repo, asaas, agora: hoje });
    assert.equal(r.http, 400, 'motivo obrigatório');
    r = await C.cancelarAssinatura({ ctx: adm, body: { motivo: 'preço alto' }, repo, asaas, agora: hoje, avisar });
    assert.equal(r.http, 200);
    assert.equal(r.fim_em, '2027-01-10');
    assert.equal(asaas.estado.assinaturas[0].status, 'INACTIVE', 'cancelada no Asaas');
    assert.equal(repo.db.assinaturas[T4].status, 'cancelada');
    assert.equal(repo.db.tenants[T4].status, 'ativo', 'acesso normal até o fim do ciclo');
    assert.equal(avisos[0][0], 'cancelamento_confirmado');
    assert.equal(avisos[0][1].fim_em, '2027-01-10');
    await C.aplicarRegua({ repo, agora: dia4('2027-01-10'), avisar });
    assert.equal(repo.db.tenants[T4].status, 'ativo', 'último dia ainda ativo');
    await C.aplicarRegua({ repo, agora: dia4('2027-01-11'), avisar });
    assert.equal(repo.db.tenants[T4].status, 'somente_leitura', 'depois do ciclo: somente leitura');
    assert.ok(avisos.some(a => a[0] === 'assinatura_encerrada'));
    r = await C.cancelarAssinatura({ ctx: adm, body: { motivo: 'de novo' }, repo, asaas, agora: hoje });
    assert.equal(r.ja_cancelada, true, 'cancelar duas vezes não quebra');
    repo.db.assinaturas[T4] = { tenant_id: T4, status: 'isenta', isento: true };
    r = await C.cancelarAssinatura({ ctx: adm, body: { motivo: 'teste x' }, repo, asaas, agora: hoje });
    assert.equal(r.http, 409, 'isenta não cancela pela tela');
});

test('comercial r4: /api/conta (cancelar, exportar, exclusão)', { skip: motivo || false }, async () => {
    const repo = repo4();
    repo.db.tenants[T4] = { id: T4, slug: 'gama', nome: 'Gama', status: 'ativo', email_contato: 'fin@gama.com' };
    repo.db.assinaturas[T4] = { tenant_id: T4, status: 'ativa', proximo_vencimento: '2027-01-10' };
    const sem014 = sbRpc({});
    const com014 = sbRpc({
        aw_comercial_versao: () => ({ data: { versao: 14 }, error: null }),
        tenant_exportar_indice: () => ({ data: { empresa: { slug: 'gama' }, tabelas: [{ tabela: 'registro_historico', linhas: 2 }] }, error: null }),
        tenant_exportar_tabela: (a) => ({ data: { tabela: a.p_tabela, pagina: a.p_pagina, linhas: [{ id: 1 }], fim: true }, error: null }),
        tenant_exclusao_pedir: () => ({ data: { slug: 'gama', nome: 'Gama', email_contato: 'fin@gama.com', exclusao_em: '2027-01-23T10:00:00Z' }, error: null }),
        tenant_exclusao_cancelar: () => ({ data: { slug: 'gama', cancelado: true }, error: null })
    });
    const ctx = (sb) => ({ user: { id: 'u' }, tenant: { id: T4, slug: 'gama', nome: 'Gama' }, isAdmin: true, sb });
    const avisos = [];
    const avisar = async (tipo) => { avisos.push(tipo); };
    const chamar = async (deps, method, query, body) => { const r = resp(); await CT.criarHandler(Object.assign({ repo, asaas: null, avisar, agora: dia4('2026-12-24') }, deps))({ method, query, body, headers: {} }, r); return r; };

    let r = await chamar({ ctx: ctx(sem014), sbAdmin: sem014 }, 'POST', { acao: 'cancelar' }, { motivo: 'preço' });
    assert.equal(r.code, 409, 'sem a 014 o cancelamento pela tela vira chamado');
    r = await chamar({ ctx: ctx(com014), sbAdmin: com014 }, 'POST', { acao: 'cancelar' }, { motivo: 'preço' });
    assert.equal(r.code, 200); assert.equal(r.body.fim_em, '2027-01-10');
    r = await chamar({ ctx: Object.assign(ctx(com014), { isAdmin: false }), sbAdmin: com014 }, 'GET', { acao: 'exportar' });
    assert.equal(r.code, 403, 'só admin exporta');
    r = await chamar({ ctx: ctx(sem014), sbAdmin: sem014 }, 'GET', { acao: 'exportar', parte: 'indice' });
    assert.equal(r.body.legado, true, 'sem a 014: legado (o navegador exporta só as listas)');
    r = await chamar({ ctx: ctx(com014), sbAdmin: com014 }, 'GET', { acao: 'exportar', parte: 'indice' });
    assert.equal(r.body.tabelas[0].tabela, 'registro_historico');
    r = await chamar({ ctx: ctx(com014), sbAdmin: com014 }, 'GET', { acao: 'exportar', tabela: 'x; drop table y' });
    assert.equal(r.code, 400, 'nome de tabela validado');
    r = await chamar({ ctx: ctx(com014), sbAdmin: com014 }, 'GET', { acao: 'exportar', tabela: 'registro_historico', pagina: '2', tamanho: '99999' });
    assert.equal(r.code, 200); assert.deepEqual(com014.chamadas.at(-1)[1], { p_tabela: 'registro_historico', p_pagina: 2, p_tamanho: 1000 });
    r = await chamar({ ctx: ctx(com014), sbAdmin: com014 }, 'POST', { acao: 'exclusao' }, { operacao: 'pedir', motivo: 'encerramos', confirmar_slug: 'errado' });
    assert.equal(r.code, 400, 'exclusão exige digitar o código da empresa');
    r = await chamar({ ctx: ctx(com014), sbAdmin: com014 }, 'POST', { acao: 'exclusao' }, { operacao: 'pedir', motivo: 'encerramos', confirmar_slug: 'GAMA' });
    assert.equal(r.code, 200); assert.ok(avisos.includes('exclusao_agendada'));
    r = await chamar({ ctx: ctx(com014), sbAdmin: com014 }, 'POST', { acao: 'exclusao' }, { operacao: 'cancelar' });
    assert.equal(r.body.cancelado, true); assert.ok(avisos.includes('exclusao_cancelada'));
    r = await chamar({ ctx: ctx(com014), sbAdmin: com014 }, 'GET', { acao: 'cancelar' });
    assert.equal(r.code, 405);
    r = await chamar({ ctx: ctx(com014), sbAdmin: com014 }, 'GET', { acao: 'qualquer' });
    assert.equal(r.code, 400);
});

test('comercial r4: Turnstile opcional, modelos de e-mail extras e tarefa de exclusões', { skip: motivo || false }, async () => {
    assert.deepEqual(await ON.conferirTurnstile('', { env: {} }), { ok: true, exigido: false }, 'sem segredo não exige');
    assert.equal((await ON.conferirTurnstile('', { env: { TURNSTILE_SECRET: 's' } })).ok, false, 'com segredo exige token');
    let enviado = null;
    const fOk = async (u, o) => { enviado = { u, o }; return { json: async () => ({ success: true }) }; };
    assert.equal((await ON.conferirTurnstile('tok', { env: { TURNSTILE_SECRET: 's' }, ip: '1.2.3.4', fetchFn: fOk })).ok, true);
    assert.ok(enviado.u.includes('challenges.cloudflare.com') && enviado.o.body.includes('remoteip=1.2.3.4'));
    assert.equal((await ON.conferirTurnstile('tok', { env: { TURNSTILE_SECRET: 's' }, fetchFn: async () => ({ json: async () => ({ success: false }) }) })).ok, false);

    for (const tipo of ['cancelamento_confirmado', 'assinatura_encerrada', 'exclusao_agendada', 'exclusao_cancelada', 'empresa_excluida']) {
        const m = EM.montarEmail(tipo, { empresa: '<b>X</b>', fim_em: '2027-01-10', exclusao_em: '2027-01-23', excluida_em: '2027-01-23' });
        assert.ok(m.assunto && m.html.includes('&lt;b&gt;X') && !m.html.includes('<b>X'), 'modelo ' + tipo + ' com escape');
    }
    await EM.carregarModelos({ recarregar: true });
    assert.ok(EM.tiposDeEmail().includes('boas_vindas'), 'modelos do comercial sempre presentes (extras opcionais)');

    const sbSem = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }) };
    assert.equal((await CR.exclusoes({ sb: sbSem })).resumo.excluidas, 0, 'sem a 014 a tarefa não falha');
    const enviados = [];
    const sbCom = { rpc: async (n, a) => ({ data: [{ tenant_id: T4, slug: 'gama', nome: 'Gama', email_contato: 'a@b.com', excluida_em: '2027-01-23T09:00:00Z' }], error: null }) };
    const r = await CR.exclusoes({ sb: sbCom, avisar: async (tipo, t) => { enviados.push([tipo, t.email_contato]); } });
    assert.equal(r.resumo.excluidas, 1);
    assert.deepEqual(enviados[0], ['empresa_excluida', 'a@b.com']);
});
