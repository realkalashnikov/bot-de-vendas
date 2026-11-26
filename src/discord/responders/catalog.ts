import { z } from "zod";
import { menus } from "#menus";
import { input } from "#discord/input";
import { createResponder, isAdmin, privateReply } from "#discord";
import { providers, UserError } from "#database/store";
import { button, panel } from "#menus/ui";
import { pageSchema } from "#discord/input";
const uuid = z.uuid();
const providerSchema = z.enum(providers);
const productSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(180),
  cents: z
    .string()
    .regex(/^\d{3,8}$/)
    .transform(Number)
    .pipe(z.number().min(100)),
});

export default [
  ...["store", "products"].map((kind) =>
    createResponder({
      key: `${kind}:page`,
      admin: kind === "products",
      async run(i, bot, [value]) {
        const page = input(pageSchema, value);
        await i.reply(
          privateReply(
            menus.store.catalog(
              await bot.store.products(i.guildId!, kind === "products", page),
              page,
              kind === "products",
            ),
          ),
        );
      },
    }),
  ),
  createResponder({
    key: "products:new",
    admin: true,
    async run(i) {
      if (i.isButton()) await i.showModal(menus.store.editor());
    },
  }),
  createResponder({
    key: "products:manage",
    admin: true,
    async run(i, bot, [value]) {
      const product = await bot.store.product(i.guildId!, input(uuid, value));
      if (!product) throw new UserError("Produto não encontrado.");
      await i.reply(
        privateReply(
          panel("Editar produto", `ID: \`${product.id}\``, [
            [
              button(`products:edit:${product.id}`, "Editar"),
              button(
                `products:toggle:${product.id}:${Number(!product.active)}`,
                product.active ? "Desativar" : "Ativar",
              ),
            ],
          ]),
        ),
      );
    },
  }),
  createResponder({
    key: "products:edit",
    admin: true,
    async run(i, bot, [value]) {
      if (!i.isButton()) return;
      const product = await bot.store.product(i.guildId!, input(uuid, value));
      if (!product) throw new UserError("Produto não encontrado.");
      await i.showModal(menus.store.editor(product));
    },
  }),
  createResponder({
    key: "products:toggle",
    admin: true,
    async run(i, bot, [value, active]) {
      await bot.store.toggleProduct(
        i.guildId!,
        input(uuid, value),
        input(z.enum(["0", "1"]), active) === "1",
      );
      await i.reply(
        privateReply(
          panel(
            "Produto atualizado",
            "O catálogo reflete a nova disponibilidade ao abrir a próxima tela.",
          ),
        ),
      );
    },
  }),
  createResponder({
    key: "products:save",
    admin: true,
    async run(i, bot, [value]) {
      if (!i.isModalSubmit()) return;
      const product = input(
        productSchema,
        Object.fromEntries(
          ["name", "description", "cents"].map((key) => [
            key,
            i.fields.getTextInputValue(key),
          ]),
        ),
        "Informe um nome e um preço válido a partir de 100 centavos.",
      );
      const id = await bot.store.saveProduct(
        i.guildId!,
        product,
        value === "new" ? undefined : input(uuid, value),
      );
      await i.reply(privateReply(panel("Produto salvo", `ID: \`${id}\``)));
    },
  }),
  createResponder({
    key: "store:buy",
    async run(i, bot, [value]) {
      const product = await bot.store.product(i.guildId!, input(uuid, value));
      if (!product?.active) throw new UserError("Produto indisponível.");
      const routes = await bot.store.routes(i.guildId!);
      const { default_provider } = await bot.store.settings(i.guildId!);
      await i.reply(
        privateReply(
          menus.store.checkout(
            product,
            routes.map((route) => route.provider),
            default_provider,
          ),
        ),
      );
    },
  }),
  createResponder({
    key: "store:pay",
    async run(i, bot, [value, provider, cents]) {
      await i.deferReply({ flags: "Ephemeral" });
      const order = await bot.sales.start(
        i.guildId!,
        i.user.id,
        input(uuid, value),
        input(providerSchema, provider),
        input(z.coerce.number().int().min(100).max(99999999), cents),
        i.id,
      );
      await i.editReply(menus.orders.detail(order, true, isAdmin(i)));
    },
  }),
];
