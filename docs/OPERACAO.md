<div align="center">

<img src="../frontend/public/icons/app-192.png" width="88" alt="Controladoria">

# Controladoria · Manual de Operação

**Deploy, variáveis de ambiente, banco, cópias de segurança, incidentes e implantação de clientes**

![Vercel](https://img.shields.io/badge/Vercel-Hosting%20%2B%20Functions-000000?style=for-the-badge&logo=vercel)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3ecf8e?style=for-the-badge&logo=supabase&logoColor=white)
![Node](https://img.shields.io/badge/Node.js-22-5fa04e?style=for-the-badge&logo=node.js&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-7-646cff?style=for-the-badge&logo=vite&logoColor=white)
![Asaas](https://img.shields.io/badge/Asaas-Cobran%C3%A7a-0030b9?style=for-the-badge)
![Sentry](https://img.shields.io/badge/Sentry-Erros-362d59?style=for-the-badge&logo=sentry&logoColor=white)

</div>

---

## Sumário

1. [Visão geral](#1-visão-geral)
2. [Ambientes](#2-ambientes)
3. [Deploy na Vercel](#3-deploy-na-vercel)
4. [Variáveis de ambiente](#4-variáveis-de-ambiente)
5. [Banco: ordem das migrações](#5-banco-ordem-das-migrações)
6. [Testes e integração contínua](#6-testes-e-integração-contínua)
7. [Segurança da publicação](#7-segurança-da-publicação)
8. [Monitoramento](#8-monitoramento)
9. [Cópias de segurança e restauração](#9-cópias-de-segurança-e-restauração)
10. [Plano de incidente](#10-plano-de-incidente)
11. [Implantação de um cliente novo](#11-implantação-de-um-cliente-novo)
12. [Aplicativo (PWA) e versão](#12-aplicativo-pwa-e-versão)
13. [Pendências que dependem do dono](#13-pendências-que-dependem-do-dono)

---

## 1. Visão geral

| Peça | Onde roda | O que faz |
|---|---|---|
| Site (HTML/CSS/JS) | Vercel (estático, pasta `dist/`) | Telas do sistema, páginas públicas (vendas, cadastro, termos) |
| Funções `api/*` | Vercel Functions (Node) | Sankhya, integração por token, cadastro de empresa, cobrança (Asaas), e-mails, painel do dono |
| Banco e login | Supabase (Postgres + Auth + Storage + Realtime) | Dados por empresa (`tenant_id`), usuários, anexos, cópias diárias |
| Cobrança | Asaas | Assinaturas, boleto/Pix/cartão, webhook de pagamento |
| E-mail | Resend | Boas-vindas, convite, teste acabando, cobrança |
| Erros | Sentry (opcional) | Erros das telas, sem dado pessoal |

Fluxo de uma gravação: tela -> `saveToServer` -> `erp-futuro.js` (gravação com versão pela função
`app_data_save`, mescla registro a registro em caso de conflito, fila de reenvio sem internet) -> Supabase
(RLS por empresa) -> Realtime avisa os outros computadores.

---

## 2. Ambientes

| Ambiente | Endereço | Banco | Uso |
|---|---|---|---|
| Produção | domínio do produto (hoje `controladoria-seven.vercel.app`) | projeto Supabase de produção | clientes |
| Homologação | deploys de *Preview* da Vercel (cada branch/PR) | **projeto Supabase separado** (staging) | testar antes de publicar |
| Local | `npm run dev` / prévia | staging ou Supabase local (`supabase start`) | desenvolvimento |

Regras:
- Nunca aponte um *Preview* para o banco de produção. Na Vercel, cadastre `VITE_SUPABASE_URL`/`ANON_KEY`/
  `SERVICE_ROLE_KEY` **separadas** para *Production* e *Preview*.
- `ASAAS_ENV=sandbox` em homologação; `producao` só no ambiente *Production*.
- O `erp-observa.js` identifica o ambiente pelo endereço (`producao`, `homologacao`, `desenvolvimento`) ou por
  `window.AW_AMBIENTE`.

---

## 3. Deploy na Vercel

> Uso comercial exige plano **Vercel Pro** (o plano Hobby proíbe uso comercial).

Configuração do projeto (Settings > General / Build):

| Campo | Valor |
|---|---|
| Framework Preset | Other |
| Node.js Version | 22.x |
| Install Command | `npm ci --ignore-scripts` (não baixa o Electron) |
| Build Command | `npm run build` (= `npm run build:vercel`: Vite + cópia de `frontend/js` + injeção do Sentry/ambiente) |
| Output Directory | `dist` |

O instalador do Windows (Electron) agora é `npm run build:desktop` (o workflow `build-electron.yml` já usa esse).

O `vercel.json` já traz: rotas amigáveis (`/login`, `/home`, `/vendas`, `/cadastro`, `/termos`, `/privacidade`,
`/dpa`, `/conta`, `/superadmin`, `/fila`, `/campo`, `/status`, `/api/v1/...`), cabeçalhos de segurança, cache e
**um único agendamento** (o plano Hobby só aceita cron diário e no máximo 12 funções):

| Cron | Horário (UTC) | Função |
|---|---|---|
| `/api/sistema?r=cron&diario=1` | 09:00 (06:00 em Brasília) | ping do banco + todas as tarefas (`sempre` e `diario`) de `api/_tarefas/*.js` |

As 12 rotas de `api/` (o teste `tests/operacao-rotas.test.mjs` falha se passar disso): `integracao`, `onboarding`,
`sankhya`, `billing/assinar`, `billing/webhook`, `super/acao`, `super/painel`, `sistema`, `conta`, `v1`, `nfe`,
`usuarios`. Rota nova não entra: use `?acao=` dentro de uma existente. Arquivos e pastas com `_` não contam.

### Tarefas agendadas (`api/sistema.js?r=cron`)

| Tarefa | Quando | O que faz |
|---|---|---|
| `comercial.regua` | diário | régua de inadimplência e aviso de fim de teste (antigo `api/billing/cron`) |
| `comercial.exclusoes` | diário | exclui as empresas cujo prazo de 30 dias após o pedido de exclusão venceu |
| `integracoes.webhooks` | sempre | entrega os eventos aos webhooks dos clientes, com reenvio |
| `avisos.sla` / `avisos.email` | sempre | avisos de chamado vencido e compra parada; e-mail dos avisos |
| `operacao.copia_diaria` | diário | garante a cópia diária do `app_data` quando o `pg_cron` do Supabase não estiver ligado |
| `operacao.projecao` | sempre | conta os erros de projeção da 009 nas últimas 24 h (aparece no resumo) |

"Sempre" roda a cada chamada do cron. Como a Vercel só chama uma vez por dia, **cadastre um monitor externo** (UptimeRobot,
Better Stack, cron-job.org) chamando a cada 5 minutos:
`GET https://<domínio>/api/sistema?r=cron&chave=<CRON_SECRET>` (sem `diario=1`). Assim webhooks e avisos saem em
minutos. Cada tarefa tem limite de 20 s (`AW_TAREFA_TIMEOUT_MS`) e uma com erro não para as outras; o resumo em JSON
mostra `ok`, `resumo` e `erro` de cada uma (Vercel > Observability > Logs guarda o histórico).

Para criar uma tarefa: em `api/_tarefas/<topico>.js`, exporte
`tarefas = [{ nome: '<topico>.<x>', quando: 'sempre'|'diario', executar: async ({ sb, agora, env, log }) => ({ ok, resumo }) }]`
e acrescente o tópico em `IMPORTADORES` de `api/sistema.js` (caminho escrito por extenso para a Vercel empacotar).

Passo a passo de uma publicação:
1. Abra um PR; o **CI** (`.github/workflows/ci.yml`) confere sintaxe, testes e build. Não junte com CI vermelho.
2. Teste o *Preview* da Vercel (banco de homologação) com `?demo=1` e com um usuário de teste.
3. Se houver migração nova, rode-a **primeiro na homologação**, depois na produção (seção 5).
4. Junte o PR na `main`: a Vercel publica sozinha.
5. Confira: login, pátio, mapa cego, Portal de XML, tela *Saúde do sistema* e *Erros do navegador*.
6. Problema? Vercel > Deployments > deploy anterior > **Instant Rollback** (volta em segundos; o banco não volta:
   por isso as migrações são compatíveis com a versão anterior do site).

Páginas novas: crie o HTML em `frontend/pages/`, acrescente em `PAGINAS` no `vite.config.js` (páginas que ainda não
existem são ignoradas no build) e a rota no `vercel.json`.

---

## 4. Variáveis de ambiente

Modelo completo em [`.env.example`](../.env.example). Onde: **V** = Vercel (servidor), **N** = vai para o navegador.

| Variável | Onde | Obrigatória | Quem usa | Observação |
|---|---|---|---|---|
| `VITE_SUPABASE_URL` | V | sim | todas as `api/*` | URL do projeto Supabase |
| `VITE_SUPABASE_ANON_KEY` | V, N | sim | `api/sankhya`, site | chave pública (o site hoje a lê de `frontend/js/config.js`) |
| `SUPABASE_SERVICE_ROLE_KEY` | V | sim | onboarding, billing, super, integracao, email | **segredo**; nunca no navegador nem no Git |
| `APP_URL` | V | sim | e-mails, Asaas | endereço público do sistema |
| `PRODUTO_NOME` | V | não | e-mails | padrão `Controladoria` |
| `SUPORTE_EMAIL` / `COMERCIAL_EMAIL` | V | sim | e-mails, aviso de empresa nova | |
| `ASAAS_ENV` | V | sim | billing | `sandbox`, `producao` ou `simulado` |
| `ASAAS_API_KEY` | V | sim (fora do simulado) | billing | **segredo** |
| `ASAAS_WEBHOOK_TOKEN` | V | sim | `api/billing/webhook` | igual ao configurado no painel do Asaas |
| `CRON_SECRET` | V | sim | `api/sistema?r=cron` | a Vercel envia como `Bearer` no cron; o monitor externo manda em `?chave=`. Gere com 32+ caracteres aleatórios |
| `AW_SENTRY_DSN` | V (vai para o navegador no build) | não | `scripts/injetar-config.mjs` -> `dist/js/config.js` | DSN público do Sentry; sem ele, os erros ficam só na tela "Erros do navegador" |
| `AW_TAREFA_TIMEOUT_MS` | V | não | `api/sistema` | limite por tarefa agendada; padrão 20000 |
| `REGUA_AVISO_DIAS` / `REGUA_LEITURA_DIAS` / `REGUA_SUSPENSAO_DIAS` / `REGUA_TESTE_SUSPENSAO_DIAS` | V | não | régua | padrões 10 / 20 / 30 / 30 |
| `TESTE_DIAS` / `PILOTO_DIAS` | V | não | onboarding | padrões 14 / 30 |
| `EMAIL_PROVEDOR`, `RESEND_API_KEY`, `EMAIL_REMETENTE` | V | sim para e-mail | `api/email` | domínio com SPF/DKIM/DMARC |
| `INTEGRACAO_CHAVE` | V | com a 005 | integrações por empresa | cifra credenciais do Sankhya; **guardar cópia fora da Vercel** |
| `INTEGRACAO_TOKEN`, `SANKHYA_*` | V | modo antigo | `api/integracao`, `api/sankhya` | só a primeira empresa, antes da 005 |
| `VERCEL_ENV` | V (automática) | — | `scripts/injetar-config.mjs` | `production` -> ambiente `producao`; `preview` -> `homologacao` (nome que vai para o Sentry) |

Para conferir os relatórios de cada parte: `R3-PLATAFORMA`, `R3-COMERCIAL`, `R3-SEGURANCA`, `R3-SETORES`, `R3-MARCA`.
Se algum agente criar variável nova, ela entra no `.env.example` e nesta tabela.

---

## 5. Banco: ordem das migrações

Rode no **SQL Editor** do Supabase, um arquivo por vez, **nesta ordem**, primeiro na homologação. Cada arquivo roda
numa transação, pode ser repetido sem problema e termina com uma conferência (`select`) que deve mostrar tudo `ok`.

| Ordem | Arquivo | O que faz | Depende de |
|---|---|---|---|
| 1 | `000_app_data.sql` | tabela `app_data` (chave/valor) | — |
| 2 | `001_auth_perfis.sql` | perfis, papéis, pedido de acesso | 000 |
| 3 | `002_trancar_app_data.sql` | RLS: só usuário ativo lê/grava | 001 |
| 4 | `003_servidor_seguro.sql` | gravação com versão, auditoria, Storage `anexos`, cópias diárias | 002 |
| 5 | `004_multiempresa.sql` | empresas (`tenants`), `tenant_id` em tudo, RLS por empresa; dados atuais vão para `wilson` | 003 |
| 6 | `005_integracoes_empresa.sql` | token e credenciais Sankhya por empresa (cifradas) | 004 |
| 7 | `006_comercial.sql` | planos, assinaturas, faturas, eventos do Asaas, aceites de termos, leads, chamados de suporte | 004, 005 |
| 8 | `007_seguranca.sql` | regras por lista/registro, trava do mapa assinado, chat privado | 004 |
| 9 | `008_setores.sql` | tabelas dos módulos de setores (se houver) | 004 |
| 10 | `009_modelo_relacional.sql` | tabelas por empresa espelhando o `app_data` (relatórios, API, estoque) | 004-008 |
| 11 | `010_documentos_privados.sql` | pasta **privada** `documentos` no Storage, uma por empresa (XML da NF-e, PDFs) | 004-008 |
| 12 | `011_regras_negocio.sql` | numeração, alçada, atendimento, inventário e auditoria no banco | 009 |
| 13 | `012_fiscal.sql` | regras fiscais e divergências da NF-e | 009 |
| 14 | `013_integracoes.sql` | tokens da API pública e webhooks | 009 |
| 15 | `014_comercial_ciclo.sql` | cancelamento e exclusão da empresa | 006 |
| 16 | `015_acesso.sql` | recuperação de senha, convite, Google/Microsoft, 2FA obrigatório | 004, 007 |
| 17 | `016_avisos.sql` | avisos (sino) e preferências de e-mail | 009 |

O passo a passo de cada uma (o que conferir depois) está em [`COMO-COLOCAR-NO-AR.md`](COMO-COLOCAR-NO-AR.md).
Para desfazer: `supabase/rollback/0NN_desfazer.sql`, **na ordem inversa** (016 -> 009); nenhum toca no `app_data`.
A tela `/status` mostra quais já estão aplicadas.

Antes de rodar a 004 em produção:
1. Faça uma cópia manual (seção 9) e anote a hora.
2. Avise os usuários (2 a 5 minutos de instabilidade no salvamento).
3. Rode; confira a conferência final; abra o sistema e teste salvar um registro.
4. Se der errado: `supabase/rollback/004_desfazer.sql` e depois de novo a `002` e a `003` (instruções no arquivo).

O site funciona **antes e depois** de cada migração (detecta o que existe e cai no comportamento anterior), então
publicar o site e rodar a migração podem ser feitos em momentos diferentes.

---

## 6. Testes e integração contínua

```bash
npm ci --ignore-scripts   # instala (sem o Electron)
npm run check             # node --check em frontend/js, api, tests, sw.js
npm test                  # testes automatizados (node:test, sem dependência extra)
npm run build             # build de produção em dist/ (= build:vercel; o Electron é build:desktop)
npm run ci                # os três acima em sequência
```

**Testes de SQL sem Supabase.** `tests/helpers/pg-supabase.mjs` sobe um Postgres em memória (PGlite, devDependency
`@electric-sql/pglite`) com um Supabase simulado (`auth`, `storage`, papéis `anon`/`authenticated`/`service_role`),
roda as migrações do disco e cria duas empresas de teste (`wilson` e `outra`) com usuários de cada papel. Cada tópico
tem o seu `tests/<topico>-sql.test.mjs`; o `tests/operacao-migracoes.test.mjs` roda 000..016 em sequência, as 009+
duas vezes, os rollbacks 016..009 e confere que o `app_data` ficou idêntico. Sem o PGlite instalado, esses testes são
pulados com aviso (não falham).

```js
import { temPGlite, novoBanco } from './helpers/pg-supabase.mjs';
const b = await novoBanco({ ate: '011', appData: { aw_caminhoes_v2: [{ id: 'C1', placa: 'TST1A23' }] } });
await b.como('wilson', 'conferente');          // ou admin, encarregado, comprador; ('outra', 'admin2'); (null, null) = anônimo
const linhas = await b.q('select * from public.app_data');
const erro = await b.falha('select public.compra_aprovar($1, $2)', ['X', 'aprovar']); // texto do erro ou null
await b.desfazer('011'); await b.fechar();
```

| Arquivo | O que testa |
|---|---|
| `tests/nfe.test.js` | chave de acesso (44 dígitos, DV módulo 11), CNPJ, leitura do XML da NF-e (`AW.nfe.parseXml`) |
| `tests/documentos.test.js` | CNPJ/CPF dos cadastros, placa antiga e Mercosul (portaria e Portal de XML) |
| `tests/salvamento.test.js` | `merge3` e gravação com versão (`app_data_save`), queda para o modo antigo, demonstração, fila de reenvio |
| `tests/cobranca.test.mjs` | régua de inadimplência (10/20/30 dias), teste vencido, `aplicarRegua` |
| `tests/projeto.test.js` | versão única, cabeçalhos de segurança, PWA, limpeza de dados pessoais do monitoramento |
| `tests/operacao-*.test.*` | migrações em sequência e rollbacks, 12 rotas, formato das tarefas, `api/sistema` (saúde e cron), pasta privada (010), `AW.anexos`, injeção do Sentry |
| `tests/<topico>-*.test.*` | um conjunto por tópico da rodada 4 (dados, servidor, fiscal, integracoes, comercial, campo, acesso, avisos) |

Os testes rodam o JavaScript real das telas dentro de um navegador falso (`tests/helpers/navegador.js`) e um leitor
de XML próprio (`tests/helpers/mini-dom.js`). Não precisam de banco real nem de internet.

O CI (`.github/workflows/ci.yml`) roda `npm ci`, `check`, `test` e `build:vercel` e confere que `dist/pages/status.html`
e `dist/js/config.js` foram gerados.

---

## 7. Segurança da publicação

Cabeçalhos aplicados em todas as rotas (`vercel.json`):

| Cabeçalho | Valor | Por quê |
|---|---|---|
| `Strict-Transport-Security` | 2 anos, subdomínios | só HTTPS |
| `X-Content-Type-Options` | `nosniff` | o navegador não "adivinha" tipo de arquivo |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | não vaza caminho/parâmetros para outros sites |
| `X-Frame-Options` + `frame-ancestors 'self'` | só o próprio site | contra *clickjacking* |
| `Permissions-Policy` | câmera e localização só do próprio site; microfone, pagamento, USB etc. desligados | o Portal de XML lê o código pela câmera |
| `Cross-Origin-Opener-Policy` | `same-origin-allow-popups` | isola a janela; impressões e pagamento em nova aba continuam funcionando |
| `Content-Security-Policy` | `frame-ancestors 'self'; object-src 'none'; base-uri 'self'` | regras que não quebram nada, já valendo |
| `Content-Security-Policy-Report-Only` | política completa (Supabase, CDNs, fontes, Sentry, BrasilAPI/ViaCEP) | **só avisa**, não bloqueia |

Por que a CSP completa está em modo relatório: as telas ainda têm muitos `onclick="..."` e `<script>` dentro do HTML,
então uma CSP sem `'unsafe-inline'` quebraria o sistema. Plano para ligar de verdade:
1. Publicar e abrir o console do navegador (F12) em todas as telas: cada violação aparece como aviso
   `[Report Only]`. Ajustar a lista de domínios se surgir algum legítimo.
2. Trocar `onclick` inline por `addEventListener` (tarefa contínua) e mover os `<script>` inline para arquivos.
3. Renomear o cabeçalho para `Content-Security-Policy` (mantendo `'unsafe-inline'` em `style-src`).
4. Opcional: `report-uri` para o endpoint de segurança do Sentry, para receber as violações.

Bibliotecas de CDN: Font Awesome 6.0.0, jsPDF 2.5.1, html2canvas 1.4.1 e Chart.js **4.6.3** com versão fixa
(Chart.js antes vinha sem versão e podia mudar sozinho; a troca no `home.html` está no relatório R3-QUALIDADE para o
coordenador aplicar). Próximo passo: atributo `integrity` (SRI) em cada `<script>`/`<link>` de CDN, ou servir as
bibliotecas a partir do próprio site.

Repositório: o GitHub está **público**. Feito: `server/wilson.sqlite` saiu do índice (continua no disco),
`.gitignore` cobre `*.sqlite`, `*.db`, `.env*`, `backup/`, `icones/`, `readmes/`, chaves e certificados; a licença
MIT foi trocada por licença proprietária. Falta (decisão do dono): tornar o repositório **privado** e decidir se
reescreve o histórico (o `wilson.sqlite` e as chaves anon antigas continuam nos commits antigos).

---

## 8. Monitoramento

**Erros das telas** (`frontend/js/erp-observa.js`):
- Captura erros não tratados e promessas rejeitadas; guarda os 50 últimos no navegador; tela
  **Sistema > Erros do navegador** (admin) com copiar, exportar CSV e "gerar erro de teste".
- Remove dos textos: e-mails, tokens, CPF/CNPJ, chaves de NF-e, telefones, placas e parâmetros de URL.
  Não envia usuário nem dados das listas. Quedas de rede ficam só no navegador.
- Sentry (opcional): crie um projeto *Browser JavaScript* no Sentry e cadastre na Vercel a variável
  `AW_SENTRY_DSN` (`https://<chave-publica>@oXXXX.ingest.us.sentry.io/<projeto>`) em *Production* (e, se quiser,
  em *Preview*). No build, `scripts/injetar-config.mjs` grava o DSN em `dist/js/config.js` e o nome do ambiente
  pelo `VERCEL_ENV` (`producao` ou `homologacao`). DSN fora do formato é ignorado. Sem a variável, nada muda.
  Confira com o botão "Gerar um erro de teste". No Sentry, ative *Data Scrubbing* e desligue *Store IP addresses*.

**Saúde e página de status:**
- `GET /api/sistema?r=saude` (público, sem segredo e sem dado de cliente): banco respondendo, versão de cada migração
  (`aplicada`/`não aplicada`), entregas de webhook pendentes e com falha, data da última cópia diária. Responde
  **200** com o banco no ar e **503** sem ele.
- `/status`: página simples, sem marca de cliente, que mostra o mesmo em linguagem de gente e se atualiza a cada minuto.

**Disponibilidade:** cadastre no UptimeRobot/Better Stack (plano grátis serve no começo), a cada 5 minutos:
1. `GET /login` (deve responder 200);
2. `GET /api/sistema?r=saude` (alerta se não for 200);
3. `GET /api/sistema?r=cron&chave=<CRON_SECRET>` (roda webhooks e avisos; só precisa responder).
Alerta por e-mail/WhatsApp para o plantão. O link `/status` pode ir no rodapé do e-mail de suporte.

**Supabase:** Reports > API/Database (uso, conexões), Logs > Postgres/Auth; *Advisors* (segurança e desempenho)
uma vez por semana.

**Funções da Vercel:** Observability > Logs. Erros de `api/billing/*` e `api/onboarding` merecem alerta.

---

## 9. Cópias de segurança e restauração

| Camada | Frequência | Retenção | Como restaurar |
|---|---|---|---|
| Cópias por lista (`app_data_snapshots`, migração 003) | diária + manual | 30 dias | tela **Cópias do servidor** > escolher dia > Restaurar (por empresa e por lista) |
| Backup do Supabase (plano Pro) | diário | 7 dias | Dashboard > Database > Backups |
| PITR (opcional no Pro) | contínuo | 7 dias ou mais | Dashboard > Database > Backups > Point in time |
| Cópia externa automática (`.github/workflows/backup.yml`) | **semanal** (segunda, 06:00) + manual | 30 dias (artefato do GitHub) | baixar o artefato, decifrar e `pg_restore` (abaixo) |
| Cópia do navegador | sob demanda | — | tela **Saúde do sistema** > baixar cópia (.json) |
| Documentos privados (`documentos`, 010) | junto com o Storage | — | o `pg_dump` não leva arquivos: copie o bucket (abaixo) |

**Cópia externa automática.** No GitHub: *Settings > Secrets and variables > Actions > New repository secret*:
- `SUPABASE_DB_URL`: Supabase > Project Settings > Database > *Connection string* (URI, modo **session**, com a senha);
- `BACKUP_SENHA`: senha longa (20+ caracteres) para cifrar a cópia. **Guarde fora do GitHub**: sem ela a cópia não abre.

Sem os segredos o workflow termina sem fazer nada. Para rodar na hora: *Actions > Backup do banco > Run workflow*.
O arquivo `controladoria-AAAA-MM-DD.dump.gpg` fica em *Artifacts* por 30 dias. Repositório público: qualquer pessoa
logada no GitHub consegue baixar o artefato (ele está cifrado, mas deixe o repositório privado).

Decifrar e restaurar uma cópia do workflow:

```bash
gpg --decrypt controladoria-2026-12-21.dump.gpg > controladoria.dump     # pede a BACKUP_SENHA
pg_restore --no-owner --no-privileges -d "$NOVO_DB_URL" controladoria.dump
```

Cópia externa manual (computador seguro):

```bash
# string de conexão: Supabase > Project Settings > Database > Connection string (URI, modo "session")
pg_dump "$SUPABASE_DB_URL" --format=custom --no-owner --no-privileges \
  --schema=public --schema=auth --schema=storage \
  --file="controladoria-$(date +%F).dump"
# guarde CIFRADO fora do Supabase (ex.: bucket S3/R2 com versão e bloqueio de exclusão)
gpg --symmetric --cipher-algo AES256 "controladoria-$(date +%F).dump"
```

Restauração completa (desastre):
1. Crie um projeto Supabase novo (mesma região).
2. `pg_restore --no-owner --no-privileges -d "$NOVO_DB_URL" arquivo.dump`.
3. Confira as migrações (rode de novo 000..016: são idempotentes) e abra `/status` para ver todas "aplicadas".
4. Troque `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` na Vercel e o `config.js`;
   publique.
5. Arquivos do Storage (`anexos` e `documentos`): copie os buckets com a CLI do Supabase
   (`supabase storage cp -r ss:///documentos ./documentos --experimental` e o inverso no projeto novo) ou por script;
   o `pg_dump` não leva os arquivos.

**Teste de restauração**: uma vez por trimestre, restaure a cópia externa num projeto de teste e abra o sistema.
Anote data, duração e problemas (meta: RPO 24 h, RTO 8 h).

---

## 10. Plano de incidente

Severidade:

| Nível | Exemplo | 1ª resposta | Quem avisar |
|---|---|---|---|
| S1 crítico | sistema fora do ar, dados de uma empresa visíveis para outra, vazamento | imediata (24x7 no Corporativo: 1 h) | todos os clientes afetados + dono |
| S2 alto | módulo parado (pesagem, mapa cego), cobrança errada | até 4 h úteis | clientes afetados |
| S3 médio/baixo | erro de tela com contorno, lentidão | próximo dia útil | quem abriu o chamado |

Roteiro:
1. **Detectar**: alerta de disponibilidade, Sentry, chamado de cliente ou tela *Erros do navegador*.
2. **Registrar**: abrir um registro do incidente (hora, sintoma, quem está tratando).
3. **Conter**: se foi um deploy, *Instant Rollback* na Vercel. Se foi dado, suspender a empresa afetada pelo painel
   do dono (somente leitura) ou girar chaves (Supabase > API > *Reset* da service role; Asaas; Resend).
4. **Comunicar**: página de status e e-mail aos responsáveis das empresas afetadas (o que houve, o que já foi feito,
   próxima atualização).
5. **Corrigir e restaurar** (seção 9).
6. **Dados pessoais** (LGPD): se houver risco ou dano relevante aos titulares, avisar as **empresas clientes
   (controladoras) em até 48 horas**, com as informações do DPA, para que elas comuniquem a ANPD e os titulares
   (Resolução CD/ANPD 15/2024: 3 dias úteis para o controlador). Guardar o registro do incidente por 5 anos.
7. **Pós-incidente** (até 5 dias úteis): causa, linha do tempo, impacto, ações para não repetir; créditos de SLA
   quando couber.

Contatos e acessos de emergência (preencher e guardar fora do sistema): Vercel, Supabase, Asaas, Resend, registro.br,
GitHub, Sentry — com dois administradores e 2FA ativo em todos.

---

## 11. Implantação de um cliente novo

**Comercial**
- [ ] Proposta aceita (plano, unidades, usuários, implantação), contrato/termos, **DPA** assinado.
- [ ] Empresa criada pelo `/cadastro` (teste/piloto) ou pelo painel do dono (`/superadmin`); assinatura no Asaas.
- [ ] Encarregado (DPO) e contato técnico do cliente anotados.

**Configuração**
- [ ] Marca da empresa (Configurações > Marca): nome, razão social, CNPJ, logo claro/escuro, cor, rodapé de impressão.
- [ ] Unidades, docas, setores e módulos do plano.
- [ ] Usuários e papéis (administrador, recebimento, balança, conferente, portaria, qualidade...). 2FA para admins.
- [ ] Cadastros importados (fornecedores, transportadoras, motoristas, produtos, pedidos) pela tela de importação,
      com o modelo de planilha.
- [ ] Integração com o ERP (Sankhya: credenciais na tela de integrações; outros: CSV/API) e teste de ida e volta.
- [ ] Balança/indicador: homologar a leitura no local.

**Validação**
- [ ] Fluxo completo com dados reais: entrada no pátio -> pesagem -> mapa cego -> conferência -> assinatura -> saída.
- [ ] Impressões com a marca do cliente (comprovante, mapa, termo de divergência).
- [ ] Celulares/tablets do pátio: instalar o app (PWA) e testar câmera no Portal de XML.
- [ ] Treinamento por setor (gravar) e entrega do material de apoio.

**Entrada em produção**
- [ ] Período de operação assistida (1 a 2 semanas).
- [ ] Marcar a assinatura como ativa; confirmar a primeira fatura.
- [ ] Reunião de encerramento da implantação e pesquisa de satisfação.

---

## 12. Aplicativo (PWA) e versão

- `frontend/public/manifest.webmanifest` + ícones neutros em `frontend/public/icons/`.
- `frontend/public/sw.js`: páginas sempre da rede primeiro (a cópia só aparece sem internet); arquivos com hash do
  Vite (`/assets/*`) e ícones em cache; `/js`, `/css`, `/Imgs` da rede com cópia para uso sem conexão; **nunca**
  guarda `/api`, Supabase nem outros sites. Só é registrado em HTTPS.
- Versão única: `package.json` = `VERSAO` do `erp-observa.js` = `VERSAO` do `sw.js` (o teste `projeto.test.js`
  falha se divergirem). Para lançar uma versão: subir as três, publicar; o service worker novo apaga o cache antigo.
- Para tirar o service worker de um aparelho com problema: `navigator.serviceWorker.getRegistrations().then(r =>
  r.forEach(x => x.unregister()))` no console, ou definir `window.AW_SEM_SW = true` antes do `erp-observa.js`.

---

## 13. Pendências que dependem do dono

- Tornar o repositório GitHub **privado**; decidir sobre reescrever o histórico (`git filter-repo`).
- Contratar Vercel Pro, Supabase Pro (+PITR), Sentry, Resend, monitor de disponibilidade e domínio próprio.
- Projeto Supabase de **homologação** separado.
- Nomear encarregado (DPO); advogado revisar termos, privacidade, DPA e contrato.
- Definir plantão e canal de suporte por plano.

---

<div align="center">

Desenvolvido por **Caio Victor Rodrigues** · [github.com/CaioRods](https://github.com/CaioRods)

<sub>Controladoria · todos os direitos reservados</sub>

</div>
