import { button, panel } from "../ui.js";

export function main() {
  return panel("Configurações da loja", "Gerencie a entrada dos comandos e as contas de pagamento deste servidor.",
    [[button("settings:commands", "Comandos"), button("settings:payments", "Pagamentos")]]);
}
