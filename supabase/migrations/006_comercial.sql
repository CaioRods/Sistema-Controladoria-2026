-- =====================================================================
-- Controladoria — 006: parte comercial do SaaS
--
-- Rode este arquivo inteiro no SQL Editor do Supabase DEPOIS do 004
-- (multiempresa) e do 005. Ele roda numa transação só: se algo der erro,
-- nada é aplicado. Pode ser rodado mais de uma vez sem problema.
--
-- O que faz:
--   A. planos           — Essencial / Profissional / Corporativo (preços,
--                         limites e módulos EDITÁVEIS nesta tabela).
--   B. assinaturas      — uma por empresa (tenant), com os dados do Asaas.
--      faturas          — cópia local das cobranças (vem do webhook).
--      billing_eventos  — cada aviso do Asaas gravado uma vez só
--                         (o webhook repetido não é processado de novo).
--   C. termos_versoes / termos_aceites — quem aceitou qual versão, quando,
--                         de qual IP (registro imutável).
--   D. leads            — pedidos de demonstração e piloto da página de vendas.
--   E. chamados_suporte — chamados do cliente para o fornecedor do SaaS.
--   F. emails_enviados, suporte_acessos, super_acoes — registros.
--   G. Funções: minha_assinatura(), tenant_uso(), registrar_lead(),
--      registrar_aceite(), chamado_mensagem(), comercial_email_login().
--
-- Nada aqui apaga dados de cliente. A Wilson (slug 'wilson') fica isenta
-- de cobrança (assinatura 'isenta').
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. Conferência: o 004 precisa estar aplicado
-- ---------------------------------------------------------------------
do $$
begin
    if to_regclass('public.tenants') is null
       or to_regprocedure('public.current_tenant()') is null
       or to_regprocedure('public.is_platform_admin()') is null then
        raise exception 'Aplique primeiro o 004_multiempresa.sql (tabela tenants, current_tenant() e is_platform_admin()).';
    end if;
end $$;

-- Dados de contato/cobrança da empresa (só acrescenta colunas)
alter table public.tenants add column if not exists razao_social     text;
alter table public.tenants add column if not exists cnpj             text;
alter table public.tenants add column if not exists email_contato    text;
alter table public.tenants add column if not exists telefone         text;
alter table public.tenants add column if not exists responsavel      text;
alter table public.tenants add column if not exists setor_atuacao    text;
alter table public.tenants add column if not exists origem           text;

-- ---------------------------------------------------------------------
-- A. Planos (valores editáveis; o site lê daqui)
-- ---------------------------------------------------------------------
create table if not exists public.planos (
    id                 text primary key,
    nome               text not null,
    descricao          text,
    preco_mensal       numeric(12,2) not null,
    preco_a_partir     boolean not null default false,
    preco_implantacao  numeric(12,2),
    preco_unidade_extra numeric(12,2),
    limites            jsonb not null default '{}'::jsonb,   -- {usuarios, docas, unidades}; null = ilimitado
    modulos            jsonb not null default '[]'::jsonb,   -- ids de módulos liberados
    suporte            text,
    sla                text,
    destaque           boolean not null default false,
    ativo              boolean not null default true,
    ordem              integer not null default 0,
    atualizado_em      timestamptz not null default now()
);
alter table public.planos enable row level security;
revoke all on public.planos from anon, authenticated;
grant select on public.planos to anon, authenticated;
grant insert, update on public.planos to authenticated;

drop policy if exists "planos: todos leem os ativos" on public.planos;
create policy "planos: todos leem os ativos" on public.planos
    for select to anon using (ativo);
drop policy if exists "planos: logados leem" on public.planos;
create policy "planos: logados leem" on public.planos
    for select to authenticated using (ativo or public.is_platform_admin());
drop policy if exists "planos: dono do SaaS edita" on public.planos;
create policy "planos: dono do SaaS edita" on public.planos
    for update to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());
drop policy if exists "planos: dono do SaaS cria" on public.planos;
create policy "planos: dono do SaaS cria" on public.planos
    for insert to authenticated with check (public.is_platform_admin());

-- Valores iniciais (não sobrescreve se você já editou)
insert into public.planos (id, nome, descricao, preco_mensal, preco_a_partir, preco_implantacao, preco_unidade_extra,
                           limites, modulos, suporte, sla, destaque, ordem)
