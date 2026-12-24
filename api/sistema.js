import { adminClient, env as envSupabase, semMigracao, iguais } from './_lib/tenant.js';
import { createClient } from '@supabase/supabase-js';

// =========================================================================
// Situação do sistema e despachante de tarefas agendadas
//
// GET /api/sistema?r=saude
//     Público, sem segredo e sem dado de cliente. Diz se o banco responde, quais
//     migrações estão aplicadas (pela função aw_<topico>_versao de cada uma),
//     quantas entregas de webhook estão pendentes e a data da última cópia diária.
//     Responde 200 quando o banco responde e 503 quando não (bom para monitor externo).
//
// GET /api/sistema?r=cron[&diario=1]
//     Exige "Authorization: Bearer $CRON_SECRET" (a Vercel manda sozinha no cron)
//     ou "?chave=$CRON_SECRET" (monitor externo, ex.: a cada 5 minutos).
//     1. faz o ping que mantinha o banco acordado (antigo api/ping.js);
//     2. carrega api/_tarefas/{comercial,integracoes,avisos,operacao}.js (o que existir);
//     3. roda as tarefas "sempre" e, com diario=1, também as "diario";
//     4. devolve o resumo. Uma tarefa com erro não para as outras.
//
// Formato de uma tarefa (cada tópico exporta em api/_tarefas/<topico>.js):
//   export const tarefas = [{ nome: '<topico>.<x>', quando: 'sempre'|'diario',
//                             executar: async ({ sb, agora, env, log }) => ({ ok, resumo }) }]
//
// Variáveis: CRON_SECRET, VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// (sem a chave de serviço, a saúde usa a chave anon e mostra menos coisas).
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================

export const MODULOS_TAREFAS = ['comercial', 'integracoes', 'avisos', 'operacao'];

// Funções de versão de cada migração (nome exibido -> função SQL)
export const VERSOES = [
    ['seguranca', 'aw_seguranca_versao', '007'],
    ['dados', 'aw_dados_versao', '009'],
    ['documentos', 'aw_documentos_versao', '010'],
    ['regras', 'aw_regras_versao', '011'],
    ['fiscal', 'aw_fiscal_versao', '012'],
    ['integracoes', 'aw_integracoes_versao', '013'],
    ['comercial', 'aw_comercial_versao', '014'],
    ['acesso', 'aw_acesso_versao', '015'],
    ['avisos', 'aw_avisos_versao', '016'],
];

const NAO_APLICADA = 'não aplicada';
const TEMPO_TAREFA_MS = Number(process.env.AW_TAREFA_TIMEOUT_MS) || 20000;

function tokenDaRequisicao(req) {
    const h = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
    if (h.startsWith('Bearer ')) return h.slice(7).trim();
    return String((req.query && req.query.chave) || '').trim();
}

function parametro(req, nome) {
    if (req.query && req.query[nome] != null) return String(req.query[nome]);
    try { return new URL(req.url || '/', 'http://x').searchParams.get(nome) || ''; } catch { return ''; }
}

function clienteSaude() {
    try { return adminClient(); } catch { /* sem chave de serviço */ }
    const e = envSupabase();
    if (!e.url || !e.anon) return null;
    return createClient(e.url, e.anon, { auth: { persistSession: false, autoRefreshToken: false } });
}

