import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import type { Config } from "#config";
import { requiredEnv } from "#config";

export type Value = string | number | null;
export interface Database {
  query<T>(sql: string, ...values: Value[]): Promise<T[]>;
  close(): Promise<void>;
}

const initialSchema = `
CREATE TABLE IF NOT EXISTS settings (
  guild_id TEXT PRIMARY KEY,
  prefix TEXT NOT NULL DEFAULT '!',
  mode TEXT NOT NULL DEFAULT 'slash' CHECK (mode IN ('slash', 'prefix', 'both')),
  default_provider TEXT,
  command_revision INTEGER NOT NULL DEFAULT 0,
  synced_revision INTEGER NOT NULL DEFAULT -1
);
CREATE TABLE IF NOT EXISTS command_modes (
  guild_id TEXT NOT NULL REFERENCES settings(guild_id),
  command_name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('slash', 'prefix', 'both')),
  PRIMARY KEY (guild_id, command_name)
);
CREATE TABLE IF NOT EXISTS products (
  guild_id TEXT NOT NULL REFERENCES settings(guild_id),
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  cents INTEGER NOT NULL CHECK (cents BETWEEN 100 AND 99999999),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  PRIMARY KEY (guild_id, id)
);
CREATE TABLE IF NOT EXISTS payment_accounts (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES settings(guild_id),
  provider TEXT NOT NULL CHECK (provider IN ('mercadopago', 'stripe', 'abacatepay')),
  secret_data TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1))
);
CREATE UNIQUE INDEX IF NOT EXISTS active_payment_account ON payment_accounts(guild_id, provider) WHERE active = 1;
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL UNIQUE,
  guild_id TEXT NOT NULL REFERENCES settings(guild_id),
  buyer_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  cents INTEGER NOT NULL,
  account_id TEXT NOT NULL REFERENCES payment_accounts(id),
  state TEXT NOT NULL DEFAULT 'creating' CHECK (state IN ('creating', 'pending', 'paid', 'delivered', 'refunded', 'review')),
  checkout_id TEXT,
  checkout_url TEXT,
  payment_id TEXT,
  created_at TEXT NOT NULL,
  paid_at TEXT,
  delivered_by TEXT,
  notice TEXT,
  FOREIGN KEY (guild_id, product_id) REFERENCES products(guild_id, id),
  UNIQUE (account_id, checkout_id),
  UNIQUE (account_id, payment_id)
);
CREATE INDEX IF NOT EXISTS orders_by_buyer ON orders(guild_id, buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_by_guild ON orders(guild_id, created_at DESC);
CREATE TABLE IF NOT EXISTS connections (
  token_hash TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL REFERENCES settings(guild_id),
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
`;

const storefrontSchema = `
ALTER TABLE settings ADD COLUMN overrides TEXT NOT NULL DEFAULT '{}';
ALTER TABLE payment_accounts RENAME COLUMN active TO ready;
ALTER TABLE orders ADD COLUMN expires_at TEXT;
DROP INDEX active_payment_account;
DROP TABLE command_modes;
CREATE TABLE payment_routes (
  guild_id TEXT NOT NULL REFERENCES settings(guild_id),
  provider TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES payment_accounts(id),
  PRIMARY KEY (guild_id, provider)
);
CREATE UNIQUE INDEX open_order ON orders(guild_id, buyer_id, product_id, account_id) WHERE state IN ('creating', 'pending');
`;

const paymentSchema = `
ALTER TABLE orders ADD COLUMN create_attempted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN notice_at TEXT;
ALTER TABLE payment_accounts ADD COLUMN refresh_until TEXT;
`;

const sandboxSchema = `
ALTER TABLE orders ADD COLUMN sandbox_test INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN webhook_confirmed_at TEXT;
CREATE TABLE sandbox_routes (
  guild_id TEXT NOT NULL REFERENCES settings(guild_id),
  provider TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES payment_accounts(id),
  PRIMARY KEY (guild_id, provider)
);
`;

async function migrate(db: Database) {
  await db.query(
    "CREATE TABLE IF NOT EXISTS schema_versions (version INTEGER PRIMARY KEY)",
  );
  for (const [index, sql] of [
    initialSchema,
    storefrontSchema,
    paymentSchema,
    sandboxSchema,
  ].entries()) {
    const version = index + 1;
    if (
      (
        await db.query(
          "SELECT version FROM schema_versions WHERE version = $1",
          version,
        )
      ).length
    )
      continue;
    for (const statement of sql.split(";").filter((part) => part.trim()))
      await db.query(statement);
    await db.query("INSERT INTO schema_versions VALUES ($1)", version);
  }
}

export async function openDatabase(
  config: Config["database"],
  url?: string,
): Promise<Database> {
  if (config.type === "sqlite") {
    if (config.path !== ":memory:")
      mkdirSync(dirname(config.path), { recursive: true });
    const db = new DatabaseSync(config.path);
    const connection: Database = {
      // SQLite's $1 syntax binds named parameters, unlike PostgreSQL. Use numbered ? placeholders.
      async query<T>(sql: string, ...values: Value[]) {
        const bindings: Value[] = [];
        const positional = sql.replace(/\$(\d+)/g, (_, number: string) => {
          bindings.push(values[Number(number) - 1]);
          return "?";
        });
        return db.prepare(positional).all(...bindings) as T[];
      },
      async close() {
        db.close();
      },
    };
    try {
      db.exec(
        "PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; BEGIN IMMEDIATE;",
      );
      await migrate(connection);
      db.exec("COMMIT");
    } catch (error) {
      db.close();
      throw error;
    }
    return connection;
  }
  const pool = new pg.Pool({
    connectionString: url ?? requiredEnv("DATABASE_URL"),
  });
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN; SELECT pg_advisory_xact_lock(80319724);");
      await migrate({
        async query<T>(sql: string, ...values: Value[]) {
          return (await client.query(sql, values)).rows as T[];
        },
        close: async () => {},
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    await pool.end();
    throw error;
  }
  return {
    async query<T>(sql: string, ...values: Value[]) {
      return (await pool.query(sql, values)).rows as T[];
    },
    close: () => pool.end(),
  };
}
