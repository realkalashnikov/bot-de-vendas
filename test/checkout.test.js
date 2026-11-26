import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { openDatabase } from "#database";
import { Store } from "#database/store";
import { menus } from "#menus";
import { seal, unseal } from "#payments";
import { Sales } from "#sales";
import { createServer } from "#server";

const configs = [{ type: "sqlite", path: ":memory:" }];
if (process.env.TEST_DATABASE_URL) configs.push({ type: "postgres" });

for (const database of configs) {
  test(`uma confirmação e uma entrega por pedido: ${database.type}`, async () => {
    const db = await openDatabase(database, process.env.TEST_DATABASE_URL);
    const store = new Store(db);
    const key = randomBytes(32);
    const publicUrl = "https://bot.example.com";
    const sales = new Sales(store, publicUrl, key);
    const server = createServer(
      { database, http: { publicUrl } },
      { credentialKey: key },
      sales,
      async () => true,
    );
    const guild = randomUUID();
    const otherGuild = randomUUID();
    try {
      await Promise.all([store.settings(guild), store.settings(otherGuild)]);
      const product = await store.saveProduct(guild, {
        name: "Produto de teste",
        description: "Descrição",
        cents: 500,
      });
      const account = {
        id: randomUUID(),
        guild_id: guild,
        provider: "mercadopago",
        ready: 1,
      };
      const credentials = {
        apiKey: "test-token",
        secret: "webhook-secret",
        sandbox: true,
      };
      account.secret_data = seal(credentials, key, sales.scope(account));
      assert.deepEqual(
        unseal(account.secret_data, key, sales.scope(account)),
        credentials,
      );
      assert.throws(() => unseal(account.secret_data, key, otherGuild));
      await store.connectAccount(account);
      await store.enableAccount(account);
      const one = await store.createOrder(
        guild,
        "buyer",
        product,
        "mercadopago",
        randomUUID(),
        500,
      );
      const two = await store.createOrder(
        guild,
        "buyer",
        product,
        "mercadopago",
        randomUUID(),
        500,
      );
      assert.equal(one.order.id, two.order.id);
      assert.equal(await store.order(otherGuild, one.order.id), undefined);
      const replacement = { ...account, id: randomUUID() };
      replacement.secret_data = seal(
        credentials,
        key,
        sales.scope(replacement),
      );
      await store.connectAccount(replacement);
      await store.enableAccount(replacement);
      const payment = {
        order: one.order.id,
        id: "123456",
        cents: 500,
        currency: "BRL",
        state: "paid",
      };
      assert.equal(await sales.apply(replacement, payment), false);
      assert.equal(
        await sales.apply(account, { ...payment, cents: 499 }),
        false,
      );
      const path = `/webhooks/mercadopago/${account.id}?data.id=123456`;
      const payload = { type: "payment" };
      assert.equal(
        (await server.inject({ method: "POST", url: path, payload }))
          .statusCode,
        401,
      );
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url) => {
        assert.equal(url, "https://api.mercadopago.com/v1/payments/123456");
        return Response.json({
          id: 123456,
          external_reference: one.order.id,
          transaction_amount: 5,
          currency_id: "BRL",
          status: "approved",
          live_mode: false,
        });
      };
      try {
        const ts = String(Date.now());
        const signature = createHmac("sha256", credentials.secret)
          .update(`id:123456;request-id:local;ts:${ts};`)
          .digest("hex");
        const request = {
          method: "POST",
          url: path,
          payload,
          headers: {
            "x-request-id": "local",
            "x-signature": `ts=${ts},v1=${signature}`,
          },
        };
        const results = await Promise.all([
          server.inject(request),
          server.inject(request),
        ]);
        assert.deepEqual(
          results.map((result) => result.statusCode),
          [200, 200],
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
      assert.equal((await store.order(guild, one.order.id)).state, "paid");
      let notices = 0;
      const notify = () =>
        sales.notify(async () => {
          notices++;
        });
      await Promise.all([notify(), notify()]);
      assert.equal(notices, 1);
      await store.deliver(guild, one.order.id, "admin");
      await assert.rejects(store.deliver(guild, one.order.id, "admin"));
      assert.equal(
        await sales.apply(account, { ...payment, state: "review" }),
        true,
      );
      assert.equal(await sales.apply(account, payment), true);
      assert.equal((await store.order(guild, one.order.id)).state, "delivered");
      const token = (await sales.connection(guild, "admin", "stripe"))
        .split("/")
        .at(-1);
      assert.equal((await sales.invite(token)).guild_id, guild);
      assert.equal((await sales.invite(token, true)).user_id, "admin");
      assert.equal(await sales.invite(token, true), undefined);
    } finally {
      await server.close();
      for (const table of [
        "orders",
        "payment_routes",
        "payment_accounts",
        "products",
        "connections",
        "settings",
      ]) {
        await db.query(
          `DELETE FROM ${table} WHERE guild_id IN ($1, $2)`,
          guild,
          otherGuild,
        );
      }
      await db.close();
    }
  });
}

test("menus renderizam Components V2 e traduzem a herança da regra", () => {
  const settings = {
    prefix: "!",
    mode: "both",
    overrides: "{}",
    command_revision: 0,
    synced_revision: 0,
  };
  const screens = [
    menus.settings.main(),
    menus.settings.commands.main(
      settings,
      ["configuracoes", "produtos", "loja", "pedidos"],
      true,
    ),
    menus.settings.payments.main(["mercadopago"], "mercadopago"),
    menus.store.catalog(
      [
        {
          id: randomUUID(),
          name: "Produto",
          description: "Teste",
          cents: 500,
          active: 1,
        },
      ],
      0,
    ),
  ];
  for (const screen of screens) {
    const [container] = screen.components.map((component) =>
      component.toJSON(),
    );
    assert.ok(container.components.some((component) => component.type === 14));
    assert.ok(container.components.some((component) => component.type === 9));
  }
  const modal = menus.settings.commands.edit(settings, "loja", true).toJSON();
  const choice = modal.components[0].component.options.find(
    (option) => option.value === "inherit",
  );
  assert.equal(choice.label, "Usar o padrão do servidor");
  assert.equal(choice.default, true);
  assert.doesNotThrow(() => menus.store.editor().toJSON());
});
