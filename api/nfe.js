import fs from 'node:fs';
import path from 'node:path';
import { getContext, adminClient, temModulo, podeGravar, cifrar, decifrar, semMigracao, lerCorpo, responderErro, HttpError } from './_lib/tenant.js';

// =========================================================================
// NF-e recebidas pelo provedor da empresa (função da Vercel)
//
// O navegador nunca vê o token do provedor: ele fica CIFRADO na tabela
// integracoes (005, tipo 'nfe', aceito pela 012) com INTEGRACAO_CHAVE, como
// as credenciais do Sankhya. Login do Supabase (JWT) obrigatório e a empresa
// precisa do módulo "portal-xml".
//
//   GET    ?acao=situacao                    -> { modo, provedor, ambiente, configurado, cnpj }
//   GET    ?acao=consultar[&cnpj=][&versao=] -> { modo, notas: [{ chave, numero, emitente, cnpj, emissao, valor, situacao }], versao }
//   GET    ?acao=baixar&chave=<44 dígitos>   -> { modo, chave, xml }
//   PUT    ?acao=configurar  { token, ambiente: 'producao'|'homologacao', cnpj }   (administrador)
//   DELETE ?acao=configurar                                                      (administrador)
//
// Sem token configurado: modo "simulado", que só devolve as notas FICTÍCIAS de
// tests/fixtures/fiscal-*.xml (para demonstração e testes). Nunca inventa nota.
//
// Provedor: Focus NFe (API v2, autenticação HTTP Basic com o token como
// usuário). Endpoints usados: GET /v2/nfes_recebidas?cnpj=&versao= e
// GET /v2/nfes_recebidas/<chave>.xml. Conferir na documentação do provedor
// ao contratar (docs/FISCAL.md).
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

const BASES = {
  producao: 'https://api.focusnfe.com.br',
  homologacao: 'https://homologacao.focusnfe.com.br'
};
const MODULO = 'portal-xml';
const dig = (s) => String(s == null ? '' : s).replace(/\D/g, '');

// Notas fictícias do modo simulado (caminhos literais para a Vercel empacotar)
const FIXTURES = [
  'tests/fixtures/fiscal-st.xml',
  'tests/fixtures/fiscal-ipi-interestadual.xml',
  'tests/fixtures/fiscal-simples.xml',
  'tests/fixtures/fiscal-devolucao.xml',
  'tests/fixtures/fiscal-erros.xml'
];
function lerFixtures(raiz) {
  const out = [];
  for (const rel of FIXTURES) {
    try {
      const xml = fs.readFileSync(path.join(raiz, rel), 'utf8');
      const m = xml.match(/Id="NFe(\d{44})"/);
      if (!m) continue;
      const tag = (t) => { const r = xml.match(new RegExp('<' + t + '>([^<]*)</' + t + '>')); return r ? r[1] : ''; };
      out.push({ chave: m[1], numero: tag('nNF'), emitente: tag('xNome').replace(/&amp;/g, '&'), cnpj: tag('CNPJ'), emissao: tag('dhEmi'), valor: Number(tag('vNF')) || 0, situacao: 'autorizada', xml });
    } catch (e) { /* arquivo ausente neste servidor */ }
  }
  return out;
}

// ---- Dependências (trocadas nos testes) ---------------------------------
const padrao = {
  contexto: (req) => getContext(req),
  raiz: () => process.cwd(),
  fetch: (...a) => fetch(...a),
  async lerIntegracao(ctx) {
    if (!ctx.multiempresa || !ctx.tenant || !ctx.tenant.id) return null;
    let r;
    try {
      r = await adminClient().from('integracoes').select('config, segredo, ativo').eq('tenant_id', ctx.tenant.id).eq('tipo', 'nfe').maybeSingle();
    } catch (e) {
      if (e instanceof HttpError) return null; // servidor sem chave de serviço: modo simulado
      throw e;
    }
    if (r.error) { if (semMigracao(r.error)) return null; throw new HttpError(502, 'Não foi possível ler a configuração do provedor.'); }
    if (!r.data || !r.data.ativo || !r.data.segredo) return null;
    return { config: r.data.config || {}, segredo: decifrar(r.data.segredo) };
  },
  async salvarIntegracao(ctx, dados) {
    if (!ctx.multiempresa || !ctx.tenant.id) throw new HttpError(409, 'Rode as migrações 004 e 012 antes de configurar o provedor.');
    const sb = adminClient();
    if (dados === null) {
      const r = await sb.from('integracoes').delete().eq('tenant_id', ctx.tenant.id).eq('tipo', 'nfe');
      if (r.error) throw new HttpError(502, 'Não foi possível apagar a configuração.');
      return;
    }
    const linha = { tenant_id: ctx.tenant.id, tipo: 'nfe', config: dados.config, segredo: cifrar(dados.segredo), ativo: true };
    const r = await sb.from('integracoes').upsert(linha, { onConflict: 'tenant_id,tipo' });
    if (r.error) {
      if (/integracoes_tipo_check|check constraint/i.test(String(r.error.message || ''))) throw new HttpError(409, 'Rode a migração 012 (fiscal) antes de configurar o provedor.');
      throw new HttpError(502, 'Não foi possível salvar a configuração.');
    }
  }
};

