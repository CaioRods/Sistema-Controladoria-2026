// =========================================================================
// CONTROLADORIA — MODO CAMPO: FILA OFFLINE (v1)
//
// Tudo o que o porteiro, o almoxarife e o técnico fazem no celular entra
// primeiro nesta fila (IndexedDB "aw-campo-<empresa>") e só depois vai para o
// servidor. Sem sinal, fica guardado; com sinal, sai na ordem em que foi feito.
//
//   - Cada operação tem um código "op" gerado no aparelho. Reenviar a mesma op
//     nunca duplica: o registro gravado leva a marca _campoOp e, nas ações do
//     servidor (AW.acao), a op vai junto e o banco devolve o mesmo resultado.
//   - Cada registro guarda a "base" (como estava quando a pessoa abriu). Se
//     outra pessoa mudou o registro no meio, a operação vira "precisa revisar":
//     nunca sobrescreve o trabalho dos outros.
//   - Sem rede: para e tenta de novo quando a conexão volta (evento online) e a
//     cada 30 segundos.
//
// O "armazém" é injetável: IndexedDB no navegador, memória nos testes
// (tests/campo-fila.test.js). Este arquivo roda no navegador e no Node.
//
// API: AWCampo.filaLib = { criarFila, criarEnviador, armazemMemoria,
//      armazemIndexedDB, nomeBanco, gerarId, novoIdRegistro, codigoErro,
//      erro, iguais, aplicarPendencias }
//
// Desenvolvido por Caio Victor Rodrigues.
// =========================================================================
(function (raiz, fabrica) {
    'use strict';
    const lib = fabrica();
    if (typeof module === 'object' && module && module.exports) module.exports = lib;
    if (raiz) { raiz.AWCampo = raiz.AWCampo || {}; raiz.AWCampo.filaLib = lib; }
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : null), function () {
    'use strict';

    const TIPOS = ['salvar', 'excluir', 'acao'];
    // Erros que não adianta repetir sozinho (a pessoa decide: tentar de novo ou descartar)
    const PERMANENTES = ['sem_permissao', 'somente_leitura', 'invalido', 'indisponivel'];

    const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

    function gerarId() {
        try {
            if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
        } catch (e) { /* segue com o gerador simples */ }
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0;
            return (c === 'x' ? r : ((r & 3) | 8)).toString(16);
        });
    }

    // Mesmo formato dos ids das telas (ex.: "VI_lq2x9a_k3j8d"), com mais acaso
    // porque vários aparelhos criam registros sem falar com o servidor.
    function novoIdRegistro(prefixo) {
        const r = gerarId().replace(/-/g, '').slice(0, 10);
        return String(prefixo || 'ID') + '_' + Date.now().toString(36) + '_' + r;
    }

    function nomeBanco(tenant) {
        const t = tenant || {};
        const base = String(t.id || t.slug || 'padrao').toLowerCase().replace(/[^a-z0-9-]/g, '');
        return 'aw-campo-' + (base || 'padrao');
    }

    function erro(codigo, mensagem) {
        const e = new Error(mensagem || codigo);
        e.codigo = codigo;
        return e;
    }

    // Traduz qualquer erro (AW.dados.Erro, PostgREST, fetch) para um código curto.
    function codigoErro(err) {
        if (!err) return 'erro';
        if (typeof err.codigo === 'string' && err.codigo) return err.codigo;
        const code = String(err.code || '');
        const msg = String(err.message || err.erro || (typeof err === 'string' ? err : '') || '');
        if (code === 'P0409' || /conflito/i.test(msg)) return 'conflito';
        if (/failed to fetch|networkerror|network request failed|load failed|sem conex|timeout|tempo esgotado|err_internet|offline/i.test(msg)) return 'rede';
        if (/somente leitura|somente_leitura/i.test(msg)) return 'somente_leitura';
        if (code === '42501' || /acesso negado|permission denied|sem permiss|row-level security|not allowed/i.test(msg)) return 'sem_permissao';
        if (code === 'PGRST202' || code === '42883' || /could not find the function/i.test(msg)) return 'indisponivel';
        return 'erro';
    }

    const MENSAGENS = {
        conflito: 'Outra pessoa alterou este registro antes do envio.',
        rede: 'Sem conexão com o servidor.',
        somente_leitura: 'A empresa está em modo somente leitura.',
        sem_permissao: 'Seu usuário não tem permissão para esta operação.',
        indisponivel: 'Esta operação precisa da atualização do servidor.',
        invalido: 'Operação inválida.'
    };
    function mensagemErro(codigo, err) {
        const m = String((err && (err.message || err.erro)) || '').trim();
        if (m && m.length < 240 && !/^(failed to fetch|load failed)$/i.test(m)) return m;
        return MENSAGENS[codigo] || 'Não foi possível enviar.';
    }

    // Compara registros ignorando campos técnicos (começados por "_", ex.: _v, _campoOp)
    function semMeta(v) {
        if (Array.isArray(v)) return v.map(semMeta);
        if (v && typeof v === 'object') {
            const o = {};
            Object.keys(v).sort().forEach((k) => { if (k.charAt(0) !== '_' && v[k] !== undefined) o[k] = semMeta(v[k]); });
            return o;
        }
        return v;
    }
    const iguais = (a, b) => JSON.stringify(semMeta(a)) === JSON.stringify(semMeta(b));

    const ordem = (a, b) => ((a.seq || 0) - (b.seq || 0)) || String(a.criadoEm || '').localeCompare(String(b.criadoEm || ''));

    // ---------------------------------------------------------------------
    // Armazéns
    // ---------------------------------------------------------------------
    function armazemMemoria() {
        const ops = new Map();
        const cache = new Map();
        return {
            nome: 'memoria',
            async todos() { return [...ops.values()].map(clone).sort(ordem); },
            async gravar(op) { ops.set(op.op, clone(op)); },
            async apagar(id) { ops.delete(id); },
            async lerCache(k) { return cache.has(k) ? clone(cache.get(k)) : null; },
            async gravarCache(k, v) { cache.set(k, clone(v)); },
            async limparCache() { cache.clear(); },
            async destruir() { ops.clear(); cache.clear(); }
        };
    }

    function armazemIndexedDB(nome, idb) {
        idb = idb || (typeof indexedDB !== 'undefined' ? indexedDB : null);
        if (!idb) return null;
        let aberto = null;
        function abrir() {
            if (aberto) return aberto;
            aberto = new Promise((ok, ko) => {
                let r;
                try { r = idb.open(nome, 1); } catch (e) { aberto = null; ko(e); return; }
                r.onupgradeneeded = () => {
                    const db = r.result;
                    if (!db.objectStoreNames.contains('fila')) db.createObjectStore('fila', { keyPath: 'op' });
                    if (!db.objectStoreNames.contains('cache')) db.createObjectStore('cache', { keyPath: 'chave' });
                };
                r.onsuccess = () => {
                    const db = r.result;
                    db.onversionchange = () => { try { db.close(); } catch (e) { /* já fechado */ } aberto = null; };
                    ok(db);
                };
                r.onerror = () => { aberto = null; ko(r.error); };
            });
            return aberto;
        }
        function tx(loja, modo, fn) {
            return abrir().then((db) => new Promise((ok, ko) => {
                const t = db.transaction(loja, modo);
                const req = fn(t.objectStore(loja));
                let res;
                if (req) req.onsuccess = () => { res = req.result; };
                t.oncomplete = () => ok(res);
                t.onerror = () => ko(t.error);
                t.onabort = () => ko(t.error);
            }));
        }
        return {
            nome,
            todos: () => tx('fila', 'readonly', (s) => s.getAll()).then((l) => (l || []).sort(ordem)),
            gravar: (op) => tx('fila', 'readwrite', (s) => s.put(clone(op))),
            apagar: (id) => tx('fila', 'readwrite', (s) => s.delete(id)),
            lerCache: (k) => tx('cache', 'readonly', (s) => s.get(k)).then((r) => (r ? r.valor : null)),
            gravarCache: (k, v) => tx('cache', 'readwrite', (s) => s.put({ chave: k, valor: clone(v), em: Date.now() })),
            limparCache: () => tx('cache', 'readwrite', (s) => s.clear()),
            destruir: () => abrir().then((db) => {
                try { db.close(); } catch (e) { /* já fechado */ }
                aberto = null;
                return new Promise((ok) => {
                    const r = idb.deleteDatabase(nome);
                    r.onsuccess = r.onerror = r.onblocked = () => ok();
                });
            })
        };
    }

    // ---------------------------------------------------------------------
    // Fila
    // ---------------------------------------------------------------------
    function criarFila(o) {
        if (!o || !o.armazem || typeof o.enviar !== 'function') throw new Error('criarFila precisa de armazem e enviar.');
        const armazem = o.armazem;
        const enviar = o.enviar;
        const agora = o.agora || (() => Date.now());
        const novoOp = o.gerarId || gerarId;
        const maxTentativas = o.maxTentativas || 8;
        // Só envia o que esta sessão pode enviar (ex.: operação feita por outro usuário neste aparelho)
        const podeEnviar = typeof o.podeEnviar === 'function' ? o.podeEnviar : () => true;
        const ouvintes = new Set();
        if (typeof o.aoMudar === 'function') ouvintes.add(o.aoMudar);
        let rodando = null;
        let ultimoResultado = null;

        const iso = () => new Date(agora()).toISOString();
        const chaveRegistro = (op) => (op.colecao || '') + ':' + (op.id || op.op);

        function resumo(l) {
            return {
                total: l.length,
                pendentes: l.filter((x) => x.estado === 'pendente').length,
                revisar: l.filter((x) => x.estado === 'revisar').length,
                erro: l.filter((x) => x.estado === 'erro').length
            };
        }
        async function avisar() {
            const l = await armazem.todos();
            const r = resumo(l);
            ouvintes.forEach((fn) => { try { fn(r, l); } catch (e) { /* ouvinte com defeito não para a fila */ } });
            return l;
        }

        async function adicionar(d) {
            if (!d || !TIPOS.includes(d.tipo)) throw erro('invalido', 'Operação inválida.');
            if (d.tipo !== 'acao' && !d.colecao) throw erro('invalido', 'Operação sem coleção.');
            if (d.tipo === 'acao' && !d.nome) throw erro('invalido', 'Ação sem nome.');
            const l = await armazem.todos();
            const opId = d.op || novoOp();
            const ja = l.find((x) => x.op === opId);
            if (ja) return ja; // a mesma op nunca entra duas vezes
            const seq = l.reduce((m, x) => Math.max(m, x.seq || 0), 0) + 1;
            const op = {
                op: opId,
                colecao: d.colecao || (d.local && d.local.colecao) || null,
                tipo: d.tipo,
                nome: d.nome || null,
                id: d.id || (d.dados && d.dados.id) || (d.local && d.local.dados && d.local.dados.id) || null,
                dados: clone(d.dados == null ? null : d.dados),
                base: clone(d.base == null ? null : d.base),
                local: clone(d.local || null),
                numerar: d.numerar || null,
                dono: d.dono || null,
                resumo: String(d.resumo || '').slice(0, 200),
                criadoEm: iso(),
                seq,
                tentativas: 0,
                erro: null,
                codigo: null,
                estado: 'pendente'
            };
            await armazem.gravar(op);
            await avisar();
            return op;
        }

        async function processar() {
            if (rodando) return rodando;
            rodando = (async () => {
                const out = { enviados: 0, revisar: 0, falhas: 0, parouPorRede: false, resultados: {} };
                const lista = await armazem.todos();
                const travados = new Set(); // registro com operação anterior ainda não resolvida
                for (const op of lista) {
                    const chave = chaveRegistro(op);
                    if (op.estado !== 'pendente' || travados.has(chave) || !podeEnviar(op)) { travados.add(chave); continue; }
                    try {
                        const r = await enviar(op);
                        out.resultados[op.op] = r;
                        await armazem.apagar(op.op);
                        out.enviados++;
                    } catch (err) {
                        const c = codigoErro(err);
                        if (c === 'rede') { out.parouPorRede = true; break; }
                        op.tentativas = (op.tentativas || 0) + 1;
                        op.codigo = c;
                        op.erro = mensagemErro(c, err);
                        op.ultimaEm = iso();
                        if (c === 'conflito') { op.estado = 'revisar'; out.revisar++; }
                        else if (PERMANENTES.includes(c) || op.tentativas >= maxTentativas) { op.estado = 'erro'; out.falhas++; }
                        else out.falhas++;
                        await armazem.gravar(op);
                        travados.add(chave);
                    }
                }
                await avisar();
                ultimoResultado = Object.assign({ em: iso() }, out);
                return out;
            })();
            try { return await rodando; } finally { rodando = null; }
        }

        async function alterar(opId, fn) {
            const op = (await armazem.todos()).find((x) => x.op === opId);
            if (!op) return null;
            fn(op);
            await armazem.gravar(op);
            await avisar();
            return op;
        }

        const api = {
            adicionar,
            processar,
            listar: () => armazem.todos(),
            async resumo() { return resumo(await armazem.todos()); },
            async vazia() { return (await armazem.todos()).length === 0; },
            ultimoResultado: () => ultimoResultado,
            // A pessoa olhou e decidiu tentar de novo (ex.: depois de conferir a revisão)
            tentarDeNovo: (opId) => alterar(opId, (op) => { op.estado = 'pendente'; op.erro = null; op.codigo = null; op.tentativas = 0; }),
            async descartar(opId) { await armazem.apagar(opId); await avisar(); return true; },
            aoMudar(fn) { ouvintes.add(fn); return () => ouvintes.delete(fn); },
            avisar,
            // Saída da sessão: apaga tudo só se não houver nada esperando envio.
            async aoSair() {
                const l = await armazem.todos();
                if (l.length) {
                    try { await armazem.limparCache(); } catch (e) { /* segue */ }
                    return { apagou: false, total: l.length };
                }
                await armazem.destruir();
                return { apagou: true, total: 0 };
            },
            // Liga o reenvio automático (navegador). Devolve a função que desliga.
            iniciar(opts) {
                const op = opts || {};
                const alvo = op.alvo || (typeof window !== 'undefined' ? window : null);
                const intervalo = op.intervalo || 30000;
                const tentar = () => { processar().catch(() => null); };
                if (alvo && alvo.addEventListener) alvo.addEventListener('online', tentar);
                const t = setInterval(tentar, intervalo);
                if (op.agora !== false) setTimeout(tentar, 0);
                return () => { clearInterval(t); if (alvo && alvo.removeEventListener) alvo.removeEventListener('online', tentar); };
            }
        };
        return api;
    }

    // ---------------------------------------------------------------------
    // Enviador: como cada operação chega ao servidor
    //   cfg.obter(colecao, id) -> registro | null
    //   cfg.salvar(colecao, registro, { versaoEsperada }) -> { registro? }
    //   cfg.excluir(colecao, id)
    //   cfg.numero(colecao) -> número (opcional, para registros novos sem número)
    //   cfg.acao = { disponivel(nome) -> bool, executar(nome, params, { op }) } (opcional)
    // ---------------------------------------------------------------------
    function criarEnviador(cfg) {
        async function salvarComCuidado(opId, colecao, novo, base, numerar) {
            if (!novo || !novo.id) throw erro('invalido', 'Registro sem código.');
            const atual = await cfg.obter(colecao, novo.id);
            if (atual && atual._campoOp === opId) return { ok: true, repetido: true, registro: atual };
            if (base == null) {
                // registro novo: o id foi gerado neste aparelho
                if (atual) {
                    if (iguais(atual, novo)) return { ok: true, repetido: true, registro: atual };
                    throw erro('conflito', 'Já existe outro registro com este código no servidor.');
                }
            } else if (!atual) {
                throw erro('conflito', 'O registro foi excluído por outra pessoa antes do envio.');
            } else if (!iguais(atual, base)) {
                if (iguais(atual, novo)) return { ok: true, repetido: true, registro: atual };
                throw erro('conflito', 'Outra pessoa alterou este registro antes do envio.');
            }
            const registro = Object.assign({}, novo, { _campoOp: opId });
            delete registro._v;
            delete registro._pendente;
            if (numerar && (registro.numero == null || registro.numero === '') && typeof cfg.numero === 'function') {
                registro.numero = await cfg.numero(numerar);
            }
            const versaoEsperada = atual && atual._v != null ? atual._v : undefined;
            const r = await cfg.salvar(colecao, registro, versaoEsperada !== undefined ? { versaoEsperada } : {});
            return { ok: true, registro: (r && r.registro) || registro };
        }

        return async function enviar(op) {
            if (op.tipo === 'salvar') return salvarComCuidado(op.op, op.colecao, op.dados, op.base, op.numerar);
            if (op.tipo === 'excluir') {
                const id = op.id || (op.dados && op.dados.id);
                const atual = await cfg.obter(op.colecao, id);
                if (!atual) return { ok: true, repetido: true };
                if (op.base && !iguais(atual, op.base)) throw erro('conflito', 'Outra pessoa alterou este registro antes da exclusão.');
                await cfg.excluir(op.colecao, id);
                return { ok: true };
            }
            if (op.tipo === 'acao') {
                let noServidor = false;
                if (cfg.acao && typeof cfg.acao.disponivel === 'function') {
                    try { noServidor = !!(await cfg.acao.disponivel(op.nome)); } catch (e) { noServidor = false; }
                }
                if (noServidor) {
                    const r = await cfg.acao.executar(op.nome, op.dados || {}, { op: op.op });
                    if (r && r.ok === false) {
                        const e = erro(codigoErro({ message: r.erro || '' }), r.erro || 'A ação foi recusada pelo servidor.');
                        throw e;
                    }
                    return { ok: true, dados: r && r.dados, modo: 'servidor' };
                }
                if (op.local && op.local.colecao) {
                    const r = await salvarComCuidado(op.op, op.local.colecao, op.local.dados, op.local.base, op.numerar);
                    return Object.assign({ modo: 'local' }, r);
                }
                throw erro('indisponivel', 'Esta operação fica disponível depois da atualização do servidor.');
            }
            throw erro('invalido', 'Operação inválida.');
        };
    }

    // Lista para a tela: o que veio do servidor + o que ainda está na fila
    // (a pessoa vê o que acabou de fazer, mesmo sem sinal). Itens da fila
    // ganham _pendente = estado da operação.
    function aplicarPendencias(lista, ops, colecao) {
        const out = (Array.isArray(lista) ? lista : []).map((x) => x);
        (ops || []).forEach((op) => {
            let reg = null, col = op.colecao, excluir = false;
            if (op.tipo === 'salvar') reg = op.dados;
            else if (op.tipo === 'acao' && op.local) { reg = op.local.dados; col = op.local.colecao; }
            else if (op.tipo === 'excluir') excluir = true;
            if (col !== colecao) return;
            const id = reg ? reg.id : op.id;
            const i = out.findIndex((x) => x && x.id === id);
            if (excluir) { if (i > -1) out.splice(i, 1); return; }
            if (!reg) return;
            const v = Object.assign({}, reg, { _pendente: op.estado || 'pendente' });
            if (i > -1) out[i] = v; else out.push(v);
        });
        return out;
    }

    return {
        criarFila, criarEnviador, armazemMemoria, armazemIndexedDB, nomeBanco,
        gerarId, novoIdRegistro, codigoErro, erro, iguais, aplicarPendencias, PERMANENTES
    };
});
