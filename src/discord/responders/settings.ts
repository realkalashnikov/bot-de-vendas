import { z } from "zod";
import { menus } from "#menus";
import { input } from "#discord/input";
import { createResponder, privateReply } from "#discord";
import { commandMode, modes, UserError } from "#database/store";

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
];
