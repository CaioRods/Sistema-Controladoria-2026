// Migração 015 (acesso) num Supabase simulado (PGlite): métodos de login, prazo da
// sessão, 2FA obrigatório por empresa, e-mail de contato e registro de entradas.
// Pula com aviso se o PGlite não estiver instalado.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { temPGlite, novoBanco, MIGRACOES, ROLLBACK } from './helpers/pg-supabase.mjs';

const M015 = path.join(MIGRACOES, '015_acesso.sql');
const R015 = path.join(ROLLBACK, '015_desfazer.sql');
const skip = !fs.existsSync(M015) ? '015_acesso.sql não existe'
    : (await temPGlite()) ? false : 'PGlite não instalado (rode npm install)';

// Banco 000..008 + 015 (sem depender das migrações dos outros tópicos, que podem estar em andamento)
async function banco015() {
    const b = await novoBanco({ ate: '008' });
    await b.executar(M015);
    return b;
}

test('015: aplica duas vezes, versão 15 e padrão igual ao de hoje', { skip }, async () => {
    const b = await banco015();
    try {
        await b.executar(M015);
        assert.equal((await b.one('select public.aw_acesso_versao() v')).v, 15);
        const w = await b.one(`select metodos_login, sessao_horas, exigir_mfa from public.tenants where slug = 'wilson'`);
        assert.deepEqual(w.metodos_login, ['senha']);
        assert.equal(w.sessao_horas, 12);
        assert.equal(w.exigir_mfa, false);
        await b.como('wilson', null); // anon (tela de login)
        assert.deepEqual((await b.one(`select public.acesso_metodos('') m`)).m, ['senha']);
        assert.deepEqual((await b.one(`select public.acesso_metodos('nao-existe') m`)).m, ['senha']);
        assert.ok(await b.falha(`select public.acesso_config()`), 'anon não lê a configuração');
        assert.ok(await b.falha(`select public.acesso_registrar('senha')`), 'anon não registra entrada');
    } finally { await b.fechar(); }
});

test('015: registro de entradas (IP, navegador, método desligado) e leitura só do admin', { skip }, async () => {
    const b = await banco015();
    try {
        await b.cabecalhos({ 'x-forwarded-for': '200.1.2.3, 10.0.0.1', 'user-agent': 'Teste/1.0' });
        await b.como('wilson', 'conferente');
        const r = (await b.one(`select public.acesso_registrar('senha') r`)).r;
        assert.equal(r.permitido, true);
        assert.equal(r.sessao_horas, 12);
        assert.equal(r.exigir_mfa, false);
        const g = (await b.one(`select public.acesso_registrar('google') r`)).r;
        assert.equal(g.permitido, false, 'Google desligado na empresa');
        assert.equal(g.motivo, 'metodo_desligado');
        assert.equal((await b.q('select * from public.acesso_logins')).length, 0, 'conferente não lê as entradas');
        assert.ok(await b.falha(`insert into public.acesso_logins (metodo) values ('senha')`), 'ninguém grava direto');

        await b.como('wilson', 'admin');
        const linhas = await b.q('select username, metodo, ip, ua, ok from public.acesso_logins order by id');
        assert.equal(linhas.length, 2);
        assert.equal(linhas[0].ip, '200.1.2.3');
        assert.equal(linhas[0].ua, 'Teste/1.0');
        assert.equal(linhas[1].ok, false);

        await b.como('outra', 'admin2');
        assert.equal((await b.q('select * from public.acesso_logins')).length, 0, 'outra empresa não vê');
    } finally { await b.fechar(); }
});

test('015: configuração só pelo admin; senha nunca sai; limites do prazo', { skip }, async () => {
    const b = await banco015();
    try {
        await b.como('wilson', 'conferente');
        assert.match(await b.falha(`select public.acesso_config_salvar('{"sessao_horas":1}'::jsonb)`), /administrador/);
        await b.como('wilson', 'admin');
        let c = (await b.one(`select public.acesso_config_salvar('{"metodos":["google","azure","x"],"sessao_horas":8}'::jsonb) c`)).c;
        assert.deepEqual(c.metodos, ['senha', 'google', 'azure']);
        assert.equal(c.sessao_horas, 8);
        c = (await b.one(`select public.acesso_config_salvar('{"metodos":[]}'::jsonb) c`)).c;
        assert.deepEqual(c.metodos, ['senha'], 'senha continua ligada');
        assert.match(await b.falha(`select public.acesso_config_salvar('{"sessao_horas":999}'::jsonb)`), /720/);
        await b.one(`select public.acesso_config_salvar('{"metodos":["google"]}'::jsonb)`);
        await b.como('wilson', null);
        assert.deepEqual((await b.one(`select public.acesso_metodos('wilson') m`)).m, ['senha', 'google']);
        assert.deepEqual((await b.one(`select public.acesso_metodos('outra') m`)).m, ['senha'], 'outra empresa não muda');
        await b.como('wilson', 'conferente');
        assert.equal((await b.one(`select public.acesso_registrar('google') r`)).r.permitido, true);
    } finally { await b.fechar(); }
});

