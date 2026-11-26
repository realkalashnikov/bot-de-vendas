import { readConfig, snowflake } from "#config";
import { openDatabase } from "#database";
import { Store } from "#database/store";

const guild = snowflake.safeParse(process.argv[2]);
if (!guild.success) throw new Error("Uso: npm run recover -- <guild-id>");
const db = await openDatabase(readConfig().database);
try {
  await new Store(db).setCommands(guild.data, (settings) => {
    const overrides = JSON.parse(settings.overrides);
    overrides.configuracoes = "slash";
    settings.overrides = JSON.stringify(overrides);
  });
  console.log(
    "Configurações restauradas para slash. Reinicie o bot para sincronizar.",
  );
} finally {
  await db.close();
}
