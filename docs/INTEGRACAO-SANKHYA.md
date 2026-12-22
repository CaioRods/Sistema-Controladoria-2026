<div align="center">

# Controladoria AW · Integração Sankhya e NF-e

**Recebimento por chave da NF-e, mapa cego automático e troca de dados com o Sankhya nos dois sentidos**

![Sankhya](https://img.shields.io/badge/Sankhya-API%20Gateway-b91c1c?style=for-the-badge)
![NF-e](https://img.shields.io/badge/NF--e-XML%204.00-1f1c1a?style=for-the-badge)
![Vercel](https://img.shields.io/badge/Vercel-Functions-000000?style=for-the-badge&logo=vercel)
![Supabase](https://img.shields.io/badge/Supabase-app__data-3ecf8e?style=for-the-badge&logo=supabase&logoColor=white)

</div>

---

## Sumário

- [Como o recebimento funciona](#como-o-recebimento-funciona)
- [Modelo de dados igual ao Sankhya](#modelo-de-dados-igual-ao-sankhya)
- [Sankhya → Controladoria](#sankhya--controladoria)
- [Controladoria → Sankhya](#controladoria--sankhya)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [API própria (REST)](#api-própria-rest)
- [Limites e cuidados](#limites-e-cuidados)

---

## Como o recebimento funciona

```
 XML da NF-e ──► Portal de XML ──► (bipa a chave do DANFE) ──► Chegada no pátio
                                                             └─► Mapa cego com os itens da nota
                                                                   └─► Conferente conta (pode bipar o EAN)
                                                                         └─► Lançar ──► Pedido atualizado
                                                                                     └─► Nota de compra no Sankhya
```

1. **Importar o XML** em *Recebimento › Portal de XML › Notas importadas* (arrastar vários de uma vez).
2. **Na chegada**, clicar no **+** do Controle de Pátio e bipar o código de barras do DANFE (44 números) ou digitar só o número da NF.
   Pode ler várias notas do mesmo caminhão. Caminhão sem nota usa o botão *Entrada sem nota*.
   A chave é validada pelo dígito verificador e mostra emitente, número e série mesmo sem o XML.
3. **Registrar chegada**: o caminhão entra na fila do setor e o mapa cego é criado com todos os itens.
   O conferente **não vê** a quantidade da nota (mapa cego de verdade).
4. **Conferência**: digitar a contagem ou bipar o EAN do produto (com multiplicador, ex.: 20 × caixa).
5. **Lançar**: a divergência é calculada por nota, o pedido de compra (xPed) recebe a quantidade contada e,
   se configurado, a nota de compra é criada no Sankhya.

> [!NOTE]
> Buscar o XML **só pela chave** exige o certificado digital A1 da empresa (serviço *Distribuição DF-e* da SEFAZ)
> ou um integrador (Sankhya, Arquivei, NFe.io, Focus NFe...). O sistema já tem o ponto de ligação:
> *Integração › Consulta de XML pela chave* (`{chave}` é trocado pelos 44 números).

---

## Modelo de dados igual ao Sankhya

Os registros ganharam os mesmos códigos e campos do Sankhya. Campos que só existem aqui seguem a regra
de campos adicionais do Sankhya (prefixo `AD_`).

| Sistema | Tabela Sankhya | Campos |
|---|---|---|
| Fornecedor / transportadora / motorista | `TGFPAR` (Parceiro) | `CODPARC`, `NOMEPARC`, `RAZAOSOCIAL`, `CGC_CPF`, `FORNECEDOR`, `TRANSPORTADORA`, `MOTORISTA` |
| Produto | `TGFPRO` (Produto) | `CODPROD`, `DESCRPROD`, `REFERENCIA`, `CODVOL`, `CODBARRA` |
| Placa | `TGFVEI` (Veiculo) | `CODVEICULO`, `PLACA` |
| Pedido de compra | `TGFCAB` `TIPMOV = 'O'` | `NUNICO` (daqui), `NUNOTA` (do Sankhya), `NUMNOTA`, `CODPARC`, `CODEMP`, `CODTIPOPER`, `DTNEG`, `DTPREVENT`, `PENDENTE` |
| Mapa cego (entrada) | `TGFCAB` `TIPMOV = 'C'` | `NUNICO`, `NUNOTA`, `NUMNOTA`, `SERIENOTA`, `CHAVENFE`, `VLRNOTA`, `AD_PLACA`, `AD_SETOR` |
| Itens | `TGFITE` (ItemNota) | `SEQUENCIA`, `CODPROD`, `QTDNEG`, `QTDENTREGUE`, `CODVOL`, `VLRUNIT`, `AD_QTDCONFERIDA` |
| Item x pedido | `TGFVAR` | `NUNOTAORIG`, `SEQUENCIAORIG` |
| Produto do fornecedor | Produto x Parceiro | `CODPARC`, `CODPROPARC`, `CODPROD` |

- **Nº único (`NUNICO`)**: número sequencial daqui, usado em mapas, caminhões e pedidos.
  `NUNOTA` é o número único que o **Sankhya** devolve; os dois ficam guardados.
- **Códigos que faltavam** são preenchidos sozinhos (o produto aproveita o código que já tinha).
  Ao importar do Sankhya, o código de lá passa a valer: o casamento é por código, CNPJ ou código de barras.
- **Produto do XML → `CODPROD`**: pela relação *produto x parceiro* (feita uma vez no Portal de XML) ou pelo EAN.

---

## Sankhya → Controladoria

**Pelo botão** (*Integração › Sankhya*): importar parceiros, produtos, veículos e pedidos pendentes
(`CRUDServiceProvider.loadRecords`, com paginação).

**Pelo Sankhya ou um middleware** (empurrando os dados):

```http
POST /api/integracao
x-integracao-token: <INTEGRACAO_TOKEN>
Content-Type: application/json

{
  "entidade": "pedidos",
  "registros": [
    { "NUNOTA": 98765, "NUMNOTA": 4501, "CODPARC": 3, "CODEMP": 1, "CODTIPOPER": 1,
      "DTNEG": "10/12/2026", "DTPREVENT": "20/12/2026", "PENDENTE": "S",
      "itens": [ { "SEQUENCIA": 1, "CODPROD": 1001690, "QTDNEG": 40, "QTDENTREGUE": 0, "CODVOL": "CX" } ] }
  ]
}
```

`entidade` aceita `pedidos`, `parceiros`, `produtos` e `veiculos`. Os lotes caem na **caixa de entrada**
e são aplicados por um administrador em *Integração › Caixa de entrada*, com as mesmas regras da importação.

---

## Controladoria → Sankhya

- **Mapa cego lançado** vira **uma nota de compra por NF** (`CACSP.incluirNota`), com a TOP de entrada configurada.
  O `NUNOTA` devolvido fica no mapa e no caminhão. Reenviar só manda as notas que faltam.
- **Pedido criado aqui** pode ser enviado como pedido de compra (`TIPMOV 'O'`).
- Antes de enviar, o sistema confere se o fornecedor tem `CODPARC` e se todos os itens têm `CODPROD`.
- Os campos `AD_` só vão se a opção estiver marcada (eles precisam existir no dicionário do seu Sankhya).

---

## Variáveis de ambiente

Configurar na Vercel (*Settings › Environment Variables*). **Nenhuma delas vai para o navegador.**

| Variável | Para quê |
|---|---|
| `SANKHYA_BASE_URL` | Padrão `https://api.sankhya.com.br` |
| `SANKHYA_TOKEN`, `SANKHYA_APPKEY`, `SANKHYA_USER`, `SANKHYA_PASSWORD` | Login do API Gateway |
| `SANKHYA_CLIENT_ID`, `SANKHYA_CLIENT_SECRET`, `SANKHYA_X_TOKEN` | Alternativa: login OAuth 2 |
| `INTEGRACAO_TOKEN` | Senha longa que o Sankhya/middleware manda em `/api/integracao` |
| `SUPABASE_SERVICE_ROLE_KEY` | Só para `/api/integracao` gravar a caixa de entrada |

A ponte `/api/sankhya` só atende quem está logado no sistema e só deixa passar serviços e entidades
da lista permitida (leitura de cadastros e notas, inclusão de nota).

> [!IMPORTANT]
> Os nomes de serviços e campos seguem o padrão do Sankhya-Om. Confirme a TOP, a empresa e os campos
> adicionais com o dicionário de dados do seu Sankhya antes de ligar o envio automático.

---

## API própria (REST)

Com o *Endereço da API* preenchido, notas e pedidos passam a usar estas rotas no lugar do Supabase:

| Método | Rota | Corpo |
|---|---|---|
| `GET` | `/nfe`, `/pedidos`, `/produtos-parceiro` | lista |
| `PUT` | `/nfe/:id`, `/pedidos/:id` | o registro inteiro |
| `DELETE` | `/nfe/:id`, `/pedidos/:id` | — |

O token informado vai como `Authorization: Bearer`.

---

## Limites e cuidados

- O XML guardado é o **resumo lido** (chave, emitente, itens, pesos, totais), não o arquivo inteiro.
- A leitura pela câmera usa o `BarcodeDetector` do navegador (Chrome no Android/ChromeOS). No Windows, use leitor USB.
- Códigos criados aqui são sequenciais: importe os parceiros e produtos do Sankhya **antes** de ligar o envio.

---

<div align="center">

Desenvolvido por **Caio Victor Rodrigues** · [github.com/CaioRods](https://github.com/CaioRods)

</div>
