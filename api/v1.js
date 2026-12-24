import { contextoPorToken, adminClient, semMigracao, HttpError } from './_lib/tenant.js';
import { RECURSOS, LIMITE_MAXIMO, ErroApi, lerParametros, listarRecurso } from './_lib/v1-recursos.js';

// =========================================================================
// API pública de leitura, versão 1 (função da Vercel)
//
//   GET /api/v1/<recurso>?limite=50&cursor=...&desde=2026-12-01&<filtro>=...
//   Cabeçalho: Authorization: Bearer awk_<token da empresa>
//
// A Vercel reescreve /api/v1/(.*) para /api/v1?caminho=$1 (vercel.json).
// Recursos: parceiros, produtos, pedidos, notas, caminhoes, mapas,
// estoque/saldos, estoque/movimentos. GET /api/v1 lista os recursos.
//
// O token é criado pelo administrador na tela "API e webhooks" (migração
// 013); o banco guarda só o hash. Cada empresa enxerga só os próprios dados
// (o filtro tenant_id é posto aqui, com a chave de serviço).
//
// Respostas: 200 | 400 parâmetro | 401 token | 403 escopo/plano |
//            404 recurso | 405 método | 429 limite | 503 banco sem 009/013
// Documentação: docs/API.md e /api.json (OpenAPI 3.1).
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

function caminhoDe(req) {
  const q = req.query || {};
  let c = Array.isArray(q.caminho) ? q.caminho.join('/') : q.caminho;
  if (c == null) {
    const u = String(req.url || '');
    const m = u.match(/\/api\/v1\/?([^?#]*)/);
    c = m ? m[1] : '';
  }
  return String(c || '').replace(/^\/+|\/+$/g, '').toLowerCase();
}

function queryDe(req) {
  if (req.query && typeof req.query === 'object') return req.query;
  const u = String(req.url || '');
  const i = u.indexOf('?');
  return i < 0 ? {} : Object.fromEntries(new URLSearchParams(u.slice(i + 1)));
}

export function criarHandler({ sb = null, agora = null } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (req.method === 'OPTIONS') return res.status(204).end();
      if (req.method !== 'GET') return res.status(405).json({ erro: 'A API v1 é só de leitura: use GET.' });

      const cliente = sb || adminClient();
      const ctx = await contextoPorToken(req, 'leitura', { sb: cliente, agora: agora ? agora() : undefined });
      res.setHeader('X-RateLimit-Limit', String(ctx.limite.max));
      res.setHeader('X-RateLimit-Remaining', String(ctx.limite.restante));

      const caminho = caminhoDe(req);
      if (!caminho) {
        return res.status(200).json({
          versao: 1,
          empresa: ctx.tenant.slug,
          token: ctx.token.nome,
          limite_por_minuto: ctx.limite.max,
          recursos: Object.entries(RECURSOS).map(([nome, r]) => ({
            nome, caminho: '/api/v1/' + nome, descricao: r.descricao, filtros: Object.keys(r.filtros || {})
          })),
          paginacao: { limite_padrao: 50, limite_maximo: LIMITE_MAXIMO, cursor: 'proximo_cursor', desde: 'ISO 8601' },
          documentacao: '/api.json'
        });
      }

      const rec = RECURSOS[caminho];
      if (!rec) return res.status(404).json({ erro: 'Recurso não encontrado: ' + caminho + '. Use GET /api/v1 para ver a lista.' });

      const params = lerParametros(queryDe(req), rec);
      let pagina;
      try {
        pagina = await listarRecurso(cliente, ctx.tenant.id, caminho, params);
      } catch (e) {
        if (e instanceof ErroApi) throw e;
        if (semMigracao(e)) throw new HttpError(503, 'API disponível depois da atualização do banco (migração 009).');
        console.error('[api/v1]', caminho, e && e.message);
        throw new HttpError(502, 'Não foi possível ler os dados agora. Tente de novo.');
      }
      if (pagina.proximo_cursor) res.setHeader('X-AW-Proximo-Cursor', pagina.proximo_cursor);
      return res.status(200).json({
        recurso: caminho,
        limite: params.limite,
        quantidade: pagina.dados.length,
        proximo_cursor: pagina.proximo_cursor,
        dados: pagina.dados
      });
    } catch (e) {
      const status = (e && e.status) || 500;
      if (status === 429 && e.retryAfter) res.setHeader('Retry-After', String(e.retryAfter));
      if (status >= 500 && !(e instanceof HttpError)) console.error('[api/v1]', e && e.message);
      return res.status(status).json({ erro: (e && e.status && e.message) || 'Erro interno.' });
    }
  };
}

export default criarHandler();
