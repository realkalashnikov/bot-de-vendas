import { ApplicationCommandOptionType } from "discord.js";
import { z } from "zod";
import { menus } from "#menus";
import { UserError } from "#database/store";
import { button, panel } from "#menus/ui";
import { createCommand } from "#discord";

export default [
  createCommand({
    data: {
      name: "configuracoes",
      description: "Configura a loja e os provedores",
    },
    admin: true,
    async run(ctx) {
      await ctx.respond(
        panel("Configurações", "Abra o painel privado para editar a loja.", [
          [button("settings:open", "Abrir configurações")],
        ]),
      );
    },
  }),
  createCommand({
    data: { name: "produtos", description: "Gerencia os produtos do servidor" },
    admin: true,
    async run(ctx) {
      await ctx.respond(
        panel("Produtos", "Abra o painel privado para gerenciar o catálogo.", [
          [button("products:page:0", "Gerenciar produtos")],
        ]),
      );
    },
  }),
  createCommand({
    data: {
      name: "loja",
      description: "Abre o catálogo da loja",
      options: [
        {
          name: "publicar",
          description: "Publica o catálogo no canal (administrador)",
          type: ApplicationCommandOptionType.Boolean,
        },
      ],
    },
    async run(ctx, bot) {
      if (ctx.args[0] === "publicar" && !ctx.admin)
        throw new UserError(
          "Você precisa da permissão Gerenciar Servidor para publicar o catálogo.",
        );
      await bot.store.settings(ctx.guild.id);
      const payload = menus.store.catalog(
        await bot.store.products(ctx.guild.id, false, 0),
        0,
      );
      if (ctx.args[0] === "publicar") await ctx.publish(payload);
      else await ctx.respond(payload);
    },
  }),
  createCommand({
    data: {
      name: "pedidos",
      description: "Consulta pedidos da loja",
      options: [
        {
          name: "acao",
          description: "Escopo da lista",
          type: ApplicationCommandOptionType.String,
          choices: [
            { name: "Meus pedidos", value: "meus" },
            { name: "Todos (administrador)", value: "todos" },
          ],
        },
        {
          name: "id",
          description: "ID de um pedido específico",
          type: ApplicationCommandOptionType.String,
        },
      ],
    },
    async run(ctx) {
      const [action, id] = ctx.args;
      if (id && !z.uuid().safeParse(id).success)
        throw new UserError("Informe o ID completo do pedido.");
      if (action === "todos" && !ctx.admin)
        throw new UserError("Você precisa da permissão Gerenciar Servidor.");
      await ctx.respond(
        panel(
          "Pedidos",
          "Abra o painel privado. Os dados do pedido aparecem apenas para você.",
          [
            [
              id
                ? button(`orders:view:${id}`, "Ver pedido")
                : button(
                    `orders:page:0:${Number(action === "todos")}`,
                    "Abrir pedidos",
                  ),
            ],
          ],
        ),
      );
    },
  }),
];
