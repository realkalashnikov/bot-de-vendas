import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, ModalBuilder, TextDisplayBuilder, TextInputBuilder, TextInputStyle } from "discord.js";

export const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

export function text(value: string) {
  return new TextDisplayBuilder({ content: value });
}

export function button(id: string, label: string) {
  return new ButtonBuilder({ custom_id: id, label, style: ButtonStyle.Secondary });
}

export function link(url: string, label: string) {
  return new ButtonBuilder({ url, label, style: ButtonStyle.Link });
}

export function panel(title: string, description: string, rows: ButtonBuilder[][] = []) {
  return {
    flags: MessageFlags.IsComponentsV2 as const,
    allowedMentions: { parse: [] as [] },
    components: [new ContainerBuilder().addTextDisplayComponents(text(`## ${title}\n${description}`))
      .addActionRowComponents(...rows.filter((row) => row.length).map((row) => new ActionRowBuilder<ButtonBuilder>({ components: row })))],
  };
}

export function form(id: string, title: string, fields: { key: string; label: string; max: number; value?: string; optional?: boolean }[]) {
  return new ModalBuilder({ custom_id: id, title }).addComponents(...fields.map((field) => new ActionRowBuilder<TextInputBuilder>({
    components: [new TextInputBuilder({ custom_id: field.key, label: field.label, max_length: field.max,
      style: TextInputStyle.Short, value: field.value || undefined, required: !field.optional })],
  })));
}
