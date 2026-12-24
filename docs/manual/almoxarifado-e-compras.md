<div align="center">

<img src="../../frontend/public/icons/app-192.png" width="72" alt="Controladoria">

# Manual · Almoxarifado e compras

**Requisições, aprovação, estoque e inventário**

![Manual](https://img.shields.io/badge/Manual-Almoxarifado-1f6feb?style=for-the-badge)
![Tempo de leitura](https://img.shields.io/badge/Leitura-5%20min-3fb950?style=for-the-badge)

</div>

---

## Requisição de material

| Etapa | Quem | Onde |
|---|---|---|
| Pedir | qualquer setor | **Setores > Requisições** > Nova (itens, quantidade, centro de custo) |
| Atender | almoxarife | requisição > **Atender** (escolha o local de estoque; a saída é registrada) |
| Virar compra | almoxarife/compras | item sem saldo > **Gerar compra** |
| Aprovar compra | aprovador da alçada | **Compras** > Aprovar ou Reprovar com observação |

O número de cada requisição, compra e chamado é dado pelo servidor: dois computadores nunca pegam o mesmo número.
Aprovação fora da sua alçada é recusada com a mensagem do motivo.

## Estoque e inventário

- **Saldo de estoque** e **Movimentos**: entradas (mapa cego lançado), saídas (requisições atendidas) e ajustes.
- **Inventário**: abra por local > conte (contagem 1, e 2 se a primeira divergir) > o aprovador aprova e o sistema
  lança o ajuste (contagem menos saldo). No celular: `/campo` > **Almoxarifado**, com leitor de código de barras
  quando o aparelho tiver câmera compatível.
- Mensagem "Disponível depois da atualização do servidor": o administrador ainda não aplicou as migrações 009 e 011.

## Relatórios

**Central de relatórios**: saldo, movimentos e compras aprovadas por centro de custo, em PDF (com a marca da empresa)
ou Excel.

---

<div align="center">

Desenvolvido por **Caio Victor Rodrigues** · [github.com/CaioRods](https://github.com/CaioRods)

<sub>Controladoria · todos os direitos reservados</sub>

</div>
