import { getContext, adminClient, temModulo, podeGravar, cifrar, decifrar, semMigracao, lerCorpo, bearer, responderErro, HttpError } from './_lib/tenant.js';

// =========================================================================
// Ponte com a API do Sankhya (função da Vercel)
//
// O navegador nunca vê as chaves do Sankhya: ele manda o serviço que quer
// chamar e o token de login do Supabase; esta função confere o login, a
// empresa e o perfil, entra no Sankhya com as chaves DA EMPRESA e repassa.
//
// Quem pode:
//   - consultar (loadRecords): qualquer usuário ativo da empresa;
//   - gravar no ERP (saveRecord, incluirNota): administrador, encarregado ou
//     setores de SANKHYA_SETORES_ESCRITA (padrão "recebimento"), com a
//     empresa em dia (não em somente leitura);
//   - a empresa precisa ter o módulo "sankhya" (ou "integracoes") no plano.
//
// Credenciais por empresa (migração 005, tabela integracoes, cifradas com
// INTEGRACAO_CHAVE). A empresa padrão (Wilson) continua podendo usar as
// variáveis de ambiente abaixo; outra empresa NUNCA usa as da Wilson.
//   SANKHYA_BASE_URL       padrão https://api.sankhya.com.br
//   Login por token (API Gateway):
//     SANKHYA_TOKEN, SANKHYA_APPKEY, SANKHYA_USER, SANKHYA_PASSWORD
//   ou OAuth 2 (client credentials):
//     SANKHYA_CLIENT_ID, SANKHYA_CLIENT_SECRET, SANKHYA_X_TOKEN
//   VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY  (para conferir o login)
//   SUPABASE_SERVICE_ROLE_KEY, INTEGRACAO_CHAVE (credenciais por empresa)
//
// Métodos:
//   GET     situação (com login: da empresa; sem login: só se há chaves no servidor)
//   POST    { serviceName, requestBody }  -> repassa ao Sankhya
//   PUT     { base_url?, credenciais: { token, appkey, user, password } |
//             { client_id, client_secret, x_token? } }  (administrador)
//   DELETE  apaga as credenciais da empresa (administrador)
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const BASE_ENV = (process.env.SANKHYA_BASE_URL || 'https://api.sankhya.com.br').replace(/\/+$/, '');

// Só estes serviços podem passar pela ponte
const SERVICOS = {
  'CRUDServiceProvider.loadRecords': { escrita: false, entidades: ['Parceiro', 'Produto', 'Veiculo', 'CabecalhoNota', 'ItemNota', 'Empresa', 'TipoOperacao', 'Volume'] },
  'CRUDServiceProvider.saveRecord': { escrita: true, entidades: ['Parceiro', 'Produto', 'Veiculo'] },
  'CACSP.incluirNota': { escrita: true }
};
const SETORES_ESCRITA = (process.env.SANKHYA_SETORES_ESCRITA || 'recebimento').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

const cacheTokens = new Map(); // empresa -> { token, expira }

function credenciaisDoAmbiente() {
  const e = process.env;
  if (e.SANKHYA_CLIENT_ID && e.SANKHYA_CLIENT_SECRET) {
    return { client_id: e.SANKHYA_CLIENT_ID, client_secret: e.SANKHYA_CLIENT_SECRET, x_token: e.SANKHYA_X_TOKEN || '', base: BASE_ENV, origem: 'servidor' };
  }
  if (e.SANKHYA_TOKEN && e.SANKHYA_APPKEY && e.SANKHYA_USER && e.SANKHYA_PASSWORD) {
    return { token: e.SANKHYA_TOKEN, appkey: e.SANKHYA_APPKEY, user: e.SANKHYA_USER, password: e.SANKHYA_PASSWORD, base: BASE_ENV, origem: 'servidor' };
  }
  return null;
}
const ehPadrao = (ctx) => !ctx.multiempresa || ctx.tenant.padrao === true;
const chaveCache = (ctx) => (ctx.tenant && ctx.tenant.id) || 'padrao';

async function credenciaisDaEmpresa(ctx) {
  if (ctx.multiempresa && ctx.tenant.id) {
    let r = null;
    try {
      r = await adminClient().from('integracoes').select('config, segredo, ativo')
        .eq('tenant_id', ctx.tenant.id).eq('tipo', 'sankhya').maybeSingle();
    } catch (e) {
      if (!(e instanceof HttpError) || !ehPadrao(ctx)) throw e; // sem chave de serviço: a Wilson ainda usa o ambiente
    }
    if (r && r.error && !semMigracao(r.error)) throw new HttpError(502, 'Não foi possível ler as credenciais da empresa.');
    if (r && !r.error && r.data && r.data.ativo && r.data.segredo) {
      const c = decifrar(r.data.segredo);
      const base = String((r.data.config && r.data.config.base_url) || BASE_ENV).replace(/\/+$/, '');
      return Object.assign({}, c, { base, origem: 'empresa' });
    }
  }
  return ehPadrao(ctx) ? credenciaisDoAmbiente() : null;
}

