import { createHash, createHmac, randomBytes } from "node:crypto";
import { PermissionFlagsBits, Routes } from "discord.js";
import Fastify from "fastify";
import { z } from "zod";
import type { Config, Secrets } from "#config";
import { providerNames, providers, UserError } from "#database/store";
import {
  equal,
  json,
  seal,
  unseal,
  validateAccount,
  webhook,
  type Credential,
} from "#payments";
import { mercadoToken, type Connection, type Sales } from "#sales";

const fields = z.object({
  apiKey: z.string().trim().max(1024).optional(),
  secret: z.string().trim().min(16).max(1024),
  mode: z.enum(["test", "live"]),
});
const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const cookie = (name: string, value: string, max = 600) =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${max}`;
const cookies = (value: string | undefined) =>
  Object.fromEntries(
    (value ?? "").split(/;\s*/).map((entry) => entry.split("=", 2)),
  );
const oauthFields = z.object({
  code: z.string().min(1).max(1024),
  state: z.string().min(1).max(128),
});

export function createServer(
  config: Config,
  secrets: Secrets,
  sales: Sales,
  canManage: (connection: Connection) => Promise<boolean>,
) {
  const app = Fastify({ bodyLimit: 128 * 1024 });
  const base = config.http.publicUrl;
  const sign = (value: string) =>
    `${value}~${createHmac("sha256", secrets.credentialKey).update(`http-session:${value}`).digest("base64url")}`;
  const authorized = (cookieValue: string | undefined, token: string) =>
    !!cookieValue && equal(sign(`auth:${token}`), cookieValue);
  const mercadoOAuth = !!(
    process.env.MERCADO_PAGO_CLIENT_ID && process.env.MERCADO_PAGO_CLIENT_SECRET
  );
  const discordCallback = `${base}/oauth/discord`;
  const mercadoCallback = `${base}/oauth/mercadopago`;

  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (_request, body, done) => done(null, body),
  );
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_request, body, done) =>
      done(null, Object.fromEntries(new URLSearchParams(String(body)))),
  );
  app.addHook("onRequest", async (_req, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer")
      .header("X-Content-Type-Options", "nosniff")
      .header(
        "Content-Security-Policy",
        "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      );
  });
  app.setErrorHandler((error, request, reply) => {
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500)
      return reply.code(status).send({ error: "Requisição inválida." });
    // Logue o padrão da rota: parâmetros e query podem conter tokens.
    console.error(
      `Falha na rota ${request.routeOptions.url ?? "desconhecida"}.`,
    );
    return reply
      .code(503)
      .send({ error: "Serviço temporariamente indisponível." });
  });

  function page(title: string, body: string) {
    return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><main><h1>${title}</h1>${body}</main></html>`;
  }

  function form(token: string, connection: Connection, message = "") {
    const endpoint = `${base}/webhooks/${connection.provider}/${token.split(".")[0]}`;
    const { provider } = connection;
    const secret =
      provider === "stripe"
        ? "Segredo de assinatura (whsec_…)"
        : "Segredo do webhook";
    const oauthOption =
      provider === "mercadopago" && mercadoOAuth
        ? '<button name="method" value="oauth">Conectar via OAuth do Mercado Pago</button>'
        : "";
    return page(
      `Conectar ${providerNames[provider]}`,
      `${message ? `<p role="alert">${escape(message)}</p>` : ""}<p>Cadastre este webhook no ambiente selecionado antes de conectar:</p><p><code>${escape(endpoint)}</code></p>
      <form method="post"><input type="hidden" name="csrf" value="${sign(`csrf:${token}`)}"><label>Ambiente <select name="mode"><option value="test">Teste</option><option value="live">Produção</option></select></label><br>
      <label>Chave da API ou token de acesso <input type="password" name="apiKey" autocomplete="off" maxlength="1024"></label><br>
      <label>${secret} <input type="password" name="secret" autocomplete="off" maxlength="1024" required></label><br>
      <button>Conectar com credenciais</button>${oauthOption}</form>`,
    );
  }

  async function save(
    token: string,
    connection: Connection,
    credential: Credential,
  ) {
    await validateAccount(connection.provider, credential);
    if (!(await canManage(connection)))
      throw new UserError(
        "Você não tem mais permissão para gerenciar o servidor.",
      );
    const claimed = await sales.invite(token, true);
    if (!claimed) throw new UserError("O link expirou ou já foi usado.");
    const account = {
      id: token.split(".")[0],
      guild_id: claimed.guild_id,
      provider: claimed.provider,
      secret_data: "",
      ready: 1 as const,
    };
    account.secret_data = seal(credential, sales.key, sales.scope(account));
    await sales.store.connectAccount(account);
    await sales.store.enableAccount(account, credential.sandbox);
  }

  app.get("/health", async () => ({ ok: true }));
  app.get("/checkout/return", async (_req, reply) =>
    reply
      .type("text/html")
      .send(
        page(
          "Volte ao Discord",
          "<p>Abra o painel de pedidos para consultar a confirmação do pagamento.</p>",
        ),
      ),
  );

  app.get<{ Params: { token: string } }>(
    "/connect/:token",
    async (req, reply) => {
      const { token } = req.params;
      const connection = await sales.invite(token);
      if (!connection)
        return reply
          .code(410)
          .type("text/html")
          .send(
            page(
              "Link expirado",
              "<p>Gere outro link nas configurações do Discord.</p>",
            ),
          );
      if (
        authorized(cookies(req.headers.cookie).store_auth, token) &&
        (await canManage(connection))
      )
        return reply.type("text/html").send(form(token, connection));
      const state = randomBytes(24).toString("base64url");
      const params = new URLSearchParams({
        client_id: config.applicationId,
        response_type: "code",
        scope: "identify",
        redirect_uri: discordCallback,
        state,
        prompt: "consent",
      });
      return reply
        .header(
          "Set-Cookie",
          cookie("store_discord", sign(`discord:${state}:${token}`)),
        )
        .redirect(`https://discord.com/oauth2/authorize?${params}`);
    },
  );

  app.get("/oauth/discord", async (req, reply) => {
    const input = oauthFields.safeParse(req.query);
    const stateCookie = cookies(req.headers.cookie).store_discord ?? "";
    const token = stateCookie.split("~")[0].split(":")[2] ?? "";
    if (
      !input.success ||
      !equal(stateCookie, sign(`discord:${input.data.state}:${token}`))
    )
      return reply.code(403).send();
    const connection = await sales.invite(token);
    if (!connection) return reply.code(410).send();
    const grant = z.object({ access_token: z.string() }).parse(
      await json("https://discord.com/api/v10/oauth2/token", {
        method: "POST",
        body: new URLSearchParams({
          client_id: config.applicationId,
          client_secret: secrets.clientSecret,
          grant_type: "authorization_code",
          code: input.data.code,
          redirect_uri: discordCallback,
        }),
      }),
    );
    const user = z.object({ id: z.string() }).parse(
      await json("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: `Bearer ${grant.access_token}` },
      }),
    );
    if (user.id !== connection.user_id || !(await canManage(connection)))
      return reply
        .code(403)
        .type("text/html")
        .send(
          page(
            "Acesso negado",
            "<p>Entre com a conta que abriu o painel e que tem permissão de gerenciar o servidor.</p>",
          ),
        );
    return reply
      .header("Set-Cookie", [
        cookie("store_auth", sign(`auth:${token}`)),
        cookie("store_discord", "", 0),
      ])
      .redirect(`/connect/${token}`);
  });

  app.post<{
    Params: { token: string };
    Body: { method?: string; csrf?: string };
  }>("/connect/:token", async (req, reply) => {
    const { token } = req.params;
    if (
      typeof req.body?.csrf !== "string" ||
      !equal(sign(`csrf:${token}`), req.body.csrf) ||
      !authorized(cookies(req.headers.cookie).store_auth, token)
    )
      return reply.code(403).send();
    const connection = await sales.invite(token);
    if (!connection || !(await canManage(connection)))
      return reply.code(403).send();
    const input = fields.safeParse(req.body);
    if (
      !input.success ||
      (connection.provider === "abacatepay" && input.data.secret.length < 32) ||
      (connection.provider === "stripe" &&
        !input.data.secret.startsWith("whsec_"))
    ) {
      return reply
        .code(400)
        .type("text/html")
        .send(
          form(
            token,
            connection,
            "Confirme o segredo do webhook e o ambiente.",
          ),
        );
    }
    const credential = {
      sandbox: input.data.mode === "test",
      secret: input.data.secret,
    };
    if (
      req.body.method === "oauth" &&
      connection.provider === "mercadopago" &&
      mercadoOAuth
    ) {
      if (credential.sandbox)
        return reply
          .code(400)
          .type("text/html")
          .send(
            form(
              token,
              connection,
              "Use credenciais para testes e OAuth para produção.",
            ),
          );
      const state = randomBytes(24).toString("base64url");
      const verifier = randomBytes(32).toString("base64url");
      const payload = Buffer.from(
        JSON.stringify({ token, state, verifier, secret: credential.secret }),
      ).toString("base64url");
      const encrypted = seal(
        { secret: payload, sandbox: false },
        sales.key,
        "oauth-mercadopago",
      );
      const challenge = createHash("sha256")
        .update(verifier)
        .digest("base64url");
      const params = new URLSearchParams({
        client_id: process.env.MERCADO_PAGO_CLIENT_ID!,
        response_type: "code",
        platform_id: "mp",
        state,
        redirect_uri: mercadoCallback,
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      return reply
        .header("Set-Cookie", cookie("store_mp", encrypted))
        .redirect(
          `https://auth.mercadopago.com.br/authorization?${params}`,
          303,
        );
    }
    const apiKey = input.data.apiKey;
    if (
      !apiKey ||
      apiKey.length < 16 ||
      (connection.provider === "stripe" &&
        !apiKey.match(
          credential.sandbox ? /^(sk|rk)_test_/ : /^(sk|rk)_live_/,
        )) ||
      (connection.provider === "abacatepay" &&
        !apiKey.startsWith(credential.sandbox ? "abc_dev_" : "abc_prod_"))
    ) {
      return reply
        .code(400)
        .type("text/html")
        .send(
          form(
            token,
            connection,
            "Chave da API ausente, inválida ou de outro ambiente.",
          ),
        );
    }
    try {
      await save(token, connection, { ...credential, apiKey });
    } catch (error) {
      return reply
        .code(400)
        .type("text/html")
        .send(
          form(
            token,
            connection,
            error instanceof UserError
              ? error.message
              : "Não foi possível validar a conta. Confira a chave e as permissões no provedor.",
          ),
        );
    }
    return reply
      .header("Set-Cookie", cookie("store_auth", "", 0))
      .type("text/html")
      .send(
        page(
          "Conta conectada",
          credential.sandbox
            ? "<p>Volte ao Discord e selecione Testar integração. Esta conta não aparece no catálogo público.</p>"
            : "<p>Volte ao painel do Discord. O provedor já está ativo.</p>",
        ),
      );
  });

  app.get("/oauth/mercadopago", async (req, reply) => {
    const input = oauthFields.safeParse(req.query);
    const session = cookies(req.headers.cookie);
    if (!input.success || !session.store_mp) return reply.code(403).send();
    let state: {
      token: string;
      state: string;
      verifier: string;
      secret: string;
    };
    try {
      state = JSON.parse(
        Buffer.from(
          unseal(session.store_mp, sales.key, "oauth-mercadopago").secret,
          "base64url",
        ).toString(),
      );
    } catch {
      return reply.code(403).send();
    }
    if (
      !equal(state.state, input.data.state) ||
      !authorized(session.store_auth, state.token)
    )
      return reply.code(403).send();
    const connection = await sales.invite(state.token);
    if (
      connection?.provider !== "mercadopago" ||
      !(await canManage(connection))
    )
      return reply.code(403).send();
    try {
      const credential = await mercadoToken(
        {
          grant_type: "authorization_code",
          code: input.data.code,
          redirect_uri: mercadoCallback,
          code_verifier: state.verifier,
        },
        { sandbox: false, secret: state.secret },
      );
      await save(state.token, connection, credential);
    } catch {
      return reply
        .code(400)
        .type("text/html")
        .send(
          form(
            state.token,
            connection,
            "Não foi possível concluir o OAuth. Confira a configuração do aplicativo no Mercado Pago.",
          ),
        );
    }
    return reply
      .header("Set-Cookie", [
        cookie("store_mp", "", 0),
        cookie("store_auth", "", 0),
      ])
      .type("text/html")
      .send(
        page(
          "Conta conectada",
          "<p>Volte ao painel do Discord. O Mercado Pago já está ativo.</p>",
        ),
      );
  });

  app.post<{
    Params: { provider: string; account: string };
    Querystring: Record<string, unknown>;
  }>("/webhooks/:provider/:account", async (req, reply) => {
    const { provider, account: id } = req.params;
    if (
      !z.enum(providers).safeParse(provider).success ||
      !z.uuid().safeParse(id).success
    )
      return reply.code(404).send();
    const account = await sales.store.account(id);
    if (!account || !account.ready || account.provider !== provider)
      return reply.code(404).send();
    if (!Buffer.isBuffer(req.body)) return reply.code(400).send();
    try {
      JSON.parse(req.body.toString());
    } catch {
      return reply.code(400).send();
    }
    const result = await webhook(
      account.provider,
      await sales.credential(account),
      {
        body: req.body,
        query: req.query,
        header(name) {
          const value = req.headers[name];
          return typeof value === "string" ? value : "";
        },
      },
    );
    if (result === false) return reply.code(401).send();
    if (result) await sales.apply(account, result, true);
    return reply.code(200).send({ received: true });
  });
  return app;
}

export function guildMemberRoute(connection: Connection) {
  return Routes.guildMember(connection.guild_id, connection.user_id);
}
export function canManageGuild(
  roles: string[],
  guild: { id: string; owner_id: string },
  user: string,
  guildRoles: { id: string; permissions: string }[],
) {
  return (
    guild.owner_id === user ||
    guildRoles.some(
      (role) =>
        (role.id === guild.id || roles.includes(role.id)) &&
        (BigInt(role.permissions) &
          (PermissionFlagsBits.Administrator |
            PermissionFlagsBits.ManageGuild)) !==
          0n,
    )
  );
}
