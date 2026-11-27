# Bot de vendas para Discord

Publique um catálogo em Components V2, conecte as contas de pagamento da sua loja, acompanhe pedidos e registre entregas. O bot roda na sua máquina ou servidor; os compradores pagam no checkout oficial do provedor.

## Instalação

**Primeira vez? Use SQLite.** O bot cria o banco como um arquivo local. Você não precisa instalar um servidor de banco, criar uma conta no Supabase ou preencher `DATABASE_URL`.

### 1. Prepare os arquivos

Instale **Node.js 24+**. Na pasta do projeto, rode `npm ci`. No PowerShell, copie os arquivos de exemplo:

```powershell
Copy-Item config.example.json config.json
Copy-Item .env.example .env
```

No Bash, use `cp config.example.json config.json` e `cp .env.example .env`. Se os arquivos locais já existirem, edite-os sem copiar os exemplos por cima.

| Onde | O que configurar |
| --- | --- |
| `config.json` | ID da aplicação Discord, tipo de banco, porta, URL pública e suporte a prefixo. |
| `.env` | Token do bot, segredo da aplicação Discord, chave de criptografia e URL do banco se usar PostgreSQL. |
| Painel no Discord | Produtos, regras de comandos e contas dos provedores de pagamento. |

### 2. Escolha o banco

