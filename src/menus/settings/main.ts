import { createSection } from "@magicyan/discord";
import { brBuilder, button, screen, Separator } from "#menus/ui";

export function main() {
  const commands = createSection(
    brBuilder(
      "### Comandos",
      "Escolha como os comandos serão chamados neste servidor.",
    ),
    button("settings:commands", "Configurar comandos"),
  );
  const payments = createSection(
    brBuilder(
      "### Pagamentos",
      "Conecte suas contas e escolha o provedor padrão da loja.",
    ),
    button("settings:payments", "Configurar pagamentos"),
  );
  return screen("Configurações da loja", commands, Separator.Default, payments);
}
