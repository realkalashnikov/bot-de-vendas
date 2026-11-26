import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  Store,
  UserError,
  type Account,
  type Order,
  type Provider,
} from "#database/store";
import {
  createCheckout,
  json,
  lookup,
  ProviderError,
  recoverCheckout,
  seal,
  unseal,
  type Checkout,
  type Credential,
  type Payment,
} from "#payments";

export type Connection = {
  token_hash: string;
  guild_id: string;
  user_id: string;
  provider: Provider;
  expires_at: string;
};
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const now = () => new Date().toISOString();

export class Sales {
  constructor(
    readonly store: Store,
    readonly publicUrl: string,
    readonly key: Buffer,
  ) {}

  async connection(guild: string, user: string, provider: Provider) {
    await this.store.settings(guild);
    const token = `${randomUUID()}.${randomBytes(32).toString("base64url")}`;
    await this.store.db.query(
      "DELETE FROM connections WHERE expires_at < $1",
      now(),
    );
    await this.store.db.query(
      "INSERT INTO connections VALUES ($1, $2, $3, $4, $5)",
      hash(token),
      guild,
      user,
      provider,
      new Date(Date.now() + 600_000).toISOString(),
    );
    return `${this.publicUrl}/connect/${token}`;
  }

  async invite(token: string, consume = false) {
    if (!/^[0-9a-f-]{36}\.[\w-]{43}$/.test(token)) return undefined;
    const [connection] = await this.store.db.query<Connection>(
      consume
        ? "DELETE FROM connections WHERE token_hash = $1 AND expires_at > $2 RETURNING *"
        : "SELECT * FROM connections WHERE token_hash = $1 AND expires_at > $2",
      hash(token),
      now(),
    );
    return connection;
  }

  scope(account: Pick<Account, "id" | "guild_id" | "provider">) {
    return `${account.guild_id}:${account.provider}:${account.id}`;
  }

  async credential(account: Account): Promise<Credential> {
    const current = unseal(account.secret_data, this.key, this.scope(account));
    if (
      !current.refreshToken ||
      !current.expires ||
      current.expires > Date.now() + 300_000
    )
      return current;
    const [locked] = await this.store.db.query(
      `UPDATE payment_accounts SET refresh_until = $2 WHERE id = $1 AND secret_data = $3
      AND (refresh_until IS NULL OR refresh_until < $4) RETURNING id`,
      account.id,
      new Date(Date.now() + 30_000).toISOString(),
      account.secret_data,
      now(),
    );
    if (!locked) throw new ProviderError(503, "refresh-in-progress");
    try {
      const refreshed = await mercadoToken(
        { grant_type: "refresh_token", refresh_token: current.refreshToken },
        current,
      );
      await this.store.db.query(
        "UPDATE payment_accounts SET secret_data = $2, refresh_until = NULL WHERE id = $1 AND secret_data = $3",
        account.id,
        seal(refreshed, this.key, this.scope(account)),
        account.secret_data,
      );
      return refreshed;
    } catch (error) {
      await this.store.db.query(
        "UPDATE payment_accounts SET refresh_until = NULL WHERE id = $1 AND secret_data = $2",
        account.id,
        account.secret_data,
      );
      throw error;
    }
  }

  async start(
    guild: string,
    buyer: string,
    product: string,
    provider: Provider,
    cents: number,
    request: string,
  ) {
    const { order } = await this.store.createOrder(
      guild,
      buyer,
      product,
      provider,
      request,
      cents,
    );
    return this.refresh(order);
  }

  async sandbox(
    guild: string,
    user: string,
    provider: Provider,
    request: string,
  ) {
    const sandbox = (await this.store.sandboxRoutes(guild)).find(
      (route) => route.provider === provider,
    );
    const account = sandbox && (await this.store.account(sandbox.account_id));
    const credential = account && (await this.credential(account));
    if (!account || !credential?.sandbox) {
      throw new UserError(
        "Conecte uma conta no ambiente de teste para usar esta opção. Uma conta de produção nunca é cobrada pelo botão de teste.",
      );
    }
    if (provider === "mercadopago" && !credential.apiKey?.startsWith("TEST-")) {
      throw new UserError(
        "Reconecte o Mercado Pago com um token de teste que comece com TEST-.",
      );
    }
    const order = await this.store.sandboxOrder(account, user, request);
    return this.refresh(order);
  }

