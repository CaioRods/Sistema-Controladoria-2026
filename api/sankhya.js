import { createClient } from '@supabase/supabase-js';

// =========================================================================
// Ponte com a API do Sankhya (função da Vercel)
//
// O navegador nunca vê as chaves do Sankhya: ele manda o serviço que quer
// chamar e o token de login do Supabase; esta função confere o login,
// entra no Sankhya com as chaves do servidor e repassa a chamada.
//
// Variáveis de ambiente (Vercel > Settings > Environment Variables):
//   SANKHYA_BASE_URL       padrão https://api.sankhya.com.br
//   Login por token (API Gateway):
//     SANKHYA_TOKEN, SANKHYA_APPKEY, SANKHYA_USER, SANKHYA_PASSWORD
//   ou OAuth 2 (client credentials):
//     SANKHYA_CLIENT_ID, SANKHYA_CLIENT_SECRET, SANKHYA_X_TOKEN
//   VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY  (já existem, para conferir o login)
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const BASE = (process.env.SANKHYA_BASE_URL || 'https://api.sankhya.com.br').replace(/\/+$/, '');

// Só estes serviços podem passar pela ponte
const SERVICOS = {
  'CRUDServiceProvider.loadRecords': { entidades: ['Parceiro', 'Produto', 'Veiculo', 'CabecalhoNota', 'ItemNota', 'Empresa', 'TipoOperacao', 'Volume'] },
  'CRUDServiceProvider.saveRecord': { entidades: ['Parceiro', 'Produto', 'Veiculo'] },
  'CACSP.incluirNota': {}
};

let cache = { token: null, expira: 0 };

function configurado() {
  return !!((process.env.SANKHYA_TOKEN && process.env.SANKHYA_APPKEY && process.env.SANKHYA_USER && process.env.SANKHYA_PASSWORD)
    || (process.env.SANKHYA_CLIENT_ID && process.env.SANKHYA_CLIENT_SECRET));
}

async function entrarNoSankhya() {
  if (cache.token && Date.now() < cache.expira) return cache.token;
  let token = null;
  if (process.env.SANKHYA_CLIENT_ID) {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.SANKHYA_CLIENT_ID,
      client_secret: process.env.SANKHYA_CLIENT_SECRET
    });
    const r = await fetch(`${BASE}/authenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(process.env.SANKHYA_X_TOKEN ? { 'X-Token': process.env.SANKHYA_X_TOKEN } : {}) },
      body
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new Error('Sankhya recusou o login OAuth (' + r.status + ')');
    token = j.access_token;
    cache = { token, expira: Date.now() + Math.max(60, (j.expires_in || 600) - 60) * 1000 };
  } else {
    const r = await fetch(`${BASE}/login`, {
      method: 'POST',
      headers: {
        token: process.env.SANKHYA_TOKEN,
        appkey: process.env.SANKHYA_APPKEY,
        username: process.env.SANKHYA_USER,
        password: process.env.SANKHYA_PASSWORD
      }
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.bearerToken) throw new Error('Sankhya recusou o login (' + r.status + ')');
    token = j.bearerToken;
    cache = { token, expira: Date.now() + 10 * 60 * 1000 };
  }
  return token;
}

async function usuarioLogado(req) {
  const auth = req.headers.authorization || '';
  const jwt = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!jwt) return null;
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await sb.auth.getUser(jwt);
  return error ? null : data.user;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    return res.status(200).json({ configurado: configurado(), base: BASE });
  }
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Use POST.' });

  const user = await usuarioLogado(req);
  if (!user) return res.status(401).json({ erro: 'Faça login no sistema.' });
  if (!configurado()) return res.status(503).json({ erro: 'As chaves do Sankhya não estão configuradas no servidor.' });

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const { serviceName, requestBody } = body;
  const regra = SERVICOS[serviceName];
  if (!regra) return res.status(400).json({ erro: 'Serviço não permitido: ' + serviceName });
  if (regra.entidades) {
    const ent = requestBody && requestBody.dataSet && requestBody.dataSet.rootEntity;
    if (!regra.entidades.includes(ent)) return res.status(400).json({ erro: 'Entidade não permitida: ' + ent });
  }

  try {
    const chamar = async (token) => fetch(`${BASE}/gateway/v1/mge/service.sbr?serviceName=${encodeURIComponent(serviceName)}&outputType=json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ serviceName, requestBody })
    });
    let r = await chamar(await entrarNoSankhya());
    if (r.status === 401) { cache = { token: null, expira: 0 }; r = await chamar(await entrarNoSankhya()); }
    const j = await r.json().catch(() => ({ status: '0', statusMessage: 'Resposta inválida do Sankhya' }));
    return res.status(r.ok ? 200 : r.status).json(j);
  } catch (e) {
    return res.status(502).json({ erro: e.message });
  }
}
