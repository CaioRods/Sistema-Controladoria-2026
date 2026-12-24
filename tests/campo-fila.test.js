// Modo campo (frontend/js/campo/fila.js e campo/compat.js):
//   - gravar sem sinal, reenviar quando volta, nunca duplicar pela mesma op
//   - conflito (outra pessoa mudou o registro / P0409) vira "precisa revisar",
//     sem sobrescrever
//   - ações do servidor (AW.acao) com a op, e caminho local sem elas
//   - limpeza no aw:sair só com a fila vazia
//   - modo legado do compat.js: grava com app_data_save e, se outra pessoa
//     gravou outro item da lista no meio, relê e mescla por id
// A fila usa um "armazém" em memória (o navegador usa IndexedDB).
// Desenvolvido por Caio Victor Rodrigues.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { navegador, RAIZ } = require('./helpers/navegador');
const F = require('../frontend/js/campo/fila.js');

const redeCaiu = () => Object.assign(new Error('Failed to fetch'), {});

// Servidor falso por coleção, com _v (como o AW.dados em espelho) e chave de rede
function servidorFalso() {
    const db = {};
    const s = {
        online: true, log: [], perderResposta: false, conflitoVersao: false,
        lista: (c) => (db[c] || []).map((x) => JSON.parse(JSON.stringify(x))),
        semear(c, itens) { db[c] = JSON.parse(JSON.stringify(itens)); },
        async obter(c, id) {
            if (!s.online) throw redeCaiu();
            const x = (db[c] || []).find((r) => r.id === id);
            return x ? JSON.parse(JSON.stringify(x)) : null;
        },
        async salvar(c, reg, opts) {
            if (!s.online) throw redeCaiu();
            const l = db[c] = db[c] || [];
            const i = l.findIndex((r) => r.id === reg.id);
            const atualV = i > -1 ? (l[i]._v || 1) : 0;
            if (s.conflitoVersao || (opts && opts.versaoEsperada != null && opts.versaoEsperada !== atualV)) {
                throw Object.assign(new Error('conflito_versao'), { code: 'P0409' });
            }
            const novo = Object.assign({}, JSON.parse(JSON.stringify(reg)), { _v: atualV + 1 });
            if (i > -1) l[i] = novo; else l.push(novo);
            s.log.push('salvar:' + c + ':' + reg.id);
            if (s.perderResposta) { s.perderResposta = false; throw redeCaiu(); } // gravou, mas a resposta não chegou
            return { ok: true, registro: novo, versao: novo._v };
        },
        async excluir(c, id) {
            if (!s.online) throw redeCaiu();
            db[c] = (db[c] || []).filter((r) => r.id !== id);
            return { ok: true };
        },
        async numero(c) { return (db[c] || []).reduce((m, x) => Math.max(m, Number(x.numero) || 0), 0) + 1; }
    };
    return s;
}

function montar(extra) {
    const srv = servidorFalso();
    const armazem = F.armazemMemoria();
    const enviar = F.criarEnviador(Object.assign({
        obter: srv.obter, salvar: srv.salvar, excluir: srv.excluir, numero: srv.numero
    }, extra || {}));
    let mudancas = 0;
    const fila = F.criarFila({ armazem, enviar, aoMudar: () => { mudancas++; } });
    return { srv, armazem, fila, mudancas: () => mudancas };
}

test('sem sinal a operação fica guardada e sai quando a conexão volta', async () => {
    const { srv, fila } = montar();
    srv.online = false;
    const v = { id: 'VI_1', nome: 'FULANO', status: 'DENTRO' };
    await fila.adicionar({ tipo: 'salvar', colecao: 'visitas', dados: v, base: null, resumo: 'Entrada' });
    const r1 = await fila.processar();
    assert.equal(r1.parouPorRede, true);
    assert.equal(r1.enviados, 0);
    let res = await fila.resumo();
    assert.equal(res.pendentes, 1);
    const op = (await fila.listar())[0];
    assert.equal(op.estado, 'pendente');
    assert.equal(op.tentativas, 0, 'falta de rede não conta como tentativa');

    srv.online = true;
    const r2 = await fila.processar();
    assert.equal(r2.enviados, 1);
    res = await fila.resumo();
    assert.equal(res.total, 0);
    const gravado = srv.lista('visitas');
    assert.equal(gravado.length, 1);
    assert.equal(gravado[0].nome, 'FULANO');
    assert.equal(gravado[0]._campoOp, op.op, 'registro leva a marca da operação');
});

