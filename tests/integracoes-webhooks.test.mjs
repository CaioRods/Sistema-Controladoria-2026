// Fila de webhooks (api/_lib/outbox.js): servidor HTTP local recebendo,
// conferência do HMAC, reenvio com espera (1, 5, 30, 120, 720 min) e
// recusa de URL insegura (http, 127.0.0.1, 10.x, IPv6 local, DNS interno).
// O envio de verdade só fala https; aqui o "transporte" é trocado por um
// POST http para o servidor local do teste (injeção, sem variável de ambiente).
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const O = await import(pathToFileURL(path.join(raiz, 'api', '_lib', 'outbox.js')).href);
let T = null;
try { T = await import(pathToFileURL(path.join(raiz, 'api', '_tarefas', 'integracoes.js')).href); } catch (e) { T = null; }

// servidor local que guarda o que recebeu e responde conforme a fila de status
function servidor(statusEmOrdem) {
    const recebidos = [];
    const srv = http.createServer((req, res) => {
        let corpo = '';
        req.on('data', (c) => { corpo += c; });
        req.on('end', () => {
            recebidos.push({ cabecalhos: req.headers, corpo });
            const st = statusEmOrdem.length > 1 ? statusEmOrdem.shift() : statusEmOrdem[0];
            res.writeHead(st, { 'Content-Type': 'text/plain' });
            res.end(st >= 300 ? 'erro do cliente' : 'ok');
        });
    });
    return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, recebidos, porta: srv.address().port })));
}

// transporte de teste: ignora a URL https da entrega e manda para o servidor local
const transporteLocal = (porta) => (url, corpo, cab) => new Promise((ok, falha) => {
    const req = http.request({ host: '127.0.0.1', port: porta, path: '/hook', method: 'POST', headers: { ...cab, 'Content-Length': Buffer.byteLength(corpo) } }, (res) => {
        let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => ok({ status: res.statusCode, corpo: t }));
    });
    req.on('error', falha);
    req.end(corpo);
});

function repoMemoria(entregas) {
    const estado = new Map(entregas.map((e) => [e.id, { ...e, status: 'pendente' }]));
    return {
        estado,
        async reservar(lim) { return [...estado.values()].filter((e) => e.status === 'pendente').slice(0, lim).map((e) => ({ ...e })); },
        async concluir(id, patch) { Object.assign(estado.get(id), patch); },
        async liberar(id) { estado.get(id).liberada = true; }
    };
}

const ENTREGA = {
    id: 41, tipo: 'mapas.status', tentativas: 0, url: 'https://erp.cliente.com.br/aw', segredo: 'whsec_teste123',
    corpo: { id: 'evt_9', tipo: 'mapas.status', empresa: 'wilson', entidade: 'mapas', entidade_id: 'M1', dados: { de: 'ABERTO', para: 'LANCADO' } }
};

test('webhook: entrega assinada chega ao servidor e o HMAC confere', async () => {
    const s = await servidor([200]);
    try {
        const repo = repoMemoria([ENTREGA]);
        const r = await O.processarFila({ repo, enviar: transporteLocal(s.porta) });
        assert.equal(r.entregues, 1);
        assert.equal(s.recebidos.length, 1);
        const { cabecalhos, corpo } = s.recebidos[0];
        assert.equal(cabecalhos['x-aw-evento'], 'mapas.status');
        assert.equal(cabecalhos['x-aw-entrega'], '41');
        assert.equal(cabecalhos['x-aw-tentativa'], '1');
        assert.match(cabecalhos['x-aw-assinatura'], /^sha256=[0-9a-f]{64}$/);
        assert.ok(O.conferirAssinatura('whsec_teste123', corpo, cabecalhos['x-aw-assinatura']), 'HMAC confere com o segredo');
        assert.ok(!O.conferirAssinatura('outro-segredo', corpo, cabecalhos['x-aw-assinatura']), 'HMAC não confere com outro segredo');
        assert.ok(!O.conferirAssinatura('whsec_teste123', corpo + ' ', cabecalhos['x-aw-assinatura']), 'corpo alterado não confere');
        assert.deepEqual(JSON.parse(corpo), ENTREGA.corpo);
        const e = repo.estado.get(41);
        assert.equal(e.status, 'entregue');
        assert.equal(e.ultimo_http, 200);
    } finally { s.srv.close(); }
});

test('webhook: falha reagenda com 1, 5, 30, 120, 720 min e depois desiste', async () => {
    const s = await servidor([500]);
    try {
        const t0 = new Date('2026-12-23T12:00:00Z');
        const repo = repoMemoria([ENTREGA]);
        const esperas = [];
        for (let i = 0; i < 6; i++) {
            const r = await O.processarFila({ repo, enviar: transporteLocal(s.porta), agora: () => t0 });
            assert.equal(r.reservadas, 1);
            const e = repo.estado.get(41);
            if (e.status === 'pendente') esperas.push((Date.parse(e.proxima_em) - t0.getTime()) / 60000);
        }
        assert.deepEqual(esperas, [1, 5, 30, 120, 720]);
        const e = repo.estado.get(41);
        assert.equal(e.status, 'falhou');
        assert.equal(e.tentativas, 6);
        assert.equal(e.ultimo_http, 500);
        assert.match(e.ultimo_erro, /HTTP 500/);
        assert.equal(s.recebidos.length, 6);
        assert.equal(s.recebidos[5].cabecalhos['x-aw-tentativa'], '6');
        // nada mais sai depois de desistir
        assert.equal((await O.processarFila({ repo, enviar: transporteLocal(s.porta) })).reservadas, 0);
    } finally { s.srv.close(); }
});

