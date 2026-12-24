-- =====================================================================
-- Controladoria — desfaz a 011 (regras de negócio e auditoria no banco)
--
-- Rode no SQL Editor do Supabase. Apaga SÓ o que a 011 criou e devolve a
-- regra por lista (app_data_regras) ao corpo original da 007. Não toca em
-- app_data. Os movimentos de estoque que as funções da 011 gravaram ficam
-- na tabela estoque_movimentos (da 009); o desfazer da 009 apaga a tabela.
-- ATENÇÃO: a tabela auditoria e os contadores de numeração são apagados.
-- Exporte antes se precisar (select * from public.auditoria).
-- =====================================================================

begin;

do $$
begin
    if to_regclass('public.aw_eventos') is not null then
        execute 'drop trigger if exists aw_eventos_servidor on public.aw_eventos';
    end if;
end;
$$;

-- Regra por lista: volta ao corpo da 007
create or replace function public.app_data_regras()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_eu      text;
    v_admin   boolean;
    v_old     jsonb;
    v_new     jsonb;
    v_id      text;
    v_perm    text;
    r         record;
    v_livres  text[] := public.aw_mapa_livres();
    v_trava   boolean;
    v_signer  text;
begin
    -- Funções internas (SQL Editor, cópia diária, restauração) não passam por aqui
    if auth.uid() is null then
        return new;
    end if;
    v_eu := public.aw_eu();

    -- Chat: a lista antiga não guarda mais mensagens. O que um computador com
    -- o site antigo mandar vai para a tabela nova (só as mensagens da própria
    -- pessoa) e a lista fica vazia.
    if new.key = 'aw_chat_messages' then
        if jsonb_typeof(new.value) = 'array' and jsonb_array_length(new.value) > 0 and v_eu is not null then
            insert into public.chat_mensagens
            select c.*
              from jsonb_array_elements(new.value) m,
                   lateral public.chat_de_legado(new.tenant_id, m.value, auth.uid()) c
             where nullif(m.value->>'id', '') is not null
               and nullif(m.value->>'recipient', '') is not null
               and lower(m.value->>'sender') = v_eu
               and (m.value->>'recipient' not like 'group\_%' or m.value->>'recipient' = any (public.chat_meus_grupos()))
            on conflict (tenant_id, id) do nothing;
        end if;
        new.value := '[]'::jsonb;
        return new;
    end if;

    v_admin := public.aw_admin_efetivo(new.tenant_id);
    if v_admin then
        return new;
    end if;

    -- Matriz de perfis e configuração de segurança: só administrador
    if new.key in ('aw_perfis', 'aw_seguranca') then
        if tg_op = 'INSERT' or new.value is distinct from old.value then
            raise exception 'Acesso negado: só o administrador altera perfis e segurança.';
        end if;
        return new;
    end if;

    if tg_op = 'UPDATE' and new.value is not distinct from old.value then
        return new;
    end if;

    -- Configuração dos setores (SLA, alçadas de compra, portaria): só quem
    -- tem "configurar" em algum desses módulos (padrão: só o administrador).
    -- A lista vazia (pré-carga do navegador) passa.
    if new.key = 'aw_setores_cfg' then
        if coalesce(new.value, '[]'::jsonb) <> '[]'::jsonb
           and not (public.aw_pode('chamados.configurar', new.tenant_id)
                 or public.aw_pode('requisicoes.configurar', new.tenant_id)
                 or public.aw_pode('portaria.configurar', new.tenant_id)) then
            raise exception 'Acesso negado: só quem configura os setores altera prazos e alçadas.';
        end if;
        return new;
    end if;

    v_old := case when tg_op = 'UPDATE' and jsonb_typeof(old.value) = 'array' then old.value else '[]'::jsonb end;
    v_new := case when jsonb_typeof(new.value) = 'array' then new.value else '[]'::jsonb end;

    -- Perfil de cada usuário: só administrador escolhe
    if new.key = 'mapa_cego_users' then
        if exists (
            select 1
              from jsonb_array_elements(v_new) n
              left join jsonb_array_elements(v_old) o
                on lower(o.value->>'username') = lower(n.value->>'username')
             where coalesce(n.value->'perfil', 'null'::jsonb) is distinct from coalesce(o.value->'perfil', 'null'::jsonb)
               and not (o.value is null and coalesce(n.value->>'perfil', '') = '')
        ) then
            raise exception 'Acesso negado: só o administrador escolhe o perfil de acesso dos usuários.';
        end if;
        return new;
    end if;

    -- Grupos do chat: membros só pelo administrador do grupo (sair do grupo pode)
    if new.key = 'aw_chat_groups' then
        for r in
            select o.value as o, n.value as n
              from jsonb_array_elements(v_old) o
              full join jsonb_array_elements(v_new) n on n.value->>'id' = o.value->>'id'
             where o.value is distinct from n.value
        loop
            if r.o is null then
                -- grupo novo: criado pela própria pessoa e com ela dentro
                if lower(coalesce(r.n->>'createdBy', '')) <> coalesce(v_eu, '')
                   or not exists (select 1 from jsonb_array_elements_text(
                                      case when jsonb_typeof(r.n->'members') = 'array' then r.n->'members' else '[]'::jsonb end) x
                                   where lower(x) = v_eu) then
                    raise exception 'Acesso negado: o grupo novo precisa ser criado por quem está logado.';
                end if;
            elsif exists (select 1 from jsonb_array_elements_text(
                              case when jsonb_typeof(r.o->'admins') = 'array' then r.o->'admins' else '[]'::jsonb end) x
                           where lower(x) = v_eu) then
                null; -- administrador do grupo muda o que quiser
            elsif r.n is null then
                -- some o grupo: só quando a pessoa era a última
                if exists (select 1 from jsonb_array_elements_text(
                               case when jsonb_typeof(r.o->'members') = 'array' then r.o->'members' else '[]'::jsonb end) x
                            where lower(x) <> v_eu) then
                    raise exception 'Acesso negado: só o administrador do grupo apaga o grupo.';
                end if;
            else
                -- membro comum: só pode sair (tirar o próprio nome)
                if (r.n - array['members', 'admins']) is distinct from (r.o - array['members', 'admins'])
                   or exists (select 1 from jsonb_array_elements_text(
                                  case when jsonb_typeof(r.n->'members') = 'array' then r.n->'members' else '[]'::jsonb end) x
                               where lower(x) = v_eu
                                  or lower(x) not in (select lower(y) from jsonb_array_elements_text(
                                         case when jsonb_typeof(r.o->'members') = 'array' then r.o->'members' else '[]'::jsonb end) y)) then
                    raise exception 'Acesso negado: só o administrador do grupo muda nome, foto e membros.';
                end if;
            end if;
        end loop;
        return new;
    end if;

    -- Exclusões por lista
    v_perm := case new.key
        when 'aw_caminhoes_v2'  then 'patio.excluir'
        when 'mapas_cegos_v3'   then 'mapas.excluir'
        when 'aw_materia_prima' then 'pesagem.excluir'
        when 'aw_suppliers'     then 'cadastros.excluir'
        when 'aw_carriers'      then 'cadastros.excluir'
        when 'aw_drivers'       then 'cadastros.excluir'
        when 'aw_plates'        then 'cadastros.excluir'
        when 'aw_products'      then 'cadastros.excluir'
    end;
    if v_perm is not null then
        select o.value->>'id' into v_id
          from jsonb_array_elements(v_old) o
         where o.value->>'id' is not null
           and not exists (select 1 from jsonb_array_elements(v_new) n where n.value->>'id' = o.value->>'id')
         limit 1;
        if v_id is not null and not public.aw_pode(v_perm, new.tenant_id) then
            raise exception 'Acesso negado: seu perfil não pode excluir registros desta lista (%).', v_perm;
        end if;
    end if;

    -- Mapa cego lançado / assinado
    if new.key = 'mapas_cegos_v3' then
        for r in
            select o.value as o, n.value as n
              from jsonb_array_elements(v_old) o
              left join jsonb_array_elements(v_new) n on n.value->>'id' = o.value->>'id'
             where o.value is distinct from n.value
               and (o.value->'launched' = 'true'::jsonb or coalesce(o.value->'signatures'->>'conf', '') <> '')
        loop
            -- lançado e não liberado para esta pessoa editar
            v_trava := r.o->'launched' = 'true'::jsonb
                       and not (r.o->'forceUnlock' = 'true'::jsonb and lower(coalesce(r.o->>'authorizedEditor', '')) = v_eu);
            if v_trava then
                if r.n is null then
                    raise exception 'Acesso negado: mapa cego lançado não pode ser excluído (só o administrador).';
                end if;
                if (r.n - v_livres - array['divergence', 'forceUnlock', 'authorizedEditor'])
                   is distinct from (r.o - v_livres - array['divergence', 'forceUnlock', 'authorizedEditor']) then
                    raise exception 'Acesso negado: mapa cego lançado não pode ser alterado (só o administrador).';
                end if;
                if (r.n->'divergence') is distinct from (r.o->'divergence') and not public.aw_pode('mapas.tratar', new.tenant_id) then
                    raise exception 'Acesso negado: seu perfil não trata divergências de mapa lançado.';
                end if;
                if ((r.n->'forceUnlock') is distinct from (r.o->'forceUnlock')
                    or (r.n->'authorizedEditor') is distinct from (r.o->'authorizedEditor'))
                   and not public.aw_pode('mapas.desbloquear', new.tenant_id) then
                    raise exception 'Acesso negado: só o administrador libera a edição de mapa lançado.';
                end if;
            elsif r.o->'launched' is distinct from 'true'::jsonb and r.n is not null then
                -- assinado pelo conferente: a contagem e a assinatura dele não mudam por outra pessoa
                v_signer := lower(coalesce(r.o->'signatures'->>'conf', ''));
                if v_eu is distinct from v_signer and v_eu is distinct from lower(coalesce(r.o->>'conferente', '')) then
                    if (r.n->'signatures'->'conf') is distinct from (r.o->'signatures'->'conf') then
                        raise exception 'Acesso negado: a assinatura do conferente não pode ser trocada por outra pessoa.';
                    end if;
                    if exists (
                        select 1
                          from jsonb_array_elements(case when jsonb_typeof(r.o->'rows') = 'array' then r.o->'rows' else '[]'::jsonb end)
                               with ordinality a(v, i)
                          left join jsonb_array_elements(case when jsonb_typeof(r.n->'rows') = 'array' then r.n->'rows' else '[]'::jsonb end)
                               with ordinality b(v, i)
                            on coalesce(b.v->>'id', b.i::text) = coalesce(a.v->>'id', a.i::text)
                         where coalesce(a.v->>'qty', '') <> ''
                           and (a.v->'qty') is distinct from (b.v->'qty')
                    ) then
                        raise exception 'Acesso negado: a contagem assinada pelo conferente não pode ser alterada por outra pessoa.';
                    end if;
                end if;
            end if;
        end loop;
    end if;

    return new;
