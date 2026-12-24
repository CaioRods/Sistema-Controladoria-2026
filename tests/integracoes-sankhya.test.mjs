// Ponte com o Sankhya (api/sankhya.js) contra um Sankhya falso local
// (tests/helpers/integracoes-sankhya-falso.mjs): serviço fora da lista
// recusado, módulo "sankhya" exigido, perfil sem escrita, empresa em
// somente leitura, novo login quando a sessão expira e erro do Sankhya
// virando mensagem em pt-BR.
// Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sankhyaFalso } from './helpers/integracoes-sankhya-falso.mjs';
import { respostaFalsa } from './helpers/integracoes-supabase-falso.mjs';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const f = await sankhyaFalso();
Object.assign(process.env, {
    SANKHYA_BASE_URL: f.url, SANKHYA_TOKEN: f.credenciais.token, SANKHYA_APPKEY: f.credenciais.appkey,
    SANKHYA_USER: f.credenciais.user, SANKHYA_PASSWORD: f.credenciais.password,
    SUPABASE_URL: f.url, SUPABASE_ANON_KEY: 'anon-falsa', SUPABASE_JWT_SECRET: f.segredoJwt
});
delete process.env.SUPABASE_SERVICE_ROLE_KEY; delete process.env.SANKHYA_CLIENT_ID; delete process.env.SANKHYA_CLIENT_SECRET;
delete process.env.VITE_SUPABASE_URL; delete process.env.VITE_SUPABASE_ANON_KEY;

let S = null, motivo = '';
try { S = await import(pathToFileURL(path.join(raiz, 'api', 'sankhya.js')).href); }
catch (e) { motivo = 'api/sankhya.js não carregou (rode npm install): ' + e.message.split('\n')[0]; }
const skip = S ? false : motivo;
test.after(() => f.fechar());

const PADRAO = JSON.parse(JSON.stringify(f.estado));
const reiniciar = (ajuste = {}) => {
    f.estado.tenant = { ...PADRAO.tenant, ...(ajuste.tenant || {}) };
    f.estado.perfil = { ...PADRAO.perfil, ...(ajuste.perfil || {}) };
    f.estado.proxima = [];
    f.estado.expirarSessao = false;
};
const chamar = async (corpo, { metodo = 'POST', jwt = f.jwt() } = {}) => {
    const res = respostaFalsa();
    await S.default({ method: metodo, headers: jwt ? { authorization: 'Bearer ' + jwt } : {}, body: corpo }, res);
    return res;
};
const parceiros = { serviceName: 'CRUDServiceProvider.loadRecords', requestBody: { dataSet: { rootEntity: 'Parceiro', includePresentationFields: 'N', offsetPage: '0' } } };
const nota = { serviceName: 'CACSP.incluirNota', requestBody: { nota: { cabecalho: { CODPARC: { $: '10' } }, itens: { item: [] } } } };

test('sankhya: consulta de parceiros passa pela ponte com o token do Sankhya', { skip }, async () => {
    reiniciar();
    const antes = f.gateway().length;
    const r = await chamar(parceiros);
    assert.equal(r.statusCode, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.status, '1');
    assert.equal(r.corpo.erro, undefined);
    assert.equal(r.corpo.responseBody.entities.entity.f1.$, 'FORNECEDOR TESTE LTDA');
    const g = f.gateway().slice(antes);
    assert.equal(g.length, 1);
    assert.equal(g[0].servico, 'CRUDServiceProvider.loadRecords');
    assert.match(g[0].cabecalhos.authorization, /^Bearer BT-\d+$/);
});

test('sankhya: serviço ou entidade fora da lista é recusado sem chegar ao Sankhya', { skip }, async () => {
    reiniciar();
    const antes = f.gateway().length;
    const r1 = await chamar({ serviceName: 'CRUDServiceProvider.removeRecord', requestBody: {} });
    assert.equal(r1.statusCode, 400);
    assert.match(r1.corpo.erro, /Serviço não permitido/);
    const r2 = await chamar({ serviceName: 'CRUDServiceProvider.loadRecords', requestBody: { dataSet: { rootEntity: 'Usuario' } } });
    assert.equal(r2.statusCode, 400);
    assert.match(r2.corpo.erro, /Entidade não permitida/);
    const r3 = await chamar({ serviceName: 'CRUDServiceProvider.saveRecord', requestBody: { dataSet: { rootEntity: 'CabecalhoNota' } } });
    assert.equal(r3.statusCode, 400);
    assert.equal(f.gateway().length, antes, 'nada foi ao Sankhya');
});