  async separateLegacySandboxAccounts() {
    const accounts = await this.store.db
      .query<Account>(`SELECT payment_accounts.* FROM payment_routes
      JOIN payment_accounts ON payment_routes.account_id = payment_accounts.id`);
    for (const account of accounts) {
      if (!unseal(account.secret_data, this.key, this.scope(account)).sandbox)
        continue;
      await this.store.db.query(
        `INSERT INTO sandbox_routes (guild_id, provider, account_id)
        VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        account.guild_id,
        account.provider,
        account.id,
      );
      await this.store.disableProvider(
        account.guild_id,
        account.provider,
        account.id,
      );
    }
  }

  private async saveCheckout(order: Order, checkout: Checkout) {
    await this.store.db.query(
      `UPDATE orders SET checkout_id = $2, checkout_url = $3, expires_at = $4,
      state = CASE WHEN state = 'creating' THEN 'pending' ELSE state END
      WHERE id = $1 AND (checkout_id IS NULL OR checkout_id = $2)`,
      order.id,
      checkout.id,
      checkout.url,
      checkout.expires ?? null,
    );
  }

  async refresh(order: Order) {
    if (order.state !== "creating" && order.state !== "pending") return order;
    const account = await this.store.account(order.account_id);
    if (!account)
      throw new UserError(
        "A conta de pagamento deste pedido não está disponível.",
      );
    const credential = await this.credential(account);
    if (order.sandbox_test && !credential.sandbox)
      throw new UserError("O teste precisa de uma conta do ambiente de teste.");
    if (order.state === "creating") {
      const [claimed] = await this.store.db.query(
        "UPDATE orders SET create_attempted = 1 WHERE id = $1 AND state = 'creating' AND create_attempted = 0 RETURNING id",
        order.id,
      );
      // ponytail: só a Stripe garante retry da criação com a mesma chave. Os outros provedores são consultados sem recriar cobrança incerta.
      const result =
        claimed || order.provider === "stripe"
          ? await createCheckout(
              order,
              credential,
              `${this.publicUrl}/webhooks/${account.provider}/${account.id}`,
              `${this.publicUrl}/checkout/return`,
            ).catch(async (error: unknown) => {
              const statusCode =
                error instanceof ProviderError
                  ? error.status
                  : error && typeof error === "object" && "statusCode" in error
                    ? error.statusCode
                    : undefined;
              if (
                claimed &&
                typeof statusCode === "number" &&
                [400, 401, 403, 404, 422].includes(statusCode)
              ) {
                await this.store.db.query(
                  "UPDATE orders SET state = 'review' WHERE id = $1 AND state = 'creating'",
                  order.id,
                );
                throw new UserError(
                  "O provedor recusou a criação do checkout. Confira a conta ou escolha outro provedor.",
                );
              }
              throw error;
            })
          : await recoverCheckout(order, credential);
      if (result) {
        await this.saveCheckout(order, result);
        return (await this.store.order(order.guild_id, order.id))!;
      }
      order = (await this.store.order(order.guild_id, order.id))!;
    }
    const payment = await lookup(order, credential);
    if (payment) await this.apply(account, payment);
    if (payment?.state === "expired") {
      // Não libere uma segunda compra assim que o link expira: um Pix ou boleto já iniciado pode compensar depois.
      await this.store.db.query(
        "UPDATE orders SET state = 'review', checkout_url = NULL WHERE id = $1 AND state = 'pending'",
        order.id,
      );
    }
    return (await this.store.order(order.guild_id, order.id))!;
  }

  async apply(account: Account, payment: Payment, fromWebhook = false) {
    if (
      !z.uuid().safeParse(payment.order).success ||
      payment.currency !== "BRL" ||
      payment.state === "pending" ||
      payment.state === "expired"
    )
      return false;
    const order = await this.store.order(account.guild_id, payment.order);
    if (
      !order ||
      order.account_id !== account.id ||
      order.cents !== payment.cents ||
      (payment.checkout &&
        order.checkout_id &&
        payment.checkout !== order.checkout_id)
    )
      return false;
    if (payment.state === "paid") {
      if (fromWebhook && order.sandbox_test) {
        await this.store.db.query(
          `UPDATE orders SET webhook_confirmed_at = COALESCE(webhook_confirmed_at, $2)
          WHERE id = $1 AND (payment_id IS NULL OR payment_id = $3)
          AND (CAST($4 AS TEXT) IS NULL OR checkout_id IS NULL OR checkout_id = $4)`,
          order.id,
          now(),
          payment.id,
          payment.checkout ?? null,
        );
      }
      const [updated] = await this.store.db.query(
        `UPDATE orders SET state = CASE WHEN delivered_by IS NULL THEN 'paid' ELSE 'delivered' END, payment_id = $2,
        paid_at = COALESCE(paid_at, $3), notice = CASE WHEN paid_at IS NULL AND sandbox_test = 0 THEN 'pending' ELSE notice END,
        checkout_id = COALESCE(checkout_id, $4)
        WHERE id = $1 AND state IN ('creating', 'pending', 'review')
        AND (payment_id IS NULL OR payment_id = $2) AND (CAST($4 AS TEXT) IS NULL OR checkout_id IS NULL OR checkout_id = $4) RETURNING id`,
        order.id,
        payment.id,
        now(),
        payment.checkout ?? null,
      );
      return !!updated;
    }
    const [updated] = await this.store.db.query(
      `UPDATE orders SET state = CASE WHEN $3 = 'review' AND state = 'refunded' THEN state ELSE $3 END,
      payment_id = $2, notice = CASE WHEN notice = 'pending' THEN NULL ELSE notice END
      WHERE id = $1 AND (payment_id IS NULL OR payment_id = $2) RETURNING id`,
      order.id,
      payment.id,
      payment.state,
    );
    return !!updated;
  }

  async notify(
    send: (buyer: string, guild: string, order: string) => Promise<void>,
  ) {
    const rows = await this.store.db.query<{
      id: string;
      buyer_id: string;
      guild_id: string;
    }>(
      `SELECT id, buyer_id, guild_id FROM orders
      WHERE notice = 'pending' OR (notice = 'sending' AND notice_at < $1) LIMIT 20`,
      new Date(Date.now() - 120_000).toISOString(),
    );
    for (const row of rows) {
      const timestamp = now();
      const [claimed] = await this.store.db.query(
        `UPDATE orders SET notice = 'sending', notice_at = $2 WHERE id = $1
        AND (notice = 'pending' OR (notice = 'sending' AND notice_at < $3)) AND state IN ('paid', 'delivered') RETURNING id`,
        row.id,
        timestamp,
        new Date(Date.now() - 120_000).toISOString(),
      );
      if (!claimed) continue;
      // Discord pode rejeitar DMs; o status permanece disponível em /pedidos.
      try {
        await send(row.buyer_id, row.guild_id, row.id);
      } catch {
        console.warn(`Não foi possível enviar a DM do pedido ${row.id}.`);
      }
      await this.store.db.query(
        "UPDATE orders SET notice = 'sent' WHERE id = $1 AND notice = 'sending' AND notice_at = $2",
        row.id,
        timestamp,
      );
    }
  }
}

export async function mercadoToken(
  grant: Record<string, string>,
  previous: Credential,
): Promise<Credential> {
  const clientId = process.env.MERCADO_PAGO_CLIENT_ID;
  const clientSecret = process.env.MERCADO_PAGO_CLIENT_SECRET;
  if (!clientId || !clientSecret)
    throw new Error("OAuth do Mercado Pago não configurado.");
  const data = z
    .object({
      access_token: z.string(),
      refresh_token: z.string(),
      expires_in: z.number(),
      live_mode: z.boolean().optional(),
    })
    .parse(
      await json("https://api.mercadopago.com/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          ...grant,
        }),
      }),
    );
  if (data.live_mode !== undefined && data.live_mode === previous.sandbox)
    throw new UserError(
      "A conta OAuth não corresponde ao ambiente selecionado.",
    );
  return {
    ...previous,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expires: Date.now() + data.expires_in * 1000,
  };
}
