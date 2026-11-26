import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "#database";

const configs = [{ type: "sqlite", path: ":memory:" }];
if (process.env.TEST_DATABASE_URL) configs.push({ type: "postgres" });

for (const config of configs)
  test(`persistência: ${config.type}`, async () => {
    const db = await openDatabase(config, process.env.TEST_DATABASE_URL);
    const guild = crypto.randomUUID();
    try {
      await db.query(
        "INSERT INTO settings (guild_id, prefix) VALUES ($2, $1)",
        "!",
        guild,
      );
      const [settings] = await db.query(
        "SELECT mode, prefix FROM settings WHERE guild_id = $1",
        guild,
      );
      assert.deepEqual({ ...settings }, { mode: "slash", prefix: "!" });
      await assert.rejects(
        db.query(
          "UPDATE settings SET mode = $2 WHERE guild_id = $1",
          guild,
          "invalid",
        ),
      );
    } finally {
      await db.query("DELETE FROM settings WHERE guild_id = $1", guild);
      await db.close();
    }
  });
