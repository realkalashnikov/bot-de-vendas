# Bot de vendas para Discord

Cada servidor Discord pode publicar uma loja em Components V2, conectar suas próprias contas de pagamento, acompanhar pedidos e registrar entregas. O bot é hospedado por você; os compradores pagam no checkout oficial de cada provedor.

## Instalação

1. Instale **Node.js 24+** e rode `npm ci`.
2. Copie `config.example.json` para `config.json` e `.env.example` para `.env`. Nenhum dos arquivos locais deve ser versionado.
3. No [Discord Developer Portal](https://discord.com/developers/applications), crie uma aplicação com bot. Use o ID no `config.json` e preencha `DISCORD_TOKEN` e `DISCORD_CLIENT_SECRET` no `.env`. Gere a chave local:

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

   Grave o resultado como `CREDENTIAL_KEY`. Faça backup dessa chave junto com o banco; ela é necessária para recuperar as contas conectadas.
4. Instale a aplicação no servidor com os escopos `bot` e `applications.commands` e dê ao bot acesso ao canal da loja (ver canal e enviar mensagens). Cadastre `https://SEU-DOMINIO/oauth/discord` como redirecionamento. Use essa mesma origem HTTPS, sem a barra final, em `http.publicUrl`. Encaminhe o tráfego HTTPS para o Fastify por proxy reverso ou túnel; `/health` confirma que o HTTP está respondendo. Desative ou redija logs de caminhos e queries das rotas de conexão e webhook no proxy.
5. Rode `npm run build` e `npm start`. Abra `/configuracoes` em um servidor onde você tenha **Gerenciar Servidor**.

Por padrão, o bot usa SQLite. Mantenha `data/` em um volume persistente e uma instância do gateway Discord por aplicação. Para PostgreSQL, use `"database": { "type": "postgres" }` em `config.json` e defina `DATABASE_URL`, respeitando as instruções de TLS do seu host. [Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres) e [Neon](https://neon.com/docs/introduction/connection-string) funcionam via PostgreSQL. As migrações rodam no boot.

## Comandos

| Comando | O que faz |
| --- | --- |
| `/configuracoes` | Altera o padrão dos comandos, o prefixo e os provedores de pagamento. |
| `/produtos` | Cadastra, edita ou desativa produtos. O preço é informado em centavos. |
| `/loja` | Abre o catálogo. Use `publicar:Sim` para publicar no canal, com permissão para gerenciar o servidor. |
| `/pedidos` | Mostra suas compras. Administradores podem listar todos os pedidos e registrar entregas. |

Para aceitar comandos como `!loja` e `!loja publicar`, habilite **Message Content Intent** no Developer Portal e `prefixEnabled` em `config.json`, depois reinicie. No painel, escolha **Só slash (/)**, **Só prefixo** ou **Slash e prefixo**. **Usar o padrão do servidor** remove a regra própria de um comando. Botões de configuração e pedidos sempre abrem a parte privada em uma interação do Discord. Para restaurar o acesso ao painel, rode `npm run recover -- <guild-id>` e reinicie.

## Conectar pagamentos

No Discord, abra **Configurações → Pagamentos → Conectar**. Entre no navegador com a mesma conta Discord e cadastre a URL de webhook exibida no painel do provedor. Use o ambiente de testes primeiro. Cada nova conexão gera um endpoint próprio; mantenha o anterior enquanto houver pedidos para a conta antiga.

| Provedor | Configuração |
| --- | --- |
| [Mercado Pago Checkout Pro](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/payment-notifications) | Informe o access token e o segredo de notificações. Selecione **Pagamentos** ao configurar notificações. Para testar, siga o [roteiro oficial com comprador de teste](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/integration-test/test-purchases). Para autorizar contas de produção via OAuth, configure também `MERCADO_PAGO_CLIENT_ID`, `MERCADO_PAGO_CLIENT_SECRET` e o redirecionamento `/oauth/mercadopago` na aplicação do Mercado Pago. |
| [Stripe Checkout](https://docs.stripe.com/checkout/fulfillment) | Use a chave da API do ambiente correspondente e o segredo `whsec_…` do endpoint. Assine `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, `charge.dispute.created` e `charge.dispute.closed`. Pix e Stripe Link podem aparecer conforme a elegibilidade e os métodos ativos na Stripe. |
| [AbacatePay v2](https://docs.abacatepay.com/pages/notificacoes/webhooks) | Use uma chave `abc_dev_…` ou `abc_prod_…` com `PRODUCT:CREATE`, `PRODUCT:READ`, `CHECKOUT:CREATE` e `CHECKOUT:READ`. Cadastre `checkout.completed`, `checkout.refunded` e `checkout.disputed` com um segredo de ao menos 32 caracteres. As formas disponíveis dependem da conta. |

Após pagar, o comprador pode acompanhar o status no painel de pedidos, mesmo com DMs fechadas. A entrega é manual e registrada pelo administrador. Para conferir a integração, repita a compra de sandbox em dois servidores, cada um com sua conta e configuração próprias. Faça isso para cada provedor antes de aceitar pagamentos em produção. A confirmação local não substitui o sandbox: ele valida credenciais, checkout e entrega de webhooks reais.

## Desenvolvimento

`npm test` roda SQLite e testes de menus e webhooks. Defina `TEST_DATABASE_URL` para executar a mesma suíte em **um PostgreSQL de teste**. `npm run format` aplica a formatação; `npm run format:check` e `npm run check` verificam o formato e os tipos. A CI executa os testes nos dois bancos.

Os imports internos usam aliases do `package.json`. Os `index.ts` de menus exportam os módulos do próprio domínio. Comandos, eventos e responders são descobertos sob `src/discord/`; os menus em `src/menus/` apenas compõem payloads. As preferências de loja vivem no banco, e os segredos de lojistas são criptografados antes da persistência.

Licença [MIT](LICENSE).
