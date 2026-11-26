import { escapeMarkdown } from "discord.js";
import { providerNames, type Product, type Provider } from "#database/store";
import { button, money, panel } from "#menus/ui";

export function checkout(
  product: Product,
  available: Provider[],
  preferred: Provider | null,
) {
  return panel(
    "Escolha o provedor",
    `**${escapeMarkdown(product.name)}** · ${money(product.cents)}\n${available.length ? "O checkout abre no site do provedor." : "Nenhum provedor está ativo."}`,
    [
      available.map((provider) =>
        button(
          `store:pay:${product.id}:${provider}:${product.cents}`,
          `${providerNames[provider]}${preferred === provider ? " (padrão)" : ""}`,
        ),
      ),
    ],
  );
}
