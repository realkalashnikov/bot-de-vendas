import { Routes } from "discord.js";
import { readConfig, readSecrets } from "#config";
import { openDatabase } from "#database";
import { Store } from "#database/store";
import { Bot } from "#discord";
import { Sales } from "#sales";
import { canManageGuild, createServer, guildMemberRoute } from "#server";

async function main() {
  const config = readConfig();
  const secrets = readSecrets();
  const db = await openDatabase(config.database);
  const store = new Store(db);
  const sales = new Sales(store, config.http.publicUrl, secrets.credentialKey);
  const bot = new Bot(config, store, sales, secrets);
  const server = createServer(config, secrets, sales, async (connection) => {
    try {
      const [guild, member, roles] = await Promise.all([
        bot.client.rest.get(Routes.guild(connection.guild_id)) as Promise<{
          id: string;
          owner_id: string;
        }>,
        bot.client.rest.get(guildMemberRoute(connection)) as Promise<{
          roles: string[];
        }>,
        bot.client.rest.get(Routes.guildRoles(connection.guild_id)) as Promise<
          { id: string; permissions: string }[]
        >,
      ]);
      return canManageGuild(member.roles, guild, connection.user_id, roles);
    } catch {
      return false;
    }
  });
  let notifying: Promise<void> | undefined;
  const notifications = setInterval(() => {
    if (notifying || !bot.client.isReady()) return;
    notifying = sales
      .notify(async (buyer, guild, order) => {
        const user = await bot.client.users.fetch(buyer);
        await user.send({
          content: `Pagamento confirmado para o pedido \`${order}\`. Consulte seus pedidos no servidor \`${guild}\`.`,
          nonce: order.replaceAll("-", "").slice(0, 25),
          enforceNonce: true,
          allowedMentions: { parse: [] },
        });
      })
      .catch(() => console.error("Falha ao processar confirmações pendentes."))
      .finally(() => {
        notifying = undefined;
      });
  }, 5000);
  async function close() {
    clearInterval(notifications);
    await notifying;
    await server.close();
    await bot.client.destroy();
    await db.close();
  }
  try {
    await sales.separateLegacySandboxAccounts();
    await bot.start();
    await server.listen({ host: config.http.host, port: config.http.port });
    console.log(`Bot conectado; HTTP na porta ${config.http.port}.`);
    for (const signal of ["SIGINT", "SIGTERM"])
      process.once(
        signal,
        () =>
          void close().catch(() => {
            process.exitCode = 1;
          }),
      );
  } catch (error) {
    await close();
    throw error;
  }
}

await main().catch((error: unknown) => {
  // Validações e erros HTTP podem incluir segredos. Não imprima o objeto de erro.
  console.error(
    typeof error === "object" &&
      error &&
      "code" in error &&
      error.code === "ENOENT"
      ? "Crie config.json a partir de config.example.json."
      : "Falha ao iniciar. Confira config.json, variáveis do ambiente, acesso ao banco, porta HTTP e token do Discord.",
  );
  process.exitCode = 1;
});
