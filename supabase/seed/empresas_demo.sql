-- =====================================================================
-- Empresas fictícias de demonstração (Solquio)
--
-- Cria 4 empresas com logo e cor próprios para o dono do sistema entrar
-- pelo painel (Painel do sistema > Entrar). Não cria usuários nem dados:
-- o dono entra como suporte. Pode rodar de novo: só atualiza a marca.
-- Precisa da migração 004. Para remover:
--   delete from public.tenants where slug in ('graos-vale','laticinios-serra','embalagens-sul','quimica-norte');
-- (só funciona enquanto as empresas não tiverem dados gravados)
-- Desenvolvido por Caio Victor Rodrigues.
-- =====================================================================

insert into public.tenants (slug, nome, status, plano, marca)
values
    ('graos-vale', 'Grãos do Vale', 'ativo', 'profissional',
     '{"nome":"Grãos do Vale","cor":"#2f855a","logoUrl":"/Imgs/demo/graos-vale.svg","rodape":"Grãos do Vale · empresa fictícia de demonstração"}'::jsonb),
    ('laticinios-serra', 'Laticínios Serra Azul', 'ativo', 'corporativo',
     '{"nome":"Laticínios Serra Azul","cor":"#2b6cb0","logoUrl":"/Imgs/demo/laticinios-serra.svg","rodape":"Laticínios Serra Azul · empresa fictícia de demonstração"}'::jsonb),
    ('embalagens-sul', 'Embalagens Sul', 'ativo', 'essencial',
     '{"nome":"Embalagens Sul","cor":"#6b46c1","logoUrl":"/Imgs/demo/embalagens-sul.svg","rodape":"Embalagens Sul · empresa fictícia de demonstração"}'::jsonb),
    ('quimica-norte', 'Química Norte', 'teste', 'profissional',
     '{"nome":"Química Norte","cor":"#0f766e","logoUrl":"/Imgs/demo/quimica-norte.svg","rodape":"Química Norte · empresa fictícia de demonstração"}'::jsonb)
on conflict (slug) do update set nome = excluded.nome, marca = excluded.marca;

update public.tenants set teste_ate = (now() at time zone 'America/Sao_Paulo')::date + 14
 where slug = 'quimica-norte' and teste_ate is null;

select slug, nome, status, plano, marca->>'cor' as cor from public.tenants order by padrao desc, nome;
