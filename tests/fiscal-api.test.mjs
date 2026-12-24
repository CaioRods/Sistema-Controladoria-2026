// api/nfe.js chamado direto no Node: modo simulado, permissões, configuração e
// provedor falso (sem rede). Desenvolvido por Caio Victor Rodrigues.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarHandler } from '../api/nfe.js';
import { HttpError } from '../api/_lib/tenant.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHAVE = '35261211222333000181550010000200011765432117';

function resposta() {
  const r = { statusCode: 0, corpo: null, cab: {} };
  r.status = (s) => { r.statusCode = s; return r; };
  r.json = (o) => { r.corpo = o; return r; };
  r.setHeader = (k, v) => { r.cab[k] = v; };
  return r;
}
const ctxBase = (o = {}) => ({ tenant: { id: 't1', modulos: ['*'], status: 'ativo' }, multiempresa: true, isAdmin: false, ...o });
async function chamar(handler, { metodo = 'GET', url = '/api/nfe', corpo } = {}) {
  const res = resposta();
  await handler({ method: metodo, url, headers: {}, body: corpo }, res);
  return res;
}

test('sem login: 401', async () => {
  const h = criarHandler({ contexto: async () => { throw new HttpError(401, 'Faça login no sistema.'); } });
  const r = await chamar(h, { url: '/api/nfe?acao=situacao' });
  assert.equal(r.statusCode, 401);
});

test('empresa sem o módulo portal-xml: 403', async () => {
  const h = criarHandler({ contexto: async () => ctxBase({ tenant: { id: 't1', modulos: ['patio'] } }), lerIntegracao: async () => null });
  const r = await chamar(h, { url: '/api/nfe?acao=situacao' });
  assert.equal(r.statusCode, 403);
});

test('modo simulado: situação, consulta e download das notas fictícias', async () => {
  const h = criarHandler({ contexto: async () => ctxBase(), lerIntegracao: async () => null, raiz: () => RAIZ });
  let r = await chamar(h, { url: '/api/nfe?acao=situacao' });
  assert.equal(r.statusCode, 200);
  assert.equal(r.corpo.modo, 'simulado');
  assert.equal(r.corpo.configurado, false);
  r = await chamar(h, { url: '/api/nfe?acao=consultar' });
  assert.equal(r.corpo.modo, 'simulado');
  assert.ok(r.corpo.notas.length >= 5);
  assert.ok(r.corpo.notas.every((n) => n.chave.length === 44 && !n.xml));
  r = await chamar(h, { url: '/api/nfe?acao=baixar&chave=' + CHAVE });
  assert.equal(r.statusCode, 200);
  assert.match(r.corpo.xml, /<infNFe/);
  r = await chamar(h, { url: '/api/nfe?acao=baixar&chave=35261211222333000181550010000999991765432117' });
  assert.equal(r.statusCode, 404);
  r = await chamar(h, { url: '/api/nfe?acao=baixar&chave=123' });
  assert.equal(r.statusCode, 400);
  assert.equal(r.cab['Cache-Control'], 'no-store');
});

