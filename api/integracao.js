import { createClient } from '@supabase/supabase-js';

// =========================================================================
// Entrada de dados vindos do Sankhya (sentido Sankhya -> Controladoria)
//
// POST /api/integracao
//   Cabeçalho: x-integracao-token: <INTEGRACAO_TOKEN>
//   Corpo: { "entidade": "pedidos" | "parceiros" | "produtos" | "veiculos",
//            "registros": [ { ...campos do Sankhya: NUNOTA, CODPARC, ... } ] }
//   Para pedidos, cada registro traz o cabeçalho e "itens": [ { SEQUENCIA, CODPROD, QTDNEG, ... } ].
//
// Os registros ficam na caixa de entrada (aw_sankhya_inbox). O sistema
// converte e aplica quando um administrador abre a tela de integração,
// usando as mesmas regras de conversão da importação manual.
//
// Variáveis: INTEGRACAO_TOKEN, VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const ENTIDADES = ['pedidos', 'parceiros', 'produtos', 'veiculos'];
const LIMITE = 5000;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Use POST.' });

  const esperado = process.env.INTEGRACAO_TOKEN;
  if (!esperado || req.headers['x-integracao-token'] !== esperado) {
    return res.status(401).json({ erro: 'Token de integração inválido.' });
  }
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return res.status(503).json({ erro: 'Servidor sem as variáveis do Supabase.' });

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const { entidade, registros } = body;
  if (!ENTIDADES.includes(entidade)) return res.status(400).json({ erro: 'Entidade inválida. Use: ' + ENTIDADES.join(', ') });
  if (!Array.isArray(registros) || !registros.length) return res.status(400).json({ erro: 'Mande "registros" com pelo menos um item.' });
  if (registros.length > LIMITE) return res.status(413).json({ erro: `No máximo ${LIMITE} registros por envio.` });

  try {
    const sb = createClient(url, key, { auth: { persistSession: false } });
    const { data: row } = await sb.from('app_data').select('value').eq('key', 'aw_sankhya_inbox').maybeSingle();
    const inbox = Array.isArray(row && row.value) ? row.value : [];
    const lote = {
      id: 'IN' + Date.now(),
      entidade,
      registros,
      recebidoEm: new Date().toISOString(),
      origem: req.headers['x-origem'] || 'sankhya'
    };
    inbox.push(lote);
    const { error } = await sb.from('app_data').upsert({ key: 'aw_sankhya_inbox', value: inbox.slice(-200) });
    if (error) throw error;
    return res.status(202).json({ ok: true, lote: lote.id, registros: registros.length });
  } catch (e) {
    return res.status(500).json({ erro: e.message });
  }
}
