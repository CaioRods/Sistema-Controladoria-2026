import crypto from 'crypto';
import { adminClient, tenantPorToken, getContext, tokenHash, semMigracao, podeGravar, lerCorpo, responderErro, HttpError } from './_lib/tenant.js';

// =========================================================================
// Entrada de dados vindos do Sankhya (sentido Sankhya -> Controladoria)
//
// POST /api/integracao
//   Cabeçalho: x-integracao-token: <token da empresa>
//   Corpo: { "entidade": "pedidos" | "parceiros" | "produtos" | "veiculos",
//            "registros": [ { ...campos do Sankhya: NUNOTA, CODPARC, ... } ] }
//   Para pedidos, cada registro traz o cabeçalho e "itens": [ { SEQUENCIA, CODPROD, QTDNEG, ... } ].
//
// Os registros ficam na caixa de entrada (aw_sankhya_inbox) DA EMPRESA dona
// do token. O sistema converte e aplica quando um administrador abre a tela
// de integração, usando as mesmas regras de conversão da importação manual.
//
// Empresa: token cadastrado na tabela integracoes (migração 005) ou, para a
// empresa padrão (Wilson), a variável INTEGRACAO_TOKEN, como sempre.
//
// Sem perder lote:
//   - a gravação confere a versão da caixa (updated_at): se o sistema ou outro
//     envio gravou no meio, lê de novo e tenta outra vez (até 6 vezes);
//   - caixa cheia (500 lotes esperando) responde 429 e NÃO descarta nada:
//     quem envia guarda o lote e reenvia depois.
// PUT /api/integracao  (login de administrador, cabeçalho Authorization)
//   Gera um token NOVO de entrada para a empresa (o anterior para de valer).
//   O token aparece só nesta resposta; o banco guarda apenas o hash (005).
//
// Respostas: 202 aceito | 400 corpo inválido | 401 token | 413 grande demais |
//            423 empresa sem gravação liberada | 429 caixa cheia | 409 disputa | 5xx
//
// Variáveis: INTEGRACAO_TOKEN, VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const ENTIDADES = ['pedidos', 'parceiros', 'produtos', 'veiculos'];
const LIMITE = 5000;
const MAX_LOTES = 500;
const TENTATIVAS = 6;
const CHAVE = 'aw_sankhya_inbox';
const espera = (ms) => new Promise(r => setTimeout(r, ms));

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'PUT') return gerarToken(req, res);
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Use POST.' });

  try {
    const token = String(req.headers['x-integracao-token'] || '');
    const dono = token ? await tenantPorToken(token) : null;
    if (!dono) return res.status(401).json({ erro: 'Token de integração inválido.' });
    const { tenant, multiempresa } = dono;
    if (['somente_leitura', 'suspenso'].includes(tenant.status)) {
      return res.status(423).json({ erro: 'A empresa está sem gravação liberada (assinatura). O lote não foi aceito; reenvie depois.' });
    }

    const body = lerCorpo(req);
    const { entidade, registros } = body;
    if (!ENTIDADES.includes(entidade)) return res.status(400).json({ erro: 'Entidade inválida. Use: ' + ENTIDADES.join(', ') });
    if (!Array.isArray(registros) || !registros.length) return res.status(400).json({ erro: 'Mande "registros" com pelo menos um item.' });
    if (registros.length > LIMITE) return res.status(413).json({ erro: `No máximo ${LIMITE} registros por envio.` });

    const lote = {
      id: 'IN' + Date.now() + Math.random().toString(36).slice(2, 6),
      entidade,
      registros,
      recebidoEm: new Date().toISOString(),
      origem: String(req.headers['x-origem'] || 'sankhya').slice(0, 40)
    };

    const sb = adminClient();
    const daEmpresa = (q) => (multiempresa && tenant.id ? q.eq('tenant_id', tenant.id) : q);

    for (let t = 0; t < TENTATIVAS; t++) {
      const { data: row, error } = await daEmpresa(sb.from('app_data').select('value, updated_at').eq('key', CHAVE)).maybeSingle();
      if (error) throw error;

      if (!row) {
        const nova = { key: CHAVE, value: [lote] };
        if (multiempresa && tenant.id) nova.tenant_id = tenant.id;
        const ins = await sb.from('app_data').insert(nova);
        if (!ins.error) return res.status(202).json({ ok: true, lote: lote.id, registros: registros.length, pendentes: 1 });
        if (ins.error.code !== '23505') throw ins.error; // outra gravação criou a caixa no meio: tenta de novo
      } else {
        const inbox = Array.isArray(row.value) ? row.value : [];
        if (inbox.length >= MAX_LOTES) {
          return res.status(429).json({ erro: `Caixa de entrada cheia (${inbox.length} lotes esperando). Processe os lotes na tela de integração e reenvie este depois.` });
        }
        const upd = await daEmpresa(sb.from('app_data').update({ value: inbox.concat([lote]) })
          .eq('key', CHAVE).eq('updated_at', row.updated_at)).select('updated_at');
        if (upd.error) throw upd.error;
        if (Array.isArray(upd.data) && upd.data.length === 1) {
          return res.status(202).json({ ok: true, lote: lote.id, registros: registros.length, pendentes: inbox.length + 1 });
        }
      }
      await espera(40 * Math.pow(2, t) + Math.floor(Math.random() * 40)); // alguém gravou no meio
    }
    return res.status(409).json({ erro: 'A caixa de entrada está sendo alterada ao mesmo tempo. Nada foi perdido; reenvie o lote.' });
  } catch (e) {
    if (e instanceof HttpError) return responderErro(res, e);
    return res.status(500).json({ erro: e.message || 'Erro interno.' });
  }
}

async function gerarToken(req, res) {
  try {
    const ctx = await getContext(req);
    if (!ctx.isAdmin) throw new HttpError(403, 'Só o administrador da empresa gera o token de integração.');
    if (!ctx.multiempresa || !ctx.tenant.id) throw new HttpError(409, 'Aplique as migrações 004 e 005 para ter token por empresa. Até lá, vale a variável INTEGRACAO_TOKEN.');
    if (!podeGravar(ctx.tenant)) throw new HttpError(423, 'Empresa em modo somente leitura.');
    const token = 'awi_' + crypto.randomBytes(24).toString('base64url');
    const r = await adminClient().from('integracoes').upsert(
      { tenant_id: ctx.tenant.id, tipo: 'entrada', token_hash: tokenHash(token), ativo: true },
      { onConflict: 'tenant_id,tipo' });
    if (r.error) throw new HttpError(semMigracao(r.error) ? 409 : 502, semMigracao(r.error) ? 'Aplique a migração 005.' : r.error.message);
    return res.status(200).json({ ok: true, token, aviso: 'Guarde este token agora: ele não será mostrado de novo.' });
  } catch (e) {
    return responderErro(res, e);
  }
}
