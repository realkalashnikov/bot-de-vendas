import { providerNames, providers, type Provider } from "../../../database/store.js";
import { button, panel } from "../../ui.js";

export function main(active: Provider[], preferred: Provider | null) {
  return panel("Pagamentos", providers.map((provider) => `**${providerNames[provider]}** · ${active.includes(provider) ? (preferred === provider ? "padrão" : "ativo") : "inativo"}`).join("\n"),
    providers.map((provider) => [button(`payments:connect:${provider}`, `Conectar ${providerNames[provider]}`), ...(active.includes(provider) ? [button(`payments:default:${provider}`, "Definir padrão"), button(`payments:disable:${provider}`, "Desativar")] : [])]));
}
