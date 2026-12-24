<div align="center">

# Acesso: senha, convite, Google/Microsoft e sessão

**Controladoria** · guia de instalação do tópico ACESSO (rodada 4)

</div>

---

## O que muda para quem usa

| Recurso | Sem a migração 015 | Com a 015 |
|---|---|---|
| Login com usuário e senha (Wilson e demais) | igual a hoje | igual a hoje (sempre ligado) |
| "Esqueci a senha" | responde a mensagem genérica, nada sai | link para o **e-mail de contato** do usuário |
| Convidar usuário por e-mail | indisponível | Acessos > Usuários > Convidar por e-mail |
| Entrar com Google / Microsoft | botões escondidos | aparecem só se a empresa ligar, e só para quem **já ligou** a conta no perfil |
| Prazo da sessão sem uso | sem prazo | padrão 12 h (0 = sem prazo); o painel da TV aberto conta como uso |
| 2FA obrigatório para todos | não existe | Acessos > Configurar; o banco não libera os dados sem o código |
| Registro de entradas | não existe | Acessos > Entradas (só admin; 180 dias) |

Ninguém ganha conta nova pelo Google ou pela Microsoft: se a conta não estiver ligada a um usuário, a tela
mostra "Esta conta não está ligada a nenhum usuário. Peça ao administrador." e sai.

## Passo a passo (só o Caio faz)

1. **SQL**: rode `supabase/migrations/015_acesso.sql` no SQL Editor (depois da 014). Para desfazer:
   `supabase/rollback/015_desfazer.sql`.
2. **Vercel**: confira `APP_URL` (ex.: `https://controladoria-seven.vercel.app`), `SUPABASE_SERVICE_ROLE_KEY` e o
   provedor de e-mail (`RESEND_API_KEY`, `EMAIL_REMETENTE`). Sem provedor, o convite e o "Esqueci a senha"
   ficam só registrados e o e-mail não sai.
3. **Supabase > Authentication > URL Configuration**: em *Redirect URLs* acrescente `<APP_URL>/login` e
   `<APP_URL>/login?*` (volta do link de senha e do Google/Microsoft) e `<APP_URL>/home?*` e
   `<APP_URL>/pages/home.html?*` (volta do "Ligar conta").
4. **Supabase > Authentication > Sign In / Providers**:
   - desligue **Allow new users to sign up** (cadastro aberto): assim o Google/Microsoft nunca cria conta;
   - ligue **Allow manual linking** (necessário para "Ligar conta");
   - Google: ligue e cole o *Client ID* e o *Client Secret*;
   - Azure (Microsoft): ligue e cole *Application (client) ID*, *Secret* e o *Tenant URL*
     (`https://login.microsoftonline.com/common` para contas de qualquer empresa).
5. **Google Cloud Console** > APIs e serviços > Credenciais > ID do cliente OAuth (Aplicativo da Web):
   *URI de redirecionamento autorizado* = `https://<projeto>.supabase.co/auth/v1/callback`. Tela de consentimento
   com o nome do produto e o e-mail de suporte.
6. **Microsoft Entra** > Registros de aplicativo > Novo registro: contas de qualquer diretório organizacional
   (e pessoais, se quiser), *Redirect URI (Web)* = `https://<projeto>.supabase.co/auth/v1/callback`; crie um
   *Client secret* e anote a validade (renovar antes de vencer).
7. **Na empresa** (admin, menu Acessos > Configurar): marque Google/Microsoft, o prazo da sessão e, se quiser,
   o 2FA obrigatório (ative o seu antes; o sistema recusa se você não tiver).
8. **Cada usuário** (Acessos > Meu acesso): cadastre o e-mail de contato e, se a empresa liberou, "Ligar conta".

## Para quem programa

- `api/usuarios.js`: `POST ?acao=recuperar` (sem login, resposta sempre igual, limite por IP e por usuário em
  memória e em `acesso_logins`) e `POST ?acao=convidar` (admin; `admin_save_user` com senha aleatória, não
  sobrescreve usuário existente, respeita o limite do plano, 50 convites por dia).
- E-mails: `api/_lib/email-modelos/acesso.js` (`acesso.recuperar`, `acesso.convite`), despachados por
  `api/_lib/email.js`.
- Front: `AWAuth` (auth.js) ganhou `recuperarSenha`, `definirNovaSenha`, `metodosLogin`, `entrarComProvedor`,
  `concluirOAuth`, `ligarProvedor`, `desligarProvedor`, `identidades`, `marcarUso`, `sessaoVencida`,
  `limparAoSair`, `acessoDaSessao`. Tela em `frontend/js/erp-acesso.js` (`AW.acesso`).
- Evento `aw:sair` (antes de sair ou trocar de empresa): `detail = { motivo, esperar(promise), manter(nomeDoBanco) }`.
  Espera até 2 s; depois apaga todo IndexedDB cujo nome começa com `aw-`, menos os que pediram `manter`.
- Cortado nesta rodada: SAML/SSO corporativo (dá para ligar pelo Supabase SSO no plano pago dele, sob projeto)
  e política de senha além do mínimo do Supabase.

---

<div align="center"><sub>Desenvolvido por <b>Caio Victor Rodrigues</b></sub></div>
