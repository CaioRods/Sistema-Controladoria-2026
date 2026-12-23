<div align="center">

<img src="../frontend/public/icons/app-192.png" width="88" alt="Controladoria">

# Controladoria · Planos e Preços

**Pátio, balança, recebimento fiscal, conferência cega e os setores da empresa em um só sistema**

![Essencial](https://img.shields.io/badge/Essencial-R%24%201.490%2Fm%C3%AAs-57534e?style=for-the-badge)
![Profissional](https://img.shields.io/badge/Profissional-R%24%203.490%2Fm%C3%AAs-c2413b?style=for-the-badge)
![Corporativo](https://img.shields.io/badge/Corporativo-a%20partir%20de%20R%24%207.900-1f1c1a?style=for-the-badge)

</div>

---

> Valores de referência para discussão interna (rodada 3). Os preços, limites e módulos de cada plano ficam na
> tabela `planos` do banco (migração `006_comercial.sql`) e podem ser ajustados sem mexer no código. Validar com
> 3 a 5 conversas com potenciais clientes antes de publicar.

## Planos

| | **Essencial** | **Profissional** (recomendado) | **Corporativo** |
|---|---|---|---|
| Mensalidade (contrato anual, pago por mês) | **R$ 1.490** | **R$ 3.490** | **a partir de R$ 7.900** |
| Implantação (uma vez) | R$ 3.000 | R$ 7.500 | a partir de R$ 15.000 |
| Unidades (plantas/CDs) | 1 | 1 (+R$ 1.900 por unidade) | 3 incluídas (+R$ 1.500 por unidade) |
| Usuários | 15 | 50 | ilimitados |
| Docas | até 4 | até 12 | ilimitadas |
| Suporte | horário comercial (chat e e-mail) | prioritário: 1ª resposta em até 4 h úteis | 24x7 para incidente crítico (1ª resposta em 1 h) e gerente de conta |
| Disponibilidade (SLA) | 99,5% ao mês | 99,5% ao mês | 99,9% ao mês |

## Módulos por plano

| Módulo | Essencial | Profissional | Corporativo |
|---|:---:|:---:|:---:|
| Portaria e pátio, pesagem, mapa cego (conferência cega) | sim | sim | sim |
| Portal de XML (NF-e), pedidos, cadastros, carregamento, relatórios, chat | sim | sim | sim |
| Agenda e docas, qualidade, divergências, indicadores | — | sim | sim |
| Portal do fornecedor/transportadora, QR do motorista, regras por setor | — | sim | sim |
| Chamados, portaria, requisições, expedição, importação de planilhas | — | sim | sim |
| Integração Sankhya | — | sim | sim |
| Multiunidade consolidada, API pública e webhooks | — | — | sim |
| SSO/2FA obrigatório, trilha de auditoria completa | — | — | sim |
| Modelos de impressão próprios, ambiente de homologação | — | — | sim |

## Complementos

| Item | Valor de referência |
|---|---|
| Integração com outro ERP (TOTVS, Senior, SAP B1...) | R$ 990/mês + projeto |
| Captura SEFAZ / manifestação do destinatário (fase 2) | R$ 490/mês por CNPJ |
| WhatsApp (avisos ao motorista e gestores) | repasse do consumo |
| Treinamento extra | por hora |

## Condições comerciais

- **Pagamento anual antecipado**: 2 meses grátis (cerca de 16% de desconto).
- **Reajuste** anual pelo IPCA.
- **Experimentar**: demonstração guiada com dados fictícios (`?demo=1`) e **piloto pago de 30 dias**, abatido da
  implantação. O teste grátis de 14 dias existe no cadastro, mas em vendas B2B de ticket alto a recomendação é o piloto.
- **Inadimplência** (régua automática, `api/billing/cron.js`): 10 dias de atraso = aviso no sistema; 20 dias =
  somente leitura; 30 dias = suspenso. **Nenhum dado é apagado**; o pagamento confirmado reativa na hora.
- **Cancelamento**: exportação completa dos dados da empresa e eliminação após o prazo do contrato (DPA).
- **Crédito de SLA**: 5 a 10% da mensalidade por faixa abaixo da meta, teto de 30%.

## Referências de mercado

- Agendadores de doca internacionais: cerca de US$ 6.000/ano por instalação (aprox. R$ 2.700/mês) só para agendamento.
- YMS nacionais corporativos: sob consulta, com projeto longo.
- Posição do produto: acima de um agendador simples (cobre pátio + recebimento fiscal + qualidade + setores) e bem
  abaixo de um projeto de ERP/WMS.
- Meta ilustrativa: 20 clientes no Profissional = cerca de R$ 70 mil/mês de receita recorrente.

## Custos de operação (ordem de grandeza)

| Serviço | Para quê | Custo inicial aproximado |
|---|---|---|
| Vercel Pro | hospedagem com uso comercial | US$ 20/mês por membro |
| Supabase Pro (+PITR opcional) | banco, login, arquivos | US$ 25/mês + uso |
| Sentry | erros das telas | grátis no início |
| Resend | e-mails transacionais | grátis até certo volume |
| Monitor de disponibilidade | alerta de queda | grátis no início |
| Asaas | cobrança | tarifa por boleto/Pix/cartão |

Total inicial estimado: US$ 100 a 200 por mês, mais as tarifas de cobrança e impostos (Simples Nacional; definir
anexo e NFS-e com o contador).

---

<div align="center">

Desenvolvido por **Caio Victor Rodrigues** · [github.com/CaioRods](https://github.com/CaioRods)

<sub>Controladoria · todos os direitos reservados</sub>

</div>
