// Ciclo de vida do cliente de ponta a ponta, com as migrações de verdade (000..008 + 014) no PGlite,
// Asaas simulado e relógio injetável:
// cadastro -> e-mail -> teste 14 dias -> assinar -> webhook RECEIVED -> ativo -> OVERDUE 10/20/30 ->
// somente leitura -> suspenso -> pagar -> reativa -> cancelar -> fim do ciclo -> somente leitura ->
// exportar -> pedir exclusão -> +30 dias -> excluída (só o mínimo fiscal fica).
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { temPGlite, novoBanco, MIGRACOES } from './helpers/pg-supabase.mjs';
import { clienteSupabase, contextoDe } from './helpers/comercial-sb.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const imp = (p) => import(pathToFileURL(path.join(RAIZ, 'api', p)).href);
let motivo = (await temPGlite()) ? '' : 'PGlite não instalado (rode npm install)';
let C, W, AS, ON, CT, CR, AV;
if (!motivo) {
    try { [C, W, AS, ON, CT, CR, AV] = await Promise.all(['billing/_comum.js', 'billing/webhook.js', 'billing/assinar.js', 'onboarding.js', 'conta.js', '_tarefas/comercial.js', 'billing/_avisos.js'].map(imp)); }
    catch (e) { motivo = 'api não carregou: ' + String(e.message).split('\n')[0]; }
}
const dia = (s) => new Date(s + 'T15:00:00Z'); // meio-dia em Brasília
const TOKEN = 'w'.repeat(40);
const resp = () => { const r = { code: 0, body: null, setHeader() {} }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };

