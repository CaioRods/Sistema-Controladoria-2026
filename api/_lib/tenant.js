import { createClient } from '@supabase/supabase-js';
import crypto from 'crypto';

// =========================================================================
// Empresa (multiempresa) nas funções da Vercel
//
//   getContext(req) -> { user, profile, tenant, isAdmin, isPlatformAdmin,
//                        multiempresa, sb, jwt }
//     Confere o login do Supabase (JWT do cabeçalho Authorization), o perfil
//     ativo e a empresa do usuário (função tenant_atual da migração 004).
//     Sem a 004 no banco: empresa padrão (Wilson), como sempre foi.
//     Lança HttpError(401/403) quando não pode seguir.
//
//   tenantPorToken(token) -> { tenant, multiempresa }   (entrada do Sankhya)
//   cifrar(obj) / decifrar(texto)                       (credenciais por empresa)
//
// Variáveis: VITE_SUPABASE_URL (ou SUPABASE_URL), VITE_SUPABASE_ANON_KEY
// (ou SUPABASE_ANON_KEY), SUPABASE_SERVICE_ROLE_KEY (só servidor),
// SUPABASE_JWT_SECRET (opcional: confere o JWT sem ir ao Supabase),
// INTEGRACAO_CHAVE (cifra as credenciais), INTEGRACAO_TOKEN (Wilson).
//
// Pasta "_lib": a Vercel não publica como função (começa com "_").
// =========================================================================

export const TENANT_PADRAO = Object.freeze({
  id: null, slug: 'wilson', nome: 'Alimentos Wilson', status: 'ativo', plano: 'corporativo',
  modulos: ['*'], limites: {}, marca: {}, padrao: true, podeGravar: true, isSuperAdmin: false
});

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function env() {
  return {
    url: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '',
    anon: process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '',
    service: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    jwtSecret: process.env.SUPABASE_JWT_SECRET || ''
  };
}

const opcoes = { auth: { persistSession: false, autoRefreshToken: false } };

// Cliente com a chave de serviço (ignora RLS: filtre SEMPRE pela empresa)
export function adminClient() {
  const e = env();
  if (!e.url || !e.service) throw new HttpError(503, 'Servidor sem as variáveis do Supabase.');
  return createClient(e.url, e.service, opcoes);
}

// Cliente "como o usuário": as regras de acesso (RLS) valem
export function userClient(jwt) {
  const e = env();
  if (!e.url || !e.anon) throw new HttpError(503, 'Servidor sem as variáveis do Supabase.');
  return createClient(e.url, e.anon, { ...opcoes, global: { headers: { Authorization: 'Bearer ' + jwt } } });
}

export function bearer(req) {
  const h = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

export function lerCorpo(req) {
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body || '{}'); } catch (e) { throw new HttpError(400, 'Corpo inválido (JSON).'); }
  }
  return req.body || {};
}

// Função/tabela da migração ainda não existe no banco
export function semMigracao(err) {
  if (!err) return false;
  return ['PGRST202', 'PGRST205', '42883', '42P01', '42703'].includes(err.code)
    || /could not find the (function|table)|does not exist|schema cache/i.test(String(err.message || ''));
}

// ---- JWT HS256 local (opcional) -----------------------------------------
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
function verificarJwtLocal(jwt, secret) {
  const partes = String(jwt).split('.');
  if (partes.length !== 3) return null;
  let head, body;
  try {
    head = JSON.parse(Buffer.from(partes[0], 'base64url').toString('utf8'));
    body = JSON.parse(Buffer.from(partes[1], 'base64url').toString('utf8'));
  } catch (e) { return null; }
  if (!head || head.alg !== 'HS256') return undefined; // outro algoritmo: confere no Supabase
  const esperado = b64url(crypto.createHmac('sha256', secret).update(partes[0] + '.' + partes[1]).digest());
  if (!iguais(esperado, partes[2])) return null;
  if (!body.sub || (body.exp && body.exp * 1000 < Date.now()) || body.role !== 'authenticated') return null;
  return { id: body.sub, email: body.email || '', app_metadata: body.app_metadata || {}, user_metadata: body.user_metadata || {} };
}