async function entrarNoSankhya(cred, chave) {
  const c = cacheTokens.get(chave);
  if (c && c.token && Date.now() < c.expira) return c.token;
  let token = null, expira = 0;
  if (cred.client_id) {
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: cred.client_id, client_secret: cred.client_secret });
    const r = await fetch(`${cred.base}/authenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cred.x_token ? { 'X-Token': cred.x_token } : {}) },
      body
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new HttpError(502, 'Sankhya recusou o login OAuth (' + r.status + ')');
    token = j.access_token;
    expira = Date.now() + Math.max(60, (j.expires_in || 600) - 60) * 1000;
  } else {
    const r = await fetch(`${cred.base}/login`, {
      method: 'POST',
      headers: { token: cred.token, appkey: cred.appkey, username: cred.user, password: cred.password }
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.bearerToken) throw new HttpError(502, 'Sankhya recusou o login (' + r.status + ')');
    token = j.bearerToken;
    expira = Date.now() + 10 * 60 * 1000;
  }
  cacheTokens.set(chave, { token, expira });
  return token;
}

function podeEscrever(ctx) {
  if (ctx.isAdmin) return true;
  const p = ctx.profile || {};
  return p.role === 'Encarregado' || SETORES_ESCRITA.includes(String(p.sector || '').toLowerCase());
}

function validarCredenciais(c) {
  if (!c || typeof c !== 'object') throw new HttpError(400, 'Mande "credenciais".');
  const s = (v) => String(v == null ? '' : v).trim().slice(0, 500);
  if (c.client_id || c.client_secret) {
    if (!s(c.client_id) || !s(c.client_secret)) throw new HttpError(400, 'OAuth: informe client_id e client_secret.');
    return { client_id: s(c.client_id), client_secret: s(c.client_secret), x_token: s(c.x_token) };
  }
  if (!s(c.token) || !s(c.appkey) || !s(c.user) || !s(c.password)) throw new HttpError(400, 'Informe token, appkey, user e password do Sankhya.');
  return { token: s(c.token), appkey: s(c.appkey), user: s(c.user), password: s(c.password) };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      if (!bearer(req)) return res.status(200).json({ configurado: !!credenciaisDoAmbiente(), base: BASE_ENV });
      const ctx = await getContext(req);
      const cred = await credenciaisDaEmpresa(ctx).catch(() => null);
      return res.status(200).json({
        configurado: !!cred, origem: cred ? cred.origem : null, base: cred ? cred.base : BASE_ENV,
        modulo: temModulo(ctx.tenant, 'sankhya') || temModulo(ctx.tenant, 'integracoes'),
        podeEscrever: podeEscrever(ctx) && podeGravar(ctx.tenant), empresa: ctx.tenant.slug
      });
    }

    if (req.method === 'PUT' || req.method === 'DELETE') {
      const ctx = await getContext(req);
      if (!ctx.isAdmin) throw new HttpError(403, 'Só o administrador da empresa configura o Sankhya.');
      if (!ctx.multiempresa || !ctx.tenant.id) throw new HttpError(409, 'Aplique as migrações 004 e 005 para guardar credenciais por empresa. Até lá, use as variáveis da Vercel.');
      if (!podeGravar(ctx.tenant)) throw new HttpError(423, 'Empresa em modo somente leitura.');
      const sb = adminClient();
      if (req.method === 'DELETE') {
        const r = await sb.from('integracoes').delete().eq('tenant_id', ctx.tenant.id).eq('tipo', 'sankhya');
        if (r.error) throw new HttpError(semMigracao(r.error) ? 409 : 502, semMigracao(r.error) ? 'Aplique a migração 005.' : r.error.message);
        cacheTokens.delete(chaveCache(ctx));
        return res.status(200).json({ ok: true });
      }
      const body = lerCorpo(req);
      const cred = validarCredenciais(body.credenciais);
      const base = String(body.base_url || BASE_ENV).trim();
      if (!/^https:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i.test(base)) throw new HttpError(400, 'Endereço do Sankhya inválido (use https://...).');
      const r = await sb.from('integracoes').upsert({
        tenant_id: ctx.tenant.id, tipo: 'sankhya', config: { base_url: base.replace(/\/+$/, '') }, segredo: cifrar(cred), ativo: true
      }, { onConflict: 'tenant_id,tipo' });
      if (r.error) throw new HttpError(semMigracao(r.error) ? 409 : 502, semMigracao(r.error) ? 'Aplique a migração 005.' : r.error.message);
      cacheTokens.delete(chaveCache(ctx));
      return res.status(200).json({ ok: true });
    }

    if (req.method !== 'POST') return res.status(405).json({ erro: 'Use GET, POST, PUT ou DELETE.' });

    const ctx = await getContext(req);
    if (!temModulo(ctx.tenant, 'sankhya') && !temModulo(ctx.tenant, 'integracoes')) {
      throw new HttpError(403, 'A integração com o Sankhya não faz parte do plano desta empresa.');
    }

    const body = lerCorpo(req);
    const { serviceName, requestBody } = body;
    const regra = SERVICOS[serviceName];
    if (!regra) return res.status(400).json({ erro: 'Serviço não permitido: ' + serviceName });
    if (regra.entidades) {
      const ent = requestBody && requestBody.dataSet && requestBody.dataSet.rootEntity;
      if (!regra.entidades.includes(ent)) return res.status(400).json({ erro: 'Entidade não permitida: ' + ent });
    }
    if (regra.escrita) {
      if (!podeEscrever(ctx)) throw new HttpError(403, 'Seu perfil não pode gravar no Sankhya. Peça ao administrador.');
      if (!podeGravar(ctx.tenant)) throw new HttpError(423, 'Empresa em modo somente leitura: nada foi enviado ao Sankhya.');
    }

    const cred = await credenciaisDaEmpresa(ctx);
    if (!cred) return res.status(503).json({ erro: 'As chaves do Sankhya desta empresa não estão configuradas.' });

    const chave = chaveCache(ctx);
    const chamar = async (token) => fetch(`${cred.base}/gateway/v1/mge/service.sbr?serviceName=${encodeURIComponent(serviceName)}&outputType=json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ serviceName, requestBody })
    });
    let r = await chamar(await entrarNoSankhya(cred, chave));
    if (r.status === 401) { cacheTokens.delete(chave); r = await chamar(await entrarNoSankhya(cred, chave)); }
    const j = await r.json().catch(() => ({ status: '0', statusMessage: 'Resposta inválida do Sankhya' }));
    const erro = mensagemDoSankhya(r.status, j);
    if (erro) j.erro = erro; // o front mostra "erro" (pt-BR); status/statusMessage continuam iguais
    return res.status(r.ok ? 200 : r.status).json(j);
  } catch (e) {
    if (e instanceof HttpError) return responderErro(res, e);
    return res.status(502).json({ erro: mensagemDeRede(e) });
  }
}

