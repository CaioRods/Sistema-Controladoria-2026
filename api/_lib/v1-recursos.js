// =========================================================================
// API pública v1: catálogo de recursos e leitura paginada das tabelas da 009
//
// Cada recurso lê UMA tabela do modelo relacional (migração 009), sempre
// filtrada pela empresa do token, com paginação por cursor (keyset): a
// ordem é (atualizado_em, id) crescente, então "desde" + cursor servem para
// sincronizar sem perder nem repetir registro, mesmo com milhares de linhas
// gravadas no mesmo instante.
//
// Pasta "_lib": a Vercel não publica como função.
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

export const LIMITE_PADRAO = 50;
export const LIMITE_MAXIMO = 200;

// filtros: parâmetro da URL -> coluna da tabela
export const RECURSOS = {
  parceiros: { tabela: 'parceiros', filtros: { tipo: 'tipo', cnpj: 'cnpj' }, descricao: 'Fornecedores e transportadoras' },
  produtos: { tabela: 'produtos', filtros: { codigo: 'codigo', ean: 'ean', ncm: 'ncm' }, descricao: 'Produtos' },
  pedidos: { tabela: 'pedidos', itens: 'pedido_itens', filtros: { status: 'status', numero: 'numero' }, descricao: 'Pedidos de compra (com itens)' },
  notas: { tabela: 'notas_fiscais', itens: 'nota_itens', filtros: { status: 'status', chave: 'chave', numero: 'numero', emitente_cnpj: 'emitente_cnpj' }, descricao: 'Notas fiscais de entrada (com itens)' },
  caminhoes: { tabela: 'caminhoes', filtros: { status: 'status', placa: 'placa' }, descricao: 'Caminhões no pátio' },
  mapas: { tabela: 'mapas_cegos', itens: 'mapa_itens', filtros: { status: 'status', numero: 'numero', nf_numero: 'nf_numero' }, descricao: 'Mapas de conferência cega (com itens)' },
  'estoque/saldos': { tabela: 'estoque_saldos', tipo: 'saldos', filtros: { produto_id: 'produto_id', local_id: 'local_id' }, descricao: 'Saldo por produto e local' },
  'estoque/movimentos': { tabela: 'estoque_movimentos', tipo: 'movimentos', filtros: { produto_id: 'produto_id', local_id: 'local_id', tipo: 'tipo', origem: 'origem' }, descricao: 'Livro de entradas, saídas e ajustes' }
};

// Colunas internas que nunca saem pela API
const OCULTAS = ['tenant_id', 'hash'];
export function limparLinha(linha) {
  const o = {};
  for (const k of Object.keys(linha || {})) if (!OCULTAS.includes(k)) o[k] = linha[k];
  return o;
}

export class ErroApi extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---- cursor (base64url de JSON) -----------------------------------------
export function codificarCursor(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}
export function decodificarCursor(txt) {
  if (!txt) return null;
  try {
    const o = JSON.parse(Buffer.from(String(txt), 'base64url').toString('utf8'));
    if (!o || typeof o !== 'object') throw new Error('cursor');
    return o;
  } catch (e) {
    throw new ErroApi(400, 'Cursor inválido. Use o valor de "proximo_cursor" da página anterior.');
  }
}

// Valor entre aspas para o filtro "or" do PostgREST
const aspas = (v) => '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

export function lerParametros(query, recurso) {
  const q = query || {};
  const um = (v) => (Array.isArray(v) ? v[0] : v);
  let limite = LIMITE_PADRAO;
  if (um(q.limite) != null && um(q.limite) !== '') {
    limite = Number(um(q.limite));
    if (!Number.isInteger(limite) || limite < 1) throw new ErroApi(400, '"limite" deve ser um número inteiro de 1 a ' + LIMITE_MAXIMO + '.');
    limite = Math.min(limite, LIMITE_MAXIMO);
  }
  let desde = null;
  if (um(q.desde)) {
    const t = Date.parse(String(um(q.desde)));
    if (isNaN(t)) throw new ErroApi(400, '"desde" deve ser uma data ISO 8601 (ex.: 2026-12-01 ou 2026-12-01T08:00:00Z).');
    desde = new Date(t).toISOString();
  }
  const filtros = {};
  for (const [p, col] of Object.entries(recurso.filtros || {})) {
    const v = um(q[p]);
    if (v != null && v !== '') filtros[col] = String(v).slice(0, 200);
  }
  const incluirExcluidos = ['1', 'true', 'sim'].includes(String(um(q.incluir_excluidos) || '').toLowerCase());
  return { limite, desde, cursor: decodificarCursor(um(q.cursor)), filtros, incluirExcluidos };
}