test('não duplica: mesma op não entra duas vezes e reenvio depois de resposta perdida não grava de novo', async () => {
    const { srv, fila } = montar();
    const v = { id: 'VI_2', nome: 'CICLANO' };
    const a = await fila.adicionar({ op: 'op-fixa', tipo: 'salvar', colecao: 'visitas', dados: v, base: null });
    const b = await fila.adicionar({ op: 'op-fixa', tipo: 'salvar', colecao: 'visitas', dados: v, base: null });
    assert.equal(a.op, b.op);
    assert.equal((await fila.listar()).length, 1);

    srv.perderResposta = true; // o servidor gravou, mas o celular não soube
    const r1 = await fila.processar();
    assert.equal(r1.parouPorRede, true);
    assert.equal((await fila.listar()).length, 1, 'continua na fila');

    const r2 = await fila.processar();
    assert.equal(r2.enviados, 1);
    assert.equal(r2.resultados['op-fixa'].repetido, true, 'reconheceu a própria op no servidor');
    assert.equal(srv.lista('visitas').length, 1);
    assert.equal(srv.log.filter((x) => x === 'salvar:visitas:VI_2').length, 1, 'gravou uma vez só');
});

test('conflito: outra pessoa mudou o registro antes do envio -> precisa revisar, sem sobrescrever', async () => {
    const { srv, fila } = montar();
    srv.semear('chamados', [{ id: 'CH_1', numero: 7, status: 'ABERTO', responsavel: '', _v: 3 }]);
    const base = { id: 'CH_1', numero: 7, status: 'ABERTO', responsavel: '' };
    srv.online = false;
    await fila.adicionar({ tipo: 'salvar', colecao: 'chamados', dados: Object.assign({}, base, { status: 'EM_ATENDIMENTO', responsavel: 'TECNICO1' }), base });
    // segunda operação no mesmo registro, feita depois (fica travada atrás da primeira)
    await fila.adicionar({ tipo: 'salvar', colecao: 'chamados', dados: Object.assign({}, base, { status: 'CONCLUIDO', responsavel: 'TECNICO1' }), base: Object.assign({}, base, { status: 'EM_ATENDIMENTO', responsavel: 'TECNICO1' }) });
    srv.online = true;
    // enquanto isso, no escritório, alguém passou o chamado para outro técnico
    srv.semear('chamados', [{ id: 'CH_1', numero: 7, status: 'EM_ATENDIMENTO', responsavel: 'TECNICO2', _v: 4 }]);

    const r = await fila.processar();
    assert.equal(r.revisar, 1);
    assert.equal(r.enviados, 0, 'a segunda espera a revisão da primeira');
    const ops = await fila.listar();
    assert.equal(ops[0].estado, 'revisar');
    assert.match(ops[0].erro, /outra pessoa/i);
    assert.equal(ops[1].estado, 'pendente');
    assert.equal(srv.lista('chamados')[0].responsavel, 'TECNICO2', 'nada foi sobrescrito');

    const res = await fila.resumo();
    assert.equal(res.revisar, 1);
    // descartar a revisão libera a próxima (que também vai conferir a base e cair em revisão)
    await fila.descartar(ops[0].op);
    const r2 = await fila.processar();
    assert.equal(r2.revisar, 1);
    assert.equal(srv.lista('chamados')[0].responsavel, 'TECNICO2');
});

test('conflito de versão do servidor (P0409) também vira revisão', async () => {
    const { srv, fila } = montar();
    srv.semear('requisicoes', [{ id: 'RQ_1', status: 'ABERTA', _v: 1 }]);
    srv.conflitoVersao = true;
    await fila.adicionar({ tipo: 'salvar', colecao: 'requisicoes', dados: { id: 'RQ_1', status: 'SEPARACAO' }, base: { id: 'RQ_1', status: 'ABERTA' } });
    const r = await fila.processar();
    assert.equal(r.revisar, 1);
    assert.equal((await fila.listar())[0].codigo, 'conflito');
    // a pessoa conferiu e pede para tentar de novo: agora o servidor aceita
    srv.conflitoVersao = false;
    await fila.tentarDeNovo((await fila.listar())[0].op);
    const r2 = await fila.processar();
    assert.equal(r2.enviados, 1);
    assert.equal(srv.lista('requisicoes')[0].status, 'SEPARACAO');
});

