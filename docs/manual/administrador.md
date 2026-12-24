<div align="center">

<img src="../../frontend/public/icons/app-192.png" width="72" alt="Controladoria">

# Manual · Administrador

**Usuários, permissões, marca, cópias e situação do sistema**

![Manual](https://img.shields.io/badge/Manual-Administrador-1f6feb?style=for-the-badge)
![Tempo de leitura](https://img.shields.io/badge/Leitura-5%20min-3fb950?style=for-the-badge)

</div>

---

## Primeiros passos de uma empresa nova

1. **Marca** (Configurações > Marca): nome, CNPJ, logo, cor e rodapé das impressões.
2. **Usuários**: crie ou convide por e-mail; escolha o perfil (conferente, recebimento, portaria, compras...).
   Ligue o **segundo fator (2FA)** para administradores.
3. **Cadastros**: importe fornecedores, transportadoras, produtos e pedidos pela planilha modelo.
4. **Docas, unidades, centros de custo e locais de estoque**.

## Segurança do dia a dia

| Tarefa | Onde |
|---|---|
| Quem pode o quê | Sistema > **Perfis e permissões** |
| Exigir 2FA, prazo da sessão, login com Google/Microsoft | Sistema > **Acessos** |
| Desligar alguém | Usuários > desativar (o histórico fica) |
| Ver erros das telas | Sistema > **Erros do navegador** |

## Cópias e situação

- **Cópias do servidor**: uma cópia por dia de cada lista, guardada 30 dias. Dá para restaurar uma lista de um dia
  (a versão atual vira cópia de hoje, então dá para desfazer). Ali também aparece se os **documentos privados**
  (XML e PDFs) estão ativos.
- **`/status`**: mostra se o banco responde e quais atualizações do servidor estão aplicadas. Mande esse link ao
  suporte quando abrir um chamado.
- **Minha assinatura**: plano, faturas, cancelar, **exportar todos os dados (JSON)** e pedir exclusão da empresa
  (30 dias para desistir).

## Quando algo der errado

1. Anote a hora e a tela; tire um print.
2. Confira `/status`.
3. Abra um chamado em **Ajuda e suporte**, com o print.

---

<div align="center">

Desenvolvido por **Caio Victor Rodrigues** · [github.com/CaioRods](https://github.com/CaioRods)

<sub>Controladoria · todos os direitos reservados</sub>

</div>