test('comercial: ciclo de vida completo do cliente (PGlite 000..008 + 014)', { skip: motivo || false, timeout: 240000 }, async () => {
    const b = await novoBanco({ ate: '008' });
    try {
        await b.executar(path.join(MIGRACOES, '014_comercial_ciclo.sql'));
        const sb = clienteSupabase(b);
        const repo = C.repoSupabase(sb);
        const asaas = C.asaasSimulado();
        const avisar = AV.criarAvisador(sb);
        const wilson = await b.tenantId('wilson');
        const appWilson = (await b.one('select count(*)::int n, md5(string_agg(value::text, \'\' order by key)) h from public.app_data where tenant_id = $1', [wilson]));
        const status = async () => (await b.one('select t.status from public.tenants t where t.slug = $1', ['beta'])).status;
        const emails = async () => (await b.q('select tipo from public.emails_enviados order by id')).map(x => x.tipo);

        // 1. cadastro
        let agora = dia('2026-12-24');
        const cad = await ON.criarEmpresa({
            empresa: 'Beta Ltda', cnpj: '11.222.333/0001-81', responsavel: 'Ana Souza', email: 'ana@beta.com.br',
            usuario: 'ana', senha: 'senha1234', plano: 'profissional', modalidade: 'teste',
            aceites: { termos: true, privacidade: true, dpa: true }
        }, { sb, agora });
        assert.equal(cad.http, 201, 'cadastro: ' + (cad.erro || ''));
        assert.equal(cad.slug, 'beta');
        assert.equal(cad.teste_ate, '2027-01-07', 'teste de 14 dias');
        assert.equal(await status(), 'teste');
        assert.ok((await emails()).includes('boas_vindas'), 'e-mail de boas-vindas registrado');
        assert.equal((await b.one('select count(*)::int n from public.termos_aceites ta join public.tenants t on t.id = ta.tenant_id where t.slug = $1', ['beta'])).n, 3, 'três aceites');
        const beta = await b.tenantId('beta');
        await b.q(`insert into public.app_data (tenant_id, key, value) values ($1, 'aw_caminhoes_v2', '[{"id":"c1","placa":"ABC1D23"}]')`, [beta]);

        // 2. assinar (Asaas simulado)
        const ctx = await contextoDe(b, 'beta', 'ana');
        let r = await AS.assinar({ ctx, body: { plano: 'profissional' }, repo, asaas, agora });
        assert.equal(r.http, 200, 'assinar: ' + (r.erro || ''));
        const sub = asaas.estado.assinaturas[0];
        assert.equal(sub.nextDueDate, '2027-01-07', 'primeira cobrança no fim do teste');

        // 3. webhook RECEIVED -> ativo
        const webhook = async (evt) => { const x = resp(); await W.criarHandler({ repo, token: TOKEN, avisar, agora })({ method: 'POST', headers: { 'asaas-access-token': TOKEN }, body: evt }, x); return x; };
        agora = dia('2027-01-07');
        r = await webhook({ id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', subscription: sub.id, customer: sub.customer, value: 3490, dueDate: '2027-01-07', status: 'RECEIVED', paymentDate: '2027-01-07' } });
        assert.equal(r.code, 200);
        assert.equal(await status(), 'ativo', 'pagamento confirmado -> ativo');

        // 4. OVERDUE e régua 10/20/30
        agora = dia('2027-02-08');
        await webhook({ id: 'evt_2', event: 'PAYMENT_OVERDUE', payment: { id: 'pay_2', subscription: sub.id, value: 3490, dueDate: '2027-02-07', status: 'OVERDUE' } });
        assert.equal(await status(), 'ativo', '1 dia de atraso segue ativo');
        const regua = async (d) => { agora = dia(d); return CR.regua({ sb, agora }); };
        await regua('2027-02-17'); assert.equal(await status(), 'atrasado', '10 dias -> atrasado');
        await regua('2027-02-27'); assert.equal(await status(), 'somente_leitura', '20 dias -> somente leitura');
        await b.como('beta', 'ana');
        assert.equal((await b.one('select public.tenant_liberado() v')).v, false, 'somente leitura: não grava');
        await b.comoSuper();
        await regua('2027-03-09'); assert.equal(await status(), 'suspenso', '30 dias -> suspenso');

        // 5. pagar -> reativa (e o Asaas avisa o próximo vencimento)
        r = await webhook({ id: 'evt_3', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_2', subscription: sub.id, value: 3490, dueDate: '2027-02-07', status: 'RECEIVED', paymentDate: '2027-03-09' } });
        assert.equal(await status(), 'ativo', 'pagamento reativa');
        await webhook({ id: 'evt_4', event: 'SUBSCRIPTION_UPDATED', subscription: { id: sub.id, customer: sub.customer, nextDueDate: '2027-04-07' } });

        // 6. cancelar pela tela -> acesso até o fim do ciclo
        agora = dia('2027-03-10');
        const conta = (deps) => CT.criarHandler(Object.assign({ repo, asaas, sbAdmin: sb, avisar, agora }, deps));
        let x = resp(); await conta({ ctx })({ method: 'POST', query: { acao: 'cancelar' }, body: { motivo: 'encerramos a unidade' }, headers: {} }, x);
        assert.equal(x.code, 200, 'cancelar: ' + JSON.stringify(x.body));
        assert.equal(x.body.fim_em, '2027-04-07', 'acesso até o próximo vencimento já pago');
        assert.equal(sub.status, 'INACTIVE', 'cancelada no Asaas');
        assert.equal(await status(), 'ativo');
        await regua('2027-04-07'); assert.equal(await status(), 'ativo', 'último dia do ciclo ainda ativo');
        await regua('2027-04-08'); assert.equal(await status(), 'somente_leitura', 'fim do ciclo -> somente leitura');

        // 7. exportar (em somente leitura)
        const ctx2 = await contextoDe(b, 'beta', 'ana');
        x = resp(); await conta({ ctx: ctx2 })({ method: 'GET', query: { acao: 'exportar', parte: 'indice' }, headers: {} }, x);
        assert.equal(x.code, 200);
        const tabs = x.body.tabelas.map(t => t.tabela);
        assert.ok(tabs.includes('app_data') && tabs.includes('assinaturas') && tabs.includes('faturas'), 'índice traz as tabelas da empresa: ' + tabs.join(','));
        assert.equal(x.body.empresa.slug, 'beta');
        x = resp(); await conta({ ctx: ctx2 })({ method: 'GET', query: { acao: 'exportar', tabela: 'faturas' }, headers: {} }, x);
        assert.equal(x.body.linhas.length, 2, 'faturas exportadas');
        const lista = await ctx2.sb.from('app_data').select('key, value').eq('key', 'aw_caminhoes_v2');
        assert.equal(lista.data[0].value[0].placa, 'ABC1D23', 'o navegador lê as listas em somente leitura');

        const tipos = await emails();
        for (const tipo of ['fatura_vencida', 'somente_leitura', 'suspenso', 'reativado', 'pagamento_confirmado', 'cancelamento_confirmado', 'assinatura_encerrada']) {
            assert.ok(tipos.includes(tipo), 'e-mail ' + tipo + ' registrado (' + tipos.join(',') + ')');
        }

        // 8. pedir exclusão -> +30 dias -> excluída
        x = resp(); await conta({ ctx: ctx2 })({ method: 'POST', query: { acao: 'exclusao' }, body: { operacao: 'pedir', motivo: 'contrato encerrado', confirmar_slug: 'beta' }, headers: {} }, x);
        assert.equal(x.code, 200, 'pedir exclusão: ' + JSON.stringify(x.body));
        let rx = await CR.exclusoes({ sb, agora: new Date() });
        assert.equal(rx.resumo.excluidas, 0, 'antes dos 30 dias nada é apagado');
        rx = await CR.exclusoes({ sb, agora: new Date(Date.now() + 31 * 86400000) });
        assert.equal(rx.resumo.excluidas, 1, 'depois de 30 dias a empresa é excluída');
        const t = await b.one('select status, excluida_em, email_contato, cnpj from public.tenants where id = $1', [beta]);
        assert.ok(t.excluida_em && t.status === 'suspenso' && t.email_contato === null && t.cnpj, 'empresa anonimizada, CNPJ guardado para o fiscal');
        const n = async (tab) => (await b.one(`select count(*)::int n from public.${tab} where tenant_id = $1`, [beta])).n;
        for (const tab of ['app_data', 'profiles', 'emails_enviados', 'app_data_audit']) assert.equal(await n(tab), 0, tab + ' apagada');
        for (const tab of ['faturas', 'assinaturas', 'termos_aceites', 'billing_eventos']) assert.ok(await n(tab) > 0, tab + ' guardada (mínimo fiscal)');
        assert.equal((await b.one(`select count(*)::int n from auth.users where email like '%@beta.controladoria-aw.local'`)).n, 0, 'logins apagados');
        assert.ok((await emails()).includes('empresa_excluida'), 'e-mail de exclusão concluída registrado');
        const depois = await b.one('select count(*)::int n, md5(string_agg(value::text, \'\' order by key)) h from public.app_data where tenant_id = $1', [wilson]);
        assert.deepEqual(depois, appWilson, 'dados da Wilson intactos');
    } finally {
        await b.fechar();
    }
});

test('comercial: dono cria empresa pelo painel (sem aceites em nome do cliente)', { skip: motivo || false, timeout: 120000 }, async () => {
    const b = await novoBanco({ ate: '008' });
    try {
        await b.executar(path.join(MIGRACOES, '014_comercial_ciclo.sql'));
        const sb = clienteSupabase(b);
        const r = await ON.criarEmpresa({
            empresa: 'Gama Distribuidora', cnpj: '11.444.777/0001-61', responsavel: 'Rui Lima', email: 'rui@gama.com.br',
            usuario: 'admin', senha: 'senha1234', plano: 'essencial', modalidade: 'teste'
        }, { sb, agora: dia('2026-12-24'), peloPainel: true });
        assert.equal(r.http, 201, 'criar pelo painel: ' + (r.erro || ''));
        const t = await b.one('select id, status, origem from public.tenants where slug = $1', [r.slug]);
        assert.equal(t.status, 'teste');
        assert.equal(t.origem, 'painel');
        assert.equal((await b.one('select count(*)::int n from public.termos_aceites where tenant_id = $1', [t.id])).n, 0, 'nenhum aceite registrado em nome do cliente');
        assert.equal((await b.one('select count(*)::int n from public.profiles where tenant_id = $1 and role = $2', [t.id, 'admin'])).n, 1, 'primeiro administrador criado');
        const sem = await ON.criarEmpresa({ empresa: 'Delta', cnpj: '11.444.777/0001-61', responsavel: 'Rui Lima', email: 'rui@gama.com.br', usuario: 'x', senha: 'senha1234', plano: 'essencial' }, { sb, peloPainel: true });
        assert.ok(sem.http >= 400, 'dados inválidos ou CNPJ repetido são recusados');
    } finally { await b.fechar(); }
});
