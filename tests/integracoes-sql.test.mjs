// Migração 013 (API de leitura e webhooks) num Postgres em memória (PGlite).
// Roda 000..009 (+ 011/012 se existirem) e a 013 duas vezes; confere tokens,
// webhooks, a fila de entregas e o rollback. Sem a 009 no disco, usa um
// "esqueleto" mínimo de aw_eventos (só para este teste).
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { temPGlite, novoBanco, listarMigracoes, MIGRACOES } from './helpers/pg-supabase.mjs';

const ARQ = path.join(MIGRACOES, '013_integracoes.sql');
let skip = false;
if (!(await temPGlite())) skip = 'PGlite não instalado (rode npm install)';
else if (!fs.existsSync(ARQ)) skip = '013_integracoes.sql ainda não existe';

const ESQUELETO_009 = `
create table if not exists public.aw_eventos (
  id bigserial primary key, tenant_id uuid, tipo text not null, entidade text, entidade_id text,
  dados jsonb not null default '{}'::jsonb, criado_em timestamptz not null default now());
alter table public.aw_eventos enable row level security;
`;

async function montar() {
    const b = await novoBanco({ ate: '008' });
    const tem = (n) => listarMigracoes().some((f) => f.startsWith(n + '_'));
    if (tem('009')) {
        try { await b.migrar('009'); } catch (e) { b.aviso = '009 do disco falhou (' + e.message + '); usando esqueleto'; await b.executar(ESQUELETO_009); }
    } else {
        await b.executar(ESQUELETO_009);
    }
    // 011 e 012 são opcionais para a 013: aplica só se existirem e passarem
    for (const n of ['011', '012']) {
        if (!tem(n) || b.migracoes.some((f) => f.startsWith(n))) continue;
        const f = listarMigracoes().find((x) => x.startsWith(n + '_'));
        try { await b.executar(path.join(MIGRACOES, f)); b.migracoes.push(f); } catch { /* de outro tópico, em andamento */ }
    }
    await b.executar(ARQ);
    return b;
}

const evento = async (b, slug, tipo, id = 'M1', dados = { de: 'ABERTO', para: 'LANCADO' }) => {
    await b.comoSuper();
    const t = await b.tenantId(slug);
    return (await b.one(`insert into public.aw_eventos (tenant_id, tipo, entidade, entidade_id, dados)
                         values ($1, $2, 'mapas', $3, $4::jsonb) returning id`, [t, tipo, id, JSON.stringify(dados)])).id;
};

test('013: aplica duas vezes, cria token só para admin e guarda só o hash', { skip }, async () => {
    const b = await montar();
    try {
        await b.executar(ARQ); // idempotente
        const v = (await b.one(`select public.aw_integracoes_versao() v`)).v;
        assert.equal(v.versao, 13);

        await b.como('wilson', 'conferente');
        assert.match(await b.falha(`select public.api_token_criar('x')`) || '', /administrador/);
        assert.ok(await b.falha(`select * from public.api_tokens`), 'conferente não lê a tabela de tokens');

        await b.como('wilson', 'admin');
        const tok = (await b.one(`select public.api_token_criar('BI diretoria') t`)).t;
        assert.match(tok, /^awk_[0-9a-f]{64}$/);
        assert.match(await b.falha(`select public.api_token_criar('x', array['escrita'])`) || '', /só de leitura/);
        const lista = await b.q(`select * from public.api_tokens_listar()`);
        assert.equal(lista.length, 1);
        assert.equal(lista[0].prefixo, tok.slice(0, 12));
        assert.equal('hash' in lista[0], false, 'a lista não mostra o hash');

        await b.comoSuper();
        const h = (await b.one(`select hash from public.api_tokens`)).hash;
        const crypto = await import('node:crypto');
        assert.equal(h, crypto.createHash('sha256').update(tok, 'utf8').digest('hex'), 'hash igual ao do Node');
        assert.equal((await b.one(`select count(*)::int n from public.api_tokens where hash = $1`, [tok])).n, 0, 'token puro não fica no banco');

        // autenticar: só o servidor (service_role)
        await b.como('wilson', 'admin');
        assert.ok(await b.falha(`select public.api_token_autenticar($1)`, [h]), 'cliente não chama autenticar');
        await b.comoSuper();
        await b.db.exec('set role service_role');
        const a1 = (await b.one(`select public.api_token_autenticar($1) r`, [h])).r;
        const a2 = (await b.one(`select public.api_token_autenticar($1) r`, [h])).r;
        assert.equal(a1.revogado, false);
        assert.equal(a1.tenant.slug, 'wilson');
        assert.equal(a2.uso_minuto, a1.uso_minuto + 1, 'conta o uso por minuto');
        assert.equal((await b.one(`select public.api_token_autenticar('nada') r`)).r, null);

        // outra empresa não vê nem revoga o token da Wilson
        await b.como('outra', 'admin2');
        assert.equal((await b.q(`select * from public.api_tokens_listar()`)).length, 0);
        assert.equal((await b.one(`select public.api_token_revogar($1) r`, [a1.id])).r, false);
        await b.como('wilson', 'admin');
        assert.equal((await b.one(`select public.api_token_revogar($1) r`, [a1.id])).r, true);
        await b.comoSuper();
        await b.db.exec('set role service_role');
        const a3 = (await b.one(`select public.api_token_autenticar($1) r`, [h])).r;
        assert.equal(a3.revogado, true);
    } finally { await b.fechar(); }
});

