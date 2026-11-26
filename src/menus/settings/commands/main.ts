import {
  createLabel,
  createModal,
  createRadioGroup,
  createSection,
  createTextInput,
} from "@magicyan/discord";
import { ButtonStyle } from "discord.js";
import { commandMode, type Mode, type Settings } from "#database/store";
import { brBuilder, button, createRow, screen, Separator } from "#menus/ui";

const labels: Record<Mode, string> = {
  slash: "Só slash (/)",
  prefix: "Só prefixo",
  both: "Slash e prefixo",
};

const names: Record<string, string> = {
  configuracoes: "Configurações",
  loja: "Loja",
  pedidos: "Pedidos",
  produtos: "Produtos",
};

export function main(
  settings: Settings,
  commands: string[],
  prefixEnabled: boolean,
) {
  const overrides: Partial<Record<string, Mode>> = JSON.parse(
    settings.overrides,
  );
  const status =
    settings.command_revision === settings.synced_revision
      ? "Comandos slash sincronizados."
      : "Sincronização dos comandos slash pendente.";
  const summary = createSection(
    brBuilder(
      "### Padrão do servidor",
      `**${prefixEnabled ? labels[settings.mode] : labels.slash}** · Prefixo: \`${settings.prefix}\``,
      "-# Vale para todos os comandos sem regra própria.",
    ),
    button("settings:edit:default", "Editar padrão", ButtonStyle.Primary),
  );
  const rules = commands.map((name) => {
    const effective = prefixEnabled
      ? labels[commandMode(settings, name)]
      : labels.slash;
    const source = overrides[name]
      ? "Regra própria"
      : "Usa o padrão do servidor";
    return createSection(
      brBuilder(
        `**${names[name] ?? name}** · \`/${name}\``,
        `${effective} · ${source}`,
      ),
      button(`settings:edit:${name}`, "Editar regra"),
    );
  });
  const footer = brBuilder(
    `-# ${status}`,
    !prefixEnabled &&
      "-# Comandos por prefixo estão desativados nesta instalação.",
  );
  return screen(
    "Comandos",
    summary,
    Separator.Default,
    "### Regras por comando",
    ...rules,
    Separator.Default,
    footer,
    createRow(button("settings:sync", "Sincronizar slash")),
  );
}

export function edit(settings: Settings, name: string, prefixEnabled: boolean) {
  const root = name === "default";
  const overrides: Partial<Record<string, Mode>> = JSON.parse(
    settings.overrides,
  );
  const values = prefixEnabled
    ? (["slash", "prefix", "both"] as const)
    : (["slash"] as const);
  const selected = root ? settings.mode : (overrides[name] ?? "inherit");
  const options = [
    ...values.map((value) => ({
      label: labels[value],
      value,
      default: value === selected || (!prefixEnabled && selected !== "inherit"),
    })),
    ...(!root
      ? [
          {
            label: "Usar o padrão do servidor",
            description: "Acompanha as mudanças no padrão do servidor.",
            value: "inherit",
            default: selected === "inherit",
          },
        ]
      : []),
  ];
  // O Discord exige pelo menos duas opções em um grupo de opções.
  const fields =
    options.length > 1
      ? [
          createLabel(
            "Como chamar o comando",
            createRadioGroup({ customId: "mode", required: true, options }),
          ),
        ]
      : [];
  if (root)
    fields.push(
      createLabel(
        "Prefixo do servidor",
        "Use de 1 a 5 símbolos, como ! ou ?.",
        createTextInput({
          customId: "prefix",
          maxLength: 5,
          value: settings.prefix,
          required: true,
        }),
      ),
    );
  return createModal(
    `settings:save:${name}`,
    root ? "Editar padrão do servidor" : `Editar ${names[name] ?? name}`,
    ...fields,
  );
}
