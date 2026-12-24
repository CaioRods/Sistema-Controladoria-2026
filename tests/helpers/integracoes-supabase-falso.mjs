// Cliente do Supabase falso (em memória) para os testes da API v1 e da fila
// de webhooks. Implementa só o que api/v1.js, api/_lib/v1-recursos.js e
// api/_lib/outbox.js usam: from().select/eq/is/gte/gt/in/or/order/limit/range/
// update e rpc(). Tabela ausente responde como o PostgREST (PGRST205).
// Desenvolvido por Caio Victor Rodrigues.

const comparar = (a, b) => {
    if (a == null && b == null) return 0;
    if (a == null) return -1;
    if (b == null) return 1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
};

// "a.gt.\"x\",and(b.eq.\"y\",c.gt.\"z\")" -> árvore de condições
function dividirTopo(txt) {
    const partes = []; let nivel = 0, aspas = false, atual = '';
    for (let i = 0; i < txt.length; i++) {
        const ch = txt[i];
        if (ch === '\\' && aspas) { atual += ch + txt[++i]; continue; }
        if (ch === '"') aspas = !aspas;
        if (!aspas && ch === '(') nivel++;
        if (!aspas && ch === ')') nivel--;
        if (!aspas && nivel === 0 && ch === ',') { partes.push(atual); atual = ''; continue; }
        atual += ch;
    }
    if (atual) partes.push(atual);
    return partes;
}
function condicao(txt) {
    const m = txt.match(/^(and|or)\((.*)\)$/);
    if (m) {
        const filhos = dividirTopo(m[2]).map(condicao);
        return m[1] === 'and' ? (l) => filhos.every((f) => f(l)) : (l) => filhos.some((f) => f(l));
    }
    const p = txt.match(/^([a-z_]+)\.(eq|gt|gte|lt|lte)\.(.*)$/);
    if (!p) throw new Error('filtro or não entendido: ' + txt);
    let v = p[3];
    if (v.startsWith('"')) v = v.slice(1, -1).replace(/\\(.)/g, '$1');
    const op = { eq: (c) => c === 0, gt: (c) => c > 0, gte: (c) => c >= 0, lt: (c) => c < 0, lte: (c) => c <= 0 }[p[2]];
    return (l) => op(comparar(l[p[1]], v));
}

export function supabaseFalso({ tabelas = {}, rpcs = {}, falhas = {} } = {}) {
    const chamadas = [];
    const db = tabelas;

    function consulta(nome) {
        const st = { filtros: [], ordem: [], limite: null, inicio: 0, fim: null, patch: null };
        const exec = async () => {
            chamadas.push({ tabela: nome, filtros: st.filtros.length, patch: !!st.patch });
            if (falhas[nome]) return { data: null, error: falhas[nome] };
            if (!(nome in db)) return { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${nome}' in the schema cache` } };
            let linhas = db[nome].filter((l) => st.filtros.every((f) => f(l)));
            if (st.patch) {
                linhas.forEach((l) => Object.assign(l, st.patch));
                return { data: null, error: null };
            }
            linhas = linhas.slice().sort((a, b) => {
                for (const [col, asc] of st.ordem) { const c = comparar(a[col], b[col]); if (c) return asc ? c : -c; }
                return 0;
            });
            if (st.fim != null) linhas = linhas.slice(st.inicio, st.fim + 1);
            if (st.limite != null) linhas = linhas.slice(0, st.limite);
            return { data: linhas.map((l) => JSON.parse(JSON.stringify(l))), error: null };
        };
        const q = {
            select() { return q; },
            update(p) { st.patch = p; return q; },
            eq(c, v) { st.filtros.push((l) => String(l[c]) === String(v)); return q; },
            is(c, v) { st.filtros.push((l) => (v === null ? l[c] == null : l[c] === v)); return q; },
            gte(c, v) { st.filtros.push((l) => comparar(l[c], v) >= 0); return q; },
            gt(c, v) { st.filtros.push((l) => comparar(l[c], v) > 0); return q; },
            in(c, vs) { const s = new Set(vs.map(String)); st.filtros.push((l) => s.has(String(l[c]))); return q; },
            or(txt) { const fs = dividirTopo(txt).map(condicao); st.filtros.push((l) => fs.some((f) => f(l))); return q; },
            order(c, o = {}) { st.ordem.push([c, o.ascending !== false]); return q; },
            limit(n) { st.limite = n; return q; },
            range(a, b) { st.inicio = a; st.fim = b; return q; },
            then(res, rej) { return exec().then(res, rej); }
        };
        return q;
    }

    return {
        chamadas,
        tabelas: db,
        falhas,
        from: (nome) => consulta(nome),
        async rpc(nome, args) {
            chamadas.push({ rpc: nome });
            const f = rpcs[nome];
            if (!f) return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${nome}` } };
            try { return { data: await f(args || {}), error: null }; } catch (e) { return { data: null, error: { code: e.code || 'P0001', message: e.message } }; }
        }
    };
}

// Resposta falsa no formato do Vercel/Express
export function respostaFalsa() {
    const r = { statusCode: 200, cabecalhos: {}, corpo: undefined };
    r.setHeader = (k, v) => { r.cabecalhos[String(k).toLowerCase()] = v; return r; };
    r.status = (s) => { r.statusCode = s; return r; };
    r.json = (o) => { r.corpo = o; return r; };
    r.end = () => r;
    return r;
}