values
('essencial', 'Essencial', 'Portaria, pesagem e conferência cega para uma unidade.',
 1490.00, false, 3000.00, null,
 '{"usuarios": 15, "docas": 4, "unidades": 1}'::jsonb,
 '["dashboard","patio","pesagem","mapas","portal-xml","cadastros","produtos","pedidos","carregamento","relatorios","chat","notificacoes","perfil","configuracoes","admin"]'::jsonb,
 'Horário comercial (chat e e-mail)', '99,5% de disponibilidade mensal', false, 1),
('profissional', 'Profissional', 'Recebimento completo com docas, qualidade, divergências e integração Sankhya.',
 3490.00, false, 7500.00, 1900.00,
 '{"usuarios": 50, "docas": 12, "unidades": 1}'::jsonb,
 '["dashboard","patio","pesagem","mapas","portal-xml","cadastros","produtos","pedidos","carregamento","relatorios","chat","notificacoes","perfil","configuracoes","admin","agenda","docas","qualidade","divergencias","indicadores","portal-fornecedor","qr-motorista","regras","sankhya","chamados","portaria","requisicoes","expedicao","importar"]'::jsonb,
 'Prioritário: 1ª resposta em até 4 horas úteis', '99,5% de disponibilidade mensal', true, 2),
('corporativo', 'Corporativo', 'Várias unidades, API, SSO e auditoria completa para grandes operações.',
 7900.00, true, 15000.00, 1500.00,
 '{"usuarios": null, "docas": null, "unidades": 3}'::jsonb,
 '["dashboard","patio","pesagem","mapas","portal-xml","cadastros","produtos","pedidos","carregamento","relatorios","chat","notificacoes","perfil","configuracoes","admin","agenda","docas","qualidade","divergencias","indicadores","portal-fornecedor","qr-motorista","regras","sankhya","chamados","portaria","requisicoes","expedicao","importar","multiunidade","api","webhooks","sso","auditoria","modelos-impressao","homologacao"]'::jsonb,
 '24x7 para incidente crítico (1ª resposta em 1 hora) e gerente de conta', '99,9% de disponibilidade mensal', false, 3)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- B. Assinaturas, faturas e eventos do Asaas
-- ---------------------------------------------------------------------
create table if not exists public.assinaturas (
    tenant_id              uuid primary key references public.tenants (id) on delete cascade,
    plano_id               text not null references public.planos (id),
    status                 text not null default 'teste'
                           check (status in ('teste', 'piloto', 'ativa', 'vencida', 'cancelada', 'simulada', 'isenta')),
    ciclo                  text not null default 'MONTHLY',
    valor_mensal           numeric(12,2),
    forma_pagamento        text not null default 'UNDEFINED',  -- boleto/Pix/cartão escolhidos na fatura do Asaas
    asaas_customer_id      text,
    asaas_subscription_id  text unique,
    proximo_vencimento     date,
    vencida_desde          date,          -- vencimento mais antigo em aberto (régua 10/20/30 dias)
    pago_ate               date,
    status_travado         boolean not null default false,   -- dono do SaaS fixou o status (a régua não mexe)
    isento                 boolean not null default false,   -- não cobra (ex.: Wilson)
    observacao             text,
    criado_em              timestamptz not null default now(),
    atualizado_em          timestamptz not null default now()
);
create index if not exists assinaturas_customer on public.assinaturas (asaas_customer_id);

create table if not exists public.faturas (
    id                bigint generated always as identity primary key,
    tenant_id         uuid not null references public.tenants (id) on delete cascade,
    asaas_payment_id  text not null unique,
    asaas_subscription_id text,
    valor             numeric(12,2),
    valor_liquido     numeric(12,2),
    vencimento        date,
    status            text,             -- PENDING, RECEIVED, CONFIRMED, OVERDUE, REFUNDED...
    forma             text,             -- BOLETO, PIX, CREDIT_CARD, UNDEFINED
    link              text,             -- invoiceUrl do Asaas (o cliente paga lá; nada de cartão aqui)
    boleto_link       text,
    pago_em           date,
    descricao         text,
    criado_em         timestamptz not null default now(),
    atualizado_em     timestamptz not null default now()
);
create index if not exists faturas_tenant_venc on public.faturas (tenant_id, vencimento desc);

