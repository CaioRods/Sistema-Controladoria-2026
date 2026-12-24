// Supabase simulado num Postgres em memória (PGlite) para testar as migrações SQL.
// Uso nos testes (tests/<topico>-sql.test.mjs):
//
//   import { temPGlite, novoBanco } from './helpers/pg-supabase.mjs';
//   const skip = (await temPGlite()) ? false : 'PGlite não instalado (rode npm install)';
//   test('...', { skip }, async () => {
//       const b = await novoBanco({ ate: '009' });
//       await b.como('wilson', 'conferente');
//       const linhas = await b.q('select * from public.app_data');
//       await b.fechar();
//   });
//
// Interface (contrato da rodada 4, ORDEM OPERACAO; só acréscimos daqui em diante):
//   temPGlite() -> boolean
//   novoBanco({ ate = 'ultima', appData = null }) -> Banco
//   Banco: { db, q(sql, params) -> rows, one(sql, params) -> row, falha(sql, params) -> string|null,
//            comoSuper(), como(slug, username|null), usuario(slug, username, { role, sector, sub }) -> uuid,
//            migrar(ate), desfazer(numero), migracoes: string[], fechar() }
//   Acréscimos: tenantId(slug) -> uuid, executar(caminhoOuSql), como(slug, username, { aal }),
//               usuario(..., { perfil }) também grava o perfil da matriz em mapa_cego_users,
//               cabecalhos(obj) define request.headers (ip/user-agent), RAIZ, MIGRACOES, ROLLBACK.
//
// O que é criado:
//   - schemas auth (users, identities, mfa_factors, uid(), jwt(), role(), email()), storage
//     (buckets, objects, foldername()), extensions (pgcrypto, uuid-ossp; pg_trgm disponível);
//   - papéis anon, authenticated e service_role (este com bypassrls), como no Supabase;
//   - app_data recebe `appData` depois da 000 (objeto { chave: valor } com valor em texto JSON ou objeto);
//   - ao passar pela 004: empresa 'wilson' (criada pela 004) e 'outra' (ativa, corporativo), usuários
//     admin, conferente, encarregado e comprador na wilson e admin2 na outra (senha 'senha123').
// Nunca usa dados reais: sem appData, a 001 cria só os usuários padrão do sistema.
// Desenvolvido por Caio Victor Rodrigues.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MIGRACOES = path.join(RAIZ, 'supabase', 'migrations');
export const ROLLBACK = path.join(RAIZ, 'supabase', 'rollback');

let _mod = undefined;
async function carregar() {
    if (_mod !== undefined) return _mod;
    try {
        const base = await import('@electric-sql/pglite');
        const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
        const { uuid_ossp } = await import('@electric-sql/pglite/contrib/uuid_ossp');
        const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
        _mod = { PGlite: base.PGlite, extensoes: { pgcrypto, uuid_ossp, pg_trgm } };
    } catch {
        _mod = null;
    }
    return _mod;
}

export async function temPGlite() {
    return !!(await carregar());
}

// Lista das migrações no disco, em ordem: ['000_app_data.sql', ...]
export function listarMigracoes() {
    if (!fs.existsSync(MIGRACOES)) return [];
    return fs.readdirSync(MIGRACOES).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
}

const num = (f) => String(f).slice(0, 3);
const normAte = (ate) => {
    if (ate == null || ate === 'ultima') return '999';
    const s = String(ate).replace(/\D/g, '');
    if (!s) throw new Error('ate inválido: ' + ate);
    return s.padStart(3, '0').slice(0, 3);
};

