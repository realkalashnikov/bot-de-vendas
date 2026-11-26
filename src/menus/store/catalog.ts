import { createSection } from "@magicyan/discord";
import { ButtonStyle, escapeMarkdown } from "discord.js";
import type { Product } from "#database/store";
import {
  brBuilder,
  button,
  createRow,
  money,
  screen,
  Separator,
} from "#menus/ui";

export function catalog(products: Product[], page: number, admin = false) {
  const entries = products.slice(0, 5);
  const kind = admin ? "products" : "store";
  const sections = entries.flatMap((product, index) => {
    const title = `### ${index + 1}. ${escapeMarkdown(product.name)}`;
    const description = brBuilder(
      title,
      `**${money(product.cents)}**${product.active ? "" : " · Inativo"}`,
      product.description && escapeMarkdown(product.description),
    );
    const action = button(
      `${kind}:${admin ? "manage" : "buy"}:${product.id}`,
      `${admin ? "Editar" : "Comprar"} ${index + 1}`,
      admin ? ButtonStyle.Secondary : ButtonStyle.Primary,
    );
    return [
      ...(index ? [Separator.Default] : []),
      createSection(description, action),
    ];
  });
  const controls = [
    ...(admin
      ? [button("products:new", "Novo produto", ButtonStyle.Primary)]
      : []),
    ...(page ? [button(`${kind}:page:${page - 1}`, "Anterior")] : []),
    ...(products.length > 5
      ? [button(`${kind}:page:${page + 1}`, "Próxima")]
      : []),
  ];
  return screen(
    admin ? "Gerenciar produtos" : "Catálogo",
    ...(sections.length ? sections : ["Nenhum produto nesta página."]),
    Separator.Default,
    `-# Página ${page + 1}`,
    ...(controls.length ? [createRow(...controls)] : []),
  );
}
