import { brBuilder, button, link, money, panel } from "#menus/ui";
import { providerNames, type Order } from "#database/store";

const guides = {
  mercadopago:
    "https://www.mercadopago.com.br/developers/pt/docs/checkout-pro/integration-test/test-purchases",
  stripe: "https://docs.stripe.com/testing?locale=pt-BR#cards",
  abacatepay:
    "https://docs.abacatepay.com/pages/comecar/modo-teste#simular-pagamentos",
};

const instructions = {
  mercadopago:
    "Entre com o comprador de teste do Mercado Pago e use um cartão de teste.",
  stripe:
    "Use o cartão de teste `4242 4242 4242 4242`, uma validade futura e um CVC de três dígitos.",
  abacatepay:
    "Na página da AbacatePay, clique em **Simular Pagamento** no ambiente de teste.",
};

export function testCheckout(order: Order) {
  const status = order.webhook_confirmed_at
    ? "**Teste concluído.** O pagamento simulado foi confirmado por webhook."
    : order.state === "paid"
      ? "**Pagamento encontrado.** Aguardando a notificação automática do provedor (webhook)."
      : order.state === "review" || order.state === "refunded"
        ? "**Teste encerrado.** Volte ao painel de pagamentos para iniciar outro."
        : order.checkout_url
          ? "**Aguardando pagamento simulado.**"
          : "**Aguardando o link de pagamento.** Atualize para consultar o provedor.";
  const checkout =
    order.state === "pending" && order.checkout_url
      ? [link(order.checkout_url, "Abrir página de teste")]
      : [];
  return panel(
    `Teste · ${providerNames[order.provider]}`,
    brBuilder(
      `Valor simulado: **${money(order.cents)}**`,
      "-# Sem cobrança real, sem venda no catálogo e sem entrega.",
      "",
      status,
      "",
      instructions[order.provider],
    ),
    [
      [...checkout, link(guides[order.provider], "Como simular")],
      [button(`payments:teststatus:${order.id}`, "Atualizar teste")],
    ],
  );
}
