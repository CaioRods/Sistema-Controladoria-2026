<div align="center">

# API pública e webhooks

**Controladoria** · leitura dos dados da empresa por API e avisos automáticos por webhook

![versão](https://img.shields.io/badge/API-v1-2f6f4f) ![escopo](https://img.shields.io/badge/escopo-somente%20leitura-555) ![formato](https://img.shields.io/badge/OpenAPI-3.1-6b7280)

</div>

---

## Antes de começar

| Item | Como fica |
|---|---|
| Plano | módulo `api` (tokens) e `webhooks` (avisos) |
| Banco | migrações **009** (modelo relacional) e **013** (API e webhooks) aplicadas |
| Quem cria tokens e webhooks | administrador da empresa, na tela **Gestão > API e webhooks** |
| Endereço base | `https://<seu-domínio>/api/v1` |
| Especificação | `/api.json` (OpenAPI 3.1) |

Sem a 009 ou a 013, a API responde `503` com "API disponível depois da atualização do banco".

## Autenticação

```
Authorization: Bearer awk_<64 caracteres hexadecimais>
```

- O token aparece **uma única vez**, na criação. O banco guarda só o hash SHA-256.
- Escopo único nesta versão: `leitura`.
- Revogar na tela faz o token parar na hora (`401`).
- Limite: **120 requisições por minuto por token** (`429` com `Retry-After`). Cabeçalhos `X-RateLimit-Limit` e `X-RateLimit-Remaining`.

## Recursos (GET)

| Caminho | Tabela | Filtros |
|---|---|---|
| `/api/v1` | índice (empresa, recursos, limites) | - |
| `/api/v1/parceiros` | fornecedores e transportadoras | `tipo`, `cnpj` |
| `/api/v1/produtos` | produtos | `codigo`, `ean`, `ncm` |
| `/api/v1/pedidos` | pedidos (com `itens`) | `status`, `numero` |
| `/api/v1/notas` | notas fiscais (com `itens`) | `status`, `chave`, `numero`, `emitente_cnpj` |
| `/api/v1/caminhoes` | caminhões do pátio | `status`, `placa` |
| `/api/v1/mapas` | mapas de conferência cega (com `itens`) | `status`, `numero`, `nf_numero` |
| `/api/v1/estoque/saldos` | saldo por produto e local | `produto_id`, `local_id` |
| `/api/v1/estoque/movimentos` | entradas, saídas e ajustes | `produto_id`, `local_id`, `tipo`, `origem` |

Parâmetros comuns: `limite` (1 a 200, padrão 50), `cursor` (valor de `proximo_cursor`), `desde` (ISO 8601, por
`atualizado_em`; nos movimentos, por `quando`) e `incluir_excluidos=1` (traz os registros com `excluido_em`).

Cada registro traz as colunas da tabela (`id`, `versao`, `status`, `criado_em`, `atualizado_em`, `excluido_em`...)
e `dados`, o registro original do sistema. Colunas internas (`tenant_id`, `hash`) nunca saem.

### Resposta

```json
{
  "recurso": "caminhoes",
  "limite": 50,
  "quantidade": 50,
  "proximo_cursor": "eyJ0IjoiMjAyNi0xMi0yMFQxMDowMDowMFoiLCJpIjoiQzUwIn0",
  "dados": [ { "id": "C01", "placa": "ABC1D23", "status": "DOCA", "atualizado_em": "...", "dados": { } } ]
}
```

### Sincronizar sem perder nada

1. Primeira carga: `GET /api/v1/caminhoes?limite=200` e siga `proximo_cursor` até vir `null`.
2. Guarde o maior `atualizado_em` recebido.
3. Depois: `GET /api/v1/caminhoes?desde=<guardado>&incluir_excluidos=1` e siga o cursor de novo.

A ordem é sempre (`atualizado_em`, `id`) crescente, então nenhum registro se repete ou some entre páginas, mesmo
quando milhares foram gravados no mesmo instante.

```bash
curl -H "Authorization: Bearer awk_..." "https://<seu-domínio>/api/v1/pedidos?status=ABERTO&limite=100"
```

### Erros

| HTTP | Quando |
|---|---|
| 400 | `limite`, `desde` ou `cursor` inválido |
| 401 | sem token, token inválido ou revogado |
| 403 | escopo errado, plano sem `api`, empresa suspensa |
| 404 | recurso desconhecido |
| 405 | método diferente de GET |
| 429 | mais de 120 chamadas no minuto |
| 503 | banco sem a 009/013 ou servidor sem as variáveis |

Corpo sempre `{ "erro": "mensagem em português" }`.

## Webhooks

O administrador cadastra um endereço `https://` (domínio público; localhost, `.local`, rede interna e IP privado são
recusados) e escolhe os eventos:

| Evento | Quando |
|---|---|
| `mapas.status` | mapa cego mudou de situação (`dados = { "de", "para" }`) |
| `caminhoes.status` | caminhão mudou de situação no pátio |
| `compra.aprovada` | compra aprovada (migração 011) |
| `requisicao.atendida` | requisição atendida (011) |
| `nota.divergente` | nota fiscal com divergência (012) |
| `teste.ping` | botão "Enviar um teste" da tela |

### O que chega

```
POST <seu endereço>
Content-Type: application/json; charset=utf-8
X-AW-Evento: mapas.status
X-AW-Entrega: 1234
X-AW-Tentativa: 1
X-AW-Assinatura: sha256=<HMAC-SHA256 do corpo com o segredo>

{"id":"evt_987","tipo":"mapas.status","criado_em":"2026-12-23T13:00:00.000Z","empresa":"wilson",
 "entidade":"mapas","entidade_id":"M_abc","dados":{"de":"ABERTO","para":"LANCADO"}}
```

Confira a assinatura antes de aceitar (Node):

```js
const esperado = 'sha256=' + crypto.createHmac('sha256', SEGREDO).update(corpoCru, 'utf8').digest('hex');
const ok = crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(req.headers['x-aw-assinatura'] || ''));
```

Use o `id` do evento para ignorar repetidos (a mesma entrega pode chegar duas vezes se a sua resposta se perder).

### Reenvio

Resposta 2xx = entregue. Qualquer outra coisa (ou sem resposta em 6 s) tenta de novo depois de **1, 5, 30, 120 e
720 minutos**; depois disso a entrega fica "Falhou" e o administrador pode reenviar pela tela. Redireção não é
seguida. As entregas saem pela tarefa `integracoes.webhooks` do `/api/sistema?r=cron`: com o cron diário da
Vercel Hobby, ligue um monitor externo chamando `?r=cron&chave=...` a cada 5 minutos para os avisos saírem rápido.

## Para quem instala

1. Rodar `supabase/migrations/013_integracoes.sql` no SQL Editor (depois da 009; a 011 e a 012 são opcionais).
2. Variáveis da Vercel já existentes: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. Nenhuma variável nova.
3. Desfazer: `supabase/rollback/013_desfazer.sql` (apaga tokens, webhooks e fila; não toca em `app_data`).

---

<div align="center">

Desenvolvido por **Caio Victor Rodrigues**

</div>
