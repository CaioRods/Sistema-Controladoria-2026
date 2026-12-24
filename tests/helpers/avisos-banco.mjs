// Banco Postgres em memória (PGlite) para os testes dos AVISOS (016).
//
// Se existir o helper comum tests/helpers/pg-supabase.mjs (OPERACAO), usa ele
// para o Supabase simulado. Sem ele, monta aqui um Supabase mínimo (auth,
// roles anon/authenticated/service_role) e roda 000..008.
//
// A 009 (DADOS) é tentada; se ainda não existir ou falhar, cria uma tabela
// aw_eventos simples com as colunas do contrato (R4-ORDENS 1.2), para testar o
// gatilho dos avisos sem depender do andamento dos outros tópicos.
//
// PGlite: o pacote @electric-sql/pglite do projeto ou, se não estiver
// instalado, a pasta indicada em AW_PGLITE_DIR (…/node_modules/@electric-sql/pglite).
// Desenvolvido por Caio Victor Rodrigues.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIG = path.join(RAIZ, 'supabase', 'migrations');
const RB = path.join(RAIZ, 'supabase', 'rollback');

async function carregarPGlite() {
    try {
        const m = await import('@electric-sql/pglite');
        const c = await import('@electric-sql/pglite/contrib/pgcrypto');
        return { PGlite: m.PGlite, pgcrypto: c.pgcrypto };
    } catch (e) { /* tenta a pasta indicada */ }
    const dir = process.env.AW_PGLITE_DIR;
    if (dir && fs.existsSync(path.join(dir, 'dist', 'index.js'))) {
        const m = await import(pathToFileURL(path.join(dir, 'dist', 'index.js')).href);
        const c = await import(pathToFileURL(path.join(dir, 'dist', 'contrib', 'pgcrypto.js')).href);
        return { PGlite: m.PGlite, pgcrypto: c.pgcrypto };
    }
    return null;
}

async function helperComum() {
    const f = path.join(RAIZ, 'tests', 'helpers', 'pg-supabase.mjs');
    if (!fs.existsSync(f)) return null;
    try {
        const h = await import(pathToFileURL(f).href);
        if (typeof h.novoBanco === 'function' && typeof h.temPGlite === 'function' && await h.temPGlite()) return h;
    } catch (e) { /* usa o banco próprio */ }
    return null;
}

export async function temBanco() {
    return !!(await helperComum()) || !!(await carregarPGlite());
}

export const arquivoMigracao = (n) => fs.readdirSync(MIG).filter((f) => f.startsWith(n + '_') && f.endsWith('.sql')).map((f) => path.join(MIG, f))[0] || null;
export const arquivoRollback = (n) => { const f = path.join(RB, n + '_desfazer.sql'); return fs.existsSync(f) ? f : null; };

const SUPABASE_FALSO = `
create schema if not exists extensions; create extension if not exists pgcrypto schema extensions;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end $$;
create schema auth;
create table auth.users (instance_id uuid, id uuid primary key, aud text, role text, email text unique, encrypted_password text, email_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz, confirmation_token text, recovery_token text, email_change_token_new text, email_change text);
create table auth.identities (id uuid primary key, provider_id text, user_id uuid references auth.users(id) on delete cascade, identity_data jsonb, provider text, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid, status text, factor_type text default 'totp');
create function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner_id text default auth.uid()::text);
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
alter table storage.objects enable row level security;
grant usage on schema auth, public, extensions, storage to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.jwt() to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated;
alter default privileges in schema public grant all on tables to service_role;
`;

// Tabela de eventos com as colunas do contrato da 009 (só quando a 009 não existe)
export const EVENTOS_SIMPLES = `
create table if not exists public.aw_eventos (
  id bigserial primary key, tenant_id uuid not null, tipo text not null, entidade text, entidade_id text,
  dados jsonb not null default '{}'::jsonb, criado_em timestamptz not null default now());`;