test('mesmo conteúdo já no servidor não é conflito (alguém fez igual)', async () => {
    const { srv, fila } = montar();
    srv.semear('visitas', [{ id: 'VI_3', status: 'SAIU', saida: '2026-12-23T10:00:00.000Z', _v: 2 }]);
    await fila.adicionar({ tipo: 'salvar', colecao: 'visitas', dados: { id: 'VI_3', status: 'SAIU', saida: '2026-12-23T10:00:00.000Z' }, base: { id: 'VI_3', status: 'DENTRO', saida: null } });
    const r = await fila.processar();
    assert.equal(r.enviados, 1);
    assert.equal(r.revisar, 0);
});

test('erro de permissão não fica repetindo sozinho', async () => {
    const armazem = F.armazemMemoria();
    let chamadas = 0;
    const fila = F.criarFila({ armazem, enviar: async () => { chamadas++; throw new Error('Acesso negado: sem permissão para esta lista.'); } });
    await fila.adicionar({ tipo: 'salvar', colecao: 'visitas', dados: { id: 'X' }, base: null });
    await fila.processar();
    await fila.processar();
    assert.equal(chamadas, 1);
    const op = (await fila.listar())[0];
    assert.equal(op.estado, 'erro');
    assert.equal(op.codigo, 'sem_permissao');
});

test('erro passageiro repete até o limite e depois para', async () => {
    const armazem = F.armazemMemoria();
    let chamadas = 0;
    const fila = F.criarFila({ armazem, maxTentativas: 3, enviar: async () => { chamadas++; throw new Error('erro interno 500'); } });
    await fila.adicionar({ tipo: 'salvar', colecao: 'visitas', dados: { id: 'Y' }, base: null });
    for (let i = 0; i < 5; i++) await fila.processar();
    assert.equal(chamadas, 3);
    assert.equal((await fila.listar())[0].estado, 'erro');
});

test('número do crachá sai na hora do envio', async () => {
    const { srv, fila } = montar();
    srv.semear('visitas', [{ id: 'A', numero: 41 }]);
    await fila.adicionar({ tipo: 'salvar', colecao: 'visitas', dados: { id: 'VI_N', numero: null, nome: 'X' }, base: null, numerar: 'visitas' });
    await fila.processar();
    assert.equal(srv.lista('visitas').find((x) => x.id === 'VI_N').numero, 42);
});

test('ação com o servidor leva a op; sem a ação usa o caminho local', async () => {
    const chamadas = [];
    const acaoServidor = {
        disponivel: async (n) => n === 'requisicao.atender',
        executar: async (nome, params, opts) => { chamadas.push([nome, params.id, opts.op]); return { ok: true, dados: { id: params.id }, modo: 'servidor' }; }
    };
    const a = montar({ acao: acaoServidor });
    a.srv.semear('requisicoes', [{ id: 'RQ_9', status: 'ABERTA', _v: 1 }]);
    const op = await a.fila.adicionar({ tipo: 'acao', nome: 'requisicao.atender', dados: { id: 'RQ_9', itens: [] }, local: { colecao: 'requisicoes', dados: { id: 'RQ_9', status: 'ATENDIDA' }, base: { id: 'RQ_9', status: 'ABERTA' } } });
    const r = await a.fila.processar();
    assert.equal(r.enviados, 1);
    assert.deepEqual(chamadas, [['requisicao.atender', 'RQ_9', op.op]]);
    assert.equal(a.srv.lista('requisicoes')[0].status, 'ABERTA', 'quem muda o registro é o servidor');

    const b = montar({ acao: { disponivel: async () => false, executar: async () => { throw new Error('não deveria chamar'); } } });
    b.srv.semear('requisicoes', [{ id: 'RQ_9', status: 'ABERTA', _v: 1 }]);
    await b.fila.adicionar({ tipo: 'acao', nome: 'requisicao.atender', dados: { id: 'RQ_9' }, local: { colecao: 'requisicoes', dados: { id: 'RQ_9', status: 'ATENDIDA' }, base: { id: 'RQ_9', status: 'ABERTA' } } });
    const r2 = await b.fila.processar();
    assert.equal(r2.enviados, 1);
    assert.equal(b.srv.lista('requisicoes')[0].status, 'ATENDIDA');

    // ação recusada pelo servidor (ex.: sem permissão) vira erro, não some
    const c = montar({ acao: { disponivel: async () => true, executar: async () => ({ ok: false, erro: 'Acesso negado: perfil sem permissão.' }) } });
    await c.fila.adicionar({ tipo: 'acao', nome: 'inventario.contar', dados: { id: 'INV1', produtoId: 'P1', quantidade: 3, contagem: 1 } });
    await c.fila.processar();
    assert.equal((await c.fila.listar())[0].estado, 'erro');

    // ação sem servidor e sem caminho local: indisponível
    const d = montar();
    await d.fila.adicionar({ tipo: 'acao', nome: 'inventario.contar', dados: { id: 'INV1' } });
    await d.fila.processar();
    assert.equal((await d.fila.listar())[0].codigo, 'indisponivel');
});