async function usuarioDoJwt(jwt) {
  const e = env();
  if (e.jwtSecret) {
    const u = verificarJwtLocal(jwt, e.jwtSecret);
    if (u) return u;
    if (u === null) return null;
  }
  if (!e.url || !e.anon) throw new HttpError(503, 'Servidor sem as variáveis do Supabase.');
  const sb = createClient(e.url, e.anon, opcoes);
  const { data, error } = await sb.auth.getUser(jwt);
  return error || !data ? null : data.user;
}

// ---- Contexto do usuário logado -----------------------------------------
export async function getContext(req) {
  const jwt = bearer(req);
  if (!jwt) throw new HttpError(401, 'Faça login no sistema.');
  const user = await usuarioDoJwt(jwt);
  if (!user) throw new HttpError(401, 'Sessão expirada. Entre novamente.');

  const sb = userClient(jwt);
  const { data: profile, error: pErr } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (pErr && !semMigracao(pErr)) throw new HttpError(502, 'Não foi possível ler o perfil.');

  let tenant = null, multiempresa = false;
  const r = await sb.rpc('tenant_atual');
  if (r.error) {
    if (!semMigracao(r.error)) throw new HttpError(502, 'Não foi possível ler a empresa.');
    tenant = { ...TENANT_PADRAO };
  } else {
    multiempresa = true;
    tenant = r.data || null;
  }

  const isPlatformAdmin = !!(tenant && tenant.isSuperAdmin);
  if (!isPlatformAdmin && (!profile || !profile.active)) throw new HttpError(403, 'Conta desativada ou sem perfil.');
  if (!tenant) throw new HttpError(403, 'Usuário sem empresa.');
  if (tenant.status === 'suspenso' && !isPlatformAdmin && !(profile && profile.role === 'admin')) {
    throw new HttpError(403, 'O acesso desta empresa está suspenso.');
  }

  return {
    user, profile: profile || null, tenant, multiempresa, sb, jwt,
    isAdmin: isPlatformAdmin || !!(profile && profile.role === 'admin'),
    isPlatformAdmin
  };
}

export function temModulo(tenant, id) {
  const m = (tenant && Array.isArray(tenant.modulos)) ? tenant.modulos : ['*'];
  return m.includes('*') || m.includes(id);
}

export function podeGravar(tenant) {
  if (!tenant) return false;
  if (tenant.podeGravar === false) return false;
  return !['somente_leitura', 'suspenso'].includes(tenant.status);
}

// ---- Tokens e segredos ---------------------------------------------------
export function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

// Comparação em tempo constante (não revela quantos caracteres acertou)
export function iguais(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  if (x.length !== y.length) { crypto.timingSafeEqual(x, x); return false; }
  return crypto.timingSafeEqual(x, y);
}

// Empresa dona de um token de integração.
//   1. Token cadastrado na tabela integracoes (migração 005): a empresa dele.
//   2. Token da variável INTEGRACAO_TOKEN: a empresa padrão (Wilson), como hoje.
export async function tenantPorToken(token) {
  if (!token) return null;
  const sb = adminClient();
  let multiempresa = true;
  const r = await sb.from('integracoes').select('tenant_id, ativo, tenants(id, slug, nome, status, padrao)')
    .eq('tipo', 'entrada').eq('token_hash', tokenHash(token)).maybeSingle();
  if (r.error && !semMigracao(r.error)) throw new HttpError(502, 'Não foi possível conferir o token.');
  if (!r.error && r.data && r.data.ativo && r.data.tenants) {
    return { tenant: r.data.tenants, multiempresa: true };
  }
  const esperado = process.env.INTEGRACAO_TOKEN || '';
  if (!esperado || !iguais(token, esperado)) return null;
  const t = await sb.from('tenants').select('id, slug, nome, status, padrao').eq('padrao', true).maybeSingle();
  if (t.error) {
    if (!semMigracao(t.error)) throw new HttpError(502, 'Não foi possível ler a empresa padrão.');
    multiempresa = false;
    return { tenant: { ...TENANT_PADRAO }, multiempresa };
  }
  return { tenant: t.data || { ...TENANT_PADRAO }, multiempresa: !!t.data };
}

