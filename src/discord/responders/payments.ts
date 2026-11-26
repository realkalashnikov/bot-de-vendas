import { z } from "zod";
import { menus } from "#menus";
import { input } from "#discord/input";
import { createResponder, privateReply } from "#discord";
import { providers, UserError } from "#database/store";
import { link, panel } from "#menus/ui";
const providerSchema = z.enum(providers);

export default [
  ...["settings:payments", "payments:default", "payments:disable"].map((key) =>
    createResponder({
      key,
      admin: true,
      async run(i, bot, [value]) {
        if (key === "payments:default")
          await bot.store.defaultProvider(
            i.guildId!,
            input(providerSchema, value),
          );
        if (key === "payments:disable")
          await bot.store.disableProvider(
            i.guildId!,
            input(providerSchema, value),
          );
        const routes = await bot.store.routes(i.guildId!);
        const { default_provider } = await bot.store.settings(i.guildId!);
        await i.reply(
          privateReply(
            menus.settings.payments.main(
              routes.map((route) => route.provider),
              default_provider,
              (await bot.store.sandboxRoutes(i.guildId!)).map(
                (route) => route.provider,
              ),
            ),
          ),
        );
      },
    }),
  ),
  createResponder({
    key: "payments:test",
    admin: true,
    async run(i, bot, [value]) {
      await i.deferReply({ flags: "Ephemeral" });
      const order = await bot.sales.sandbox(
        i.guildId!,
        i.user.id,
        input(providerSchema, value),
        i.id,
      );
      await i.editReply(menus.settings.payments.testCheckout(order));
    },
  }),
  createResponder({
    key: "payments:teststatus",
    admin: true,
    async run(i, bot, [value]) {
      await i.deferReply({ flags: "Ephemeral" });
      const order = await bot.store.order(i.guildId!, input(z.uuid(), value));
      if (!order?.sandbox_test || order.buyer_id !== i.user.id)
        throw new UserError("Teste não encontrado.");
      await i.editReply(
        menus.settings.payments.testCheckout(await bot.sales.refresh(order)),
      );
    },
  }),
  createResponder({
    key: "payments:connect",
    admin: true,
    async run(i, bot, [value]) {
      const url = await bot.sales.connection(
        i.guildId!,
        i.user.id,
        input(providerSchema, value),
      );
      await i.reply(
        privateReply(
          panel(
            "Conectar conta",
            "Confirme sua identidade no Discord e conclua a configuração HTTPS em até 10 minutos.",
            [[link(url, "Conectar conta")]],
          ),
        ),
      );
    },
  }),
];