const SUPABASE_SIMULADO = `
create schema if not exists extensions;
create extension if not exists pgcrypto schema extensions;
create extension if not exists "uuid-ossp" schema extensions;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create table auth.users (
  instance_id uuid, id uuid primary key, aud text, role text, email text unique, encrypted_password text,
  email_confirmed_at timestamptz, invited_at timestamptz, last_sign_in_at timestamptz,
  raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz,
  confirmation_token text, recovery_token text, email_change_token_new text, email_change text,
  phone text, banned_until timestamptz, deleted_at timestamptz, is_sso_user boolean default false
);
create table auth.identities (
  id uuid primary key, provider_id text, user_id uuid references auth.users(id) on delete cascade,
  identity_data jsonb, provider text, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz,
  email text
);
create table auth.mfa_factors (
  id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade,
  status text, factor_type text default 'totp', friendly_name text, created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table auth.sessions (
  id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade,
  created_at timestamptz default now(), updated_at timestamptz default now(), aal text default 'aal1'
);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.role() returns text language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
create function auth.email() returns text language sql stable as
  $$ select (select u.email from auth.users u where u.id = auth.uid()) $$;
create schema if not exists storage;
create table storage.buckets (
  id text primary key, name text, owner uuid, public boolean default false, file_size_limit bigint,
  allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text,
  owner uuid default auth.uid(), owner_id text default auth.uid()::text, metadata jsonb,
  created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz,
  unique (bucket_id, name)
);
create function storage.foldername(name text) returns text[] language sql immutable as
  $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
create function storage.filename(name text) returns text language sql immutable as
  $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create function storage.extension(name text) returns text language sql immutable as
  $$ select lower(split_part(storage.filename(name), '.', array_length(string_to_array(storage.filename(name), '.'), 1))) $$;
alter table storage.objects enable row level security;
alter table storage.buckets enable row level security;
grant usage on schema auth, public, extensions, storage to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
grant select on storage.buckets to anon, authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant usage, select on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

// Usuários de teste criados quando a 004 é aplicada.
const USUARIOS_PADRAO = [
    ['wilson', 'admin', { role: 'admin', sector: 'recebimento' }],
    ['wilson', 'conferente', { role: 'user', sector: 'conferente' }],
    ['wilson', 'encarregado', { role: 'Encarregado', sector: 'recebimento' }],
    ['wilson', 'comprador', { role: 'user', sector: 'compras' }],
    ['outra', 'admin2', { role: 'admin', sector: 'recebimento' }],
];

export async function novoBanco({ ate = 'ultima', appData = null } = {}) {
    const mod = await carregar();
    if (!mod) throw new Error('PGlite não instalado: rode npm install (devDependency @electric-sql/pglite).');
    const db = new mod.PGlite({ extensions: mod.extensoes });
    await db.waitReady;

    const primeiraLinha = (e) => String((e && e.message) || e).split('\n')[0];
    const q = async (sql, params) => (await db.query(sql, params)).rows;
    const one = async (sql, params) => (await q(sql, params))[0];
    const falha = async (sql, params) => {
        try { await db.query(sql, params); return null; } catch (e) { return primeiraLinha(e); }
    };

    let cabecalhosAtuais = '{}';
    const comoSuper = async () => {
        await db.exec(`reset role;
            select set_config('request.jwt.claim.sub', '', false);
            select set_config('request.jwt.claim.role', '', false);
            select set_config('request.jwt.claims', '{}', false);`);
        await db.query(`select set_config('request.headers', $1, false)`, [cabecalhosAtuais]);
    };

    const tem004 = async () => !!(await one(`select to_regclass('public.tenants') is not null as t`)).t;

    const tenantId = async (slug) => {
        await comoSuper();
        if (!(await tem004())) return null;
        const r = await one(`select id from public.tenants where slug = $1`, [slug]);
        return r ? r.id : null;
    };

    const acharPerfil = async (slug, username) => {
        if (await tem004()) {
            return one(`select p.id from public.profiles p join public.tenants t on t.id = p.tenant_id
                         where t.slug = $1 and lower(p.username) = lower($2)`, [slug, username]);
        }
        return one(`select id from public.profiles where lower(username) = lower($1)`, [username]);
    };

    const como = async (slug, username, { aal = 'aal1' } = {}) => {
        await comoSuper();
        if (!username) { await db.exec('set role anon'); return null; }
        const r = await acharPerfil(slug, username);
        if (!r) throw new Error('sem usuário ' + slug + '/' + username);
        const claims = JSON.stringify({ sub: r.id, role: 'authenticated', aal, aud: 'authenticated' });
        await db.query(`select set_config('request.jwt.claim.sub', $1, false),
                               set_config('request.jwt.claim.role', 'authenticated', false),
                               set_config('request.jwt.claims', $2, false)`, [r.id, claims]);
        await db.exec('set role authenticated');
        return r.id;
    };

    const usuario = async (slug, username, { role = 'user', sector = 'conferente', sub = null, perfil = null } = {}) => {
        await comoSuper();
        const comEmpresa = await tem004();
        let t = null;
        if (comEmpresa) {
            t = (await one(`select id from public.tenants where slug = $1`, [slug]) || {}).id;
            if (!t) throw new Error('empresa inexistente: ' + slug);
        }
        let r = await acharPerfil(slug, username);
        if (r) {
            await db.query(`update public.profiles set role = $2, sector = $3, sub_type = $4, active = true,
                               must_change_password = false where id = $1`, [r.id, role, sector, sub]);
        } else {
            const email = comEmpresa
                ? (await one(`select public.username_to_email($1, $2) e`, [username, t])).e
                : (await one(`select public.username_to_email($1) e`, [username])).e;
            const id = (await one(`select public._create_auth_user($1, 'senha123') id`, [email])).id;
            if (comEmpresa) {
                await db.query(`insert into public.profiles (id, tenant_id, username, role, sector, sub_type, must_change_password)
                                values ($1, $2, $3, $4, $5, $6, false)`, [id, t, username, role, sector, sub]);
            } else {
                await db.query(`insert into public.profiles (id, username, role, sector, sub_type, must_change_password)
                                values ($1, $2, $3, $4, $5, false)`, [id, username, role, sector, sub]);
            }
            r = { id };
        }
        if (perfil && comEmpresa) {
            const atual = await one(`select value from public.app_data where tenant_id = $1 and key = 'mapa_cego_users'`, [t]);
            let lista = Array.isArray(atual && atual.value) ? atual.value : [];
            lista = lista.filter((u) => String(u.username || '').toLowerCase() !== username.toLowerCase());
            lista.push({ username, role, sector, subType: sub || undefined, perfil });
            await db.query(`insert into public.app_data (tenant_id, key, value) values ($1, 'mapa_cego_users', $2::jsonb)
                            on conflict (tenant_id, key) do update set value = excluded.value`, [t, JSON.stringify(lista)]);
        }
        return r.id;
    };

    const executar = async (caminhoOuSql) => {
        const sql = /\.sql$/i.test(caminhoOuSql) && fs.existsSync(caminhoOuSql)
            ? fs.readFileSync(caminhoOuSql, 'utf8') : caminhoOuSql;
        await comoSuper();
        try {
            await db.exec(sql);
        } catch (e) {
            try { await db.exec('rollback'); } catch { /* sem transação aberta */ }
            await comoSuper().catch(() => {});
            throw e;
        }
    };

    const semearEmpresas = async () => {
        await comoSuper();
        await db.query(`insert into public.tenants (slug, nome, status, plano)
                        values ('outra', 'Outra Empresa de Teste', 'ativo', 'corporativo')
                        on conflict (slug) do nothing`);
        for (const [slug, nome, opc] of USUARIOS_PADRAO) await usuario(slug, nome, opc);
    };

    const banco = {
        db, q, one, falha, comoSuper, como, usuario, tenantId, executar,
        migracoes: [],
        async cabecalhos(obj = {}) {
            cabecalhosAtuais = JSON.stringify(obj || {});
            await db.query(`select set_config('request.headers', $1, false)`, [cabecalhosAtuais]);
        },
        // Aplica as migrações do disco ainda não aplicadas, até `ate` (inclusive).
        async migrar(ateArg = 'ultima') {
            const limite = normAte(ateArg);
            for (const f of listarMigracoes()) {
                if (num(f) > limite) break;
                if (banco.migracoes.includes(f)) continue;
                try {
                    await executar(path.join(MIGRACOES, f));
                } catch (e) {
                    throw new Error(`migração ${f} falhou: ${primeiraLinha(e)}`);
                }
                banco.migracoes.push(f);
                if (num(f) === '000' && appData) {
                    for (const [k, v] of Object.entries(appData)) {
                        const valor = typeof v === 'string' ? v : JSON.stringify(v);
                        await db.query('insert into public.app_data (key, value) values ($1, $2::jsonb)', [k, valor]);
                    }
                }
                if (num(f) === '004') await semearEmpresas();
            }
            await comoSuper();
            return banco.migracoes.slice();
        },
        // Roda supabase/rollback/<numero>_*.sql (ex.: desfazer('009') ou desfazer(9)).
        async desfazer(numero) {
            const n = normAte(numero);
            const arq = fs.existsSync(ROLLBACK)
                ? fs.readdirSync(ROLLBACK).filter((f) => f.startsWith(n + '_') && f.endsWith('.sql')).sort()[0] : null;
            if (!arq) throw new Error('sem rollback para ' + n + ' em supabase/rollback/');
            try {
                await executar(path.join(ROLLBACK, arq));
            } catch (e) {
                throw new Error(`rollback ${arq} falhou: ${primeiraLinha(e)}`);
            }
            banco.migracoes = banco.migracoes.filter((f) => num(f) !== n);
            await comoSuper();
            return arq;
        },
        async fechar() {
            try { await db.close(); } catch { /* já fechado */ }
        },
    };

    await db.exec(SUPABASE_SIMULADO);
    await banco.migrar(ate);
    return banco;
}
