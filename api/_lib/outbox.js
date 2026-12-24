// =========================================================================
// Fila de saída (outbox) dos webhooks: envio assinado, reenvio e anti-SSRF
//
// O banco (migração 013) põe cada evento numa linha de webhook_entregas.
// A tarefa "integracoes.webhooks" (api/_tarefas/integracoes.js) chama
// processarFila(): reserva as entregas vencidas, envia por HTTPS com
//   X-AW-Assinatura: sha256=<HMAC-SHA256 do corpo com o segredo do webhook>
//   X-AW-Evento: <tipo>      X-AW-Entrega: <id>      X-AW-Tentativa: <n>
// e grava o resultado. Falhou: tenta de novo depois de 1, 5, 30, 120 e
// 720 minutos; depois disso a entrega fica "falhou" (o administrador pode
// reenviar pela tela).
//
// Segurança (SSRF): só https, porta padrão ou alta, sem usuário/senha na
// URL, sem localhost/.local/.internal, e o IP resolvido pelo DNS é
// conferido NA HORA da conexão (sem brecha de "DNS rebinding"); redireção
// não é seguida.
//
// Pasta "_lib": a Vercel não publica como função.
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
import crypto from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';

export const ESPERAS_MIN = [1, 5, 30, 120, 720];
export const TIMEOUT_MS = 6000;

// ---- assinatura ----------------------------------------------------------
export function assinar(segredo, corpo) {
  return 'sha256=' + crypto.createHmac('sha256', String(segredo || '')).update(String(corpo), 'utf8').digest('hex');
}

// Para quem recebe (e para os testes): confere a assinatura em tempo constante
export function conferirAssinatura(segredo, corpo, cabecalho) {
  const esperado = Buffer.from(assinar(segredo, corpo), 'utf8');
  const veio = Buffer.from(String(cabecalho || ''), 'utf8');
  return esperado.length === veio.length && crypto.timingSafeEqual(esperado, veio);
}

// ---- endereços proibidos -------------------------------------------------
const bloqueio = new net.BlockList();
[['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3]].forEach(([a, p]) => bloqueio.addSubnet(a, p, 'ipv4'));
[['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2001:db8::', 32]]
  .forEach(([a, p]) => bloqueio.addSubnet(a, p, 'ipv6'));

export function ipProibido(ip) {
  const tipo = net.isIP(String(ip || ''));
  if (!tipo) return true;
  if (tipo === 4) return bloqueio.check(ip, 'ipv4');
  const v = String(ip).toLowerCase();
  const m = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); // IPv4 mapeado em IPv6
  if (m) return bloqueio.check(m[1], 'ipv4');
  return bloqueio.check(v, 'ipv6');
}

const HOST_PROIBIDO = /(^localhost$|\.localhost$|\.local$|\.internal$|\.lan$|\.home$|\.corp$|\.intranet$)/i;

// { ok: true, url } ou { ok: false, motivo }
export function validarUrlWebhook(texto) {
  let u;
  try { u = new URL(String(texto || '')); } catch (e) { return { ok: false, motivo: 'URL inválida.' }; }
  if (u.protocol !== 'https:') return { ok: false, motivo: 'Só endereços https:// são aceitos.' };
  if (u.username || u.password) return { ok: false, motivo: 'Não coloque usuário ou senha na URL.' };
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || HOST_PROIBIDO.test(host)) return { ok: false, motivo: 'Endereço de rede interna não é aceito.' };
  if (net.isIP(host)) {
    if (ipProibido(host)) return { ok: false, motivo: 'IP privado, local ou reservado não é aceito.' };
  } else if (!host.includes('.')) {
    return { ok: false, motivo: 'Use um domínio público (ex.: https://erp.suaempresa.com.br/...).' };
  }
  if (u.port && !['443', '8443'].includes(u.port) && Number(u.port) < 1024) {
    return { ok: false, motivo: 'Porta não permitida.' };
  }
  return { ok: true, url: u };
}

// Resolve o nome e recusa se QUALQUER endereço for proibido
function lookupSeguro(hostname, opcoes, cb) {
  if (typeof opcoes === 'function') { cb = opcoes; opcoes = {}; }
  dns.lookup(hostname, { all: true, family: (opcoes && opcoes.family) || 0 }, (err, lista) => {
    if (err) return cb(err);
    const ruins = (lista || []).filter((a) => ipProibido(a.address));
    if (!lista || !lista.length || ruins.length) {
      const e = new Error('O domínio aponta para um IP privado ou reservado.');
      e.code = 'EAW_IP_PROIBIDO';
      return cb(e);
    }
    if (opcoes && opcoes.all) return cb(null, lista);
    return cb(null, lista[0].address, lista[0].family);
  });
}

// Envio padrão: HTTPS com o lookup seguro, sem seguir redireção.
// -> { status, corpo } ou lança erro (rede, tempo, IP proibido)
export function enviarHttps(url, corpo, cabecalhos, { timeoutMs = TIMEOUT_MS } = {}) {
  const v = validarUrlWebhook(url);
  if (!v.ok) {
    const e = new Error(v.motivo);
    e.code = 'EAW_URL_PROIBIDA';
    return Promise.reject(e);
  }
  return new Promise((resolve, reject) => {
    const req = https.request(v.url, {
      method: 'POST',
      headers: { ...cabecalhos, 'Content-Length': Buffer.byteLength(corpo) },
      lookup: lookupSeguro,
      timeout: timeoutMs
    }, (res) => {
      let lido = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (lido.length < 2000) lido += c; });
      res.on('end', () => resolve({ status: res.statusCode, corpo: lido.slice(0, 2000) }));
      res.on('error', reject);
    });
    req.on('timeout', () => { req.destroy(Object.assign(new Error('Tempo esgotado (' + timeoutMs + ' ms).'), { code: 'ETIMEDOUT' })); });
    req.on('error', reject);
    req.end(corpo);
  });
}