async function bancoProprio() {
    const pg = await carregarPGlite();
    if (!pg) return null;
    const db = new pg.PGlite({ extensions: { pgcrypto: pg.pgcrypto } });
    const q = async (s, p) => (await db.query(s, p)).rows;
    const one = async (s, p) => (await q(s, p))[0];
    const comoSuper = async () => { await db.exec(`reset role; select set_config('request.jwt.claim.sub','',false); select set_config('request.jwt.claims','{}',false);`); };
    const falha = async (s, p) => { try { await db.query(s, p); return null; } catch (e) { return String(e.message || e).split('\n')[0]; } };
    const rodar = async (f) => { await comoSuper(); try { await db.exec(fs.readFileSync(f, 'utf8')); } catch (e) { try { await db.exec('rollback'); } catch (e2) { /* nada aberto */ } throw e; } };
    await db.exec(SUPABASE_FALSO);
    for (const n of ['000', '001', '002', '003', '004', '005', '006', '007', '008']) {
        const f = arquivoMigracao(n);
        if (f) await rodar(f);
    }
    await comoSuper();
    await db.exec(`insert into public.tenants (slug, nome, status, plano, modulos) values ('outra', 'Outra Empresa', 'ativo', 'profissional', '["*"]') on conflict (slug) do nothing;`);
    async function usuario(slug, username, { role = 'user', sector = 'conferente', sub = null, email = null } = {}) {
        await comoSuper();
        const t = await one(`select id from public.tenants where slug = $1`, [slug]);
        const id = (await one(`select gen_random_uuid() id`)).id;
        await db.query(`insert into auth.users (id, email, aud, role) values ($1, $2, 'authenticated', 'authenticated')`, [id, email || `${username}@${slug}.controladoria-aw.local`]);
        await db.query(`insert into public.profiles (id, username, role, sector, sub_type, full_name, active, must_change_password, tenant_id) values ($1, $2, $3, $4, $5, $2, true, false, $6)`, [id, username, role, sector, sub, t.id]);
        return id;
    }
    async function como(slug, username) {
        await comoSuper();
        if (username == null) { await db.exec('set role anon'); return null; }
        const r = await one(`select p.id from public.profiles p join public.tenants t on t.id = p.tenant_id where t.slug = $1 and lower(p.username) = lower($2)`, [slug, username]);
        if (!r) throw new Error('sem usuário ' + slug + '/' + username);
        await db.exec(`select set_config('request.jwt.claim.sub','${r.id}',false); select set_config('request.jwt.claims','{"aal":"aal1","sub":"${r.id}"}',false); set role authenticated;`);
        return r.id;
    }
    return { db, q, one, falha, comoSuper, como, usuario, rodar, fechar: () => db.close(), proprio: true };
}

// Abre o banco com 000..008 (+ 009 se der) e devolve também { tem009 }.
export async function abrirBanco() {
    const h = await helperComum();
    let b = null;
    if (h) {
        try {
            b = await h.novoBanco({ ate: '008' });
            b.rodar = async (f) => { await b.comoSuper(); try { await b.db.exec(fs.readFileSync(f, 'utf8')); } catch (e) { try { await b.db.exec('rollback'); } catch (e2) { /* nada */ } throw e; } };
        } catch (e) { b = null; }
    }
    if (!b) b = await bancoProprio();
    if (!b) return null;
    // usuários que os testes usam (o helper comum já cria alguns)
    const existe = async (slug, u) => !!(await b.one(`select 1 x from public.profiles p join public.tenants t on t.id = p.tenant_id where t.slug = $1 and lower(p.username) = lower($2)`, [slug, u]));
    const garantir = async (slug, u, o) => { await b.comoSuper(); if (!(await existe(slug, u))) await b.usuario(slug, u, o); };
    await garantir('wilson', 'admin', { role: 'admin', sector: 'admin' });
    await garantir('wilson', 'encarregado', { role: 'Encarregado', sector: 'recebimento' });
    await garantir('wilson', 'conferente', { sector: 'conferente' });
    await garantir('wilson', 'comprador', { sector: 'compras' });
    await garantir('wilson', 'recebedor', { sector: 'recebimento' });
    await garantir('wilson', 'manut', { sector: 'conferente', sub: 'MANUT' });
    await garantir('outra', 'admin2', { role: 'admin', sector: 'admin' });
    await garantir('outra', 'comprador2', { sector: 'compras' });
    // 009 (opcional)
    let tem009 = false;
    const f009 = arquivoMigracao('009');
    if (f009) {
        try { await b.rodar(f009); tem009 = true; } catch (e) { b.erro009 = String(e.message || e).split('\n')[0]; }
    }
    if (!tem009) { await b.comoSuper(); await b.db.exec(EVENTOS_SIMPLES); }
    b.tem009 = tem009;
    return b;
}
