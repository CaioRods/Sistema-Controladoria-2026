// Cliente "supabase-js" de mentira sobre o PGlite (tests/helpers/pg-supabase.mjs), só com o que as
// funções do comercial usam: from().select/insert/upsert/update/delete com eq/neq/gt/gte/lt/lte/in/is,
// order, limit, range, maybeSingle, single, throwOnError; rpc(); auth.admin.createUser/deleteUser;
// auth.getUser(token). Serve para rodar api/onboarding.js, api/billing/*, api/conta.js e as tarefas
// contra as migrações de verdade (teste de ponta a ponta tests/comercial-ciclo.test.mjs).
//
//   const sb = clienteSupabase(banco)                       // chave de serviço (superusuário)
//   const sbAna = clienteSupabase(banco, { como: ['beta', 'ana'] })   // como um usuário (RLS vale)
//
// Todas as operações passam por uma fila única (o PGlite tem uma conexão só e o papel muda por operação).
// Desenvolvido por Caio Victor Rodrigues.

const fila = new WeakMap();
function emFila(banco, fn) {
    const anterior = fila.get(banco) || Promise.resolve();
    const p = anterior.then(fn, fn);
    fila.set(banco, p.catch(() => {}));
    return p;
}
const id = (s) => '"' + String(s).replace(/"/g, '""') + '"';
const valor = (v) => (v !== null && typeof v === 'object' && !(v instanceof Date)) ? JSON.stringify(v) : v;
// Datas como o PostgREST devolve (texto ISO), não como Date do PGlite
const ts = (v) => String(v).replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00');
const PARSERS = { 1082: (v) => v, 1114: ts, 1184: ts };
const qr = async (banco, sql, params) => (await banco.db.query(sql, params, { parsers: PARSERS })).rows;
const erroDe = (e) => ({ code: e && e.code ? String(e.code) : 'PGLITE', message: String((e && e.message) || e).split('\n')[0] });

async function chavePrimaria(banco, tabela) {
    const r = await banco.q(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = ('public.' || $1)::regclass and i.indisprimary`, [tabela]);
    return r.map(x => x.attname);
}

class Consulta {
    constructor(cli, tabela) {
        Object.assign(this, { cli, tabela, op: 'select', cols: '*', filtros: [], ordem: [], lim: null, off: null, um: null,
            contar: false, cabeca: false, dados: null, conflito: null, devolver: false, lancar: false });
    }
    select(cols = '*', o = {}) {
        if (this.op === 'select') { this.cols = cols; this.contar = !!o.count; this.cabeca = !!o.head; } else this.devolver = true;
        return this;
    }
    insert(d) { this.op = 'insert'; this.dados = d; return this; }
    upsert(d, o = {}) { this.op = 'upsert'; this.dados = d; this.conflito = o.onConflict || null; return this; }
    update(d) { this.op = 'update'; this.dados = d; return this; }
    delete() { this.op = 'delete'; return this; }
    eq(c, v) { this.filtros.push([c, '=', v]); return this; }
    neq(c, v) { this.filtros.push([c, '<>', v]); return this; }
    gt(c, v) { this.filtros.push([c, '>', v]); return this; }
    gte(c, v) { this.filtros.push([c, '>=', v]); return this; }
    lt(c, v) { this.filtros.push([c, '<', v]); return this; }
    lte(c, v) { this.filtros.push([c, '<=', v]); return this; }
    in(c, lista) { this.filtros.push([c, 'in', lista]); return this; }
    is(c, v) { this.filtros.push([c, 'is', v]); return this; }
    order(c, { ascending = true } = {}) { this.ordem.push(id(c) + (ascending ? ' asc' : ' desc')); return this; }
    limit(n) { this.lim = n; return this; }
    range(a, b) { this.off = a; this.lim = b - a + 1; return this; }
    maybeSingle() { this.um = 'talvez'; return this; }
    single() { this.um = 'um'; return this; }
    throwOnError() { this.lancar = true; return this; }
    then(ok, falha) { return this.executar().then(ok, falha); }

    onde(params) {
        if (!this.filtros.length) return '';
        return ' where ' + this.filtros.map(([c, op, v]) => {
            if (op === 'in') {
                if (!v || !v.length) return 'false';
                return id(c) + ' in (' + v.map(x => { params.push(valor(x)); return '$' + params.length; }).join(', ') + ')';
            }
            if (op === 'is') return id(c) + ' is ' + (v === null ? 'null' : v ? 'true' : 'false');
            params.push(valor(v));
            return id(c) + ' ' + op + ' $' + params.length;
        }).join(' and ');
    }
    colunas() {
        return this.cols === '*' ? '*' : String(this.cols).split(',').map(s => s.trim()).filter(Boolean).map(id).join(', ');
    }
    async montar(banco) {
        const t = 'public.' + id(this.tabela);
        const params = [];
        if (this.op === 'select') {
            let sql = `select ${this.colunas()} from ${t}` + this.onde(params);
            if (this.ordem.length) sql += ' order by ' + this.ordem.join(', ');
            if (this.lim != null) sql += ' limit ' + Number(this.lim);
            if (this.off != null) sql += ' offset ' + Number(this.off);
            return { sql, params };
        }
        if (this.op === 'insert' || this.op === 'upsert') {
            const linhas = Array.isArray(this.dados) ? this.dados : [this.dados];
            const cols = [...new Set(linhas.flatMap(l => Object.keys(l)))];
            const vals = linhas.map(l => '(' + cols.map(c => {
                if (!(c in l)) return 'default';
                params.push(valor(l[c])); return '$' + params.length;
            }).join(', ') + ')').join(', ');
            let sql = `insert into ${t} (${cols.map(id).join(', ')}) values ${vals}`;
            if (this.op === 'upsert') {
                const conf = this.conflito ? this.conflito.split(',').map(s => s.trim()) : await chavePrimaria(banco, this.tabela);
                const resto = cols.filter(c => !conf.includes(c));
                sql += ` on conflict (${conf.map(id).join(', ')}) do ` + (resto.length ? 'update set ' + resto.map(c => `${id(c)} = excluded.${id(c)}`).join(', ') : 'nothing');
            }
            return { sql: sql + (this.devolver ? ' returning *' : ''), params };
        }
        if (this.op === 'update') {
            const sets = Object.keys(this.dados).map(c => { params.push(valor(this.dados[c])); return `${id(c)} = $${params.length}`; });
            return { sql: `update ${t} set ${sets.join(', ')}` + this.onde(params) + (this.devolver ? ' returning *' : ''), params };
        }
        return { sql: `delete from ${t}` + this.onde(params) + (this.devolver ? ' returning *' : ''), params };
    }
    async executar() {
        const cli = this.cli;
        const r = await emFila(cli.banco, async () => {
            await cli.entrar();
            try {
                const { sql, params } = await this.montar(cli.banco);
                if (this.op === 'select' && this.contar) {
                    const p2 = []; const n = (await cli.banco.one(`select count(*)::int n from public.${id(this.tabela)}` + this.onde(p2), p2)).n;
                    const data = this.cabeca ? null : await qr(cli.banco, sql, params);
                    return { data, count: n, error: null };
                }
                const linhas = await qr(cli.banco, sql, params);
                if (this.op !== 'select' && !this.devolver) return { data: null, error: null };
                if (this.um) {
                    if (linhas.length > 1 || (this.um === 'um' && !linhas.length)) return { data: null, error: { code: 'PGRST116', message: 'esperava uma linha, veio ' + linhas.length } };
                    return { data: linhas[0] || null, error: null };
                }
                return { data: linhas, error: null };
            } catch (e) {
                return { data: null, error: erroDe(e) };
            } finally {
                await cli.banco.comoSuper().catch(() => {});
            }
        });
        if (this.lancar && r.error) throw Object.assign(new Error(r.error.message), r.error);
        return r;
    }
}

export function clienteSupabase(banco, { como = null } = {}) {
    const cli = {
        banco,
        async entrar() { if (como) await banco.como(como[0], como[1]); else await banco.comoSuper(); },
        from: (t) => new Consulta(cli, t),
        async rpc(nome, args = {}) {
            return emFila(banco, async () => {
                await cli.entrar();
                try {
                    const ks = Object.keys(args || {});
                    const params = ks.map(k => valor(args[k]));
                    const info = await banco.one(`select bool_or(proretset) s from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                        where n.nspname = 'public' and p.proname = $1`, [nome]);
                    if (!info || info.s === null) return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${nome} in the schema cache` } };
                    const linhas = await qr(banco, `select * from public.${id(nome)}(${ks.map((k, i) => `${id(k)} => $${i + 1}`).join(', ')})`, params);
                    if (info.s) return { data: linhas, error: null };
                    const l = linhas[0] || {};
                    return { data: nome in l ? l[nome] : (Object.values(l)[0] ?? null), error: null };
                } catch (e) {
                    return { data: null, error: erroDe(e) };
                } finally {
                    await banco.comoSuper().catch(() => {});
                }
            });
        },
        auth: {
            admin: {
                async createUser({ email, password, app_metadata = {}, user_metadata = {} }) {
                    return emFila(banco, async () => {
                        await banco.comoSuper();
                        try {
                            if (await banco.one('select 1 from auth.users where lower(email) = lower($1)', [email])) return { data: null, error: { message: 'User already registered' } };
                            const u = (await banco.one('select public._create_auth_user($1, $2) id', [email, password])).id;
                            await banco.q(`update auth.users set raw_app_meta_data = raw_app_meta_data || $2::jsonb, raw_user_meta_data = $3::jsonb where id = $1`,
                                [u, JSON.stringify(app_metadata), JSON.stringify(user_metadata)]);
                            return { data: { user: { id: u, email } }, error: null };
                        } catch (e) { return { data: null, error: erroDe(e) }; }
                    });
                },
                async deleteUser(uid) {
                    return emFila(banco, async () => { await banco.comoSuper(); await banco.q('delete from auth.users where id = $1', [uid]); return { data: {}, error: null }; });
                }
            }
        }
    };
    return cli;
}

// Contexto igual ao de api/_lib/tenant.js getContext(), para o usuário slug/username.
export async function contextoDe(banco, slug, username) {
    const p = await banco.one(`select p.*, t.slug as t_slug from public.profiles p join public.tenants t on t.id = p.tenant_id
        where t.slug = $1 and lower(p.username) = lower($2)`, [slug, username]);
    if (!p) throw new Error('sem usuário ' + slug + '/' + username);
    const t = await banco.one('select * from public.tenants where id = $1', [p.tenant_id]);
    const plat = !!(await banco.one('select 1 from public.platform_admins where user_id = $1', [p.id]));
    return { user: { id: p.id, email: username + '@teste' }, profile: p, tenant: t, isAdmin: p.role === 'admin' || plat,
        isPlatformAdmin: plat, sb: clienteSupabase(banco, { como: [slug, username] }) };
}