end;
$$;

drop function if exists public.aw_eventos_servidor_fn();
drop function if exists public._rn_mapa_estoque(uuid, text);
drop function if exists public.inventario_aprovar(text, text);
drop function if exists public.inventario_contar(text, text, numeric, int, text);
drop function if exists public.inventario_abrir(text, jsonb, text);
drop function if exists public.mapa_reabrir(text, text, text);
drop function if exists public.requisicao_atender(text, jsonb, text);
drop function if exists public.compra_aprovar(text, text, text, text);
drop function if exists public._rn_estoque_acertar(uuid, text, text, text, text, numeric, text, text, int);
drop function if exists public._rn_saldo(uuid, text, text);
drop function if exists public._rn_local_padrao(uuid);
drop function if exists public._rn_produto_ref(uuid, jsonb);
drop function if exists public._rn_versao_lista(uuid, text);
drop function if exists public._rn_op_feita(uuid, text);
drop function if exists public.aw_auditar(text, text, text, jsonb, jsonb, text, text, jsonb);
drop function if exists public.aw_proximo_numero(text);
drop function if exists public._rn_exigir(text[], text[]);
drop function if exists public._rn_patch(uuid, text, text, jsonb);
drop function if exists public._rn_item(uuid, text, text);
drop function if exists public._rn_chave(text);
drop function if exists public._rn_agora(uuid);
drop function if exists public._rn_norm(text);
drop function if exists public._rn_num(jsonb);

drop trigger if exists auditoria_imutavel on public.auditoria;
drop table if exists public.auditoria;
drop function if exists public.auditoria_imutavel();
drop table if exists public.sequencias;

drop function if exists public.tenant_tem_modulo(text, uuid);
drop function if exists public.aw_regras_versao();

do $$
begin
    if to_regprocedure('public.aw_regras_versao()') is not null then
        raise exception 'aw_regras_versao ainda existe.';
    end if;
    if position('aw.rpc' in pg_get_functiondef('public.app_data_regras()'::regprocedure)) > 0 then
        raise exception 'app_data_regras ainda tem a marca da 011.';
    end if;
    raise notice '011 desfeita.';
end;
$$;

commit;