create table if not exists public.billing_eventos (
    id             text primary key,     -- id do evento no Asaas (evt_...) = idempotência
    evento         text not null,
    payment_id     text,
    subscription_id text,
    tenant_id      uuid references public.tenants (id) on delete set null,
    payload        jsonb not null,
    recebido_em    timestamptz not null default now(),
    tentativas     integer not null default 1,
    processado     boolean not null default false,
    processado_em  timestamptz,
    erro           text
);
create index if not exists billing_eventos_tenant on public.billing_eventos (tenant_id, recebido_em desc);

alter table public.assinaturas     enable row level security;
alter table public.faturas         enable row level security;
alter table public.billing_eventos enable row level security;
revoke all on public.assinaturas, public.faturas, public.billing_eventos from anon, authenticated;
grant select on public.assinaturas, public.faturas to authenticated;
grant select on public.billing_eventos to authenticated;

drop policy if exists "assinaturas: admin da empresa e dono do SaaS leem" on public.assinaturas;
create policy "assinaturas: admin da empresa e dono do SaaS leem" on public.assinaturas
    for select to authenticated
    using ((tenant_id = public.current_tenant() and public.is_admin()) or public.is_platform_admin());

drop policy if exists "faturas: admin da empresa e dono do SaaS leem" on public.faturas;
create policy "faturas: admin da empresa e dono do SaaS leem" on public.faturas
    for select to authenticated
    using ((tenant_id = public.current_tenant() and public.is_admin()) or public.is_platform_admin());

drop policy if exists "eventos: só dono do SaaS lê" on public.billing_eventos;
create policy "eventos: só dono do SaaS lê" on public.billing_eventos
    for select to authenticated using (public.is_platform_admin());
