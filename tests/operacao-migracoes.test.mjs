// Todas as migrações em sequência, num Supabase simulado (PGlite):
//   000..última (duas vezes as 009+), depois os rollbacks da última até a 009,
//   conferindo que o app_data ficou igual ao de antes, e a ida de novo.
// Migração que ainda não existe no disco é pulada (com aviso no diagnóstico).
// Dados 100% fictícios (nunca backup/).
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { temPGlite, novoBanco, listarMigracoes, MIGRACOES } from './helpers/pg-supabase.mjs';

const skip = (await temPGlite()) ? false : 'PGlite não instalado (rode npm install)';

const agora = '2026-12-20T10:00:00.000Z';
const APP_DATA = {
    aw_caminhoes_v2: [
        { id: 'TR1', placa: 'TST1A23', status: 'patio', doca: '1', motorista: 'Motorista Teste', fornecedor: 'Fornecedor Teste Ltda', entrada: agora },
        { id: 'TR2', placa: 'TST2B34', status: 'liberado', doca: '2', motorista: 'Outro Motorista', fornecedor: 'Fornecedor Dois', entrada: agora, saida: agora }
    ],
    mapas_cegos_v3: [
        { id: 'MC1', numero: 1, status: 'lancado', fornecedor: 'Fornecedor Teste Ltda', nf: '123',
          rows: [{ id: 'r1', desc: 'PRODUTO TESTE 1', qty: '10', qty_nf: '10', unit: 'CX' }] }
    ],
    aw_suppliers: [{ id: 'S1', nome: 'Fornecedor Teste Ltda', cnpj: '00000000000191' }],
    aw_carriers: [{ id: 'T1', nome: 'Transportadora Teste' }],
    aw_drivers: [{ id: 'D1', nome: 'Motorista Teste' }],
    aw_plates: [{ id: 'P1', placa: 'TST1A23' }],
    aw_products: [{ id: 'PR1', codigo: '1001', nome: 'PRODUTO TESTE 1', ncm: '19059090', unidade: 'CX' }],
    aw_requisicoes: [{ id: 'RQ1', numero: 1, status: 'aberta', itens: [{ produtoId: 'PR1', quantidade: 2 }] }],
    aw_compras: [{ id: 'CP1', numero: 1, status: 'aguardando', valorTotal: 150.5 }],
    aw_chamados: [{ id: 'CH1', numero: 1, status: 'aberto', prioridade: 'media', abertoEm: agora }],
    aw_custom_easter_eggs: []
};

const n = (f) => Number(String(f).slice(0, 3));

test('migrações: 000..última, 009+ duas vezes, rollbacks até a 009 e ida de novo', { skip }, async (t) => {
    const todas = listarMigracoes();
    const novas = todas.filter((f) => n(f) >= 9);
    const esperadas = ['009', '010', '011', '012', '013', '014', '015', '016'];
    const faltando = esperadas.filter((x) => !novas.some((f) => f.startsWith(x)));
    if (faltando.length) t.diagnostic('ainda não existem no disco (puladas): ' + faltando.join(', '));

    const b = await novoBanco({ ate: '008', appData: APP_DATA });
    try {
        const foto = async () => (await b.q(`select tenant_id::text || '/' || key as k, md5(value::text) h from public.app_data order by 1`))
            .map((r) => r.k + '=' + r.h).join('\n');
        const antes = await foto();
        assert.ok(antes.includes('aw_caminhoes_v2='), 'app_data de exemplo carregado');

        // ida
        for (const f of novas) {
            try { await b.migrar(f.slice(0, 3)); } catch (e) { assert.fail(`primeira aplicação: ${e.message}`); }
        }
        assert.deepEqual(b.migracoes.filter((f) => n(f) >= 9), novas);
        // de novo (idempotência)
        for (const f of novas) {
            try { await b.executar(path.join(MIGRACOES, f)); } catch (e) { assert.fail(`${f} rodada pela segunda vez: ${e.message.split('\n')[0]}`); }
        }
        assert.equal(await foto(), antes, 'aplicar as migrações não mexeu no app_data');

        // uma gravação comum continua funcionando com tudo aplicado
        await b.como('wilson', 'admin');
        const lista = APP_DATA.aw_caminhoes_v2.concat([{ id: 'TR3', placa: 'TST3C45', status: 'patio' }]);
        const erroGravar = await b.falha(`select public.app_data_save('aw_caminhoes_v2', $1::jsonb, null)`, [JSON.stringify(lista)]);
        assert.equal(erroGravar, null, 'app_data_save com todas as migrações aplicadas');
        await b.comoSuper();
        const depoisGravar = await foto();

        // volta, da última para a 009
        for (const f of novas.slice().reverse()) {
            try { await b.desfazer(f.slice(0, 3)); } catch (e) { assert.fail(e.message); }
        }
        assert.equal(await foto(), depoisGravar, 'rollbacks não mexeram no app_data');
        const sobra = await b.one(`select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                                    where s.nspname = 'public' and p.proname ~ '^aw_(dados|documentos|regras|fiscal|integracoes|comercial|acesso|avisos)_versao$'`);
        assert.equal(sobra.n, 0, 'nenhuma função de versão 009+ ficou depois dos rollbacks');

        // o sistema de antes continua funcionando
        await b.como('wilson', 'admin');
        assert.equal(await b.falha(`select public.app_data_save('aw_caminhoes_v2', $1::jsonb, null)`, [JSON.stringify(APP_DATA.aw_caminhoes_v2)]), null,
            'gravação de sempre funciona depois de desfazer');
        await b.comoSuper();

        // ida de novo
        b.migracoes = b.migracoes.filter((f) => n(f) < 9);
        for (const f of novas) {
            try { await b.migrar(f.slice(0, 3)); } catch (e) { assert.fail(`reaplicar depois do rollback: ${e.message}`); }
        }
    } finally {
        await b.fechar();
    }
});
