<div align="center">

<img src="../frontend/public/icons/app-192.png" width="88" alt="Controladoria">

# Controladoria · Como colocar no ar e começar a vender

**Guia do dono, passo a passo: banco, Vercel, Asaas, dono do sistema, empresa nova e checklist de venda**

![Supabase](https://img.shields.io/badge/Supabase-SQL%20Editor-3ecf8e?style=for-the-badge&logo=supabase&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-Publica%C3%A7%C3%A3o-000000?style=for-the-badge&logo=vercel)
![Asaas](https://img.shields.io/badge/Asaas-Cobran%C3%A7a-0030b9?style=for-the-badge)
![Resend](https://img.shields.io/badge/Resend-E--mail-111111?style=for-the-badge)

</div>

---

> **Regra de ouro.** A Alimentos Wilson está usando o sistema agora. Todo o código novo funciona **antes** de
> qualquer SQL novo ser rodado: sem as migrações 004 a 008 o sistema continua exatamente como hoje (uma empresa só,
> a Wilson). Por isso a ordem segura é: **publicar o site primeiro, conferir, e só depois rodar o SQL**, uma
> migração por vez, sempre com cópia de segurança antes.

## Sumário

1. [Antes de tudo](#1-antes-de-tudo)
2. [Publicar o site](#2-publicar-o-site)
3. [Rodar o SQL (004 a 008, depois 009 a 016)](#3-rodar-o-sql-004-a-008)
4. [Variáveis da Vercel](#4-variáveis-da-vercel)
5. [Conta no Asaas](#5-conta-no-asaas)
6. [Você como dono do sistema](#6-você-como-dono-do-sistema)
7. [Cadastrar uma empresa nova](#7-cadastrar-uma-empresa-nova)
8. [Checklist antes de vender](#8-checklist-antes-de-vender)
9. [Decisões pendentes](#9-decisões-pendentes)
10. [Se algo der errado](#10-se-algo-der-errado)

---

## 1. Antes de tudo

| O quê | Onde | Por quê |
|---|---|---|
| Cópia de segurança do banco | Supabase > Database > Backups (ou exportar `app_data` e `profiles` em CSV) | Se algo der errado, volta como estava |
| Repositório privado | GitHub > Settings > Danger Zone > Change visibility | O código é o produto (licença proprietária) |
| Rodar os testes | `npm ci --ignore-scripts && npm run check && npm test` | Devem passar (hoje: 68 arquivos sem erro, 56 testes) |
| Horário calmo | Fim do expediente da Wilson | As migrações mexem nas regras de acesso |

---

## 2. Publicar o site

1. Faça o merge da branch e deixe a Vercel publicar (`npm run build`, que é o build web; o instalador do Windows é `npm run build:desktop`).
2. Abra o sistema da Wilson e confira, **ainda sem nenhum SQL novo**:
   - o login abre com a marca da Wilson e entra normalmente;
   - Pátio, Pesagem, Mapas cegos (inclusive imprimir a folha e o comprovante), Chat e Relatórios funcionam;
   - no menu Sistema aparecem **Perfis e permissões**, **Saúde do sistema**, **Erros do navegador** e **Ajuda e suporte**;
   - no grupo **Setores** aparecem Chamados, Portaria, Qualidade, Requisições e Expedição.
3. Se algo estiver estranho, volte a publicação anterior na Vercel (Deployments > ... > Promote to Production).

---

## 3. Rodar o SQL (004 a 008)

Supabase > **SQL Editor** > New query > cole o arquivo **inteiro** > Run. Cada arquivo roda numa transação só:
se der erro, **nada muda**. Todos podem ser rodados de novo sem estragar nada. Rode **nesta ordem** e confira
o resultado da consulta que aparece no fim de cada um.

| Ordem | Arquivo | O que faz | O que conferir no resultado |
|---|---|---|---|
| 1 | `supabase/migrations/004_multiempresa.sql` | Cria as empresas (`tenants`), põe todos os dados atuais na empresa **wilson**, regras de acesso por empresa | `empresas = 1`, `empresa_padrao = wilson`, `listas_da_wilson` igual ao total de listas de antes, `sem_empresa = 0`, `chave_app_data = key,tenant_id` |
| 2 | `supabase/migrations/005_integracoes_empresa.sql` | Tabela `integracoes` (token e credenciais do Sankhya por empresa, cifradas) | `tabela_integracoes = 1`, `rls_ligado = true` |
| 3 | `supabase/migrations/006_comercial.sql` | Planos, assinaturas, faturas, eventos do Asaas, aceite de termos, leads, chamados de suporte. A Wilson fica **isenta** | `planos = 3`, `documentos_vigentes = 3`, `funcao_lead = 1`, `funcao_minha_assinatura = 1`, `politicas` maior que 0 |
| 4 | `supabase/migrations/007_seguranca.sql` | Permissões de verdade no servidor, trava de mapa lançado, chat privado em tabela própria, histórico por registro, segundo fator | `versao = 7`, `regras_por_lista = 1`, `historico_por_registro = 1`, `chat_na_lista_antiga = 0`, `regras_chat = 5`, `regras_segundo_fator = 3`, `matriz_padrao = object` (`limpeza_agendada = 1` só se o pg_cron estiver ligado) |
| 5 | `supabase/migrations/008_setores.sql` | Função `fila_publica` (o motorista acompanha a fila pelo celular) | Mensagem "008 ok: fila_publica criada" |

Depois de **cada** migração, entre no sistema da Wilson e faça uma gravação simples (ex.: mover um caminhão).
Se aparecer erro de gravação, pare e veja a seção 10.

> **Atenção na 007.** Com ela, **liberar a edição de um mapa já lançado passa a ser só do administrador**.
> Hoje o encarregado aprova esses pedidos. Para manter como está: Sistema > Perfis e permissões > perfil
> **Encarregado** > marcar "Liberar edição" em Mapa cego.

Para desfazer a 004/005 existe `supabase/rollback/004_desfazer.sql` (recusa rodar se já houver outra empresa).

### 3b. Rodar o SQL da rodada 4 (009 a 016)

Mesma regra: site publicado primeiro, cópia de segurança antes, **um arquivo por vez, nesta ordem**, e uma gravação
simples na Wilson depois de cada um. Todas exigem a 004 a 008 (se faltar, param com a mensagem
"Rode 004 a 008 antes desta migração." e não mudam nada). Sem elas o sistema continua exatamente como hoje.

| Ordem | Arquivo | O que faz | O que conferir |
|---|---|---|---|
| 1 | `009_modelo_relacional.sql` | tabelas por empresa (caminhões, mapas, notas, pedidos, estoque...) alimentadas sozinhas pelo `app_data` | depois rode `select * from migrar_app_data_para_tabelas((select id from tenants where slug='wilson'));` e confira `registros = projetados` |
| 2 | `010_documentos_privados.sql` | pasta **privada** `documentos` no Storage, uma por empresa (XML da NF-e, PDFs) | mensagem "010 aplicada: pasta privada documentos pronta"; Storage > `documentos` aparece sem o selo *Public* |
| 3 | `011_regras_negocio.sql` | numeração, alçada de compra, atendimento de requisição, inventário e auditoria no banco | conferência no fim do arquivo |
| 4 | `012_fiscal.sql` | regras fiscais e divergências da NF-e | conferência no fim do arquivo |
| 5 | `013_integracoes.sql` | tokens da API pública e webhooks | conferência no fim do arquivo |
| 6 | `014_comercial_ciclo.sql` | cancelamento, exportação e exclusão da empresa | conferência no fim do arquivo |
| 7 | `015_acesso.sql` | recuperar senha, convite, Google/Microsoft, 2FA obrigatório | conferência no fim do arquivo |
| 8 | `016_avisos.sql` | avisos (sino) e preferências de e-mail | conferência no fim do arquivo |

Cuidados de cada passo:

- **009**: nada muda para quem usa. Rode a linha `migrar_app_data_para_tabelas` logo em seguida (sem ela, a primeira
  gravação de cada lista grande copia tudo de uma vez e demora alguns segundos). Para desligar o espelho de uma
  empresa: `update tenants set modelo_dados = 'legado' where slug = '...';`.
- **011**: a conferência mostra `versao = 11`. Cadastre pelo menos um local de estoque (Cadastros base > Locais de
  estoque) e marque o principal como padrão: é nele que entram os mapas cegos **lançados a partir de agora** (os
  antigos não entram; faça um inventário por local para o saldo inicial).
- **012**: sem provedor de NF-e contratado, a consulta por chave fica em modo simulado. Veja `docs/FISCAL.md`.
- **013**: os webhooks só saem em minutos com o monitor externo da seção 3c (o cron da Vercel Hobby é diário).
- **014**: independe da 009 a 013; o laço de exclusão pega todas as tabelas com `tenant_id`.
- **015**: siga o "Passo a passo" de `docs/ACESSO.md` (provedores Google/Azure, *manual linking*, desligar o
  cadastro aberto). Precisa da variável `APP_URL` para os links de senha e convite. O prazo de sessão padrão é
  12 h sem uso; para a Wilson ficar sem prazo, o admin põe 0 em Acessos > Configurar.
- **016**: se rodar antes da 009, rode a 016 de novo depois dela para ligar o gatilho. E-mail de aviso só sai
  para quem tem endereço real (os logins `@controladoria-aw.local` da Wilson não recebem).

Depois de tudo, abra **`/status`**: cada linha deve dizer "aplicada". Os detalhes de cada tópico (o que ligar no
Supabase, no Google/Microsoft, no Asaas) estão nos relatórios da rodada 4 e em `docs/ACESSO.md`, `docs/FISCAL.md`,
`docs/API.md`. Para desfazer: `supabase/rollback/0NN_desfazer.sql` na ordem **inversa** (016 até 009); nenhum
deles apaga ou altera o `app_data` (o teste `tests/operacao-migracoes.test.mjs` confere isso).

### 3c. Rotinas automáticas e cópia externa

1. Vercel: `CRON_SECRET` (seção 4). O cron diário (`/api/sistema?r=cron&diario=1`, 06:00 de Brasília) substitui o
   `/api/ping` e o `/api/billing/cron` antigos.
2. Monitor externo (UptimeRobot, Better Stack ou cron-job.org), a cada 5 minutos:
   `https://<domínio>/api/sistema?r=cron&chave=<CRON_SECRET>` (webhooks e avisos saem em minutos) e
   `https://<domínio>/api/sistema?r=saude` (alerta se não responder 200).
3. GitHub > Settings > Secrets and variables > Actions: `SUPABASE_DB_URL` (connection string, modo *session*) e
   `BACKUP_SENHA` (guarde a senha fora do GitHub). Depois, Actions > **Backup do banco** > *Run workflow* e confira
   o artefato. Daí em diante roda toda segunda-feira.

---

## 4. Variáveis da Vercel

Vercel > Project > Settings > **Environment Variables**. Gere os segredos com
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

| Variável | Obrigatória | Valor |
|---|---|---|
| `VITE_SUPABASE_URL` | sim (já existe) | URL do projeto Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | sim (já existe) | chave de serviço, **só servidor** |
| `CRON_SECRET` | sim | segredo aleatório (a Vercel manda sozinha no cron diário; o monitor externo usa em `?chave=`) |
| `AW_SENTRY_DSN` | não | DSN do Sentry; entra sozinho no `config.js` durante o build |
| `INTEGRACAO_CHAVE` | sim, para Sankhya por empresa | segredo aleatório; **guarde uma cópia fora da Vercel** |
| `SUPABASE_JWT_SECRET` | não | acelera a conferência do login nas funções |
| `APP_URL` | recomendada | `https://controladoria-seven.vercel.app` ou o domínio próprio |
| `ASAAS_ENV` | para cobrar | `sandbox` nos testes, `producao` quando valer |
| `ASAAS_API_KEY` | para cobrar | chave da conta Asaas (começa com `$aact_`) |
| `ASAAS_WEBHOOK_TOKEN` | para cobrar | segredo de 32+ caracteres, o **mesmo** digitado no webhook do Asaas |
| `EMAIL_PROVEDOR`, `RESEND_API_KEY`, `EMAIL_REMETENTE` | para os e-mails saírem | Resend com domínio verificado |
| `PRODUTO_NOME`, `SUPORTE_EMAIL`, `COMERCIAL_EMAIL` | não | nome e endereços usados nos e-mails |
| `TESTE_DIAS`, `PILOTO_DIAS`, `REGUA_*_DIAS` | não | padrões 14 / 30 / 10-20-30 |
| `INTEGRACAO_TOKEN`, `SANKHYA_*` | já existem | continuam valendo para a Wilson |
| `VITE_SUPABASE_ANON_KEY` | sim (já existe) | também no servidor: `/api/conta` e `/api/usuarios` agem como o usuário |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` | não | captcha da Cloudflare no cadastro; sem elas o cadastro fica como hoje |

O monitoramento de erros (Sentry) é opcional: crie o projeto e cadastre o DSN na variável `AW_SENTRY_DSN` da
Vercel (o build grava no `config.js`). O DSN é público por natureza. Lista completa em [`OPERACAO.md`](OPERACAO.md).

---

## 5. Conta no Asaas

1. **Teste:** crie conta em `sandbox.asaas.com` > Integrações > Chaves de API > gerar. Vercel: `ASAAS_API_KEY` e `ASAAS_ENV=sandbox`.
2. **Webhook:** Integrações > Webhooks > Adicionar. URL `https://<seu-site>/api/billing/webhook`, versão v3,
   envio sequencial, token = `ASAAS_WEBHOOK_TOKEN`, eventos de **Cobranças** (`PAYMENT_*`) e **Assinaturas** (`SUBSCRIPTION_*`).
3. **Ensaio:** entre como admin de uma empresa de teste > Minha assinatura > Assinar. No sandbox, "Confirmar
   pagamento". A empresa deve ficar **ativo** e a fatura **Paga**; no Supabase, `billing_eventos.processado = true`.
   Troque de plano uma vez para conferir a alteração da assinatura.
4. **Produção:** abra a conta PJ real com antecedência (há análise no início), configure a **emissão automática
   de NFS-e** com o contador, gere a chave de produção, refaça o webhook e troque `ASAAS_ENV=producao`.

O cliente escolhe boleto, Pix ou cartão na própria fatura do Asaas: nenhum dado de cartão passa pelo sistema.

---

## 6. Você como dono do sistema

1. Supabase > Authentication > Users: copie o **UID** do seu usuário.
2. SQL Editor:
   ```sql
   insert into public.platform_admins (user_id) values ('<seu UID>') on conflict do nothing;
   ```
3. Abra `/superadmin`: empresas, MRR, inadimplência, chamados, leads, acessos de suporte e avisos de cobrança.
   Ações: mudar status/plano, estender teste, isentar, entrar como suporte (fica registrado, 1 hora).

---

## 7. Cadastrar uma empresa nova

**Pelo site (autoatendimento):** o cliente abre `/cadastro`, informa CNPJ, dados e o primeiro administrador,
aceita Termos, Privacidade e DPA (o aceite fica registrado com versão, data e IP) e ganha 14 dias de teste
(ou 30 de piloto). Recebe o link `login.html?empresa=<codigo>`.

**Por você (venda assistida):** no SQL Editor, logado como dono do sistema, ou pelo painel:
```sql
select public.platform_criar_empresa('acme', 'Acme Logística Ltda', 'Admin', '<senha provisória>', 'profissional', 30);

-- a função cria a empresa com TODOS os módulos e sem limites: aplique os do plano
update public.tenants t set modulos = p.modulos, limites = p.limites
  from public.planos p where p.id = t.plano and t.slug = 'acme';
```
(O cadastro pelo site e a troca de plano em "Minha assinatura" já aplicam os módulos e limites sozinhos.)

Depois:
1. Mande ao cliente o link `https://<seu-site>/pages/login.html?empresa=acme` (o campo vem preenchido).
2. O admin dele troca a senha no primeiro acesso, define **Marca da empresa** (logo, cor, rodapé) em
   Configurações e cria os usuários em Administração.
3. Em **Perfis e permissões**, escolha o perfil de cada pessoa (Portaria, Balança, Conferente, Qualidade...).
4. Cadastros: **Importar planilhas** (fornecedores, produtos, transportadoras, motoristas e placas).
5. Sankhya (se tiver): o admin grava as credenciais da empresa; elas ficam cifradas.

Cada empresa só vê os próprios dados (regra no banco). Usuários iguais em empresas diferentes não se misturam.

---

## 8. Checklist antes de vender

- [ ] SQL 004 a 008 rodado e conferido; Wilson trabalhando normalmente por alguns dias.
- [ ] Você cadastrado em `platform_admins`; `/superadmin` abrindo.
- [ ] Asaas sandbox: assinatura, pagamento, atraso simulado (régua 10/20/30) e reativação ensaiados.
- [ ] Asaas produção com NFS-e automática; `ASAAS_ENV=producao`.
- [ ] E-mail (Resend) com domínio próprio verificado; e-mail de boas-vindas chegando.
- [ ] Termos, Privacidade e DPA preenchidos (razão social, CNPJ, foro, DPO) e **revisados por advogado**.
- [ ] Nome definitivo do produto em `frontend/js/erp-produto.js` (um lugar só) e domínio comercial apontando para `/vendas`.
- [ ] Bucket `anexos` do Supabase privado (links assinados) antes do primeiro cliente além da Wilson.
- [ ] Planos Vercel Pro e Supabase Pro (com PITR); região do Supabase decidida.
- [ ] Sentry (opcional) e monitor de disponibilidade ligados.
- [ ] Repositório privado; pasta `server/` antiga e scripts com chave do projeto Supabase antigo fora do produto.
- [ ] Uma empresa de teste criada do zero, com marca diferente, para conferir que nada da Wilson aparece.

---

## 9. Decisões pendentes

| # | Decisão | Onde muda |
|---|---|---|
| 1 | Nome definitivo do produto | `frontend/js/erp-produto.js` e `PRODUTO_NOME` |
| 2 | Domínio próprio e subdomínio por empresa (`acme.seudominio.com.br`) | `AW_DOMINIO_BASE` em `config.js` |
| 3 | Preços dos planos (Essencial 1.490, Profissional 3.490, Corporativo a partir de 7.900) | tabela `planos` (006) e `docs/PRECOS.md` |
| 4 | Encarregado volta a liberar edição de mapa lançado? | Perfis e permissões |
| 5 | Exigir segundo fator para administradores | Perfis e permissões > Segurança |
| 6 | Retenção do histórico (padrão 365 dias) | Perfis e permissões > Segurança |
| 7 | SLA dos chamados (4/8/24/72 h) e alçadas de compra (5 mil / 50 mil / acima) | telas Chamados e Requisições |
| 8 | Documentos exigidos na portaria e validade do QR da fila (36 h) | tela Portaria |
| 9 | Presentes do chat (imagens internas) só na Wilson; manter ou retirar | `modules/chat.js` |
| 10 | Multa de rescisão, valor do piloto, captcha no cadastro (sugestão: Cloudflare Turnstile) | termos / `api/onboarding.js` |
| 11 | Portal real para Fornecedor e Transportadora (hoje veriam listas da empresa) | projeto futuro |
| 12 | Login sem empresa abre neutro; pelo domínio atual abre Wilson | `dominiosEmpresa` em `erp-produto.js` |

---

## 10. Se algo der errado

| Sintoma | O que fazer |
|---|---|
| Erro ao rodar uma migração | Nada mudou (transação). Copie a mensagem e corrija antes de seguir. |
| Depois da 004 alguém não grava | Confira `sem_empresa = 0`; o perfil da pessoa precisa ter `tenant_id` da Wilson. |
| Depois da 007 "Acesso negado" ao excluir/editar | É a regra nova: ajuste o perfil em Perfis e permissões (ou entre como admin). |
| Tela em branco ou botão que não responde | Sistema > **Erros do navegador** > copiar para o suporte. |
| Site novo com problema | Vercel > Deployments > voltar o anterior. O banco continua compatível. |
| Precisa desfazer a 004/005 | `supabase/rollback/004_desfazer.sql`, depois 002, 003 e a parte de funções da 001. |

---

<div align="center">

Desenvolvido por **Caio Victor Rodrigues** · [github.com/CaioRods](https://github.com/CaioRods)

<sub>Controladoria · todos os direitos reservados</sub>

</div>
