<div align="center">

# Fiscal: NF-e completa e conferência

**Impostos, duplicatas e alertas de conferência das notas recebidas**

</div>

---

## O que o sistema faz

| Parte | Onde | O que faz |
|---|---|---|
| Leitura fiscal | `frontend/js/services/nfe-fiscal.js` | Ao importar o XML, lê por item ICMS (CST/CSOSN, base, alíquota, valor), ST (base, MVA, valor), FCP, IPI, PIS, COFINS, desconto, frete e outros; os totais `ICMSTot`; fatura e duplicatas; pagamentos; informações adicionais. Guarda de forma compacta na nota (`nota.fiscal`). |
| Conferência | `AW.fiscal.conferir(nota, { pedido, produtos, regras })` | Gera **alertas** (alta, média, baixa). Nunca é cálculo oficial de imposto. |
| Telas | `frontend/js/erp-fiscal.js` | "Conferência fiscal" (notas com alertas, filtro por gravidade, resolver) e "Regras fiscais". |
| Portal de XML | `erp-recebimento.js` | Bloco de alertas no detalhe da nota; XML original guardado na pasta privada da empresa (`nfe/<chave>.xml`) quando a migração 010 está aplicada. |
| Aviso de divergência | `erp-mercado.js` | O aviso impresso ao fornecedor ganha a lista de alertas fiscais abertos (só se houver). |
| Banco | `supabase/migrations/012_fiscal.sql` | Tabelas `fiscal_regras` e `nfe_divergencias`, funções e o evento `nota.divergente`. |
| Provedor | `api/nfe.js` | Consulta e download de NF-e recebidas pelo provedor da empresa (Focus NFe). |

## Alertas que existem

| Código | Gravidade | Quando |
|---|---|---|
| `NOTA_NAO_AUTORIZADA` | alta | Situação da SEFAZ diferente de 100/150 |
| `TOTAL_PRODUTOS`, `TOTAL_NOTA` | alta | Soma dos itens ou componentes do total não batem |
| `ST_AUSENTE` | alta | Regra da empresa exige ST para o NCM e o item veio sem |
| `PRECO_PEDIDO` | média (alta acima de 5x a tolerância) | Preço unitário fora da tolerância do pedido (padrão 2%) |
| `QTD_PEDIDO`, `ITEM_FORA_DO_PEDIDO` | média | Quantidade acima do saldo, item que não está no pedido |
| `CFOP_*` | média/baixa | CFOP de entrada na nota de saída, 6xxx na mesma UF, 5xxx entre UFs, devolução, exterior, CFOP não aceito |
| `NCM_CADASTRO`, `IPI_CADASTRO` | média | NCM ou alíquota de IPI diferentes do cadastro do produto |
| `ICMS_ALIQUOTA`, `IPI_REGRA`, `ST_MVA`, `ST_INDEVIDA` | média/baixa | Diferente das regras cadastradas pela empresa |
| `ICMS_CALCULO`, `ITEM_TOTAL`, `TOTAL_ICMS`, `TOTAL_ST`, `TOTAL_IPI` | média | Contas da própria nota que não fecham |
| `DUPLICATAS_TOTAL`, `VENCIMENTO_ANTES_EMISSAO`, `VENCIMENTOS_PEDIDO` | média | Duplicatas x total, vencimento antes da emissão, prazos x condição do pedido (`prazos: [30, 60]` ou `"30/60"`) |

> O sistema **não traz tabela legal** de alíquotas, ST ou MVA. Cada empresa cadastra as regras que espera (de preferência com o contador). Tudo é alerta para conferência.

## Regras fiscais

| Tipo | Chave | Valor |
|---|---|---|
| `tolerancia` | `preco`, `quantidade`, `total`, `vencimento` | `{ percentual }`, `{ valor }` (R$) ou `{ dias }` |
| `icms` | UF de origem (`SP`) ou `*` | `{ aliquota, ncm? }` (a regra mais específica vence) |
| `st` | começo do NCM (`2103`) | `{ exige: true/false, mva?, uf? }` |
| `ipi` | começo do NCM | `{ aliquota }` |
| `cfop` | CFOP de 4 dígitos | `{ permitido: false, mensagem? }` |

Sem a 012 as regras ficam no `app_data` (chave `aw_fiscal_regras`); ao rodar a 012 elas são copiadas para a tabela.

## Instalação (passo para o `COMO-COLOCAR-NO-AR.md`)

1. Rode `supabase/migrations/012_fiscal.sql` no SQL Editor **depois da 009** (a 009 é opcional para a 012; sem ela só não sai o evento `nota.divergente`). Desfazer: `supabase/rollback/012_desfazer.sql`.
2. Nenhuma variável nova na Vercel: o token do provedor fica **cifrado** na tabela `integracoes` (tipo `nfe`) com a `INTEGRACAO_CHAVE` que já existe. `FOCUS_NFE_*` **não** é usado.
3. Para ligar o provedor: o administrador chama `PUT /api/nfe?acao=configurar` com `{ token, ambiente: "producao"|"homologacao", cnpj }` (tela própria fica para a rodada 5). Sem token, `api/nfe.js` roda em modo **simulado** e só devolve as notas fictícias de `tests/fixtures/fiscal-*.xml`.

## API `api/nfe.js`

| Chamada | Resposta |
|---|---|
| `GET ?acao=situacao` | `{ modo: 'focus'|'simulado', configurado, ambiente, cnpj }` |
| `GET ?acao=consultar[&cnpj=][&versao=]` | `{ modo, notas: [{ chave, numero, emitente, cnpj, emissao, valor, situacao }], versao }` |
| `GET ?acao=baixar&chave=` | `{ modo, chave, xml }` |
| `PUT` / `DELETE ?acao=configurar` | administrador; o token nunca volta na resposta |

Login do Supabase obrigatório e módulo `portal-xml` no plano. Endpoints da Focus usados: `GET /v2/nfes_recebidas?cnpj=&versao=` e `GET /v2/nfes_recebidas/<chave>.xml` (Basic com o token). **Conferir na documentação da Focus ao contratar.**

## O que fica para depois

Manifestação do destinatário e distribuição DF-e reais; tabela legal de ST/MVA; certificado A1; tela de configuração do provedor.

## Testes

`tests/fiscal.test.js` (leitura e cada regra passando e falhando), `tests/fiscal-sql.test.mjs` (012 no PGlite: permissões, empresas isoladas, rollback, evento), `tests/fiscal-api.test.mjs` (`api/nfe.js` com provedor falso).

---

<div align="center">

Desenvolvido por **Caio Victor Rodrigues**

</div>
