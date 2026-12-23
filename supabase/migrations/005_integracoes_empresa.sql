-- =====================================================================
-- Controladoria — 005: integrações por empresa
--
-- Rode DEPOIS do 004. Numa transação só; pode ser rodado mais de uma vez.
--
-- O que faz:
--   1. Tabela "integracoes": cada empresa tem o seu token de entrada
--      (/api/integracao) e as suas credenciais do Sankhya (/api/sankhya).
--      - O token de entrada é guardado só como hash SHA-256 (ninguém lê o token).
--      - As credenciais do Sankhya ficam CIFRADAS pelo servidor da Vercel
--        (AES-256-GCM com a variável INTEGRACAO_CHAVE); o banco só guarda o texto cifrado.
--      - O site (anon/authenticated) não lê nem grava esta tabela: só as
--        funções da Vercel com a chave de serviço.
--   2. Função integracoes_status(): o administrador da empresa vê o que está
--      configurado, sem ver segredo nenhum.
--
-- Sem esta migração, a Wilson continua usando as variáveis da Vercel
-- (INTEGRACAO_TOKEN e SANKHYA_*), como hoje.
-- =====================================================================

begin;

create table if not exists public.integracoes (
    id            bigint generated always as identity primary key,
    tenant_id     uuid not null references public.tenants (id) on delete cascade,
    tipo          text not null check (tipo in ('entrada', 'sankhya')),
    token_hash    text unique,                       -- sha256 (hex) do token de entrada
    config        jsonb not null default '{}'::jsonb, -- dados não secretos (ex.: base_url)
    segredo       text,                               -- credenciais cifradas pelo servidor
    ativo         boolean not null default true,
    criado_em     timestamptz not null default now(),
    atualizado_em timestamptz not null default now(),
    unique (tenant_id, tipo)
);

alter table public.integracoes enable row level security;
revoke all on public.integracoes from anon, authenticated;
-- Sem política: só a chave de serviço (funções da Vercel) usa a tabela.

create or replace function public.integracoes_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.atualizado_em := now();
    return new;
end;
$$;
drop trigger if exists integracoes_touch on public.integracoes;
create trigger integracoes_touch
    before update on public.integracoes
    for each row execute function public.integracoes_touch();

create or replace function public.integracoes_status()
returns table (tipo text, ativo boolean, tem_token boolean, tem_credenciais boolean, config jsonb, atualizado_em timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if not public.is_admin() then
        raise exception 'Acesso negado.';
    end if;
    return query
        select i.tipo, i.ativo, i.token_hash is not null, i.segredo is not null,
               i.config - 'senha' - 'password' - 'client_secret', i.atualizado_em
          from public.integracoes i
         where i.tenant_id = public.current_tenant()
         order by i.tipo;
end;
$$;

revoke all on function public.integracoes_status() from public, anon;
grant execute on function public.integracoes_status() to authenticated;

commit;

-- Conferência
select
    (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'integracoes') as tabela_integracoes,
    (select count(*) from public.integracoes) as integracoes_cadastradas,
    (select relrowsecurity from pg_class where oid = 'public.integracoes'::regclass) as rls_ligado;
