import { escapeMarkdown } from "discord.js";
import { createSection } from "@magicyan/discord";
import { providerNames, type Product, type Provider } from "#database/store";
import { brBuilder, button, money, screen, Separator } from "#menus/ui";

export function checkout(
  product: Product,
  available: Provider[],
  preferred: Provider | null,
) {
  const summary = brBuilder(
    `### ${escapeMarkdown(product.name)}`,
    `**${money(product.cents)}**`,
    available.length
      ? "-# Você paga no site oficial do provedor escolhido."
      : "Nenhum provedor está ativo.",
  );
  const choices = [...available]
    .sort((a, b) => Number(b === preferred) - Number(a === preferred))
    .map((provider) =>
      createSection(
        brBuilder(
          `**${providerNames[provider]}**`,
          preferred === provider && "-# Padrão da loja",
        ),
        button(
          `store:pay:${product.id}:${provider}:${product.cents}`,
          `Pagar com ${providerNames[provider]}`,
        ),
      ),
    );
  return screen(
    "Escolha como pagar",
    summary,
    ...(choices.length ? [Separator.Default, ...choices] : []),
  );
}
