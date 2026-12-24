// Migração 010 (pasta privada "documentos" por empresa) num Supabase simulado (PGlite).
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { temPGlite, novoBanco, MIGRACOES, ROLLBACK } from './helpers/pg-supabase.mjs';

const skip = (await temPGlite()) ? false : 'PGlite não instalado (rode npm install)';
const M010 = path.join(MIGRACOES, '010_documentos_privados.sql');
const R010 = path.join(ROLLBACK, '010_desfazer.sql');

test('010: pasta privada, uma pasta por empresa, idempotente e reversível', { skip }, async () => {
    const b = await novoBanco({ ate: '008' });
    try {
        await b.executar(M010);
        await b.executar(M010); // duas vezes
        const bucket = await b.one(`select public, file_size_limit from storage.buckets where id = 'documentos'`);
        assert.equal(bucket.public, false);
        assert.equal((await b.one(`select public.aw_documentos_versao() v`)).v, 10);

        const wilson = await b.tenantId('wilson');
        const outra = await b.tenantId('outra');

        await b.como('wilson', 'conferente');
        assert.equal(await b.falha(`insert into storage.objects (bucket_id, name) values ('documentos', $1)`, [`${wilson}/nfe/1.xml`]), null,
            'usuário ativo envia na pasta da própria empresa');
        assert.ok(await b.falha(`insert into storage.objects (bucket_id, name) values ('documentos', $1)`, [`${outra}/nfe/2.xml`]),
            'não envia na pasta de outra empresa');
        assert.ok(await b.falha(`insert into storage.objects (bucket_id, name) values ('documentos', 'nfe/3.xml')`),
            'não envia fora da pasta da empresa');
        assert.ok(await b.falha(`insert into storage.objects (bucket_id, name) values ('documentos', $1)`, [`${wilson}/solto.xml`]),
            'exige subpasta (documentos/<empresa>/<pasta>/<arquivo>)');

        await b.como('outra', 'admin2');
        assert.equal(await b.falha(`insert into storage.objects (bucket_id, name) values ('documentos', $1)`, [`${outra}/nfe/9.xml`]), null);
        assert.equal((await b.one(`select count(*)::int n from storage.objects where bucket_id = 'documentos'`)).n, 1,
            'outra empresa vê só o dela');
        assert.equal((await b.q(`delete from storage.objects where name = $1 returning id`, [`${wilson}/nfe/1.xml`])).length, 0,
            'não apaga arquivo de outra empresa');

        await b.como('wilson', 'admin');
        assert.equal((await b.one(`select count(*)::int n from storage.objects where bucket_id = 'documentos'`)).n, 1);

        // somente leitura: lê, não envia
        await b.comoSuper();
        await b.q(`update public.tenants set status = 'somente_leitura' where slug = 'wilson'`);
        await b.como('wilson', 'conferente');
        assert.equal((await b.one(`select count(*)::int n from storage.objects where bucket_id = 'documentos'`)).n, 1, 'somente leitura ainda lê');
        assert.ok(await b.falha(`insert into storage.objects (bucket_id, name) values ('documentos', $1)`, [`${wilson}/nfe/4.xml`]),
            'somente leitura não envia');
        await b.comoSuper();
        await b.q(`update public.tenants set status = 'ativo' where slug = 'wilson'`);

        // apagar: quem enviou ou admin
        await b.como('wilson', 'comprador');
        assert.equal((await b.q(`delete from storage.objects where name = $1 returning id`, [`${wilson}/nfe/1.xml`])).length, 0,
            'outro funcionário não apaga');
        await b.como('wilson', 'admin');
        assert.equal((await b.q(`delete from storage.objects where name = $1 returning id`, [`${wilson}/nfe/1.xml`])).length, 1,
            'admin da empresa apaga');

        // visitante
        await b.como(null, null);
        const eVisitante = await b.falha(`select * from storage.objects where bucket_id = 'documentos'`);
        if (!eVisitante) {
            assert.equal((await b.q(`select id from storage.objects where bucket_id = 'documentos'`)).length, 0, 'visitante não vê nada');
        }

        // rollback: com arquivo da outra empresa, a pasta fica, as regras saem
        await b.executar(R010);
        await b.executar(R010);
        await b.comoSuper();
        assert.equal((await b.one(`select count(*)::int n from pg_policies where policyname like 'documentos:%'`)).n, 0);
        assert.equal((await b.one(`select to_regprocedure('public.aw_documentos_versao()') is null as x`)).x, true);
        assert.equal((await b.one(`select count(*)::int n from storage.buckets where id = 'documentos'`)).n, 1, 'pasta com arquivo fica');
        await b.q(`delete from storage.objects where bucket_id = 'documentos'`);
        await b.executar(R010);
        assert.equal((await b.one(`select count(*)::int n from storage.buckets where id = 'documentos'`)).n, 0, 'pasta vazia sai');
        // e volta
        await b.executar(M010);
        assert.equal((await b.one(`select public.aw_documentos_versao() v`)).v, 10);
    } finally {
        await b.fechar();
    }
});

test('010: recusa rodar sem a 007', { skip }, async () => {
    const b = await novoBanco({ ate: '006' });
    try {
        await assert.rejects(() => b.executar(M010), /Rode 004 a 008/);
    } finally {
        await b.fechar();
    }
});