// ---- leitura -------------------------------------------------------------
// Devolve { dados, proximo_cursor } ou lança o erro do Supabase (com .code).
export async function listarRecurso(sb, tenantId, nome, params) {
  const rec = RECURSOS[nome];
  if (rec.tipo === 'saldos') return listarSaldos(sb, tenantId, rec, params);
  if (rec.tipo === 'movimentos') return listarMovimentos(sb, tenantId, rec, params);

  let q = sb.from(rec.tabela).select('*').eq('tenant_id', tenantId);
  if (!params.incluirExcluidos) q = q.is('excluido_em', null);
  if (params.desde) q = q.gte('atualizado_em', params.desde);
  for (const [col, v] of Object.entries(params.filtros)) q = q.eq(col, v);
  const c = params.cursor;
  if (c) {
    if (typeof c.t !== 'string' || typeof c.i !== 'string') throw new ErroApi(400, 'Cursor inválido para este recurso.');
    q = q.or(`atualizado_em.gt.${aspas(c.t)},and(atualizado_em.eq.${aspas(c.t)},id.gt.${aspas(c.i)})`);
  }
  q = q.order('atualizado_em', { ascending: true }).order('id', { ascending: true }).limit(params.limite + 1);
  const r = await q;
  if (r.error) throw r.error;
  const linhas = r.data || [];
  const mais = linhas.length > params.limite;
  const pagina = linhas.slice(0, params.limite);
  const dados = pagina.map(limparLinha);
  if (rec.itens && dados.length) await anexarItens(sb, tenantId, rec.itens, dados);
  const ult = pagina[pagina.length - 1];
  return { dados, proximo_cursor: mais && ult ? codificarCursor({ t: ult.atualizado_em, i: String(ult.id) }) : null };
}

async function anexarItens(sb, tenantId, tabela, dados) {
  const ids = dados.map((d) => d.id);
  const r = await sb.from(tabela).select('*').eq('tenant_id', tenantId).in('pai_id', ids).order('seq', { ascending: true });
  if (r.error) {
    // tabela de itens com outro formato: devolve o cabeçalho sem os itens
    console.warn('[api/v1] itens de ' + tabela + ' não lidos:', r.error.message);
    return;
  }
  const por = new Map();
  for (const it of r.data || []) {
    const k = String(it.pai_id);
    if (!por.has(k)) por.set(k, []);
    por.get(k).push(limparLinha(it));
  }
  for (const d of dados) d.itens = por.get(String(d.id)) || [];
}

async function listarMovimentos(sb, tenantId, rec, params) {
  let q = sb.from(rec.tabela).select('*').eq('tenant_id', tenantId);
  if (params.desde) q = q.gte('quando', params.desde);
  for (const [col, v] of Object.entries(params.filtros)) q = q.eq(col, v);
  const c = params.cursor;
  if (c) {
    if (c.i == null || !/^\d+$/.test(String(c.i))) throw new ErroApi(400, 'Cursor inválido para este recurso.');
    q = q.gt('id', Number(c.i));
  }
  q = q.order('id', { ascending: true }).limit(params.limite + 1);
  const r = await q;
  if (r.error) throw r.error;
  const linhas = r.data || [];
  const mais = linhas.length > params.limite;
  const pagina = linhas.slice(0, params.limite);
  const ult = pagina[pagina.length - 1];
  return { dados: pagina.map(limparLinha), proximo_cursor: mais && ult ? codificarCursor({ i: String(ult.id) }) : null };
}

const LIMITE_SOMA = 20000;
async function listarSaldos(sb, tenantId, rec, params) {
  const c = params.cursor;
  let o = 0;
  if (c) {
    if (!Number.isInteger(c.o) || c.o < 0) throw new ErroApi(400, 'Cursor inválido para este recurso.');
    o = c.o;
  }
  let q = sb.from(rec.tabela).select('*').eq('tenant_id', tenantId);
  for (const [col, v] of Object.entries(params.filtros)) q = q.eq(col, v);
  q = q.order('produto_id', { ascending: true }).order('local_id', { ascending: true }).range(o, o + params.limite);
  const r = await q;
  let linhas;
  if (r.error) {
    // visão sem a coluna tenant_id: soma os movimentos da empresa aqui
    if (r.error.code !== '42703' && !/tenant_id/.test(String(r.error.message || ''))) throw r.error;
    linhas = (await somarMovimentos(sb, tenantId, params.filtros)).slice(o, o + params.limite + 1);
  } else {
    linhas = r.data || [];
  }
  const mais = linhas.length > params.limite;
  const pagina = linhas.slice(0, params.limite).map(limparLinha);
  return { dados: pagina, proximo_cursor: mais ? codificarCursor({ o: o + params.limite }) : null };
}

async function somarMovimentos(sb, tenantId, filtros) {
  const soma = new Map();
  let ultimo = 0;
  for (let lidos = 0; lidos < LIMITE_SOMA;) {
    let q = sb.from('estoque_movimentos').select('id, produto_id, local_id, quantidade').eq('tenant_id', tenantId);
    for (const [col, v] of Object.entries(filtros)) q = q.eq(col, v);
    const r = await q.gt('id', ultimo).order('id', { ascending: true }).limit(1000);
    if (r.error) throw r.error;
    const l = r.data || [];
    for (const m of l) {
      const k = String(m.produto_id) + '\u0000' + String(m.local_id == null ? '' : m.local_id);
      const s = soma.get(k) || { produto_id: m.produto_id, local_id: m.local_id == null ? null : m.local_id, saldo: 0 };
      s.saldo += Number(m.quantidade) || 0;
      soma.set(k, s);
      ultimo = Number(m.id);
    }
    lidos += l.length;
    if (l.length < 1000) break;
  }
  return [...soma.values()]
    .map((s) => ({ ...s, saldo: Math.round(s.saldo * 1e6) / 1e6 }))
    .sort((a, b) => String(a.produto_id).localeCompare(String(b.produto_id)) || String(a.local_id || '').localeCompare(String(b.local_id || '')));
}
