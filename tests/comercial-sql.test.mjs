// SQL do comercial no PGlite: 006 (planos, assinaturas, leads, aceites, chamados) e 014 (cancelamento,
// exportação e exclusão), em cima das migrações de verdade. Pula com aviso se faltar o PGlite.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { temPGlite, novoBanco, MIGRACOES } from './helpers/pg-supabase.mjs';

const skip = (await temPGlite()) ? false : 'PGlite não instalado (rode npm install)';
const M014 = path.join(MIGRACOES, '014_comercial_ciclo.sql');

test('006: planos, Wilson isenta, leads, aceites, chamados e isolamento por empresa', { skip }, async () => {
    const b = await novoBanco({ ate: '008' });
    try {
        await b.executar(path.join(MIGRACOES, '006_comercial.sql'));
        assert.equal((await b.one('select count(*)::int n from public.planos')).n, 3, '3 planos, idempotente');
        assert.equal((await b.one(`select a.status from public.assinaturas a join public.tenants t on t.id = a.tenant_id where t.slug = 'wilson'`)).status, 'isenta');
        const outra = await b.tenantId('outra');
        const wilson = await b.tenantId('wilson');
        const dono = await b.usuario('wilson', 'dono', { role: 'admin' });
        await b.q('insert into public.platform_admins (user_id) values ($1) on conflict do nothing', [dono]);

        await b.cabecalhos({ 'x-forwarded-for': '10.0.0.9, 1.1.1.1', 'user-agent': 'teste' });
        await b.como('x', null);
        assert.equal((await b.q('select * from public.planos')).length, 3, 'visitante lê os planos');
        assert.ok(await b.falha('select * from public.leads'), 'visitante não lê leads');
        assert.ok(Number((await b.one(`select public.registrar_lead('{"nome":"Ana","empresa":"Fabrica X","email":"ana@fx.com"}') id`)).id) > 0);
        assert.ok(await b.falha(`select public.registrar_lead('{"nome":"Ana","empresa":"Fx","email":"invalido"}')`), 'e-mail inválido');
        for (let i = 0; i < 4; i++) await b.q(`select public.registrar_lead('{"nome":"Ana","empresa":"Fabrica X","email":"ana@fx.com"}')`);
        assert.match(await b.falha(`select public.registrar_lead('{"nome":"Ana","empresa":"Fabrica X","email":"ana@fx.com"}')`), /Muitos pedidos/, 'limite por IP');

        await b.como('outra', 'admin2');
        assert.equal((await b.one(`select public.registrar_aceite('termos') r`)).r, true);
        assert.ok(await b.falha(`update public.termos_aceites set versao = 'x'`) !== undefined);
        await b.comoSuper();
        assert.match(await b.falha('delete from public.termos_aceites'), /não pode ser alterado/, 'aceite imutável');
        await b.q(`insert into public.assinaturas (tenant_id, plano_id, status) values ($1, 'profissional', 'teste')`, [outra]);
        await b.q(`insert into public.faturas (tenant_id, asaas_payment_id, valor, status) values ($1, 'pay_1', 3490, 'PENDING')`, [outra]);
        await b.como('outra', 'admin2');
        const m = (await b.one('select public.minha_assinatura() m')).m;
        assert.equal(m.tenant.slug, 'outra'); assert.equal(m.assinatura.plano_id, 'profissional');
        assert.equal((await b.q('select * from public.faturas')).length, 1, 'admin vê a própria fatura');
        await b.q(`insert into public.chamados_suporte (assunto, descricao, aberto_por) values ('Erro na tela', 'Detalhe', auth.uid())`);
        await b.como('wilson', 'admin');
        assert.equal((await b.q('select * from public.faturas')).length, 0, 'Wilson não vê fatura da outra');
        assert.equal((await b.q('select * from public.chamados_suporte')).length, 0, 'nem chamado');
        await b.como('wilson', 'conferente');
        assert.equal((await b.q('select * from public.assinaturas')).length, 0, 'usuário comum não vê assinatura');
        assert.ok(await b.falha(`insert into public.assinaturas (tenant_id, plano_id) values ('${wilson}', 'essencial')`), 'navegador não grava assinatura');
        await b.como('wilson', 'dono');
        assert.equal((await b.q('select * from public.chamados_suporte')).length, 1, 'dono do SaaS vê todos os chamados');
    } finally { await b.fechar(); }
});