test('webhook: falha e depois sucesso; servidor fora do ar reagenda', async () => {
    const s = await servidor([503, 200]);
    try {
        const repo = repoMemoria([ENTREGA]);
        await O.processarFila({ repo, enviar: transporteLocal(s.porta) });
        assert.equal(repo.estado.get(41).status, 'pendente');
        await O.processarFila({ repo, enviar: transporteLocal(s.porta) });
        assert.equal(repo.estado.get(41).status, 'entregue');
        assert.equal(repo.estado.get(41).tentativas, 2);
    } finally { s.srv.close(); }
    const repo2 = repoMemoria([ENTREGA]);
    const fora = await O.processarFila({ repo: repo2, enviar: transporteLocal(1) });
    assert.equal(fora.reagendadas, 1);
    assert.match(repo2.estado.get(41).ultimo_erro, /recusada|rede/i);
});

test('webhook: URL http, 127.0.0.1, 10.x e redes internas são recusadas sem tentar de novo', async () => {
    for (const url of ['http://erp.cliente.com.br/aw', 'https://127.0.0.1/aw', 'https://10.0.0.8/aw', 'https://192.168.1.1/aw',
        'https://172.20.0.1/aw', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/aw', 'https://[::ffff:127.0.0.1]/aw',
        'https://[fd00::1]/aw', 'https://localhost/aw', 'https://banco.internal/aw', 'https://nas.local/aw', 'https://intranet/aw',
        'https://usuario:senha@erp.cliente.com.br/aw', 'https://erp.cliente.com.br:22/aw', 'ftp://erp.cliente.com.br/aw']) {
        assert.equal(O.validarUrlWebhook(url).ok, false, 'deveria recusar ' + url);
    }
    for (const url of ['https://erp.cliente.com.br/aw', 'https://hooks.exemplo.com:8443/x?y=1', 'https://8.8.8.8/aw']) {
        assert.equal(O.validarUrlWebhook(url).ok, true, 'deveria aceitar ' + url);
    }
    assert.equal(O.ipProibido('::ffff:10.1.1.1'), true);
    assert.equal(O.ipProibido('100.64.1.1'), true);
    assert.equal(O.ipProibido('1.1.1.1'), false);
    assert.equal(O.ipProibido('2606:4700:4700::1111'), false);

    // envio padrão (https) recusa antes de abrir conexão e a entrega desiste na hora
    await assert.rejects(O.enviarHttps('https://127.0.0.1/x', '{}', {}), (e) => e.code === 'EAW_URL_PROIBIDA');
    const repo = repoMemoria([{ ...ENTREGA, url: 'https://10.0.0.5/aw' }]);
    await O.processarFila({ repo });
    const e = repo.estado.get(41);
    assert.equal(e.status, 'falhou');
    assert.match(e.ultimo_erro, /IP privado/);
});

test('webhook: sem tempo, devolve as entregas para a próxima rodada', async () => {
    const lentas = Array.from({ length: 3 }, (_, i) => ({ ...ENTREGA, id: 100 + i }));
    const repo = repoMemoria(lentas);
    const enviar = () => new Promise((ok) => setTimeout(() => ok({ status: 200 }), 40));
    const r = await O.processarFila({ repo, enviar, paralelo: 1, prazoMs: 10 });
    assert.equal(r.entregues, 1);
    assert.equal(r.liberadas, 2);
    assert.equal(repo.estado.get(101).liberada, true);
    assert.equal(repo.estado.get(101).tentativas, 0, 'liberar não conta tentativa');
});

test('tarefa integracoes.webhooks: formato e banco sem a 013', { skip: T ? false : 'api/_tarefas/integracoes.js não carregou' }, async () => {
    const t = T.tarefas.find((x) => x.nome === 'integracoes.webhooks');
    assert.equal(t.quando, 'sempre');
    assert.equal(typeof t.executar, 'function');
    assert.ok(T.tarefas.every((x) => /^integracoes\./.test(x.nome) && ['sempre', 'diario'].includes(x.quando)));
    const sb = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.webhook_entregas_reservar' } }) };
    const r = await t.executar({ sb, agora: new Date(), env: {}, log: () => {} });
    assert.equal(r.ok, true);
    assert.match(r.resumo, /013 não aplicada/);
    const vazio = { rpc: async () => ({ data: [], error: null }) };
    assert.match((await t.executar({ sb: vazio, agora: new Date() })).resumo, /nenhuma entrega/);
});