// ---- estado depois de uma tentativa (função pura) ------------------------
// entrega: { tentativas }; resultado: { ok, status?, erro?, definitivo? }
export function proximoEstado(entrega, resultado, agora = new Date()) {
  const t = (Number(entrega && entrega.tentativas) || 0) + 1;
  const quando = agora instanceof Date ? agora : new Date(agora);
  if (resultado.ok) {
    return { status: 'entregue', tentativas: t, entregue_em: quando.toISOString(), ultimo_http: resultado.status || null, ultimo_erro: null };
  }
  const erro = String(resultado.erro || ('HTTP ' + resultado.status)).slice(0, 500);
  if (resultado.definitivo || t > ESPERAS_MIN.length) {
    return { status: 'falhou', tentativas: t, ultimo_http: resultado.status || null, ultimo_erro: erro };
  }
  return {
    status: 'pendente', tentativas: t, ultimo_http: resultado.status || null, ultimo_erro: erro,
    proxima_em: new Date(quando.getTime() + ESPERAS_MIN[t - 1] * 60000).toISOString()
  };
}

function mensagemErro(e) {
  const c = e && e.code;
  if (c === 'EAW_URL_PROIBIDA' || c === 'EAW_IP_PROIBIDO') return e.message;
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 'Domínio não encontrado (DNS).';
  if (c === 'ECONNREFUSED') return 'Conexão recusada pelo servidor do cliente.';
  if (c === 'ETIMEDOUT' || c === 'ESOCKETTIMEDOUT') return 'Tempo esgotado esperando o servidor do cliente.';
  if (c && /CERT|SSL|TLS/i.test(c)) return 'Certificado HTTPS inválido no servidor do cliente.';
  return 'Falha de rede: ' + String((e && e.message) || e).slice(0, 200);
}

// Uma entrega: monta o corpo, assina e envia
export async function entregar(entrega, { enviar = enviarHttps, timeoutMs = TIMEOUT_MS } = {}) {
  const corpo = typeof entrega.corpo === 'string' ? entrega.corpo : JSON.stringify(entrega.corpo || {});
  const cab = {
    'Content-Type': 'application/json; charset=utf-8',
    'User-Agent': 'Controladoria-Webhooks/1.0',
    'X-AW-Evento': String(entrega.tipo || ''),
    'X-AW-Entrega': String(entrega.id),
    'X-AW-Tentativa': String((Number(entrega.tentativas) || 0) + 1),
    'X-AW-Assinatura': assinar(entrega.segredo, corpo)
  };
  try {
    const r = await enviar(entrega.url, corpo, cab, { timeoutMs });
    const ok = r && r.status >= 200 && r.status < 300;
    return ok ? { ok: true, status: r.status } : { ok: false, status: r && r.status, erro: 'O servidor do cliente respondeu HTTP ' + (r && r.status) };
  } catch (e) {
    const definitivo = e && (e.code === 'EAW_URL_PROIBIDA' || e.code === 'EAW_IP_PROIBIDO');
    return { ok: false, erro: mensagemErro(e), definitivo };
  }
}

// ---- fila ----------------------------------------------------------------
// repo: { reservar(limite) -> [entregas com url e segredo], concluir(id, patch), liberar?(id) }
export async function processarFila({ repo, enviar = enviarHttps, agora = () => new Date(), limite = 40,
  paralelo = 6, prazoMs = 20000, timeoutMs = TIMEOUT_MS, log = () => {} } = {}) {
  const inicio = Date.now();
  const lote = await repo.reservar(limite);
  const r = { reservadas: lote.length, entregues: 0, reagendadas: 0, falharam: 0, liberadas: 0 };
  let i = 0;
  const trabalhador = async () => {
    while (i < lote.length) {
      const e = lote[i++];
      if (Date.now() - inicio > prazoMs) {
        // sem tempo: devolve para a fila sem contar tentativa
        if (repo.liberar) await repo.liberar(e.id).catch(() => {});
        r.liberadas++;
        continue;
      }
      const res = await entregar(e, { enviar, timeoutMs });
      const patch = proximoEstado(e, res, agora());
      try { await repo.concluir(e.id, patch); } catch (err) { log('webhook: não gravou o resultado da entrega ' + e.id + ': ' + err.message); }
      if (patch.status === 'entregue') r.entregues++;
      else if (patch.status === 'falhou') { r.falharam++; log('webhook: entrega ' + e.id + ' desistida: ' + patch.ultimo_erro); }
      else r.reagendadas++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(paralelo, Math.max(1, lote.length)) }, trabalhador));
  return r;
}

// Repositório com o cliente do Supabase (chave de serviço)
export function repoSupabase(sb) {
  return {
    async reservar(limite) {
      const r = await sb.rpc('webhook_entregas_reservar', { p_limite: limite });
      if (r.error) throw r.error;
      return r.data || [];
    },
    async concluir(id, patch) {
      const r = await sb.from('webhook_entregas').update(patch).eq('id', id);
      if (r.error) throw r.error;
    },
    async liberar(id) {
      const r = await sb.from('webhook_entregas').update({ proxima_em: new Date().toISOString() }).eq('id', id);
      if (r.error) throw r.error;
    },
    async limpar() {
      const r = await sb.rpc('webhook_entregas_limpar');
      if (r.error) throw r.error;
      return r.data || 0;
    }
  };
}