async function chamarFocus(deps, cfg, caminho, aceitar) {
  const base = BASES[cfg.config.ambiente] || BASES.producao;
  const auth = 'Basic ' + Buffer.from(String(cfg.segredo.token || '') + ':').toString('base64');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  let res;
  try {
    res = await deps.fetch(base + caminho, { headers: { Authorization: auth, Accept: aceitar }, signal: ctrl.signal });
  } catch (e) {
    throw new HttpError(504, 'O provedor de NF-e não respondeu.');
  } finally { clearTimeout(timer); }
  if (res.status === 401 || res.status === 403) throw new HttpError(502, 'O provedor recusou o token da empresa. Confira a configuração.');
  if (res.status === 404) throw new HttpError(404, 'O provedor não encontrou a nota para este CNPJ.');
  if (res.status === 429) throw new HttpError(429, 'Limite de consultas do provedor atingido. Tente em alguns minutos.');
  if (!res.ok) throw new HttpError(502, 'O provedor respondeu com erro (' + res.status + ').');
  return res;
}

export function criarHandler(over = {}) {
  const deps = Object.assign({}, padrao, over);
  return async function handler(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://local');
      const acao = String((req.query && req.query.acao) || url.searchParams.get('acao') || 'situacao');
      const param = (k) => String((req.query && req.query[k]) || url.searchParams.get(k) || '');
      const ctx = await deps.contexto(req);
      if (!temModulo(ctx.tenant, MODULO)) throw new HttpError(403, 'O plano da empresa não inclui o Portal de XML.');
      const metodo = String(req.method || 'GET').toUpperCase();
      res.setHeader && res.setHeader('Cache-Control', 'no-store');

      if (acao === 'configurar') {
        if (!ctx.isAdmin) throw new HttpError(403, 'Só o administrador configura o provedor de NF-e.');
        if (!podeGravar(ctx.tenant)) throw new HttpError(403, 'A conta da empresa está somente para leitura.');
        if (metodo === 'DELETE') { await deps.salvarIntegracao(ctx, null); return res.status(200).json({ ok: true }); }
        if (metodo !== 'PUT' && metodo !== 'POST') throw new HttpError(405, 'Use PUT para configurar.');
        const b = lerCorpo(req);
        const token = String(b.token || '').trim();
        const ambiente = b.ambiente === 'homologacao' ? 'homologacao' : 'producao';
        const cnpj = dig(b.cnpj);
        if (token.length < 10 || token.length > 200) throw new HttpError(400, 'Informe o token do provedor.');
        if (cnpj && cnpj.length !== 14) throw new HttpError(400, 'CNPJ da empresa inválido.');
        await deps.salvarIntegracao(ctx, { config: { provedor: 'focus', ambiente, cnpj }, segredo: { token } });
        return res.status(200).json({ ok: true, provedor: 'focus', ambiente, cnpj });
      }

      if (metodo !== 'GET') throw new HttpError(405, 'Método não aceito.');
      const cfg = await deps.lerIntegracao(ctx);
      const modo = cfg ? 'focus' : 'simulado';

      if (acao === 'situacao') {
        return res.status(200).json({ modo, provedor: cfg ? 'focus' : null, ambiente: cfg ? cfg.config.ambiente || 'producao' : null, configurado: !!cfg, cnpj: cfg ? cfg.config.cnpj || '' : '' });
      }

      if (acao === 'consultar') {
        const versao = dig(param('versao')) || '0';
        if (!cfg) {
          const notas = lerFixtures(deps.raiz()).map(({ xml, ...n }) => n);
          return res.status(200).json({ modo, notas, versao: notas.length, aviso: 'Modo simulado: notas fictícias de exemplo.' });
        }
        const cnpj = dig(param('cnpj')) || dig(cfg.config.cnpj);
        if (cnpj.length !== 14) throw new HttpError(400, 'Informe o CNPJ da empresa (na configuração ou em ?cnpj=).');
        const r = await chamarFocus(deps, cfg, '/v2/nfes_recebidas?cnpj=' + cnpj + '&versao=' + versao, 'application/json');
        const lista = await r.json().catch(() => []);
        const notas = (Array.isArray(lista) ? lista : []).slice(0, 500).map((n) => ({
          chave: dig(n.chave_nfe || n.chave), numero: String(n.numero || ''), emitente: String(n.nome_emitente || ''),
          cnpj: dig(n.documento_emitente || n.cnpj_emitente), emissao: n.data_emissao || '', valor: Number(n.valor_total) || 0,
          situacao: String(n.situacao || ''), manifestacao: String(n.manifestacao_destinatario || ''), versao: Number(n.versao) || null
        }));
        const max = (r.headers && r.headers.get && Number(r.headers.get('X-Max-Version'))) || notas.reduce((m, n) => Math.max(m, n.versao || 0), Number(versao) || 0);
        return res.status(200).json({ modo, notas, versao: max });
      }

      if (acao === 'baixar') {
        const chave = dig(param('chave'));
        if (chave.length !== 44) throw new HttpError(400, 'Chave da NF-e inválida (44 dígitos).');
        if (!cfg) {
          const n = lerFixtures(deps.raiz()).find((x) => x.chave === chave);
          if (!n) throw new HttpError(404, 'Modo simulado: só as notas fictícias de exemplo estão disponíveis.');
          return res.status(200).json({ modo, chave, xml: n.xml });
        }
        const r = await chamarFocus(deps, cfg, '/v2/nfes_recebidas/' + chave + '.xml', 'application/xml');
        const xml = await r.text();
        if (!/<infNFe/.test(xml)) throw new HttpError(502, 'O provedor não devolveu o XML completo (a nota pode estar só com o resumo).');
        return res.status(200).json({ modo, chave, xml });
      }

      throw new HttpError(400, 'Ação desconhecida. Use situacao, consultar, baixar ou configurar.');
    } catch (e) {
      if (!(e instanceof HttpError)) console.error('[api/nfe]', e && e.message);
      return responderErro(res, e instanceof HttpError ? e : new HttpError(500, 'Erro interno.'));
    }
  };
}

export default criarHandler();
