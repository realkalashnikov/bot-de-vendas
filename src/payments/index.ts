import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import Stripe from "stripe";
import { z } from "zod";
import type { Order, Provider } from "#database/store";

export type Credential = {
  apiKey?: string;
  secret: string;
  sandbox: boolean;
  accessToken?: string;
  refreshToken?: string;
  expires?: number;
};
export type Checkout = { id: string; url: string; expires?: string };
export type Payment = {
  order: string;
  checkout?: string;
  id: string;
  cents: number;
  currency: string;
  state: "paid" | "refunded" | "review" | "pending" | "expired";
};
type Hook = {
  body: Buffer;
  query: Record<string, unknown>;
  header(name: string): string;
};

export class ProviderError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super("Resposta indisponível do provedor.");
  }
}

export async function json(url: string, options: RequestInit = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(10_000),
    redirect: "error",
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new ProviderError(
      response.status,
      typeof body === "object" && body && "error" in body
        ? String(body.error)
        : "",
    );
  return body;
}

function auth(url: string, key: string, data?: object, idempotency?: string) {
  return json(url, {
    method: data ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${key}`,
      ...(data ? { "Content-Type": "application/json" } : {}),
      ...(idempotency ? { "X-Idempotency-Key": idempotency } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
}

export function seal(value: Credential, key: Buffer, scope: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(
    Buffer.from(scope),
  );
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

export function unseal(value: string, key: Buffer, scope: string): Credential {
  const data = Buffer.from(value, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12))
    .setAAD(Buffer.from(scope))
    .setAuthTag(data.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]).toString("utf8"),
  );
}

export function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

const mp = "https://api.mercadopago.com";
const ab = "https://api.abacatepay.com/v2";
// Chave pública de integridade publicada na documentação da AbacatePay.
const abPublicKey =
  "t9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9";
const safeUrl = z.url().refine((url) => new URL(url).protocol === "https:");
const mpPreference = z.object({
  id: z.string(),
  init_point: safeUrl,
  sandbox_init_point: safeUrl.nullish(),
});
const identifier = z
  .union([z.string().min(1), z.number().int()])
  .transform(String);
const mpPayment = z.object({
  id: identifier,
  external_reference: z.string().nullish(),
  transaction_amount: z.number(),
  currency_id: z.string(),
  status: z.string(),
  live_mode: z.boolean(),
});
const abCheckout = z.object({
  id: z.string(),
  externalId: z.string().nullish(),
  url: safeUrl.optional(),
  status: z.string(),
  paidAmount: z.number().nullish(),
  amount: z.number(),
  devMode: z.boolean().optional(),
});
const stripe = (key: string) =>
  new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient(),
    timeout: 10_000,
    maxNetworkRetries: 1,
  });

function status(value: string): Payment["state"] {
  if (["paid", "approved", "PAID"].includes(value)) return "paid";
  if (["refunded", "REFUNDED"].includes(value)) return "refunded";
  if (["charged_back", "in_mediation", "UNDER_DISPUTE"].includes(value))
    return "review";
  if (value === "EXPIRED") return "expired";
  return "pending";
}

function fromMp(
  data: z.infer<typeof mpPayment>,
  credential: Credential,
): Payment | null {
  if (!data.external_reference || data.live_mode === credential.sandbox)
    return null;
  return {
    order: data.external_reference,
    id: data.id,
    cents: Math.round(data.transaction_amount * 100),
    currency: data.currency_id,
    state: status(data.status),
  };
}

async function abApi<T>(
  schema: z.ZodType<T>,
  path: string,
  key: string,
  data?: object,
) {
  const result = z
    .object({
      success: z.boolean(),
      data: schema.nullable().optional(),
      error: z.unknown().optional(),
    })
    .parse(await auth(`${ab}${path}`, key, data));
  if (!result.success || !result.data)
    throw new ProviderError(400, String(result.error ?? ""));
  return result.data;
}

function fromAb(
  data: z.infer<typeof abCheckout>,
  credential: Credential,
): Payment | null {
  if (
    !data.externalId ||
    (data.devMode !== undefined && data.devMode !== credential.sandbox)
  )
    return null;
  return {
    order: data.externalId,
    checkout: data.id,
    id: data.id,
    cents: data.paidAmount ?? data.amount,
    currency: "BRL",
    state: status(data.status),
  };
}

async function fromStripe(
  api: Stripe,
  session: Stripe.Checkout.Session,
  credential: Credential,
): Promise<Payment | null> {
  if (
    !session.client_reference_id ||
    session.livemode === credential.sandbox ||
    session.amount_total === null
  )
    return null;
  const id =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent?.id ?? session.id);
  let state = status(session.payment_status);
  if (session.status === "expired" && state === "pending") state = "expired";
  if (state === "paid" && id.startsWith("pi_")) {
    const intent = await api.paymentIntents.retrieve(id, {
      expand: ["latest_charge"],
    });
    const charge = intent.latest_charge;
    if (typeof charge === "object" && charge) {
      if (charge.refunded) state = "refunded";
      else if (charge.amount_refunded || charge.disputed) state = "review";
    }
  }
  return {
    order: session.client_reference_id,
    checkout: session.id,
    id,
    cents: session.amount_total,
    currency: session.currency?.toUpperCase() ?? "",
    state,
  };
}

export async function validateAccount(
  provider: Provider,
  credential: Credential,
) {
  const key = credential.accessToken ?? credential.apiKey!;
  if (provider === "mercadopago") {
    if (credential.sandbox !== key.startsWith("TEST-"))
      throw new ProviderError(400, "ambiente da credencial do Mercado Pago");
    await auth(`${mp}/users/me`, key);
  }
  if (provider === "stripe")
    await stripe(key).checkout.sessions.list({ limit: 1 });
  if (provider === "abacatepay")
    await abApi(z.array(z.unknown()), "/checkouts/list?limit=1", key);
}

export async function createCheckout(
  order: Order,
  credential: Credential,
  hook: string,
  returnUrl: string,
): Promise<Checkout> {
  const key = credential.accessToken ?? credential.apiKey!;
  const age = Date.now() - Date.parse(order.created_at);
  if (order.provider === "stripe") {
    // Stripe keeps idempotency keys at least 24h. The original expiry must be sent again on retry.
    if (age > 25 * 60_000) throw new ProviderError(409, "expired-create");
    const expiration = Math.floor(Date.parse(order.created_at) / 1000) + 3600;
    const session = await stripe(key).checkout.sessions.create(
      {
        mode: "payment",
        client_reference_id: order.id,
        metadata: { order: order.id },
        payment_intent_data: { metadata: { order: order.id } },
        expires_at: expiration,
        success_url: returnUrl,
        cancel_url: returnUrl,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: "brl",
              unit_amount: order.cents,
              product_data: { name: order.product_name },
            },
          },
        ],
      },
      { idempotencyKey: order.id },
    );
    return {
      id: session.id,
      url: safeUrl.parse(session.url),
      expires: new Date(expiration * 1000).toISOString(),
    };
  }
  if (order.provider === "mercadopago") {
    const expiration = new Date(
      Date.parse(order.created_at) + 3_600_000,
    ).toISOString();
    const response = mpPreference.parse(
      await auth(
        `${mp}/checkout/preferences`,
        key,
        {
          external_reference: order.id,
          notification_url: `${hook}?source_news=webhooks`,
          expires: true,
          expiration_date_from: order.created_at,
          expiration_date_to: expiration,
          back_urls: {
            success: returnUrl,
            pending: returnUrl,
            failure: returnUrl,
          },
          items: [
            {
              title: order.product_name,
              quantity: 1,
              currency_id: "BRL",
              unit_price: order.cents / 100,
            },
          ],
        },
        order.id,
      ),
    );
    return {
      id: response.id,
      url: credential.sandbox
        ? safeUrl.parse(response.sandbox_init_point)
        : response.init_point,
      expires: expiration,
    };
  }
  const product = z.object({ id: z.string(), price: z.number() });
  const externalId = `${order.guild_id}-${order.product_id}-${order.cents}`;
  const item = await abApi(product, "/products/create", key, {
    externalId,
    name: order.product_name,
    price: order.cents,
    currency: "BRL",
  }).catch(async (error) => {
    if (
      !(error instanceof ProviderError) ||
      !/already exists/i.test(error.code)
    )
      throw error;
    return abApi(
      product,
      `/products/get?externalId=${encodeURIComponent(externalId)}`,
      key,
    );
  });
  if (item.price !== order.cents) throw new ProviderError(409, "product-price");
  const data = await abApi(abCheckout, "/checkouts/create", key, {
    externalId: order.id,
    items: [{ id: item.id, quantity: 1 }],
    returnUrl,
    completionUrl: returnUrl,
  });
  return { id: data.id, url: safeUrl.parse(data.url) };
}

export async function recoverCheckout(
  order: Order,
  credential: Credential,
): Promise<Checkout | null> {
  if (order.provider === "mercadopago") {
    const key = credential.accessToken ?? credential.apiKey!;
    const found = z
      .object({ elements: z.array(z.object({ id: z.string() })) })
      .parse(
        await auth(
          `${mp}/checkout/preferences/search?external_reference=${order.id}&limit=2`,
          key,
        ),
      );
    if (found.elements.length !== 1) return null;
    const details = mpPreference
      .extend({
        external_reference: z.literal(order.id),
        items: z.tuple([
          z.object({
            quantity: z.literal(1),
            currency_id: z.literal("BRL"),
            unit_price: z.number(),
          }),
        ]),
      })
      .parse(
        await auth(
          `${mp}/checkout/preferences/${encodeURIComponent(found.elements[0].id)}`,
          key,
        ),
      );
    if (Math.round(details.items[0].unit_price * 100) !== order.cents)
      return null;
    return {
      id: details.id,
      url: credential.sandbox
        ? safeUrl.parse(details.sandbox_init_point)
        : details.init_point,
      expires: new Date(Date.parse(order.created_at) + 3_600_000).toISOString(),
    };
  }
  if (order.provider !== "abacatepay") return null;
  try {
    const found = await abApi(
      abCheckout,
      `/checkouts/get?externalId=${order.id}`,
      credential.apiKey!,
    );
    return found.externalId === order.id &&
      found.url &&
      found.amount === order.cents
      ? { id: found.id, url: found.url }
      : null;
  } catch (error) {
    if (
      error instanceof ProviderError &&
      (error.status === 404 || /Billing not found/i.test(error.code))
    )
      return null;
    throw error;
  }
}

export async function lookup(
  order: Order,
  credential: Credential,
): Promise<Payment | null> {
  const key = credential.accessToken ?? credential.apiKey!;
  if (order.provider === "stripe" && order.checkout_id) {
    const api = stripe(key);
    return fromStripe(
      api,
      await api.checkout.sessions.retrieve(order.checkout_id),
      credential,
    );
  }
  if (order.provider === "abacatepay" && order.checkout_id)
    return fromAb(
      await abApi(
        abCheckout,
        `/checkouts/get?id=${encodeURIComponent(order.checkout_id)}`,
        key,
      ),
      credential,
    );
  if (order.provider === "mercadopago") {
    if (order.payment_id)
      return fromMp(
        mpPayment.parse(
          await auth(
            `${mp}/v1/payments/${encodeURIComponent(order.payment_id)}`,
            key,
          ),
        ),
        credential,
      );
    const found = z
      .object({ results: z.array(mpPayment) })
      .parse(
        await auth(
          `${mp}/v1/payments/search?external_reference=${order.id}&sort=date_created&criteria=desc`,
          key,
        ),
      );
    const confirmed = found.results.find(
      (item) =>
        item.status === "approved" && item.external_reference === order.id,
    );
    return confirmed ? fromMp(confirmed, credential) : null;
  }
  return null;
}

export async function webhook(
  provider: Provider,
  credential: Credential,
  hook: Hook,
): Promise<Payment | null | false> {
  const key = credential.accessToken ?? credential.apiKey!;
  if (provider === "stripe") {
    const api = stripe(key);
    let event: Stripe.Event;
    try {
      event = api.webhooks.constructEvent(
        hook.body,
        hook.header("stripe-signature"),
        credential.secret,
      );
    } catch {
      return false;
    }
    if (event.livemode === credential.sandbox) return false;
    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      return fromStripe(
        api,
        await api.checkout.sessions.retrieve(event.data.object.id),
        credential,
      );
    }
    if (
      event.type === "charge.refunded" ||
      event.type.startsWith("charge.dispute.")
    ) {
      const payload = z
        .object({ payment_intent: z.string() })
        .safeParse(event.data.object);
      if (!payload.success) return null;
      const sessions = await api.checkout.sessions.list({
        payment_intent: payload.data.payment_intent,
        limit: 1,
      });
      return sessions.data[0]
        ? fromStripe(api, sessions.data[0], credential)
        : null;
    }
    return null;
  }
  if (provider === "mercadopago") {
    const fields = Object.fromEntries(
      hook
        .header("x-signature")
        .split(",")
        .map((part) => part.trim().split("=", 2)),
    );
    const id =
      typeof hook.query["data.id"] === "string"
        ? hook.query["data.id"].toLowerCase()
        : "";
    const request = hook.header("x-request-id");
    if (
      !id ||
      !request ||
      !/^\d+$/.test(fields.ts ?? "") ||
      !/^[a-f0-9]{64}$/i.test(fields.v1 ?? "")
    )
      return false;
    const manifest = `id:${id};request-id:${request};ts:${fields.ts};`;
    if (
      !equal(
        createHmac("sha256", credential.secret).update(manifest).digest("hex"),
        fields.v1,
      )
    )
      return false;
    const event = z
      .object({ type: z.string() })
      .safeParse(JSON.parse(hook.body.toString()));
    if (!event.success || event.data.type !== "payment" || !/^\d+$/.test(id))
      return null;
    return fromMp(
      mpPayment.parse(await auth(`${mp}/v1/payments/${id}`, key)),
      credential,
    );
  }
  const secret =
    hook.header("x-webhook-secret") ||
    (typeof hook.query.webhookSecret === "string"
      ? hook.query.webhookSecret
      : "");
  const signature = createHmac("sha256", abPublicKey)
    .update(hook.body)
    .digest("base64");
  if (
    !equal(credential.secret, secret) ||
    !equal(signature, hook.header("x-webhook-signature"))
  )
    return false;
  const event = z
    .object({
      event: z.string(),
      data: z.object({ checkout: z.object({ id: z.string() }) }),
    })
    .safeParse(JSON.parse(hook.body.toString()));
  if (
    !event.success ||
    !["checkout.completed", "checkout.refunded", "checkout.disputed"].includes(
      event.data.event,
    )
  )
    return null;
  return fromAb(
    await abApi(
      abCheckout,
      `/checkouts/get?id=${encodeURIComponent(event.data.data.checkout.id)}`,
      key,
    ),
    credential,
  );
}
