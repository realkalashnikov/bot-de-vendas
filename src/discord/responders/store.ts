import { menus } from "#menus";
import { z } from "zod";
import { commandMode, modes, providers, UserError } from "#database/store";
import { button, link, panel } from "#menus/ui";
import { createResponder, isAdmin, privateReply } from "#discord";

const uuid = z.uuid();
const pageSchema = z.coerce.number().int().min(0).max(10000);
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

function input<T>(
  schema: z.ZodType<T>,
  value: unknown,
  message = "Dados inválidos.",
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new UserError(message);
  return parsed.data;
}

export default [
  createResponder({
    key: "settings:open",
    admin: true,
    async run(i) {
      await i.reply(privateReply(menus.settings.main()));
    },
  }),
  ...["commands", "sync"].map((action) =>
    createResponder({
      key: `settings:${action}`,
      admin: true,
      async run(i, bot) {
        await i.deferReply({ flags: "Ephemeral" });
        if (action === "sync") await bot.sync(i.guildId!, true).catch(() => {});
        await i.editReply(
          menus.settings.commands.main(
            await bot.store.settings(i.guildId!),
            [...bot.commands.keys()],
            bot.config.prefixEnabled,
          ),
        );
      },
    }),
  ),
  createResponder({
    key: "settings:edit",
    admin: true,
    async run(i, bot, [name]) {
      if (!i.isButton()) return;
      if (name !== "default" && !bot.commands.has(name))
        throw new UserError("Comando desconhecido.");
      await i.showModal(
        menus.settings.commands.edit(
          await bot.store.settings(i.guildId!),
          name,
          bot.config.prefixEnabled,
        ),
      );
    },
  }),
  createResponder({
    key: "settings:save",
    admin: true,
    async run(i, bot, [target]) {
      if (!i.isModalSubmit()) return;
      const name = target === "default" ? "" : target;
      const mode = input(
        z.enum([...modes, "inherit"]),
        !name && !bot.config.prefixEnabled
          ? "slash"
          : i.fields.getRadioGroup("mode"),
        "Escolha um modo válido.",
      );
      const prefix = name ? "" : i.fields.getTextInputValue("prefix").trim();
      if (name && !bot.commands.has(name))
        throw new UserError("Comando raiz desconhecido.");
      if (!name && mode === "inherit")
        throw new UserError("Escolha um modo para o padrão do servidor.");
      if (!bot.config.prefixEnabled && mode !== "slash" && mode !== "inherit")
        throw new UserError(
          "O prefixo precisa ser habilitado no deploy e no Discord Developer Portal.",
        );
      if (prefix && !/^[!?.$%&+~_-]{1,5}$/.test(prefix))
        throw new UserError("Use de 1 a 5 símbolos: ! ? . $ % & + ~ _ -");
      await i.deferReply({ flags: "Ephemeral" });
      await bot.store.setCommands(i.guildId!, (settings) => {
        const overrides = JSON.parse(settings.overrides);
        if (name && mode === "inherit") delete overrides[name];
        else if (name) overrides[name] = mode;
        else if (mode !== "inherit") settings.mode = mode;
        settings.overrides = JSON.stringify(overrides);
        if (prefix) settings.prefix = prefix;
        if (
          !bot.config.prefixEnabled &&
          commandMode(settings, "configuracoes") === "prefix"
        )
          throw new UserError(
            "Essa combinação bloqueia o acesso a configurações.",
          );
      });
      await bot.sync(i.guildId!).catch(() => {});
      await i.editReply(
        menus.settings.commands.main(
          await bot.store.settings(i.guildId!),
          [...bot.commands.keys()],
          bot.config.prefixEnabled,
        ),
      );
    },
  }),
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
            ),
          ),
        );
      },
    }),
  ),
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
        if (!order || (!admin && !buyer))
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
