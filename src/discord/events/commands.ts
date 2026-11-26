import { Events } from "discord.js";
import { createEvent } from "#discord";

export default [
  createEvent(Events.ClientReady, async (bot, client) => {
    for (const guild of client.guilds.cache.keys()) {
      await bot
        .sync(guild, true)
        .catch(() => console.error(`Sincronização pendente para ${guild}.`));
    }
  }),
  createEvent(Events.GuildCreate, async (bot, guild) => {
    await bot.sync(guild.id, true);
  }),
];
