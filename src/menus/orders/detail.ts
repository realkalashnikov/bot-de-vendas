import { escapeMarkdown } from "discord.js";
import { providerNames, type Order } from "#database/store";
import { button, link, money, panel } from "#menus/ui";

const names = {
  creating: "Criando checkout",
  pending: "Aguardando pagamento",
  paid: "Pago",
  delivered: "Entregue",
  refunded: "Estornado",
  review: "Em revisão",
};

export function detail(order: Order, buyer: boolean, admin: boolean) {
  return panel(
    "Pedido",
    `**${escapeMarkdown(order.product_name)}** · ${money(order.cents)}\n${providerNames[order.provider]} · **${names[order.state]}**\nID: \`${order.id}\``,
    [
      [
        ...(buyer && order.checkout_url && order.state === "pending"
          ? [link(order.checkout_url, "Abrir checkout")]
          : []),
        ...(buyer && (order.state === "pending" || order.state === "creating")
          ? [button(`orders:refresh:${order.id}`, "Atualizar status")]
          : []),
        ...(admin && order.state === "paid"
          ? [button(`orders:deliver:${order.id}`, "Registrar entrega")]
          : []),
      ],
    ],
  );
}

export function list(orders: Order[], page: number, admin: boolean) {
  const entries = orders.slice(0, 5);
  return panel(
    admin ? "Pedidos do servidor" : "Meus pedidos",
    `${entries.map((order, index) => `**${index + 1}. ${escapeMarkdown(order.product_name)}** · ${money(order.cents)} · ${names[order.state]}`).join("\n") || "Nenhum pedido nesta página."}\n\nPágina ${page + 1}`,
    [
      entries.map((order, index) =>
        button(`orders:view:${order.id}`, `Ver ${index + 1}`),
      ),
      [
        ...(page
          ? [button(`orders:page:${page - 1}:${Number(admin)}`, "Anterior")]
          : []),
        ...(orders.length > 5
          ? [button(`orders:page:${page + 1}:${Number(admin)}`, "Próxima")]
          : []),
      ],
    ],
  );
}