test('sankhya: empresa sem o módulo "sankhya" no plano recebe 403', { skip }, async () => {
    reiniciar({ tenant: { modulos: ['patio', 'mapas'] } });
    const r = await chamar(parceiros);
    assert.equal(r.statusCode, 403);
    assert.match(r.corpo.erro, /não faz parte do plano/);
    reiniciar({ tenant: { modulos: ['patio', 'integracoes'] } });
    assert.equal((await chamar(parceiros)).statusCode, 200, 'módulo "integracoes" também libera');
});

test('sankhya: conferente consulta mas não grava; somente leitura não grava', { skip }, async () => {
    reiniciar({ perfil: { role: 'user', sector: 'conferente' } });
    assert.equal((await chamar(parceiros)).statusCode, 200);
    const r = await chamar(nota);
    assert.equal(r.statusCode, 403);
    assert.match(r.corpo.erro, /não pode gravar no Sankhya/);
    reiniciar({ tenant: { status: 'somente_leitura', podeGravar: false } });
    const r2 = await chamar(nota);
    assert.equal(r2.statusCode, 423);
    assert.match(r2.corpo.erro, /somente leitura/);
    reiniciar();
    const ok = await chamar(nota);
    assert.equal(ok.statusCode, 200);
    assert.ok(ok.corpo.responseBody.pk.NUNOTA.$);
});

test('sankhya: sessão expirada faz novo login e repete a chamada', { skip }, async () => {
    reiniciar();
    await chamar(parceiros); // garante token em cache
    const logins = f.logins().length;
    f.estado.expirarSessao = true;
    const r = await chamar(parceiros);
    assert.equal(r.statusCode, 200);
    assert.equal(f.logins().length, logins + 1, 'entrou de novo uma vez');
});

test('sankhya: erro do Sankhya vira mensagem em pt-BR (status 0, base64, HTTP 500)', { skip }, async () => {
    reiniciar();
    const msg = 'Parceiro 10 está inativo no cadastro.';
    f.estado.proxima.push({ http: 200, corpo: { status: '0', statusMessage: Buffer.from(msg, 'utf8').toString('base64') } });
    const r1 = await chamar(parceiros);
    assert.equal(r1.statusCode, 200);
    assert.equal(r1.corpo.status, '0', 'resposta original preservada');
    assert.equal(r1.corpo.erro, 'O Sankhya recusou: ' + msg);
    f.estado.proxima.push({ http: 500, corpo: { status: '0', statusMessage: 'NullPointerException' } });
    const r2 = await chamar(parceiros);
    assert.equal(r2.statusCode, 500);
    assert.match(r2.corpo.erro, /fora do ar ou com erro \(HTTP 500\)/);
    assert.equal(S.mensagemDoSankhya(200, { status: '1' }), '');
    assert.match(S.mensagemDoSankhya(403, {}), /recusou o acesso/);
});

test('sankhya: sem login do sistema dá 401 em pt-BR', { skip }, async () => {
    reiniciar();
    const r = await chamar(parceiros, { jwt: null });
    assert.equal(r.statusCode, 401);
    assert.match(r.corpo.erro, /Faça login/);
    const g = respostaFalsa();
    await S.default({ method: 'GET', headers: {} }, g);
    assert.equal(g.corpo.configurado, true);
});

test('sankhya: Sankhya fora do ar vira 502 com mensagem em pt-BR', { skip }, async () => {
    reiniciar();
    // o Supabase falso e o Sankhya falso são o mesmo servidor (fechar derrubaria o login
    // do sistema também): a falha de rede é simulada só nas chamadas ao Sankhya.
    const res = respostaFalsa();
    const antigo = globalThis.fetch;
    let n = 0;
    globalThis.fetch = async (url, op) => {
        if (String(url).includes('/gateway/') || String(url).includes('/login')) {
            n++;
            const e = new TypeError('fetch failed'); e.cause = { code: 'ECONNREFUSED' }; throw e;
        }
        return antigo(url, op);
    };
    try {
        S.default && (await S.default({ method: 'POST', headers: { authorization: 'Bearer ' + f.jwt() }, body: { ...parceiros } }, res));
    } finally { globalThis.fetch = antigo; }
    assert.ok(n >= 1);
    assert.equal(res.statusCode, 502);
    assert.match(res.corpo.erro, /O Sankhya não respondeu/);
});