function comPrazo(promessa, ms, rotulo) {
    let t;
    return Promise.race([
        promessa,
        new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${rotulo}: passou de ${ms} ms`)), ms); }),
    ]).finally(() => clearTimeout(t));
}

const msg = (e) => String((e && e.message) || e || 'erro').split('\n')[0].slice(0, 300);

// ---- Saúde ---------------------------------------------------------------
export async function saude({ sb, agora = new Date() } = {}) {
    const inicio = Date.now();
    const r = {
        ok: false,
        quando: agora.toISOString(),
        ambiente: process.env.VERCEL_ENV || 'local',
        banco: 'sem configuração',
        versoes: {},
        webhooks: { pendentes: null, falharam: null },
        ultimaCopia: null,
        tempoMs: 0,
    };
    if (!sb) { r.tempoMs = Date.now() - inicio; return r; }

    try {
        const { error } = await sb.rpc('ping');
        if (error && !semMigracao(error)) throw error;
        r.banco = 'ok';
        r.ok = true;
    } catch (e) {
        r.banco = 'erro: ' + msg(e);
    }

    if (r.ok) {
        await Promise.all(VERSOES.map(async ([nome, fn]) => {
            try {
                const { data, error } = await sb.rpc(fn);
                if (error) { r.versoes[nome] = semMigracao(error) ? NAO_APLICADA : 'erro'; return; }
                const v = data && typeof data === 'object' && 'versao' in data ? data.versao : data;
                r.versoes[nome] = v == null ? NAO_APLICADA : v;
            } catch { r.versoes[nome] = 'erro'; }
        }));
        const contar = async (status) => {
            try {
                const { count, error } = await sb.from('webhook_entregas').select('id', { count: 'exact', head: true }).eq('status', status);
                return error ? null : (count == null ? null : count);
            } catch { return null; }
        };
        r.webhooks.pendentes = await contar('pendente');
        r.webhooks.falharam = await contar('falhou');
        try {
            const { data, error } = await sb.from('app_data_snapshots').select('dia').order('dia', { ascending: false }).limit(1);
            if (!error && data && data[0]) r.ultimaCopia = data[0].dia;
        } catch { /* sem permissão com a chave anon */ }
    }
    r.tempoMs = Date.now() - inicio;
    return r;
}

// ---- Tarefas ---------------------------------------------------------------
// Imports com o caminho escrito por extenso: assim a Vercel inclui os arquivos no pacote da função.
const IMPORTADORES = {
    comercial: () => import('./_tarefas/comercial.js'),
    integracoes: () => import('./_tarefas/integracoes.js'),
    avisos: () => import('./_tarefas/avisos.js'),
    operacao: () => import('./_tarefas/operacao.js'),
};
const importarPadrao = (m) => (IMPORTADORES[m] ? IMPORTADORES[m]() : Promise.reject(new Error('módulo de tarefas desconhecido: ' + m)));

// O arquivo do próprio módulo ainda não existe (tópico não entregue): pula sem aviso.
function arquivoAusente(e, m) {
    return e && e.code === 'ERR_MODULE_NOT_FOUND' && String(e.message || '').replace(/\\/g, '/').includes('_tarefas/' + m + '.js');
}

export async function carregarTarefas({ modulos = MODULOS_TAREFAS, importar = importarPadrao } = {}) {
    const lista = [];
    const avisos = [];
    for (const m of modulos) {
        let mod;
        try { mod = await importar(m); } catch (e) {
            if (!arquivoAusente(e, m)) avisos.push(`${m}: não carregou (${msg(e)})`);
            continue;
        }
        const ts = mod && Array.isArray(mod.tarefas) ? mod.tarefas : [];
        for (const t of ts) {
            if (!t || typeof t.nome !== 'string' || typeof t.executar !== 'function' || !['sempre', 'diario'].includes(t.quando)) {
                avisos.push(`${m}: tarefa em formato inválido (${t && t.nome})`);
                continue;
            }
            lista.push(Object.assign({ modulo: m }, t));
        }
    }
    return { tarefas: lista, avisos };
}

export async function rodarTarefas({ tarefas, diario = false, sb, agora = new Date(), env = process.env, tempoMs = TEMPO_TAREFA_MS }) {
    const resultados = [];
    for (const t of tarefas) {
        if (t.quando === 'diario' && !diario) continue;
        const linhas = [];
        const log = (...a) => { if (linhas.length < 50) linhas.push(a.map(String).join(' ').slice(0, 300)); };
        const inicio = Date.now();
        try {
            const r = await comPrazo(Promise.resolve().then(() => t.executar({ sb, agora, env, log })), tempoMs, t.nome);
            resultados.push({ nome: t.nome, ok: !!(r ? r.ok !== false : true), resumo: r && r.resumo != null ? r.resumo : null, ms: Date.now() - inicio, log: linhas });
        } catch (e) {
            console.error('[sistema/cron]', t.nome, msg(e));
            resultados.push({ nome: t.nome, ok: false, erro: msg(e), ms: Date.now() - inicio, log: linhas });
        }
    }
    return resultados;
}

export function criarHandler(deps = {}) {
    return async function handler(req, res) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Robots-Tag', 'noindex');
        const rota = parametro(req, 'r') || 'saude';
        const agora = deps.agora ? deps.agora() : new Date();

        if (req.method && !['GET', 'HEAD', 'POST'].includes(req.method)) {
            return res.status(405).json({ erro: 'Método não permitido.' });
        }

        if (rota === 'saude') {
            const sb = deps.sb !== undefined ? deps.sb : clienteSaude();
            const r = await saude({ sb, agora });
            return res.status(r.ok ? 200 : 503).json(r);
        }

        if (rota === 'cron') {
            const segredo = deps.segredo != null ? deps.segredo : process.env.CRON_SECRET;
            if (!segredo) return res.status(503).json({ erro: 'Defina CRON_SECRET na Vercel.' });
            if (!iguais(tokenDaRequisicao(req), segredo)) return res.status(401).json({ erro: 'Não autorizado.' });

            let sb = deps.sb;
            if (sb === undefined) { try { sb = adminClient(); } catch (e) { sb = null; } }
            const diario = ['1', 'true', 'sim'].includes(parametro(req, 'diario').toLowerCase());
            const inicio = Date.now();

            let ping = 'sem banco';
            if (sb) {
                try {
                    const { error } = await sb.rpc('ping');
                    ping = error ? 'erro: ' + msg(error) : 'ok';
                } catch (e) { ping = 'erro: ' + msg(e); }
            }

            const { tarefas, avisos } = await carregarTarefas(deps.importar ? { importar: deps.importar } : {});
            const resultados = sb
                ? await rodarTarefas({ tarefas, diario, sb, agora, env: deps.env || process.env, tempoMs: deps.tempoMs || TEMPO_TAREFA_MS })
                : [];
            const falhas = resultados.filter((x) => !x.ok).length;
            return res.status(200).json({
                ok: falhas === 0 && ping === 'ok',
                quando: agora.toISOString(),
                diario,
                ping,
                tarefas: resultados,
                avisos: sb ? avisos : avisos.concat(['Servidor sem SUPABASE_SERVICE_ROLE_KEY: nenhuma tarefa rodou.']),
                ms: Date.now() - inicio,
            });
        }

        return res.status(404).json({ erro: 'Rota desconhecida. Use ?r=saude ou ?r=cron.' });
    };
}

export default criarHandler();