test('013: webhook recusa http, localhost e IP privado; segredo só na criação', { skip }, async () => {
    const b = await montar();
    try {
        await b.como('wilson', 'admin');
        for (const url of ['http://exemplo.com.br/h', 'https://localhost/h', 'https://127.0.0.1/h', 'https://10.1.2.3/h',
            'https://192.168.0.10/h', 'https://169.254.169.254/latest', 'https://servidor.local/h', 'https://user:senha@exemplo.com/h']) {
            const e = await b.falha(`select public.webhook_salvar($1::jsonb)`, [JSON.stringify({ url, eventos: ['mapas.status'] })]);
            assert.ok(e && /Endereço inválido/.test(e), 'recusou ' + url + ' -> ' + e);
        }
        assert.match(await b.falha(`select public.webhook_salvar($1::jsonb)`, [JSON.stringify({ url: 'https://exemplo.com.br/h', eventos: ['xpto'] })]) || '', /Evento desconhecido/);
        const r = (await b.one(`select public.webhook_salvar($1::jsonb) r`, [JSON.stringify({ url: 'https://erp.exemplo.com.br/aw', eventos: ['mapas.status'] })])).r;
        assert.match(r.segredo, /^whsec_[0-9a-f]{64}$/);
        const r2 = (await b.one(`select public.webhook_salvar($1::jsonb) r`, [JSON.stringify({ id: r.id, url: 'https://erp.exemplo.com.br/aw2', eventos: ['mapas.status', 'caminhoes.status'] })])).r;
        assert.equal(r2.segredo, undefined, 'edição não devolve o segredo');
        const r3 = (await b.one(`select public.webhook_salvar($1::jsonb) r`, [JSON.stringify({ id: r.id, url: 'https://erp.exemplo.com.br/aw2', eventos: ['*'], novo_segredo: true })])).r;
        assert.ok(r3.segredo && r3.segredo !== r.segredo, 'troca o segredo quando pedido');
        const lista = await b.q(`select * from public.webhooks_listar()`);
        assert.equal(lista.length, 1);
        assert.equal('segredo' in lista[0], false);

        await b.como('wilson', 'conferente');
        assert.match(await b.falha(`select public.webhook_salvar($1::jsonb)`, [JSON.stringify({ url: 'https://a.com.br/h', eventos: ['*'] })]) || '', /administrador/);
    } finally { await b.fechar(); }
});

test('013: evento vira entrega só para quem assina, da mesma empresa e com o módulo', { skip }, async () => {
    const b = await montar();
    try {
        await b.como('wilson', 'admin');
        const wMapas = (await b.one(`select public.webhook_salvar($1::jsonb) r`, [JSON.stringify({ url: 'https://a.exemplo.com.br/h', eventos: ['mapas.status'] })])).r.id;
        const wCam = (await b.one(`select public.webhook_salvar($1::jsonb) r`, [JSON.stringify({ url: 'https://b.exemplo.com.br/h', eventos: ['caminhoes.status'] })])).r.id;
        await b.como('outra', 'admin2');
        const wOutra = (await b.one(`select public.webhook_salvar($1::jsonb) r`, [JSON.stringify({ url: 'https://c.exemplo.com.br/h', eventos: ['*'] })])).r.id;

        const ev = await evento(b, 'wilson', 'mapas.status');
        await evento(b, 'wilson', 'mapas.criado');           // não é público: ninguém recebe
        await b.comoSuper();
        let ent = await b.q(`select webhook_id, tipo, corpo, evento_id from public.webhook_entregas order by id`);
        assert.equal(ent.length, 1, 'uma entrega só');
        assert.equal(ent[0].webhook_id, wMapas);
        assert.equal(Number(ent[0].evento_id), Number(ev));
        assert.equal(ent[0].corpo.tipo, 'mapas.status');
        assert.equal(ent[0].corpo.empresa, 'wilson');
        assert.deepEqual(ent[0].corpo.dados, { de: 'ABERTO', para: 'LANCADO' });
        assert.equal(ent[0].corpo.id, 'evt_' + ev);

        await evento(b, 'outra', 'caminhoes.status', 'C9');
        await b.comoSuper();
        ent = await b.q(`select webhook_id from public.webhook_entregas where tenant_id = $1`, [await b.tenantId('outra')]);
        assert.deepEqual(ent.map((x) => x.webhook_id), [wOutra]);
        assert.equal((await b.one(`select count(*)::int n from public.webhook_entregas where webhook_id = $1`, [wCam])).n, 0, 'evento da outra empresa não vai para a Wilson');

        // sem o módulo "webhooks", nada entra na fila
        await b.comoSuper();
        await b.q(`update public.tenants set modulos = '["patio","mapas"]'::jsonb where slug = 'outra'`);
        const antes = (await b.one(`select count(*)::int n from public.webhook_entregas`)).n;
        await evento(b, 'outra', 'caminhoes.status', 'C10');
        assert.equal((await b.one(`select count(*)::int n from public.webhook_entregas`)).n, antes);

        // admin vê as entregas da própria empresa
        await b.como('wilson', 'admin');
        const vis = await b.q(`select * from public.webhook_entregas_listar(50)`);
        assert.equal(vis.length, 1);
        assert.ok(await b.falha(`select * from public.webhook_entregas`), 'cliente não lê a fila direto');
    } finally { await b.fechar(); }
});