test('configurar: só administrador, valida token e CNPJ, nunca devolve o token', async () => {
  let salvo;
  const deps = { lerIntegracao: async () => null, salvarIntegracao: async (c, d) => { salvo = d; } };
  let h = criarHandler({ ...deps, contexto: async () => ctxBase() });
  let r = await chamar(h, { metodo: 'PUT', url: '/api/nfe?acao=configurar', corpo: { token: 'abcdefghijklmnop' } });
  assert.equal(r.statusCode, 403);
  h = criarHandler({ ...deps, contexto: async () => ctxBase({ isAdmin: true }) });
  r = await chamar(h, { metodo: 'PUT', url: '/api/nfe?acao=configurar', corpo: { token: 'x' } });
  assert.equal(r.statusCode, 400);
  r = await chamar(h, { metodo: 'PUT', url: '/api/nfe?acao=configurar', corpo: { token: 'abcdefghijklmnop', cnpj: '123' } });
  assert.equal(r.statusCode, 400);
  r = await chamar(h, { metodo: 'PUT', url: '/api/nfe?acao=configurar', corpo: JSON.stringify({ token: 'abcdefghijklmnop', ambiente: 'homologacao', cnpj: '99.888.777/0001-66' }) });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(salvo, { config: { provedor: 'focus', ambiente: 'homologacao', cnpj: '99888777000166' }, segredo: { token: 'abcdefghijklmnop' } });
  assert.ok(!JSON.stringify(r.corpo).includes('abcdefghijklmnop'));
  const ro = criarHandler({ ...deps, contexto: async () => ctxBase({ isAdmin: true, tenant: { id: 't1', modulos: ['*'], status: 'somente_leitura' } }) });
  r = await chamar(ro, { metodo: 'PUT', url: '/api/nfe?acao=configurar', corpo: { token: 'abcdefghijklmnop' } });
  assert.equal(r.statusCode, 403);
  r = await chamar(h, { metodo: 'DELETE', url: '/api/nfe?acao=configurar' });
  assert.equal(r.statusCode, 200);
  assert.equal(salvo, null);
});

test('provedor configurado: chama a Focus com Basic e repassa lista e XML', async () => {
  const chamadas = [];
  const falso = async (url, op) => {
    chamadas.push({ url, auth: op.headers.Authorization });
    if (url.includes('.xml')) return { ok: true, status: 200, text: async () => '<nfeProc><NFe><infNFe Id="NFe' + CHAVE + '"/></NFe></nfeProc>' };
    return { ok: true, status: 200, headers: { get: (k) => (k === 'X-Max-Version' ? '42' : null) }, json: async () => [{ chave_nfe: CHAVE, numero: '20001', nome_emitente: 'FORNECEDOR', documento_emitente: '11222333000181', valor_total: '1472.00', situacao: 'autorizada', versao: 42 }] };
  };
  const h = criarHandler({
    contexto: async () => ctxBase(),
    lerIntegracao: async () => ({ config: { ambiente: 'homologacao', cnpj: '99888777000166' }, segredo: { token: 'TOKEN-TESTE-123' } }),
    fetch: falso
  });
  let r = await chamar(h, { url: '/api/nfe?acao=consultar&versao=10' });
  assert.equal(r.statusCode, 200);
  assert.equal(r.corpo.modo, 'focus');
  assert.equal(r.corpo.versao, 42);
  assert.equal(r.corpo.notas[0].valor, 1472);
  assert.equal(chamadas[0].url, 'https://homologacao.focusnfe.com.br/v2/nfes_recebidas?cnpj=99888777000166&versao=10');
  assert.equal(chamadas[0].auth, 'Basic ' + Buffer.from('TOKEN-TESTE-123:').toString('base64'));
  r = await chamar(h, { url: '/api/nfe?acao=baixar&chave=' + CHAVE });
  assert.equal(r.statusCode, 200);
  assert.match(r.corpo.xml, /infNFe/);
  assert.ok(!JSON.stringify(r.corpo).includes('TOKEN-TESTE'));
});

test('provedor recusa o token ou fica fora do ar: mensagens claras', async () => {
  const cfg = async () => ({ config: { cnpj: '99888777000166' }, segredo: { token: 'TOKEN-TESTE-123' } });
  let h = criarHandler({ contexto: async () => ctxBase(), lerIntegracao: cfg, fetch: async () => ({ ok: false, status: 401 }) });
  let r = await chamar(h, { url: '/api/nfe?acao=consultar' });
  assert.equal(r.statusCode, 502);
  assert.match(r.corpo.erro, /token/);
  h = criarHandler({ contexto: async () => ctxBase(), lerIntegracao: cfg, fetch: async () => { throw new Error('rede'); } });
  r = await chamar(h, { url: '/api/nfe?acao=baixar&chave=' + CHAVE });
  assert.equal(r.statusCode, 504);
  r = await chamar(h, { url: '/api/nfe?acao=xyz' });
  assert.equal(r.statusCode, 400);
});