// ---- mensagens em pt-BR ---------------------------------------------------
// O Sankhya às vezes manda statusMessage em base64; decodifica quando for texto legível.
export function textoDoSankhya(msg) {
  const s = String(msg == null ? '' : msg).trim();
  if (s.length > 16 && /^[A-Za-z0-9+/=]+$/.test(s)) {
    try {
      const d = Buffer.from(s, 'base64').toString('utf8');
      if (d && !/[\u0000-\u0008\u000e-\u001f\ufffd]/.test(d)) return d.trim();
    } catch (e) { /* não era base64 */ }
  }
  return s;
}

export function mensagemDoSankhya(http, j) {
  const detalhe = textoDoSankhya(j && j.statusMessage).slice(0, 400);
  if (http === 401 || http === 403) return 'O Sankhya recusou o acesso (login expirado ou usuário sem permissão).' + (detalhe ? ' Detalhe: ' + detalhe : '');
  if (http === 404) return 'Serviço não encontrado no Sankhya (confira o endereço da API).';
  if (http === 429) return 'O Sankhya pediu para esperar (muitas chamadas). Tente de novo em um minuto.';
  if (http >= 500) return 'O Sankhya está fora do ar ou com erro (HTTP ' + http + '). Tente de novo em alguns minutos.' + (detalhe ? ' Detalhe: ' + detalhe : '');
  if (http >= 400) return 'O Sankhya recusou o pedido (HTTP ' + http + ').' + (detalhe ? ' Detalhe: ' + detalhe : '');
  if (j && j.status !== undefined && String(j.status) !== '1') {
    if (String(j.status) === '3') return 'A sessão no Sankhya expirou. Tente de novo.';
    return 'O Sankhya recusou: ' + (detalhe || 'erro sem mensagem.');
  }
  return '';
}

function mensagemDeRede(e) {
  const c = (e && (e.code || (e.cause && e.cause.code))) || '';
  if (/ENOTFOUND|EAI_AGAIN/.test(c)) return 'Endereço do Sankhya não encontrado. Confira o endereço da API na configuração.';
  if (/ECONNREFUSED|ECONNRESET|UND_ERR_SOCKET/.test(c)) return 'O Sankhya não respondeu (conexão recusada). Confira se o servidor está no ar.';
  if (/ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|ABORT/i.test(c)) return 'O Sankhya demorou demais para responder. Tente de novo.';
  if (/CERT|SSL|TLS/i.test(c)) return 'Certificado HTTPS do Sankhya inválido.';
  return 'Não foi possível falar com o Sankhya. Tente de novo em alguns minutos.';
}
