import { randomUUID } from "node:crypto";
import type { Database } from "#database";

const sandboxProduct = "sandbox-integration-test";
export const modes = ["slash", "prefix", "both"] as const;
export type Mode = (typeof modes)[number];
export const providers = ["mercadopago", "stripe", "abacatepay"] as const;
export type Provider = (typeof providers)[number];
export const providerNames: Record<Provider, string> = {
  mercadopago: "Mercado Pago",
  stripe: "Stripe",
  abacatepay: "AbacatePay",
};
export type Settings = {
  guild_id: string;
  prefix: string;
  mode: Mode;
  overrides: string;
  command_revision: number;
  synced_revision: number;
  default_provider: Provider | null;
};
export type Product = {
  id: string;
  name: string;
  description: string;
  cents: number;
  active: 0 | 1;
};
export type Account = {
  id: string;
  guild_id: string;
  provider: Provider;
  secret_data: string;
  ready: 0 | 1;
};
export type State =
  "creating" | "pending" | "paid" | "delivered" | "refunded" | "review";
export type Order = {
  sandbox_test: 0 | 1;
  webhook_confirmed_at: string | null;
  id: string;
  guild_id: string;
  buyer_id: string;
  product_id: string;
  product_name: string;
  cents: number;
  account_id: string;
  state: State;
  checkout_url: string | null;
  checkout_id: string | null;
  expires_at: string | null;
  payment_id: string | null;
  created_at: string;
  provider: Provider;
  create_attempted: number;
};

export class UserError extends Error {}

export function commandMode(settings: Settings, name: string): Mode {
  const overrides: Partial<Record<string, Mode>> = JSON.parse(
    settings.overrides,
  );
  return overrides[name] ?? settings.mode;
}

export class Store {
  constructor(readonly db: Database) {}

  async settings(guild: string) {
    const [existing] = await this.db.query<Settings>(
      "SELECT * FROM settings WHERE guild_id = $1",
      guild,
    );
    if (existing) return existing;
    await this.db.query(
      "INSERT INTO settings (guild_id) VALUES ($1) ON CONFLICT DO NOTHING",
      guild,
    );
    const [settings] = await this.db.query<Settings>(
      "SELECT * FROM settings WHERE guild_id = $1",
      guild,
    );
    return settings;
  }

