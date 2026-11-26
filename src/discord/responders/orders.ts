import { z } from "zod";
import { menus } from "#menus";
import { input } from "#discord/input";
import { createResponder, isAdmin, privateReply } from "#discord";
import { UserError } from "#database/store";
import { pageSchema } from "#discord/input";
const uuid = z.uuid();

export default [
  createResponder({
    key: "orders:page",
    async run(i, bot, [value, scope]) {
      const page = input(pageSchema, value);
      const all = scope === "1";
      if (all && !isAdmin(i))
        throw new UserError("Você precisa da permissão Gerenciar Servidor.");
      await i.reply(
        privateReply(
          menus.orders.list(
            await bot.store.orders(i.guildId!, all ? null : i.user.id, page),
            page,
            all,
          ),
        ),
      );
    },
  }),
  ...["view", "refresh", "deliver"].map((action) =>
    createResponder({
      key: `orders:${action}`,
      admin: action === "deliver",
      async run(i, bot, [value]) {
        const id = input(uuid, value);
        const order = await bot.store.order(i.guildId!, id);
        const admin = isAdmin(i);
        const buyer = order?.buyer_id === i.user.id;
        if (!order || order.sandbox_test || (!admin && !buyer))
          throw new UserError("Pedido não encontrado.");
        if (action === "deliver")
          await bot.store.deliver(i.guildId!, id, i.user.id);
        if (action === "refresh") {
          await i.deferReply({ flags: "Ephemeral" });
          await i.editReply(
            menus.orders.detail(await bot.sales.refresh(order), buyer, admin),
          );
        } else {
          await i.reply(
            privateReply(
              menus.orders.detail(
                action === "deliver"
                  ? (await bot.store.order(i.guildId!, id))!
                  : order,
                buyer,
                admin,
              ),
            ),
          );
        }
      },
    }),
  ),
];