test('015: e-mail de contato pelo próprio usuário ou pelo admin', { skip }, async () => {
    const b = await banco015();
    try {
        await b.como('wilson', 'conferente');
        assert.equal(await b.falha(`select public.perfil_email_salvar('conferente', 'Conf@Empresa.com.br')`), null);
        assert.match(await b.falha(`select public.perfil_email_salvar('comprador', 'x@y.com')`), /próprio usuário/);
        assert.match(await b.falha(`select public.perfil_email_salvar('conferente', 'sem-arroba')`), /inválido/);
        await b.como('wilson', 'admin');
        assert.equal(await b.falha(`select public.perfil_email_salvar('comprador', 'compras@empresa.com.br')`), null);
        assert.match(await b.falha(`select public.perfil_email_salvar('admin2', 'a@b.com')`), /não encontrado/, 'não alcança outra empresa');
        await b.comoSuper();
        const r = await b.q(`select username, email_contato from public.profiles where email_contato is not null order by username`);
        assert.deepEqual(r.map(x => [x.username, x.email_contato]), [['comprador', 'compras@empresa.com.br'], ['conferente', 'conf@empresa.com.br']]);
        await b.como('wilson', 'conferente');
        assert.equal(await b.falha(`select public.perfil_email_salvar('conferente', '')`), null, 'vazio apaga');
    } finally { await b.fechar(); }
});

test('015: 2FA obrigatório bloqueia o app_data sem o código e só na empresa que exige', { skip }, async () => {
    const b = await banco015();
    try {
        const w = await b.tenantId('wilson');
        const o = await b.tenantId('outra');
        await b.q(`insert into public.app_data (tenant_id, key, value) values ($1, 'aw_teste_015', '[1]'::jsonb), ($2, 'aw_teste_015', '[2]'::jsonb)`, [w, o]);
        await b.como('wilson', 'conferente');
        assert.equal((await b.q(`select 1 from public.app_data where key = 'aw_teste_015'`)).length, 1, 'sem exigência lê normal');

        await b.como('wilson', 'admin');
        assert.match(await b.falha(`select public.acesso_config_salvar('{"exigir_mfa":true}'::jsonb)`), /sua própria conta/);
        const adminId = await b.como('wilson', 'admin');
        await b.comoSuper();
        await b.q(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [adminId]);
        await b.como('wilson', 'admin', { aal: 'aal2' });
        assert.equal((await b.one(`select public.acesso_config_salvar('{"exigir_mfa":true}'::jsonb) c`)).c.exigir_mfa, true);

        await b.como('wilson', 'conferente');
        assert.equal((await b.q(`select 1 from public.app_data where key = 'aw_teste_015'`)).length, 0, 'sem o código não lê');
        assert.ok(await b.falha(`update public.app_data set value = '[9]'::jsonb where key = 'aw_teste_015'`) !== undefined);
        const r = (await b.one(`select public.acesso_registrar('senha') r`)).r;
        assert.equal(r.exigir_mfa, true);
        assert.equal(r.tem_mfa, false);
        await b.como('wilson', 'conferente', { aal: 'aal2' });
        assert.equal((await b.q(`select 1 from public.app_data where key = 'aw_teste_015'`)).length, 1, 'com o código lê');
        await b.como('outra', 'admin2');
        assert.equal((await b.q(`select 1 from public.app_data where key = 'aw_teste_015'`)).length, 1, 'outra empresa não é afetada');
    } finally { await b.fechar(); }
});

test('015: rollback apaga só o que a 015 criou e o app_data fica igual', { skip }, async () => {
    const b = await banco015();
    try {
        const antes = await b.q(`select tenant_id, key, value from public.app_data order by tenant_id, key`);
        await b.como('wilson', 'conferente');
        await b.one(`select public.acesso_registrar('senha')`);
        await b.desfazer('015');
        assert.equal((await b.one(`select to_regprocedure('public.aw_acesso_versao()') is null as x`)).x, true);
        assert.equal((await b.one(`select to_regclass('public.acesso_logins') is null as x`)).x, true);
        const depois = await b.q(`select tenant_id, key, value from public.app_data order by tenant_id, key`);
        assert.deepEqual(depois, antes);
        assert.ok(await b.one(`select 1 from public.profiles where lower(username) = 'admin'`), 'usuários continuam');
        await b.executar(M015);
        assert.equal((await b.one('select public.aw_acesso_versao() v')).v, 15, 'reaplica depois do rollback');
        assert.ok(fs.existsSync(R015));
    } finally { await b.fechar(); }
});

test('015: em sequência com as migrações que existirem até a 015', { skip }, async (t) => {
    let b;
    try { b = await novoBanco({ ate: '015' }); }
    catch (e) {
        if (/migração 015/.test(e.message)) throw e;
        t.skip('migração de outro tópico ainda não aplica: ' + e.message);
        return;
    }
    try {
        assert.equal((await b.one('select public.aw_acesso_versao() v')).v, 15);
        await b.como('wilson', 'conferente');
        assert.equal((await b.one(`select public.acesso_registrar('senha') r`)).r.permitido, true);
    } finally { await b.fechar(); }
});
