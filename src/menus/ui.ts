import {
  brBuilder,
  createContainer,
  createLabel,
  createLinkButton,
  createModal,
  createRow,
  createTextInput,
  Separator,
} from "@magicyan/discord";
import { ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";

export const money = (cents: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    cents / 100,
  );

export function button(
  id: string,
  label: string,
  style = ButtonStyle.Secondary,
) {
  return new ButtonBuilder({ custom_id: id, label, style });
}

export const link = createLinkButton;

type Part =
  Parameters<typeof createContainer> extends [unknown, ...infer Parts]
    ? Parts[number]
    : never;

export function screen(title: string, ...body: Part[]) {
  const container = createContainer(
    0x5865f2,
    `# ${title}`,
    Separator.Default,
    ...body,
  );
  return {
    flags: MessageFlags.IsComponentsV2 as const,
    allowedMentions: { parse: [] as [] },
    components: [container],
  };
}

export function panel(
  title: string,
  description: string,
  rows: ButtonBuilder[][] = [],
) {
  const actions = rows
    .filter((row) => row.length)
    .map((row) => createRow(...row));
  return screen(
    title,
    description,
    ...(actions.length ? [Separator.Default, ...actions] : []),
  );
}

export function form(
  id: string,
  title: string,
  fields: {
    key: string;
    label: string;
    max: number;
    value?: string;
    optional?: boolean;
  }[],
) {
  const labels = fields.map((field) =>
    createLabel(
      field.label,
      createTextInput({
        customId: field.key,
        maxLength: field.max,
        value: field.value || undefined,
        required: !field.optional,
      }),
    ),
  );
  return createModal(id, title, ...labels);
}

export { brBuilder, createRow, Separator };
