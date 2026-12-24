// Migração 016 (avisos) num Postgres em memória (PGlite): 000..008 (+009 se
// existir) e 016; eventos geram avisos para as pessoas certas, outra empresa
// não vê, preferências, varredura de prazos, e-mail pendente e rollback.
// Sem PGlite o teste é pulado com aviso.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import { abrirBanco, temBanco, arquivoMigracao, arquivoRollback } from './helpers/avisos-banco.mjs';

const disponivel = await temBanco();
if (!disponivel) console.warn('[avisos-sql] PGlite não encontrado: teste pulado (instale @electric-sql/pglite ou defina AW_PGLITE_DIR).');

// Horários no relógio de Brasília com "Z" (como o getBrazilTime do site)
const brt = (d) => new Date(d.getTime() - 3 * 3600e3).toISOString();

test('016 avisos: eventos, permissões, prazos, e-mail e rollback', { skip: !disponivel }, async (t) => {
    const b = await abrirBanco();
    assert.ok(b, 'banco aberto');
    t.after(async () => { try { await b.fechar(); } catch (e) { /* já fechado */ } });
    if (!b.tem009) t.diagnostic('009 indisponível (' + (b.erro009 || 'arquivo ausente') + '): usando aw_eventos simples do contrato');

    const W = (await b.one(`select id from public.tenants where slug = 'wilson'`)).id;
    const O = (await b.one(`select id from public.tenants where slug = 'outra'`)).id;
    const id = async (slug, u) => (await b.one(`select p.id from public.profiles p join public.tenants t on t.id = p.tenant_id where t.slug = $1 and lower(p.username) = lower($2)`, [slug, u])).id;
    const avisosDe = async (slug, u, tipo) => { await b.comoSuper(); return b.q(`select * from public.avisos where usuario_id = $1 and ($2::text is null or tipo = $2) order by id`, [await id(slug, u), tipo || null]); };
    const gravar = async (tenant, key, value) => {
        await b.comoSuper();
        await b.db.query(`insert into public.app_data (tenant_id, key, value) values ($1, $2, $3::jsonb)
                          on conflict (tenant_id, key) do update set value = excluded.value`, [tenant, key, JSON.stringify(value)]);
    };
    const evento = async (tenant, tipo, entidade, entidadeId, dados) => {
        await b.comoSuper();
        await b.db.query(`insert into public.aw_eventos (tenant_id, tipo, entidade, entidade_id, dados) values ($1, $2, $3, $4, $5::jsonb)`,
            [tenant, tipo, entidade, entidadeId, JSON.stringify(dados || {})]);
    };

    // md5 do app_data antes da 016 (o rollback não pode mexer nele)
    await gravar(W, 'aw_teste_avisos', [{ id: 'x1', v: 1 }]);
    const md5Antes = (await b.one(`select md5(string_agg(tenant_id::text || key || value::text, '|' order by tenant_id, key)) m from public.app_data`)).m;

    // ---- 016 duas vezes ----
    const f016 = arquivoMigracao('016');
    await b.rodar(f016);
    await b.rodar(f016);
    assert.equal((await b.one(`select public.aw_avisos_versao() v`)).v, 16, 'versão 16');
    assert.ok(await b.one(`select 1 x from pg_trigger where tgname = 'aw_eventos_avisos'`), 'gatilho ligado em aw_eventos');

    // ---- compra criada avisa quem compra (nível 1 sem lista de aprovadores) ----
    const compra = { id: 'CP1', numero: 7, status: 'AGUARDANDO', setor: 'MANUTENÇÃO', solicitante: 'conferente', total: 1234.5, data: brt(new Date()), niveis: [{ nivel: 1, nome: 'Compras' }], fornecedorSugerido: 'FORNECEDOR TESTE' };
    await gravar(W, 'aw_compras', [compra]);
    await evento(W, 'compras.criado', 'compras', 'CP1', {});
    await evento(W, 'compras.criado', 'compras', 'CP1', {});   // repetido: não duplica
    const avComprador = await avisosDe('wilson', 'comprador', 'compra.aprovar');
    assert.equal(avComprador.length, 1, 'comprador recebe 1 aviso (sem repetir)');
    assert.match(avComprador[0].titulo, /Compra nº 7 aguardando/);
    assert.match(avComprador[0].texto, /R\$ 1\.234,50/);
    assert.equal(avComprador[0].link, 'requisicoes');
    assert.equal((await avisosDe('wilson', 'conferente', 'compra.aprovar')).length, 0, 'quem pediu não recebe');
    assert.equal((await avisosDe('wilson', 'recebedor', 'compra.aprovar')).length, 0, 'recebimento não aprova compra');
    assert.equal((await avisosDe('outra', 'comprador2')).length, 0, 'comprador de outra empresa não recebe');

    // ---- alçada com lista de aprovadores: só eles ----
    await gravar(W, 'aw_setores_cfg', [{ id: 'cfg', alcadas: [{ nivel: 1, nome: 'Compras', ate: 5000, aprovadores: ['MANUT'] }] }]);
    await gravar(W, 'aw_compras', [compra, Object.assign({}, compra, { id: 'CP2', numero: 8 })]);
    await evento(W, 'compras.criado', 'compras', 'CP2', {});
    assert.equal((await avisosDe('wilson', 'manut', 'compra.aprovar')).filter((a) => a.entidade_id === 'CP2').length, 1, 'aprovador da lista recebe');
    assert.equal((await avisosDe('wilson', 'comprador', 'compra.aprovar')).filter((a) => a.entidade_id === 'CP2').length, 0, 'quem não está na lista não recebe');

    // ---- decisão avisa quem pediu ----
    await gravar(W, 'aw_compras', [Object.assign({}, compra, { status: 'APROVADA' })]);
    await evento(W, 'compras.status', 'compras', 'CP1', { de: 'AGUARDANDO', para: 'APROVADA' });
    await evento(W, 'compra.aprovada', 'compras', 'CP1', {});
    const dec = await avisosDe('wilson', 'conferente', 'compra.decisao');
    assert.equal(dec.length, 1, 'solicitante avisado uma vez (status + evento da RPC)');
    assert.match(dec[0].titulo, /aprovada/);

    // ---- nota divergente avisa o recebimento ----
    await evento(W, 'nota.divergente', 'nfe', 'NF1', { numero: '555', alertas: [{ regra: 'ipi' }, { regra: 'st' }] });
    const nf = await avisosDe('wilson', 'recebedor', 'nota.divergente');
    assert.equal(nf.length, 1, 'recebimento avisado');
    assert.match(nf[0].titulo, /NF 555/);
    assert.match(nf[0].texto, /2 alerta/);
    assert.equal((await avisosDe('wilson', 'conferente', 'nota.divergente')).length, 0, 'conferente não recebe nota divergente');

    // ---- mapa com divergência avisa o encarregado ----
    const hoje = brt(new Date()).slice(0, 10);
    await gravar(W, 'mapas_cegos_v3', [{ id: 'M1', date: hoje, placa: 'ABC1D23', setor: 'EMBALAGEM', rows: [], divergence: { status: 'PENDENTE', reason: 'Item A: NF(10) vs Real(8)', date: brt(new Date()) } }]);
    await evento(W, 'mapas.status', 'mapas', 'M1', { de: 'ABERTO', para: 'CONFERIDO' });
    assert.equal((await avisosDe('wilson', 'encarregado', 'mapa.divergente')).length, 1, 'encarregado avisado');
    assert.equal((await avisosDe('wilson', 'conferente', 'mapa.divergente')).length, 0, 'conferente não');

    // ---- evento com erro não quebra a gravação do evento ----
    await evento(W, 'compras.criado', 'compras', 'NAO_EXISTE', { qualquer: 1 });
    await evento(W, 'tipo.qualquer', null, null, {});

    // ---- avisos_meus / RLS / outra empresa ----
    await b.como('wilson', 'comprador');
    let meus = (await b.one(`select public.avisos_meus(20) r`)).r;
    assert.equal(meus.avisos.length, 1, 'comprador vê o próprio aviso');
    assert.equal(meus.nao_lidos, 1);
    assert.equal((await b.q(`select id from public.avisos`)).length, 1, 'RLS: select direto só os meus');
    assert.ok(await b.falha(`insert into public.avisos (tenant_id, usuario_id, tipo, titulo) values ($1, auth.uid(), 'x', 'y')`, [W]), 'insert direto negado');
    assert.ok(await b.falha(`update public.avisos set lido_em = now()`) || (await b.one(`select count(*)::int n from public.avisos where lido_em is not null`)).n === 0, 'update direto não marca');
    assert.ok(await b.falha(`select public.avisos_varrer()`), 'usuário comum não chama a varredura');
    assert.ok(await b.falha(`select * from public.avisos_email_pendentes()`), 'usuário comum não lê e-mails pendentes');
    await b.como('outra', 'admin2');
    meus = (await b.one(`select public.avisos_meus(20) r`)).r;
    assert.equal(meus.avisos.length, 0, 'outra empresa não vê os avisos da wilson');
    assert.equal((await b.q(`select id from public.avisos`)).length, 0, 'RLS: outra empresa não lê a tabela');
    await b.como('outra', null);
    assert.ok(await b.falha(`select public.avisos_meus()`), 'anônimo não chama avisos_meus');

    // ---- marcar como lido ----
    await b.como('wilson', 'comprador');
    assert.equal((await b.one(`select public.avisos_marcar_lidos(null) n`)).n, 1);
    assert.equal((await b.one(`select public.avisos_meus() r`)).r.nao_lidos, 0, 'nada não lido');

    // ---- preferências ----
    let pref = (await b.one(`select public.avisos_preferencias_minhas() r`)).r;
    assert.ok(pref.find((p) => p.tipo === 'chamado.sla' && p.email === true && p.tela === true), 'padrão: SLA na tela e por e-mail');
    pref = (await b.one(`select public.avisos_preferencias_salvar($1::jsonb) r`, [JSON.stringify([{ tipo: 'compra.aprovar', tela: false, email: false }])])).r;
    assert.ok(pref.find((p) => p.tipo === 'compra.aprovar' && p.tela === false && p.email === false), 'preferência salva');
    assert.equal((await b.one(`select public.avisos_meus() r`)).r.avisos.length, 0, 'tipo desligado some da lista');
    assert.ok(await b.falha(`select public.avisos_preferencias_salvar('[{"tipo":"inventado"}]'::jsonb)`), 'tipo desconhecido recusado');
    // desligado na tela e no e-mail: nem cria
    await gravar(W, 'aw_compras', [compra, Object.assign({}, compra, { id: 'CP3', numero: 9 })]);
    await gravar(W, 'aw_setores_cfg', [{ id: 'cfg', alcadas: [] }]);
    await evento(W, 'compras.criado', 'compras', 'CP3', {});
    assert.equal((await avisosDe('wilson', 'comprador', 'compra.aprovar')).filter((a) => a.entidade_id === 'CP3').length, 0, 'preferência desligada não cria aviso');
    assert.equal((await avisosDe('wilson', 'encarregado', 'compra.aprovar')).filter((a) => a.entidade_id === 'CP3').length, 1, 'outros aprovadores continuam recebendo');

    // ---- varredura de prazos com relógio injetado ----
    const agora = new Date('2026-12-23T15:00:00Z');                 // 12:00 em Brasília
    await gravar(W, 'aw_chamados', [
        { id: 'CH1', numero: 3, status: 'ABERTO', titulo: 'Esteira parada', area: 'MANUTENCAO', prioridade: 'ALTA', abertoEm: '2026-12-23T06:00:00.000Z', slaHoras: 4 },  // venceu às 10:00
        { id: 'CH2', numero: 4, status: 'ABERTO', titulo: 'Lâmpada', area: 'INFRA', prioridade: 'BAIXA', abertoEm: '2026-12-23T11:00:00.000Z', slaHoras: 8 },           // vence às 19:00
        { id: 'CH3', numero: 5, status: 'CONCLUIDO', titulo: 'Feito', abertoEm: '2026-12-20T06:00:00.000Z', slaHoras: 1 },
        { id: 'CH4', numero: 6, status: 'ABERTO', titulo: 'Com pausa', abertoEm: '2026-12-23T06:00:00.000Z', slaHoras: 4, pausaMin: 180 }                          // vence às 13:00
    ]);
    await gravar(W, 'aw_compras', [Object.assign({}, compra, { id: 'CP9', numero: 20, data: '2026-12-22T08:00:00.000Z' })]);
    await gravar(O, 'aw_chamados', [{ id: 'CHO', numero: 1, status: 'ABERTO', titulo: 'Outra', abertoEm: '2026-12-01T06:00:00.000Z', slaHoras: 1 }]);
    await b.comoSuper();
    const r1 = (await b.one(`select public.avisos_varrer($1::timestamptz) r`, [agora.toISOString()])).r;
    const r2 = (await b.one(`select public.avisos_varrer($1::timestamptz) r`, [agora.toISOString()])).r;
    assert.ok(r1.chamados >= 1 && r1.compras >= 1, 'varredura criou avisos: ' + JSON.stringify(r1));
    assert.equal(r2.chamados + r2.compras + r2.mapas, 0, 'segunda varredura não repete');
    const sla = await avisosDe('wilson', 'manut', 'chamado.sla');
    assert.deepEqual(sla.map((a) => a.entidade_id), ['CH1'], 'só o chamado vencido (pausa respeitada)');
    assert.match(sla[0].texto, /venceu em 23\/12 10:00/);
    assert.equal((await avisosDe('wilson', 'conferente', 'chamado.sla')).length, 0, 'conferente não atende chamado');
    assert.equal((await avisosDe('outra', 'admin2', 'chamado.sla')).length, 1, 'outra empresa tem a própria varredura');
    assert.equal((await avisosDe('wilson', 'encarregado', 'compra.atrasada')).length, 1, 'compra parada há mais de 24 h avisa');

    // ---- e-mail pendente (só endereço de verdade e preferência ligada) ----
    await b.comoSuper();
    await b.db.query(`update auth.users set email = 'manut@exemplo.com.br' where id = $1`, [await id('wilson', 'manut')]);
    const pend = await b.q(`select * from public.avisos_email_pendentes(100)`);
    assert.ok(pend.length >= 1, 'há e-mail pendente');
    assert.ok(pend.every((p) => p.email === 'manut@exemplo.com.br'), 'logins internos (.local) ficam de fora');
    assert.ok(pend.some((p) => p.tipo === 'chamado.sla'));
    assert.ok(pend.every((p) => p.tipo !== 'compra.decisao'), 'tipo com e-mail desligado por padrão fica de fora');
    const n = (await b.one(`select public.avisos_email_marcar($1::bigint[]) n`, [pend.map((p) => p.id)])).n;
    assert.equal(n, pend.length);
    assert.equal((await b.q(`select * from public.avisos_email_pendentes(100)`)).length, 0, 'marcados não voltam');

    // ---- rollback ----
    await b.rodar(arquivoRollback('016'));
    assert.equal((await b.one(`select to_regclass('public.avisos') r`)).r, null, 'tabela removida');
    assert.equal((await b.one(`select count(*)::int n from pg_trigger where tgname = 'aw_eventos_avisos'`)).n, 0, 'gatilho removido');
    await b.comoSuper();
    await b.db.query(`delete from public.app_data where key in ('aw_compras', 'aw_setores_cfg', 'mapas_cegos_v3', 'aw_chamados')`);
    const md5Depois = (await b.one(`select md5(string_agg(tenant_id::text || key || value::text, '|' order by tenant_id, key)) m from public.app_data`)).m;
    assert.equal(md5Depois, md5Antes, 'app_data igual ao de antes (fora as listas do próprio teste)');
    // e dá para aplicar de novo
    await b.rodar(f016);
    assert.equal((await b.one(`select public.aw_avisos_versao() v`)).v, 16, 'reaplicada depois do rollback');
});