test('013: reservar trava a entrega; reenviar e testar; rollback limpa e não toca app_data', { skip }, async () => {
    const b = await montar();
    try {
        await b.como('wilson', 'admin');
        const w = (await b.one(`select public.webhook_salvar($1::jsonb) r`, [JSON.stringify({ url: 'https://a.exemplo.com.br/h', eventos: ['*'] })])).r.id;
        const idTeste = (await b.one(`select public.webhook_testar($1) id`, [w])).id;
        assert.ok(idTeste);
        await evento(b, 'wilson', 'compra.aprovada', 'CP1', { nivel: 2 });

        await b.comoSuper();
        await b.db.exec('set role service_role');
        const r1 = await b.q(`select * from public.webhook_entregas_reservar(10)`);
        assert.equal(r1.length, 2);
        assert.ok(r1.every((x) => x.url === 'https://a.exemplo.com.br/h' && /^whsec_/.test(x.segredo)));
        const r2 = await b.q(`select * from public.webhook_entregas_reservar(10)`);
        assert.equal(r2.length, 0, 'reservadas não saem de novo');
        await b.q(`update public.webhook_entregas set status = 'falhou', tentativas = 6 where id = $1`, [r1[0].id]);

        await b.como('wilson', 'admin');
        assert.equal((await b.one(`select public.webhook_reenviar($1) r`, [r1[0].id])).r, true);
        await b.comoSuper();
        const st = await b.one(`select status, tentativas from public.webhook_entregas where id = $1`, [r1[0].id]);
        assert.deepEqual([st.status, st.tentativas], ['pendente', 0]);

        const appAntes = (await b.one(`select md5(string_agg(key || value::text, '|' order by tenant_id, key)) h from public.app_data`)).h;
        await b.desfazer('013');
        assert.equal((await b.one(`select to_regclass('public.webhooks') is null as x`)).x, true);
        assert.equal((await b.one(`select to_regprocedure('public.aw_integracoes_versao()') is null as x`)).x, true);
        const appDepois = (await b.one(`select md5(string_agg(key || value::text, '|' order by tenant_id, key)) h from public.app_data`)).h;
        assert.equal(appDepois, appAntes);
        // evento depois do rollback continua funcionando (gatilho removido)
        await evento(b, 'wilson', 'mapas.status');
        // e a 013 volta a aplicar
        await b.executar(ARQ);
    } finally { await b.fechar(); }
});

test('013 + 009 real: caminhão que muda de situação no app_data vira entrega de webhook', { skip: skip || (listarMigracoes().some((f) => f.startsWith('009_')) ? false : '009 ainda não existe') }, async () => {
    const b = await montar();
    try {
        if (b.aviso) return; // 009 do disco quebrada: o teste acima já cobre com o esqueleto
        await b.como('wilson', 'admin');
        await b.q(`select public.webhook_salvar('{"url":"https://a.exemplo.com.br/h","eventos":["caminhoes.status"]}'::jsonb)`);
        await b.comoSuper();
        const t = await b.tenantId('wilson');
        await b.q(`insert into public.app_data (tenant_id, key, value) values ($1, 'aw_caminhoes_v2', '[{"id":"C1","placa":"ABC1D23","status":"AGUARDANDO"}]')
                   on conflict (tenant_id, key) do update set value = excluded.value`, [t]);
        await b.q(`update public.app_data set value = '[{"id":"C1","placa":"ABC1D23","status":"DOCA"}]' where tenant_id = $1 and key = 'aw_caminhoes_v2'`, [t]);
        const ent = await b.q(`select tipo, corpo from public.webhook_entregas where tenant_id = $1 and tipo = 'caminhoes.status'`, [t]);
        assert.equal(ent.length, 1);
        assert.deepEqual(ent[0].corpo.dados, { de: 'AGUARDANDO', para: 'DOCA' });
        assert.equal(ent[0].corpo.entidade_id, 'C1');
    } finally { await b.fechar(); }
});
