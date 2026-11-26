import { providerNames, providers, type Provider } from "#database/store";
import { createSection } from "@magicyan/discord";
import { brBuilder, button, createRow, screen, Separator } from "#menus/ui";

export function main(active: Provider[], preferred: Provider | null) {
  const accounts = providers.flatMap((provider, index) => {
    const connected = active.includes(provider);
    const status = connected
      ? preferred === provider
        ? "Ativo · Padrão da loja"
        : "Ativo"
      : "Inativo";
    const section = createSection(
      brBuilder(`### ${providerNames[provider]}`, `-# ${status}`),
      button(
        `payments:connect:${provider}`,
        `Conectar ${providerNames[provider]}`,
      ),
    );
    const controls = connected
      ? [
          createRow(
            ...(preferred === provider
              ? []
              : [
                  button(`payments:default:${provider}`, "Definir como padrão"),
                ]),
            button(`payments:disable:${provider}`, "Desativar"),
          ),
        ]
      : [];
    return [...(index ? [Separator.Default] : []), section, ...controls];
  });
  return screen(
    "Pagamentos",
    "Escolha quais contas aceitam novos pedidos. Os pedidos existentes continuam ligados à conta original.",
    Separator.Default,
    ...accounts,
  );
}