-- Gravação de assinaturas/faturas/eventos: só pelo servidor (service role, api/billing/*).

-- Wilson: isenta de cobrança
insert into public.assinaturas (tenant_id, plano_id, status, isento, status_travado, observacao)
select t.id, 'corporativo', 'isenta', true, true, 'Primeira empresa (cliente fundador) — sem cobrança.'
from public.tenants t
where t.slug = 'wilson'
on conflict (tenant_id) do nothing;

-- ---------------------------------------------------------------------
-- C. Termos: versões e aceites (imutáveis)
-- ---------------------------------------------------------------------
create table if not exists public.termos_versoes (
    documento     text not null check (documento in ('termos', 'privacidade', 'dpa')),
    versao        text not null,
    publicado_em  timestamptz not null default now(),
    url           text,
    resumo        text,
    vigente       boolean not null default true,
    primary key (documento, versao)
);
alter table public.termos_versoes enable row level security;
revoke all on public.termos_versoes from anon, authenticated;
grant select on public.termos_versoes to anon, authenticated;
drop policy if exists "termos: todos leem" on public.termos_versoes;
create policy "termos: todos leem" on public.termos_versoes for select to anon, authenticated using (true);

insert into public.termos_versoes (documento, versao, url, resumo) values
('termos',      '2026-12-23', '/pages/termos.html',      'Termos de Uso e Contrato de Assinatura (modelo)'),
('privacidade', '2026-12-23', '/pages/privacidade.html', 'Política de Privacidade (modelo)'),
('dpa',         '2026-12-23', '/pages/dpa.html',         'Acordo de Tratamento de Dados — DPA (modelo)')
on conflict do nothing;

create table if not exists public.termos_aceites (
    id           bigint generated always as identity primary key,
    tenant_id    uuid references public.tenants (id) on delete set null,
    user_id      uuid,
    email        text,
    nome         text,
    documento    text not null,
    versao       text not null,
    aceito_em    timestamptz not null default now(),
    ip           text,
    user_agent   text,
    origem       text not null default 'sistema'   -- 'cadastro' (onboarding) ou 'sistema'
);
create index if not exists termos_aceites_tenant on public.termos_aceites (tenant_id, aceito_em desc);
alter table public.termos_aceites enable row level security;
revoke all on public.termos_aceites from anon, authenticated;
grant select on public.termos_aceites to authenticated;

drop policy if exists "aceites: admin da empresa, a própria pessoa e dono do SaaS leem" on public.termos_aceites;
create policy "aceites: admin da empresa, a própria pessoa e dono do SaaS leem" on public.termos_aceites
    for select to authenticated
    using (user_id = auth.uid()
           or (tenant_id = public.current_tenant() and public.is_admin())
           or public.is_platform_admin());

-- Aceite não se altera nem se apaga (prova)
create or replace function public.termos_aceites_imutavel()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    raise exception 'Registro de aceite não pode ser alterado nem apagado.';
end;
$$;
drop trigger if exists termos_aceites_imutavel on public.termos_aceites;
create trigger termos_aceites_imutavel
    before update or delete on public.termos_aceites
    for each row execute function public.termos_aceites_imutavel();

-- IP de quem chamou (o PostgREST repassa os cabeçalhos da requisição)
create or replace function public._req_ip()
returns text
language sql
stable
set search_path = ''
as $$
    select nullif(split_part(coalesce(
        (nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for'),
        (nullif(current_setting('request.headers', true), '')::json ->> 'x-real-ip'), ''), ',', 1), '');
$$;

create or replace function public._req_ua()
returns text
language sql
stable
set search_path = ''
as $$
    select left(nullif(current_setting('request.headers', true), '')::json ->> 'user-agent', 300);
$$;

-- A pessoa logada aceita a versão vigente de um documento
create or replace function public.registrar_aceite(p_documento text, p_versao text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_versao text;
begin
    if auth.uid() is null then raise exception 'Entre no sistema para aceitar.'; end if;
    select coalesce(p_versao, (select tv.versao from public.termos_versoes tv
                               where tv.documento = p_documento and tv.vigente
                               order by tv.publicado_em desc limit 1))
      into v_versao;
    if v_versao is null or not exists (select 1 from public.termos_versoes tv
                                       where tv.documento = p_documento and tv.versao = v_versao) then
        raise exception 'Documento ou versão desconhecida.';
    end if;
    insert into public.termos_aceites (tenant_id, user_id, email, documento, versao, ip, user_agent, origem)
    values (public.current_tenant(), auth.uid(),
            (select u.email from auth.users u where u.id = auth.uid()),
            p_documento, v_versao, public._req_ip(), public._req_ua(), 'sistema');
    return true;
end;
$$;
revoke all on function public.registrar_aceite(text, text) from public, anon;
grant execute on function public.registrar_aceite(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- D. Leads (demonstração / piloto) da página de vendas
-- ---------------------------------------------------------------------
create table if not exists public.leads (
    id            bigint generated always as identity primary key,
    nome          text not null,
    empresa       text not null,
    email         text not null,
    telefone      text,
    cnpj          text,
    cargo         text,
    setor         text,
    funcionarios  text,
    unidades      text,
    interesse     text not null default 'demonstracao'
                  check (interesse in ('demonstracao', 'piloto', 'contato', 'corporativo')),
    plano_id      text,
    mensagem      text,
    origem        text,
    status        text not null default 'novo'
                  check (status in ('novo', 'contatado', 'demo_agendada', 'piloto', 'ganho', 'perdido')),
    notas         text,
    ip            text,
    criado_em     timestamptz not null default now(),
    atualizado_em timestamptz not null default now()
);
create index if not exists leads_criado on public.leads (criado_em desc);
alter table public.leads enable row level security;
revoke all on public.leads from anon, authenticated;
grant select, update on public.leads to authenticated;
drop policy if exists "leads: dono do SaaS lê" on public.leads;
create policy "leads: dono do SaaS lê" on public.leads
    for select to authenticated using (public.is_platform_admin());
drop policy if exists "leads: dono do SaaS atualiza" on public.leads;
create policy "leads: dono do SaaS atualiza" on public.leads
    for update to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());

-- Qualquer visitante pede demonstração (com validação e limite por IP)
create or replace function public.registrar_lead(p jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_ip   text := public._req_ip();
    v_id   bigint;
    v_email text := lower(trim(coalesce(p ->> 'email', '')));
begin
    if length(trim(coalesce(p ->> 'nome', ''))) < 2 then raise exception 'Informe o seu nome.'; end if;
    if length(trim(coalesce(p ->> 'empresa', ''))) < 2 then raise exception 'Informe a empresa.'; end if;
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido.'; end if;
    if v_ip is not null and (select count(*) from public.leads l
                             where l.ip = v_ip and l.criado_em > now() - interval '1 hour') >= 5 then
        raise exception 'Muitos pedidos seguidos. Tente de novo mais tarde.';
    end if;
    insert into public.leads (nome, empresa, email, telefone, cnpj, cargo, setor, funcionarios, unidades,
                              interesse, plano_id, mensagem, origem, ip)
    values (left(trim(p ->> 'nome'), 120), left(trim(p ->> 'empresa'), 160), left(v_email, 160),
            left(p ->> 'telefone', 40), left(regexp_replace(coalesce(p ->> 'cnpj', ''), '[^0-9A-Za-z]', '', 'g'), 20),
            left(p ->> 'cargo', 80), left(p ->> 'setor', 80), left(p ->> 'funcionarios', 40), left(p ->> 'unidades', 40),
            case when p ->> 'interesse' in ('demonstracao', 'piloto', 'contato', 'corporativo')
                 then p ->> 'interesse' else 'demonstracao' end,
            left(p ->> 'plano_id', 40), left(p ->> 'mensagem', 2000), left(coalesce(p ->> 'origem', 'vendas'), 80), v_ip)
    returning id into v_id;
    return v_id;
end;
$$;
revoke all on function public.registrar_lead(jsonb) from public;
grant execute on function public.registrar_lead(jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- E. Chamados de suporte (cliente -> fornecedor do SaaS)
-- ---------------------------------------------------------------------
create table if not exists public.chamados_suporte (
    id             bigint generated always as identity primary key,
    tenant_id      uuid not null default public.current_tenant() references public.tenants (id) on delete cascade,
    aberto_por     uuid default auth.uid(),
    aberto_por_nome text,
    assunto        text not null check (length(assunto) between 3 and 160),
    descricao      text not null check (length(descricao) between 3 and 8000),
    categoria      text not null default 'duvida'
                   check (categoria in ('duvida', 'erro', 'melhoria', 'financeiro', 'exportacao', 'exclusao_dados', 'outro')),
    prioridade     text not null default 'normal' check (prioridade in ('baixa', 'normal', 'alta', 'critica')),
    status         text not null default 'aberto'
                   check (status in ('aberto', 'em_andamento', 'aguardando_cliente', 'resolvido', 'fechado')),
    tela           text,
    mensagens      jsonb not null default '[]'::jsonb,  -- [{de, nome, texto, em}]
    criado_em      timestamptz not null default now(),
    atualizado_em  timestamptz not null default now(),
    resolvido_em   timestamptz
);
create index if not exists chamados_tenant on public.chamados_suporte (tenant_id, criado_em desc);
alter table public.chamados_suporte enable row level security;
revoke all on public.chamados_suporte from anon, authenticated;
grant select, insert on public.chamados_suporte to authenticated;
grant update on public.chamados_suporte to authenticated;

drop policy if exists "chamados: quem abriu, admin da empresa e dono do SaaS leem" on public.chamados_suporte;
create policy "chamados: quem abriu, admin da empresa e dono do SaaS leem" on public.chamados_suporte
    for select to authenticated
    using ((tenant_id = public.current_tenant() and (aberto_por = auth.uid() or public.is_admin()))
           or public.is_platform_admin());
drop policy if exists "chamados: logados abrem na própria empresa" on public.chamados_suporte;
create policy "chamados: logados abrem na própria empresa" on public.chamados_suporte
    for insert to authenticated
    with check (tenant_id = public.current_tenant() and aberto_por = auth.uid() and status = 'aberto');
drop policy if exists "chamados: dono do SaaS atualiza" on public.chamados_suporte;
create policy "chamados: dono do SaaS atualiza" on public.chamados_suporte
    for update to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());

-- Acrescenta uma mensagem ao chamado (cliente ou suporte)
create or replace function public.chamado_mensagem(p_id bigint, p_texto text, p_status text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    c public.chamados_suporte;
    v_plat boolean := public.is_platform_admin();
    v_nome text;
begin
    select * into c from public.chamados_suporte where id = p_id;
    if not found then raise exception 'Chamado não encontrado.'; end if;
    if not v_plat and not (c.tenant_id = public.current_tenant() and (c.aberto_por = auth.uid() or public.is_admin())) then
        raise exception 'Sem permissão para este chamado.';
    end if;
    if length(trim(coalesce(p_texto, ''))) < 1 then raise exception 'Escreva a mensagem.'; end if;
    select coalesce(pr.full_name, pr.username) into v_nome from public.profiles pr where pr.id = auth.uid();
    update public.chamados_suporte set
        mensagens = mensagens || jsonb_build_array(jsonb_build_object(
            'de', case when v_plat then 'suporte' else 'cliente' end,
            'nome', coalesce(v_nome, 'Usuário'), 'texto', left(p_texto, 8000), 'em', now())),
        status = case
                   when v_plat and p_status in ('aberto', 'em_andamento', 'aguardando_cliente', 'resolvido', 'fechado') then p_status
                   when not v_plat and c.status in ('aguardando_cliente', 'resolvido') then 'aberto'
                   else c.status end,
        resolvido_em = case when v_plat and p_status = 'resolvido' then now() else c.resolvido_em end,
        atualizado_em = now()
    where id = p_id;
    return true;
end;
$$;
revoke all on function public.chamado_mensagem(bigint, text, text) from public, anon;
grant execute on function public.chamado_mensagem(bigint, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- F. Registros: e-mails, acesso do suporte, ações do dono do SaaS
-- ---------------------------------------------------------------------
create table if not exists public.emails_enviados (
    id         bigint generated always as identity primary key,
    tenant_id  uuid references public.tenants (id) on delete set null,
    para       text not null,
    tipo       text not null,
    assunto    text,
    status     text not null check (status in ('enviado', 'registrado', 'erro')),
    provedor   text,
    provedor_id text,
    erro       text,
    criado_em  timestamptz not null default now()
);
create index if not exists emails_tenant on public.emails_enviados (tenant_id, criado_em desc);

create table if not exists public.suporte_acessos (
    id          bigint generated always as identity primary key,
    tenant_id   uuid not null references public.tenants (id) on delete cascade,
    admin_id    uuid not null,
    admin_email text,
    motivo      text not null,
    chamado_id  bigint,
    inicio      timestamptz not null default now(),
    fim         timestamptz not null default now() + interval '1 hour',
    ip          text
);
create index if not exists suporte_acessos_tenant on public.suporte_acessos (tenant_id, inicio desc);
create index if not exists suporte_acessos_admin on public.suporte_acessos (admin_id, fim desc);

create table if not exists public.super_acoes (
    id          bigint generated always as identity primary key,
    admin_id    uuid,
    admin_email text,
    tenant_id   uuid references public.tenants (id) on delete set null,
    acao        text not null,
    antes       jsonb,
    depois      jsonb,
    motivo      text,
    ip          text,
    criado_em   timestamptz not null default now()
);

alter table public.emails_enviados enable row level security;
alter table public.suporte_acessos enable row level security;
alter table public.super_acoes     enable row level security;
revoke all on public.emails_enviados, public.suporte_acessos, public.super_acoes from anon, authenticated;
grant select on public.emails_enviados, public.suporte_acessos, public.super_acoes to authenticated;

drop policy if exists "emails: dono do SaaS lê" on public.emails_enviados;
create policy "emails: dono do SaaS lê" on public.emails_enviados
    for select to authenticated using (public.is_platform_admin());
-- Transparência: o admin da empresa vê quando o suporte entrou na conta dela
drop policy if exists "acessos do suporte: admin da empresa e dono do SaaS leem" on public.suporte_acessos;
create policy "acessos do suporte: admin da empresa e dono do SaaS leem" on public.suporte_acessos
    for select to authenticated
    using ((tenant_id = public.current_tenant() and public.is_admin()) or public.is_platform_admin());
drop policy if exists "ações do dono: só dono lê" on public.super_acoes;
create policy "ações do dono: só dono lê" on public.super_acoes
    for select to authenticated using (public.is_platform_admin());

-- ---------------------------------------------------------------------
-- G. Funções de leitura
-- ---------------------------------------------------------------------

-- Uso da empresa (usuários ativos, espaço ocupado, listas)
create or replace function public.tenant_uso(p_tenant uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t uuid := coalesce(p_tenant, public.current_tenant());
    v jsonb;
begin
    if v_t is null then return '{}'::jsonb; end if;
    if not (public.is_platform_admin() or (v_t = public.current_tenant() and public.is_admin())) then
        raise exception 'Sem permissão.';
    end if;
    select jsonb_build_object(
        'usuarios', (select count(*) from public.profiles p where p.tenant_id = v_t and p.active),
        'listas',   (select count(*) from public.app_data a where a.tenant_id = v_t),
        'bytes',    (select coalesce(sum(pg_column_size(a.value)), 0) from public.app_data a where a.tenant_id = v_t),
        'gravacoes_30d', (select count(*) from public.app_data_audit x
                          where x.tenant_id = v_t and x.changed_at > now() - interval '30 days')
    ) into v;
    return v;
end;
$$;
revoke all on function public.tenant_uso(uuid) from public, anon;
grant execute on function public.tenant_uso(uuid) to authenticated;

-- Tudo o que a tela "Minha assinatura" precisa, de uma vez
create or replace function public.minha_assinatura()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_t uuid := public.current_tenant();
    t public.tenants;
    a public.assinaturas;
    pl public.planos;
    v_status text;
begin
    if v_t is null then return null; end if;
    select * into t from public.tenants where id = v_t;
    v_status := t.status;
    if to_regprocedure('public.tenant_status_efetivo(uuid)') is not null then
        execute 'select public.tenant_status_efetivo($1)' into v_status using v_t;   -- teste vencido = somente leitura
    end if;
    select * into a from public.assinaturas where tenant_id = v_t;
    select * into pl from public.planos where id = coalesce(a.plano_id, t.plano);
    return jsonb_build_object(
        'tenant', jsonb_build_object('id', t.id, 'slug', t.slug, 'nome', t.nome, 'status', v_status,
                                     'plano', t.plano, 'teste_ate', t.teste_ate, 'limites', t.limites,
                                     'razao_social', t.razao_social, 'cnpj', t.cnpj, 'email_contato', t.email_contato),
        'admin', public.is_admin(),
        'assinatura', case when public.is_admin() and a.tenant_id is not null then jsonb_build_object(
                        'plano_id', a.plano_id, 'status', a.status, 'valor_mensal', a.valor_mensal,
                        'proximo_vencimento', a.proximo_vencimento, 'vencida_desde', a.vencida_desde,
                        'pago_ate', a.pago_ate, 'isento', a.isento,
                        'tem_asaas', a.asaas_subscription_id is not null) end,
        'plano', to_jsonb(pl),
        'uso', case when public.is_admin() then public.tenant_uso(v_t) end
    );
end;
$$;
revoke all on function public.minha_assinatura() from public, anon;
grant execute on function public.minha_assinatura() to authenticated;

-- E-mail interno de login de um usuário de uma empresa.
-- Usa a regra do 004 (usuário + empresa -> usuario@<dominio da empresa>);
-- sem ela, a regra antiga do 001 (usuário só).
drop function if exists public.comercial_email_login(text, text);
create or replace function public.comercial_email_login(p_username text, p_tenant uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v text;
begin
    if to_regprocedure('public.username_to_email(text,uuid)') is not null then
        execute 'select public.username_to_email($1, $2)' into v using p_username, p_tenant;
    else
        select public.username_to_email(p_username) into v;
    end if;
    return v;
end;
$$;
revoke all on function public.comercial_email_login(text, uuid) from public, anon, authenticated;
-- (só o servidor — service role — chama esta)

-- ---------------------------------------------------------------------
-- Conferência final
-- ---------------------------------------------------------------------
select
    (select count(*) from public.planos)                                       as planos,
    (select count(*) from public.assinaturas)                                  as assinaturas,
    (select count(*) from public.termos_versoes where vigente)                 as documentos_vigentes,
    (select count(*) from pg_proc where proname = 'registrar_lead')            as funcao_lead,
    (select count(*) from pg_proc where proname = 'minha_assinatura')          as funcao_minha_assinatura,
    (select count(*) from pg_policies where schemaname = 'public'
       and tablename in ('planos', 'assinaturas', 'faturas', 'billing_eventos', 'termos_aceites', 'leads',
                         'chamados_suporte', 'emails_enviados', 'suporte_acessos', 'super_acoes')) as politicas;

commit;