  async setCommands(guild: string, change: (settings: Settings) => void) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const settings = await this.settings(guild);
      change(settings);
      const [saved] = await this.db.query<Settings>(
        `UPDATE settings SET prefix = $1, mode = $2, overrides = $3,
        command_revision = command_revision + 1 WHERE guild_id = $4 AND command_revision = $5 RETURNING *`,
        settings.prefix,
        settings.mode,
        settings.overrides,
        guild,
        settings.command_revision,
      );
      if (saved) return saved;
    }
    throw new UserError(
      "As configurações mudaram simultaneamente. Tente novamente.",
    );
  }

  async setSynced(guild: string, revision: number) {
    await this.db.query(
      "UPDATE settings SET synced_revision = $2 WHERE guild_id = $1 AND synced_revision < $2",
      guild,
      revision,
    );
  }

  async products(guild: string, all: boolean, page: number) {
    return this.db.query<Product>(
      `SELECT * FROM products WHERE guild_id = $1 AND ($2 = 1 OR active = 1)
      AND id <> $4 ORDER BY name, id LIMIT 6 OFFSET $3`,
      guild,
      Number(all),
      page * 5,
      sandboxProduct,
    );
  }

  async product(guild: string, id: string) {
    const [product] = await this.db.query<Product>(
      "SELECT * FROM products WHERE guild_id = $1 AND id = $2",
      guild,
      id,
    );
    return product;
  }

  async saveProduct(
    guild: string,
    product: Omit<Product, "id" | "active">,
    id?: string,
  ) {
    if (!id) {
      const newId = randomUUID();
      await this.db.query(
        "INSERT INTO products (guild_id, id, name, description, cents) VALUES ($1, $2, $3, $4, $5)",
        guild,
        newId,
        product.name,
        product.description,
        product.cents,
      );
      return newId;
    }
    const [updated] = await this.db.query<Product>(
      `UPDATE products SET name = $3, description = $4, cents = $5
      WHERE guild_id = $1 AND id = $2 RETURNING *`,
      guild,
      id,
      product.name,
      product.description,
      product.cents,
    );
    if (!updated) throw new UserError("Produto não encontrado.");
    return id;
  }

  async toggleProduct(guild: string, id: string, active: boolean) {
    const [updated] = await this.db.query<Product>(
      "UPDATE products SET active = $3 WHERE guild_id = $1 AND id = $2 RETURNING *",
      guild,
      id,
      Number(active),
    );
    if (!updated) throw new UserError("Produto não encontrado.");
  }

  async account(id: string) {
    const [account] = await this.db.query<Account>(
      "SELECT * FROM payment_accounts WHERE id = $1",
      id,
    );
    return account;
  }

  async routes(guild: string) {
    return this.db.query<{ provider: Provider; account_id: string }>(
      "SELECT provider, account_id FROM payment_routes WHERE guild_id = $1 ORDER BY provider",
      guild,
    );
  }

  async sandboxRoutes(guild: string) {
    return this.db.query<{ provider: Provider; account_id: string }>(
      "SELECT provider, account_id FROM sandbox_routes WHERE guild_id = $1 ORDER BY provider",
      guild,
    );
  }

  async connectAccount(account: Account) {
    await this.db.query(
      "INSERT INTO payment_accounts (id, guild_id, provider, secret_data, ready) VALUES ($1, $2, $3, $4, $5)",
      account.id,
      account.guild_id,
      account.provider,
      account.secret_data,
      account.ready,
    );
  }

  async enableAccount(account: Account, sandbox = false) {
    const table = sandbox ? "sandbox_routes" : "payment_routes";
    await this.db.query(
      `INSERT INTO ${table} (guild_id, provider, account_id)
      SELECT guild_id, provider, id FROM payment_accounts WHERE id = $1 AND ready = 1
      ON CONFLICT (guild_id, provider) DO UPDATE SET account_id = excluded.account_id`,
      account.id,
    );
    if (sandbox) return;
    await this.db.query(
      `UPDATE settings SET default_provider = $2 WHERE guild_id = $1 AND (
      default_provider IS NULL OR NOT EXISTS (SELECT 1 FROM payment_routes WHERE guild_id = $1 AND provider = settings.default_provider))`,
      account.guild_id,
      account.provider,
    );
  }

  async disableProvider(
    guild: string,
    provider: Provider,
    account: string | null = null,
  ) {
    await this.db.query(
      "DELETE FROM payment_routes WHERE guild_id = $1 AND provider = $2 AND (CAST($3 AS TEXT) IS NULL OR account_id = $3)",
      guild,
      provider,
      account,
    );
    await this.db.query(
      `UPDATE settings SET default_provider = (
      SELECT provider FROM payment_routes WHERE guild_id = $1 ORDER BY provider LIMIT 1
    ) WHERE guild_id = $1 AND default_provider = $2
    AND NOT EXISTS (SELECT 1 FROM payment_routes WHERE guild_id = $1 AND provider = $2)`,
      guild,
      provider,
    );
  }

  async defaultProvider(guild: string, provider: Provider) {
    const [saved] = await this.db.query(
      `UPDATE settings SET default_provider = $2 WHERE guild_id = $1
      AND EXISTS (SELECT 1 FROM payment_routes WHERE guild_id = $1 AND provider = $2) RETURNING guild_id`,
      guild,
      provider,
    );
    if (!saved) throw new UserError("Conecte e ative esse provedor primeiro.");
  }

  async order(guild: string, id: string) {
    const [order] = await this.db.query<Order>(
      `SELECT orders.*, provider FROM orders JOIN payment_accounts ON account_id = payment_accounts.id
      WHERE orders.guild_id = $1 AND orders.id = $2`,
      guild,
      id,
    );
    return order;
  }

  async orders(guild: string, buyer: string | null, page: number) {
    return this.db.query<Order>(
      `SELECT orders.*, provider FROM orders JOIN payment_accounts ON account_id = payment_accounts.id
      WHERE orders.guild_id = $1 AND sandbox_test = 0 AND (CAST($2 AS TEXT) IS NULL OR buyer_id = $2)
      ORDER BY created_at DESC, orders.id LIMIT 6 OFFSET $3`,
      guild,
      buyer,
      page * 5,
    );
  }

  async sandboxOrder(account: Account, buyer: string, request: string) {
    const price = 500;
    const name = "Teste de integração — sem cobrança real";
    await this.db.query(
      `INSERT INTO products (guild_id, id, name, description, cents, active)
      VALUES ($1, $2, $3, '', $4, 0) ON CONFLICT DO NOTHING`,
      account.guild_id,
      sandboxProduct,
      name,
      price,
    );
    await this.db.query(
      `INSERT INTO orders (id, request_id, guild_id, buyer_id, product_id, product_name, cents, account_id, created_at, sandbox_test)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1) ON CONFLICT DO NOTHING`,
      randomUUID(),
      request,
      account.guild_id,
      buyer,
      sandboxProduct,
      name,
      price,
      account.id,
      new Date().toISOString(),
    );
    const [order] = await this.db.query<Order>(
      `SELECT orders.*, payment_accounts.provider FROM orders
      JOIN payment_accounts ON account_id = payment_accounts.id
      WHERE orders.guild_id = $1 AND account_id = $2 AND buyer_id = $3 AND sandbox_test = 1
      AND (request_id = $4 OR state IN ('creating', 'pending'))
      ORDER BY CASE WHEN request_id = $4 THEN 0 ELSE 1 END, created_at DESC LIMIT 1`,
      account.guild_id,
      account.id,
      buyer,
      request,
    );
    if (!order)
      throw new UserError("Não foi possível criar uma compra de teste.");
    return order;
  }

  async createOrder(
    guild: string,
    buyer: string,
    product: string,
    provider: Provider,
    request: string,
    cents: number,
  ) {
    const id = randomUUID();
    const [created] = await this.db.query<{ id: string }>(
      `INSERT INTO orders (id, request_id, guild_id, buyer_id, product_id, product_name, cents, account_id, created_at)
      SELECT $1, $2, products.guild_id, $3, products.id, products.name, products.cents, payment_routes.account_id, $4
      FROM products JOIN payment_routes ON products.guild_id = payment_routes.guild_id
      WHERE products.guild_id = $5 AND products.id = $6 AND products.active = 1 AND payment_routes.provider = $7 AND products.cents = $8
      ON CONFLICT DO NOTHING RETURNING id`,
      id,
      request,
      buyer,
      new Date().toISOString(),
      guild,
      product,
      provider,
      cents,
    );
    if (created)
      return { order: (await this.order(guild, id))!, created: true };
    const [existing] = await this.db.query<{ id: string }>(
      `SELECT orders.id FROM orders JOIN payment_accounts ON account_id = payment_accounts.id
      WHERE orders.guild_id = $1 AND buyer_id = $2 AND (request_id = $3 OR (product_id = $4 AND provider = $5 AND state IN ('creating', 'pending')))
      ORDER BY CASE WHEN request_id = $3 THEN 0 ELSE 1 END, created_at DESC LIMIT 1`,
      guild,
      buyer,
      request,
      product,
      provider,
    );
    if (!existing)
      throw new UserError(
        "Produto ou provedor indisponível, ou preço alterado. Abra o catálogo novamente.",
      );
    return { order: (await this.order(guild, existing.id))!, created: false };
  }

  async deliver(guild: string, id: string, admin: string) {
    const [updated] = await this.db.query(
      `UPDATE orders SET state = 'delivered', delivered_by = $3
      WHERE guild_id = $1 AND id = $2 AND state = 'paid' AND sandbox_test = 0 RETURNING id`,
      guild,
      id,
      admin,
    );
    if (!updated)
      throw new UserError(
        "Só é possível entregar um pedido pago que ainda não foi entregue.",
      );
  }
}