// AES-256-GCM. A chave vem de INTEGRACAO_CHAVE (qualquer texto longo; é derivada por SHA-256).
function chave() {
  const k = process.env.INTEGRACAO_CHAVE || '';
  if (k.length < 16) throw new HttpError(503, 'Servidor sem a variável INTEGRACAO_CHAVE (mínimo 16 caracteres).');
  return crypto.createHash('sha256').update(k, 'utf8').digest();
}
export function cifrar(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave(), iv);
  const dados = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return 'v1:' + iv.toString('base64') + ':' + c.getAuthTag().toString('base64') + ':' + dados.toString('base64');
}
export function decifrar(texto) {
  const p = String(texto || '').split(':');
  if (p.length !== 4 || p[0] !== 'v1') throw new HttpError(500, 'Credencial guardada em formato desconhecido.');
  const d = crypto.createDecipheriv('aes-256-gcm', chave(), Buffer.from(p[1], 'base64'));
  d.setAuthTag(Buffer.from(p[2], 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(p[3], 'base64')), d.final()]).toString('utf8'));
}

export function responderErro(res, e) {
  const status = (e && e.status) || 500;
  return res.status(status).json({ erro: (e && e.message) || 'Erro interno.' });
}

// ---- API pública: token de leitura (migração 013) -----------------------
//   contextoPorToken(req, escopo = 'leitura', { sb, agora } = {})
//     -> { tenant, token: { id, nome, escopos, uso }, limite: { max, restante } }
//   Cabeçalho "Authorization: Bearer awk_...". Confere o hash na tabela
//   api_tokens (função api_token_autenticar), a revogação, o escopo, o
//   módulo "api" do plano e o limite de LIMITE_API_MINUTO requisições por
//   minuto por token (memória desta instância + contador no banco, que vale
//   entre instâncias da Vercel). Sem a 013: HttpError 503.
export const LIMITE_API_MINUTO = 120;
const usoApiMemoria = new Map(); // token_id -> { minuto, n }

export function contarUsoMemoria(tokenId, agora = Date.now()) {
  const minuto = Math.floor(agora / 60000);
  const u = usoApiMemoria.get(tokenId);
  if (!u || u.minuto !== minuto) {
    usoApiMemoria.set(tokenId, { minuto, n: 1 });
    if (usoApiMemoria.size > 5000) {
      for (const [k, v] of usoApiMemoria) if (v.minuto !== minuto) usoApiMemoria.delete(k);
    }
    return 1;
  }
  u.n += 1;
  return u.n;
}

export async function contextoPorToken(req, escopo = 'leitura', opcoesCtx = {}) {
  const token = bearer(req);
  if (!token) throw new HttpError(401, 'Envie o token da API no cabeçalho Authorization: Bearer awk_...');
  if (!/^awk_[0-9a-f]{64}$/.test(token)) throw new HttpError(401, 'Token da API inválido.');
  const sb = opcoesCtx.sb || adminClient();
  const r = await sb.rpc('api_token_autenticar', { p_hash: tokenHash(token) });
  if (r.error) {
    if (semMigracao(r.error)) throw new HttpError(503, 'API disponível depois da atualização do banco (migração 013).');
    throw new HttpError(502, 'Não foi possível conferir o token.');
  }
  const t = r.data;
  if (!t || !t.id) throw new HttpError(401, 'Token da API inválido.');
  if (t.revogado) throw new HttpError(401, 'Este token foi revogado. Peça um novo ao administrador da empresa.');
  const escopos = Array.isArray(t.escopos) ? t.escopos : [];
  if (escopo && !escopos.includes(escopo)) throw new HttpError(403, 'Este token não tem o escopo "' + escopo + '".');
  const tenant = t.tenant || null;
  if (!tenant || !tenant.id) throw new HttpError(401, 'Token sem empresa.');
  if (!temModulo(tenant, 'api')) throw new HttpError(403, 'A API não faz parte do plano desta empresa.');
  if (tenant.status === 'suspenso') throw new HttpError(403, 'O acesso desta empresa está suspenso.');
  const usoMem = contarUsoMemoria(t.id, opcoesCtx.agora);
  const uso = Math.max(usoMem, Number(t.uso_minuto) || 0);
  if (uso > LIMITE_API_MINUTO) {
    const e = new HttpError(429, 'Limite de ' + LIMITE_API_MINUTO + ' requisições por minuto atingido. Espere um pouco.');
    e.retryAfter = 60 - Math.floor(((opcoesCtx.agora || Date.now()) / 1000) % 60);
    throw e;
  }
  return {
    tenant,
    token: { id: t.id, nome: t.nome || '', escopos, uso },
    limite: { max: LIMITE_API_MINUTO, restante: Math.max(0, LIMITE_API_MINUTO - uso) }
  };
}