test('014: idempotente, versão, plano Corporativo e rollback sem tocar em app_data', { skip }, async () => {
    const b = await novoBanco({ ate: '008' });
    try {
        const antes = await b.one(`select md5(string_agg(tenant_id::text || key || value::text, '' order by tenant_id, key)) h from public.app_data`);
        assert.match(await b.falha('select public.aw_comercial_versao()'), /does not exist|não existe/);
        await b.executar(M014);
        await b.executar(M014);
        assert.equal((await b.one('select public.aw_comercial_versao() v')).v.versao, 14);
        assert.equal((await b.one(`select descricao from public.planos where id = 'corporativo'`)).descricao,
            'Para grandes operações: limites maiores, suporte 24x7 e gerente de conta.');
        const idOutra = await b.tenantId('outra');
        await b.como('x', null);
        assert.ok(await b.falha(`select * from public.comercial_processar_exclusoes()`), 'visitante não processa exclusões');
        await b.como('outra', 'admin2');
        assert.ok(await b.falha(`select * from public.comercial_processar_exclusoes()`), 'admin de empresa não processa exclusões');
        assert.ok(await b.falha(`select public._tenant_excluir('${idOutra}')`), 'função interna fechada');
        await b.desfazer('014');
        assert.match(await b.falha('select public.aw_comercial_versao()'), /does not exist|não existe/);
        const depois = await b.one(`select md5(string_agg(tenant_id::text || key || value::text, '' order by tenant_id, key)) h from public.app_data`);
        assert.equal(depois.h, antes.h, 'app_data intacta');
        await b.executar(M014);
        assert.equal((await b.one('select public.aw_comercial_versao() v')).v.versao, 14, 'reaplica depois do rollback');
    } finally { await b.fechar(); }
});

test('014: pedido de exclusão, exportação e exclusão pelo dono com confirmação', { skip }, async () => {
    const b = await novoBanco({ ate: '008' });
    try {
        await b.executar(M014);
        const outra = await b.tenantId('outra');
        const wilson = await b.tenantId('wilson');
        await b.q(`insert into public.app_data (tenant_id, key, value) values ($1, 'aw_teste', '[{"id":"1","senha":"x"}]')`, [outra]);
        await b.q(`insert into public.assinaturas (tenant_id, plano_id, status) values ($1, 'profissional', 'ativa') on conflict do nothing`, [outra]);
        await b.usuario('outra', 'conf2', { role: 'user' });
        await b.q(`insert into public.app_data (tenant_id, key, value) values ($1, 'aw_teste', '[]') on conflict do nothing`, [wilson]);

        await b.como('outra', 'conf2');
        assert.match(await b.falha(`select public.tenant_exclusao_pedir('x')`), /administrador/, 'só admin pede');
        assert.match(await b.falha(`select public.tenant_exportar_indice()`), /administrador/, 'só admin exporta');
        await b.como('wilson', 'admin');
        assert.match(await b.falha(`select public.tenant_exclusao_pedir('x')`), /principal/, 'Wilson nunca é excluída');
        assert.match(await b.falha(`select public.tenant_exportar_indice('${outra}')`), /administrador/, 'não exporta outra empresa');

        await b.como('outra', 'admin2');
        const ind = (await b.one('select public.tenant_exportar_indice() i')).i;
        assert.ok(ind.tabelas.some(t => t.tabela === 'app_data'));
        const pag = (await b.one(`select public.tenant_exportar_tabela('app_data', 1, 10) p`)).p;
        assert.equal(pag.linhas[0].key, 'aw_teste');
        assert.match(await b.falha(`select public.tenant_exportar_tabela('planos', 1, 10)`), /sem dados da empresa/, 'tabela sem tenant_id recusada');
        const ped = (await b.one(`select public.tenant_exclusao_pedir('encerramos') r`)).r;
        assert.ok(new Date(ped.exclusao_em) - Date.now() > 29 * 86400000, 'agendada para 30 dias');
        const ped2 = (await b.one(`select public.tenant_exclusao_pedir('de novo') r`)).r;
        assert.equal(ped2.exclusao_em, ped.exclusao_em, 'pedir de novo não adia');
        assert.equal((await b.one('select public.comercial_situacao() s')).s.exclusao_motivo, 'encerramos');
        assert.equal((await b.one('select public.tenant_exclusao_cancelar() r')).r.cancelado, true);
        assert.equal((await b.one('select public.comercial_situacao() s')).s.exclusao_em, null, 'desistiu');

        const dono = await b.usuario('wilson', 'dono', { role: 'admin' });
        await b.q('insert into public.platform_admins (user_id) values ($1) on conflict do nothing', [dono]);
        await b.como('wilson', 'dono');
        assert.match(await b.falha(`select public.platform_tenant_excluir_agora('${outra}', 'errado')`), /Confirmação incorreta/);
        assert.match(await b.falha(`select public.platform_tenant_excluir_agora('${wilson}', 'wilson')`), /principal/);
        const r = (await b.one(`select public.platform_tenant_excluir_agora('${outra}', 'OUTRA') r`)).r;
        assert.ok(r.tabelas.app_data >= 1, 'apagou as listas');
        await b.comoSuper();
        assert.equal((await b.one('select count(*)::int n from public.app_data where tenant_id = $1', [outra])).n, 0);
        assert.equal((await b.one('select count(*)::int n from public.profiles where tenant_id = $1', [outra])).n, 0);
        assert.equal((await b.one('select count(*)::int n from public.assinaturas where tenant_id = $1', [outra])).n, 1, 'assinatura guardada');
        assert.equal((await b.one(`select count(*)::int n from public.super_acoes where acao = 'excluir_empresa'`)).n, 1, 'registrado');
        assert.ok((await b.one('select count(*)::int n from public.app_data where tenant_id = $1', [wilson])).n > 0, 'Wilson intacta');
        const again = (await b.one(`select public._tenant_excluir('${outra}') r`)).r;
        assert.equal(again.ja_excluida, true, 'excluir de novo não faz nada');
    } finally { await b.fechar(); }
});
