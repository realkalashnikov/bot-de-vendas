import { commandMode, type Settings } from "../../../database/store.js";
import { button, form, panel } from "../../ui.js";

export function main(settings: Settings, names: string[], prefixEnabled: boolean) {
  const status = settings.command_revision === settings.synced_revision ? "Slash sincronizado." : "Sincronização slash pendente.";
  return panel("Comandos", `Prefixo: ${settings.prefix}\nPadrão: **${settings.mode}**\n${status}\n${prefixEnabled ? "Prefixo disponível." : "Prefixo desabilitado no deploy."}\n\n${names.map((name) => `**${name}**: ${commandMode(settings, name)}`).join("\n")}`,
    [[button("settings:edit", "Editar regra"), button("settings:sync", "Sincronizar slash")]]);
}

export function edit(settings: Settings) {
  return form("settings:save", "Editar regra de comando", [
    { key: "command", label: "Comando raiz (vazio para padrão)", max: 32, optional: true },
    { key: "mode", label: "slash, prefix, both ou inherit", max: 7, value: settings.mode },
    { key: "prefix", label: "Novo prefixo (opcional)", max: 5, optional: true },
  ]);
}