test('operação de outro usuário neste aparelho só sai na sessão dele', async () => {
    const srv = servidorFalso();
    const armazem = F.armazemMemoria();
    const enviar = F.criarEnviador({ obter: srv.obter, salvar: srv.salvar, excluir: srv.excluir });
    const filaJoao = F.criarFila({ armazem, enviar, podeEnviar: (op) => op.dono === 'joao' });
    await filaJoao.adicionar({ tipo: 'salvar', colecao: 'visitas', dados: { id: 'V_M' }, base: null, dono: 'maria' });
    await filaJoao.adicionar({ tipo: 'salvar', colecao: 'visitas', dados: { id: 'V_J' }, base: null, dono: 'joao' });
    const r = await filaJoao.processar();
    assert.equal(r.enviados, 1);
    assert.deepEqual(srv.lista('visitas').map((x) => x.id), ['V_J']);
    const filaMaria = F.criarFila({ armazem, enviar, podeEnviar: (op) => op.dono === 'maria' });
    await filaMaria.processar();
    assert.equal(srv.lista('visitas').length, 2);
});

test('aw:sair: apaga o banco só se a fila estiver vazia', async () => {
    const { srv, fila, armazem } = montar();
    await armazem.gravarCache('lista:visitas', [{ id: 'A', nome: 'DADO DA EMPRESA' }]);
    srv.online = false;
    await fila.adicionar({ tipo: 'salvar', colecao: 'visitas', dados: { id: 'Z' }, base: null });
    const r1 = await fila.aoSair();
    assert.deepEqual(r1, { apagou: false, total: 1 });
    assert.equal((await fila.listar()).length, 1, 'pendência preservada');
    assert.equal(await armazem.lerCache('lista:visitas'), null, 'cópia das listas sai do aparelho');

    srv.online = true;
    await fila.processar();
    await armazem.gravarCache('lista:visitas', [{ id: 'A' }]);
    const r2 = await fila.aoSair();
    assert.deepEqual(r2, { apagou: true, total: 0 });
    assert.equal(await armazem.lerCache('lista:visitas'), null);
});

test('tela mostra o que está na fila por cima da lista do servidor', () => {
    const lista = [{ id: 'A', status: 'DENTRO' }, { id: 'B', status: 'DENTRO' }];
    const ops = [
        { op: '1', tipo: 'salvar', colecao: 'visitas', dados: { id: 'A', status: 'SAIU' }, estado: 'pendente' },
        { op: '2', tipo: 'salvar', colecao: 'visitas', dados: { id: 'C', status: 'DENTRO' }, estado: 'revisar' },
        { op: '3', tipo: 'excluir', colecao: 'visitas', id: 'B', estado: 'pendente' },
        { op: '4', tipo: 'salvar', colecao: 'chamados', dados: { id: 'A', status: 'X' }, estado: 'pendente' },
        { op: '5', tipo: 'acao', nome: 'requisicao.atender', local: { colecao: 'visitas', dados: { id: 'D' } }, estado: 'pendente' }
    ];
    const out = F.aplicarPendencias(lista, ops, 'visitas');
    assert.deepEqual(out.map((x) => [x.id, x.status, x._pendente]), [['A', 'SAIU', 'pendente'], ['C', 'DENTRO', 'revisar'], ['D', undefined, 'pendente']]);
    assert.equal(lista[0].status, 'DENTRO', 'não altera a lista original');
});

