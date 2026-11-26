import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { openDatabase } from "#database";
import { Store } from "#database/store";
import { menus } from "#menus";
import { createCheckout, seal, unseal, webhook } from "#payments";
import Stripe from "stripe";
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

      const sandboxAccount = {
        ...account,
        id: randomUUID(),
        provider: "stripe",
      };
      sandboxAccount.secret_data = seal(
        { ...credentials, apiKey: "sk_test_local" },
        key,
        sales.scope(sandboxAccount),
      );
      await store.connectAccount(sandboxAccount);
      await store.enableAccount(sandboxAccount, true);
      assert.equal(
        (await store.routes(guild)).some(
          (route) => route.provider === "stripe",
        ),
        false,
      );
      await assert.rejects(
        sales.sandbox(guild, "admin", "mercadopago", randomUUID()),
        /ambiente de teste/,
      );
      let sandboxOrder;
      globalThis.fetch = async (url) => {
        assert.equal(url, "https://api.stripe.com/v1/checkout/sessions");
        return Response.json({
          id: "cs_test_panel",
          url: "https://checkout.stripe.com/test-panel",
        });
      };
      try {
        sandboxOrder = await sales.sandbox(
          guild,
          "admin",
          "stripe",
          randomUUID(),
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
      assert.equal(sandboxOrder.state, "pending");
      assert.equal(
        sandboxOrder.checkout_url,
        "https://checkout.stripe.com/test-panel",
      );
      assert.equal((await store.products(guild, true, 0)).length, 1);
      assert.equal((await store.orders(guild, null, 0)).length, 1);
      const sandboxPayment = { ...payment, order: sandboxOrder.id };
      await sales.apply(sandboxAccount, sandboxPayment);
      assert.equal(
        (await store.order(guild, sandboxOrder.id)).webhook_confirmed_at,
        null,
      );
      await sales.apply(sandboxAccount, sandboxPayment, true);
      assert.ok(
        (await store.order(guild, sandboxOrder.id)).webhook_confirmed_at,
      );
      await assert.rejects(store.deliver(guild, sandboxOrder.id, "admin"));
      await sales.notify(async () => assert.fail("Teste não deve enviar DM"));
    } finally {
      await server.close();
      for (const table of [
        "orders",
        "sandbox_routes",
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
    menus.settings.payments.main(["mercadopago"], "mercadopago", ["stripe"]),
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

test("checkouts dos três provedores carregam referência e preço em BRL", async () => {
  const originalFetch = globalThis.fetch;
  const order = {
    id: randomUUID(),
    guild_id: randomUUID(),
    product_id: randomUUID(),
    product_name: "Produto",
    cents: 500,
    created_at: new Date().toISOString(),
  };
  const returnUrl = "https://bot.example.com/checkout/return";
  const hookUrl = "https://bot.example.com/webhooks/test";
  const credential = {
    apiKey: "sk_test_local",
    secret: "whsec_local",
    sandbox: true,
  };
  const destinations = [];
  globalThis.fetch = async (target, request) => {
    const url = new URL(target);
    destinations.push(url.hostname);
    const body = String(request.body);
    if (url.hostname === "api.stripe.com") {
      const params = new URLSearchParams(body);
      assert.equal(params.get("client_reference_id"), order.id);
      assert.equal(params.get("line_items[0][price_data][unit_amount]"), "500");
      assert.equal(params.get("line_items[0][price_data][currency]"), "brl");
      assert.equal(
        new Headers(request.headers).get("idempotency-key"),
        order.id,
      );
      return Response.json({
        id: "cs_test_local",
        url: "https://checkout.stripe.com/test",
      });
    }
    const data = JSON.parse(body);
    if (url.hostname === "api.mercadopago.com") {
      assert.equal(data.external_reference, order.id);
      assert.equal(data.items[0].unit_price, 5);
      assert.equal(data.items[0].currency_id, "BRL");
      return Response.json({
        id: "preference",
        init_point: "https://www.mercadopago.com.br/checkout",
        sandbox_init_point: "https://sandbox.mercadopago.com.br/checkout",
      });
    }
    assert.equal(url.hostname, "api.abacatepay.com");
    if (url.pathname.endsWith("/products/create")) {
      assert.equal(data.price, 500);
      assert.equal(data.currency, "BRL");
      return Response.json({
        success: true,
        data: { id: "prod_local", price: 500 },
      });
    }
    assert.equal(data.externalId, order.id);
    assert.deepEqual(data.items, [{ id: "prod_local", quantity: 1 }]);
    return Response.json({
      success: true,
      data: {
        id: "bill_local",
        externalId: order.id,
        status: "PENDING",
        amount: 500,
        url: "https://app.abacatepay.com/pay/local",
      },
    });
  };
  try {
    for (const [provider, id] of [
      ["mercadopago", "preference"],
      ["abacatepay", "bill_local"],
      ["stripe", "cs_test_local"],
    ]) {
      assert.equal(
        (
          await createCheckout(
            { ...order, provider },
            credential,
            hookUrl,
            returnUrl,
          )
        ).id,
        id,
      );
    }
    assert.deepEqual(destinations, [
      "api.mercadopago.com",
      "api.abacatepay.com",
      "api.abacatepay.com",
      "api.stripe.com",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Stripe autentica o corpo bruto e ignora eventos de outro ambiente", async () => {
  const api = new Stripe("sk_test_local");
  const credential = {
    apiKey: "sk_test_local",
    secret: "whsec_local",
    sandbox: true,
  };
  const payload = JSON.stringify({
    type: "checkout.session.completed",
    livemode: true,
    data: { object: { id: "cs_live_1" } },
  });
  const signature = api.webhooks.generateTestHeaderString({
    payload,
    secret: credential.secret,
  });
  assert.equal(
    await webhook("stripe", credential, {
      body: Buffer.from(payload),
      query: {},
      header: () => signature,
    }),
    false,
  );
  assert.equal(
    await webhook("stripe", credential, {
      body: Buffer.from(payload.replace("true", "false")),
      query: {},
      header: () => signature,
    }),
    false,
  );
});