- **SQLite:** mantenha `"database": { "type": "sqlite", "path": "data/store.sqlite" }` no `config.json` e deixe `DATABASE_URL` vazia. O bot cria o arquivo e as tabelas na primeira inicialização.
- **PostgreSQL:** substitua o bloco por `"database": { "type": "postgres" }` e coloque a URL de conexão no `.env`. O banco precisa existir; o bot cria as tabelas. Veja [onde copiar a URL no Supabase ou Neon e como verificar a conexão](docs/banco-de-dados.md#postgresql).

### 3. Configure a aplicação Discord

1. No [Discord Developer Portal](https://discord.com/developers/applications), crie uma aplicação. Em **General Information**, copie **Application ID** para `applicationId` no `config.json`.
2. Em **Bot**, obtenha o token e coloque-o em `DISCORD_TOKEN`. Em **OAuth2**, obtenha o **Client Secret** e coloque-o em `DISCORD_CLIENT_SECRET`.
3. Em **Installation**, configure **Guild Install** (instalação em servidor) com os escopos `bot` e `applications.commands`. Abra o link de instalação, escolha o servidor e dê ao bot acesso para ver e enviar mensagens no canal da loja. Para começar, mantenha `prefixEnabled: false` e use comandos slash (`/`).
4. Gere uma chave e salve o resultado em `CREDENTIAL_KEY` no `.env`. Guarde-a em local seguro: sem ela, as contas de pagamento já conectadas não podem ser recuperadas.

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

### 4. Configure a URL pública e inicie

1. Para um teste local, instale o [`cloudflared`](https://developers.cloudflare.com/tunnel/downloads/) e rode `cloudflared tunnel --url http://127.0.0.1:3000` em outro terminal. Ele fornece uma URL HTTPS pública. Em produção, use um domínio estável com proxy reverso ou túnel permanente para o mesmo endereço local.
2. Em `config.json`, coloque essa URL em `http.publicUrl`, sem barra no final. No Developer Portal, em **OAuth2 → Redirects**, salve a mesma URL com `/oauth/discord` no final. Por exemplo: `https://loja.example.com/oauth/discord`. Se a URL do túnel mudar, atualize esses dois lugares e os webhooks cadastrados no provedor. Evite registrar URLs completas das rotas de conexão e webhook nos logs do proxy: elas podem conter segredos.
3. Na pasta do projeto, rode `npm run build` e depois `npm start`. Abra `https://SEU-DOMINIO/health`; a resposta esperada é `{"ok":true}`.
4. Entre no servidor com a permissão **Gerenciar Servidor** e abra `/configuracoes`. Siga [Testar pelo painel](#testar-pelo-painel) para a primeira compra. Para publicar um catálogo, cadastre um produto em `/produtos` e use `/loja publicar:Sim`.

## Comandos

| Comando | O que faz |
| --- | --- |
| `/configuracoes` | Altera o padrão dos comandos, o prefixo e os provedores de pagamento. |
| `/produtos` | Cadastra, edita ou desativa produtos. Informe o preço em centavos: `500` equivale a R$ 5,00. |
| `/loja` | Abre o catálogo. Use `publicar:Sim` para publicar no canal, com permissão para gerenciar o servidor. |
| `/pedidos` | Mostra suas compras. Administradores podem listar os pedidos do servidor e registrar entregas. |

Para usar comandos como `!loja`, habilite **Message Content Intent** no Developer Portal e `prefixEnabled` em `config.json`, depois reinicie. No painel, escolha **Só slash (/)**, **Só prefixo** ou **Slash e prefixo**. **Usar o padrão do servidor** remove a regra própria de um comando. Para restaurar o acesso a `/configuracoes`, rode `npm run recover -- <id-do-servidor>` e reinicie.

## Conectar pagamentos

No Discord, abra **Configurações → Pagamentos → Conectar**. Entre no navegador com a mesma conta Discord. Copie a URL de webhook exibida no formulário e cadastre-a no painel do provedor. O webhook é a notificação automática que o provedor envia ao bot. Cada conexão tem sua própria URL; mantenha a anterior enquanto houver pedidos que dependam dela.

| Provedor | O que informar |
| --- | --- |
| [Mercado Pago Checkout Pro](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/payment-notifications) | Token de acesso e segredo das notificações. Selecione o evento **Pagamentos**. Para usar OAuth em produção, configure também `MERCADO_PAGO_CLIENT_ID`, `MERCADO_PAGO_CLIENT_SECRET` e o redirecionamento `/oauth/mercadopago` na aplicação do Mercado Pago. |
| [Stripe Checkout](https://docs.stripe.com/checkout/fulfillment) | Chave da API e segredo de assinatura `whsec_…` do mesmo ambiente. Selecione `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, `charge.dispute.created` e `charge.dispute.closed`. Pix e Stripe Link dependem da elegibilidade e dos métodos ativos na Stripe. |
| [AbacatePay v2](https://docs.abacatepay.com/pages/notificacoes/webhooks) | Chave `abc_dev_…` ou `abc_prod_…` com `PRODUCT:CREATE`, `PRODUCT:READ`, `CHECKOUT:CREATE` e `CHECKOUT:READ`. Cadastre `checkout.completed`, `checkout.refunded` e `checkout.disputed` com um segredo de pelo menos 32 caracteres. |

### Testar pelo painel

1. No formulário de conexão, escolha **Ambiente → Teste**. Ele tem um webhook próprio e não substitui a conta de produção. Para Mercado Pago, use o token de teste `TEST-…`.
2. Volte a **Configurações → Pagamentos** e clique em **Testar integração**. Abra o checkout oficial de **R$ 5,00 simulados** e use o [cartão de teste da Stripe](https://docs.stripe.com/testing#cards), o [comprador e cartão de teste do Mercado Pago](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/integration-test/test-purchases) ou **Simular Pagamento** na AbacatePay.
3. Volte ao Discord e clique em **Atualizar teste**. O painel distingue pagamento encontrado pela API de pagamento confirmado por webhook. A compra de teste fica fora do catálogo, das vendas e das entregas.

Em produção, o comprador pode consultar o status em `/pedidos`, mesmo com mensagens diretas fechadas. O administrador registra a entrega manualmente.

## Desenvolvimento

`npm test` roda os testes com SQLite e verifica menus e webhooks. Para executar também com PostgreSQL, defina `TEST_DATABASE_URL` apontando para um banco dedicado aos testes. A CI verifica a formatação e testa os dois bancos. Use `npm run format` para formatar e `npm run check` para verificar os tipos.

Os imports internos usam aliases do `package.json`. Os `index.ts` dos menus exportam os módulos do próprio domínio. Comandos, eventos e responders são descobertos sob `src/discord/`; os menus em `src/menus/` compõem as respostas do Discord.

Licença [MIT](LICENSE).