test('códigos de erro e nome do banco por empresa', () => {
    assert.equal(F.codigoErro({ code: 'P0409', message: 'conflito_versao' }), 'conflito');
    assert.equal(F.codigoErro(new Error('TypeError: Failed to fetch')), 'rede');
    assert.equal(F.codigoErro({ code: 'PGRST202', message: 'Could not find the function' }), 'indisponivel');
    assert.equal(F.codigoErro({ message: 'Esta empresa está em modo somente leitura' }), 'somente_leitura');
    assert.equal(F.codigoErro({ codigo: 'sem_permissao' }), 'sem_permissao');
    assert.equal(F.nomeBanco({ id: 'A1b2-C3' }), 'aw-campo-a1b2-c3');
    assert.equal(F.nomeBanco({ slug: 'wilson' }), 'aw-campo-wilson');
    assert.equal(F.nomeBanco(null), 'aw-campo-padrao');
    assert.match(F.novoIdRegistro('VI'), /^VI_[a-z0-9]+_[a-f0-9]{10}$/);
    assert.ok(F.iguais({ a: 1, _v: 3, b: { c: 2 } }, { b: { c: 2 }, a: 1, _campoOp: 'x' }));
});

// ---------------------------------------------------------------------------
// compat.js (sem AW.dados): app_data com versão por linha
// ---------------------------------------------------------------------------
function supabaseAppData() {
    const linhas = {};
    let relogio = 0;
    const st = { linhas, rpcs: [], intrometer: null };
    const ts = () => new Date(Date.UTC(2026, 11, 23, 12, 0, relogio++)).toISOString();
    st.client = {
        from(tabela) {
            const q = { _eq: null };
            q.select = () => q;
            q.eq = (c, v) => { q._eq = v; return q; };
            q.maybeSingle = () => q;
            q.upsert = (row) => { linhas[row.key] = { value: row.value, updated_at: ts() }; return Promise.resolve({ error: null }); };
            q.then = (ok, ko) => Promise.resolve().then(() => {
                assert.equal(tabela, 'app_data');
                const l = linhas[q._eq];
                return { data: l ? { value: JSON.parse(JSON.stringify(l.value)), updated_at: l.updated_at } : null, error: null };
            }).then(ok, ko);
            return q;
        },
        rpc(nome, p) {
            st.rpcs.push(nome);
            assert.equal(nome, 'app_data_save');
            if (st.intrometer) { const f = st.intrometer; st.intrometer = null; f(); } // outra pessoa grava no meio
            const l = linhas[p.p_key];
            if (l && p.p_expected && l.updated_at !== p.p_expected) return Promise.resolve({ data: [{ ok: false, updated_at: l.updated_at }], error: null });
            linhas[p.p_key] = { value: p.p_value, updated_at: ts() };
            return Promise.resolve({ data: [{ ok: true, updated_at: linhas[p.p_key].updated_at }], error: null });
        }
    };
    return st;
}

