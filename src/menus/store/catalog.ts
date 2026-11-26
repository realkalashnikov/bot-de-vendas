import { escapeMarkdown } from "discord.js";
import type { Product } from "../../database/store.js";
import { button, money, panel } from "../ui.js";

export function catalog(products: Product[], page: number, admin = false) {
  const entries = products.slice(0, 5);
  const body = entries.map((product, index) => `**${index + 1}. ${escapeMarkdown(product.name)}** · ${money(product.cents)}${product.active ? "" : " · inativo"}\n${escapeMarkdown(product.description)}`).join("\n\n");
  const kind = admin ? "products" : "store";
  return panel(admin ? "Gerenciar produtos" : "Catálogo", `${body || "Nenhum produto nesta página."}\n\nPágina ${page + 1}`, [
    entries.map((product, index) => button(`${kind}:${admin ? "manage" : "buy"}:${product.id}`, `${admin ? "Editar" : "Comprar"} ${index + 1}`)),
    [...(admin ? [button("products:new", "Novo produto")] : []), ...(page ? [button(`${kind}:page:${page - 1}`, "Anterior")] : []),
      ...(products.length > 5 ? [button(`${kind}:page:${page + 1}`, "Próxima")] : [])],
  ]);
}