test('compat legado: grava um item na lista com versão e mescla se outra pessoa gravou outro item no meio', async () => {
    const sb = supabaseAppData();
    sb.linhas.aw_visitas = { value: [{ id: 'V1', nome: 'A' }], updated_at: '2026-12-23T11:00:00.000Z' };
    const win = navegador(['campo/fila.js', 'campo/compat.js'], { supabaseClient: sb.client });
    const D = win.AWCampo.dados;
    assert.equal(D.modo(), 'legado');
    assert.equal(D.disponivel('inventario'), false);

    sb.intrometer = () => {
        const l = sb.linhas.aw_visitas;
        sb.linhas.aw_visitas = { value: l.value.concat([{ id: 'V2', nome: 'DO ESCRITORIO' }]), updated_at: '2026-12-23T11:30:00.000Z' };
    };
    await D.salvar('visitas', { id: 'V3', nome: 'DO CELULAR' });
    const ids = sb.linhas.aw_visitas.value.map((x) => x.id).sort();
    assert.deepEqual(ids, ['V1', 'V2', 'V3'], 'nada do escritório se perdeu');
    assert.ok(sb.rpcs.length >= 2, 'tentou de novo depois do conflito da linha');

    assert.equal((await D.obter('visitas', 'V3')).nome, 'DO CELULAR');
    assert.equal(await D.numero('visitas'), 1);

    // enviador de ponta a ponta sobre o compat: reenvio não duplica
    const enviar = win.AWCampo.filaLib.criarEnviador({ obter: D.obter, salvar: D.salvar, excluir: D.excluir });
    const fila = win.AWCampo.filaLib.criarFila({ armazem: win.AWCampo.filaLib.armazemMemoria(), enviar });
    await fila.adicionar({ op: 'X1', tipo: 'salvar', colecao: 'visitas', dados: { id: 'V1', nome: 'A', status: 'SAIU' }, base: { id: 'V1', nome: 'A' } });
    await fila.processar();
    await fila.adicionar({ op: 'X1', tipo: 'salvar', colecao: 'visitas', dados: { id: 'V1', nome: 'A', status: 'SAIU' }, base: { id: 'V1', nome: 'A' } });
    const r = await fila.processar();
    assert.equal(r.resultados.X1.repetido, true);
    assert.equal(sb.linhas.aw_visitas.value.filter((x) => x.id === 'V1').length, 1);
});

test('compat usa o AW.dados quando ele existe', async () => {
    const chamadas = [];
    const AWdados = {
        pronto: Promise.resolve(), modo: 'espelho', colecoes: {},
        registrarColecao: (n, c) => { chamadas.push('reg:' + n + ':' + c.chave); },
        disponivel: (r) => r === 'inventario',
        listar: async (c) => { chamadas.push('listar:' + c); return { linhas: [{ id: '1' }], total: 1 }; },
        obter: async () => null,
        salvar: async (c, r) => { chamadas.push('salvar:' + c); return { ok: true, registro: r, versao: 1 }; },
        excluir: async () => ({ ok: true })
    };
    const win = navegador(['campo/fila.js', 'campo/compat.js'], { AW: { toast() {}, dados: AWdados } });
    const D = win.AWCampo.dados;
    await D.pronto;
    assert.equal(D.modo(), 'espelho');
    assert.equal(D.disponivel('inventario'), true);
    assert.deepEqual(await D.listar('visitas'), [{ id: '1' }]);
    await D.salvar('chamados', { id: 'C' });
    assert.ok(chamadas.includes('reg:visitas:aw_visitas'));
    assert.ok(chamadas.includes('reg:pessoas:aw_pessoas'));
    assert.ok(chamadas.includes('salvar:chamados'));
});

test('arquivos do campo: sintaxe e nada de prompt/confirm/alert, emoji ou leitor de código de barras', () => {
    const fs = require('fs');
    const pasta = path.join(RAIZ, 'frontend', 'js', 'campo');
    const arquivos = fs.readdirSync(pasta).filter((f) => f.endsWith('.js')).map((f) => path.join(pasta, f))
        .concat([path.join(RAIZ, 'frontend', 'public', 'campo-sw.js')]);
    assert.ok(arquivos.length >= 8);
    for (const f of arquivos) {
        const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
        assert.equal(r.status, 0, f + ': ' + r.stderr);
        const src = fs.readFileSync(f, 'utf8');
        assert.doesNotMatch(src, /(^|[^.\w])(prompt|confirm|alert)\s*\(/m, f + ' usa janela nativa');
        assert.doesNotMatch(src, /BarcodeDetector|getUserMedia/, f + ' não deve ter leitor de código de barras');
        assert.doesNotMatch(src, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, f + ' tem emoji');
    }
    const html = fs.readFileSync(path.join(RAIZ, 'frontend', 'pages', 'campo.html'), 'utf8');
    assert.match(html, /AW_SEM_SW = true/);
    assert.match(html, /campo\/app\.js/);
    assert.doesNotMatch(html, /home\.html|maps-weighing|erp-plus/);
});
