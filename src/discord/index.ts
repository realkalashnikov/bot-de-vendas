import { readdir } from "node:fs/promises";
import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits,
  Routes,
} from "discord.js";
import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
  ClientEvents,
  Guild,
  InteractionReplyOptions,
  Message,
  ModalSubmitInteraction,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from "discord.js";
import type { Config, Secrets } from "#config";
import {
  commandMode,
  Store,
  UserError,
  type Order,
  type Provider,
} from "#database/store";
import { panel } from "#menus/ui";

export type OrderServices = {
  sandbox(
    guild: string,
    user: string,
    provider: Provider,
    request: string,
  ): Promise<Order>;
  start(
    guild: string,
    buyer: string,
    product: string,
    provider: Provider,
    cents: number,
    request: string,
  ): Promise<Order>;
  refresh(order: Order): Promise<Order>;
  connection(guild: string, user: string, provider: Provider): Promise<string>;
};
type Payload = ReturnType<typeof panel>;
type Context = {
  guild: Guild;
  user: string;
  id: string;
  admin: boolean;
  respond(payload: Payload): Promise<void>;
  publish(payload: Payload): Promise<void>;
  args: string[];
};
type Command = {
  data: RESTPostAPIChatInputApplicationCommandsJSONBody;
  admin?: boolean;
  run(ctx: Context, bot: Bot): Promise<void>;
};
type Responder = {
  key: string;
  admin?: boolean;
  run(
    interaction: ButtonInteraction | ModalSubmitInteraction,
    bot: Bot,
    args: string[],
  ): Promise<void>;
};
type Event = { attach(bot: Bot): void };

export const createCommand = (command: Command) => command;
export const createResponder = (responder: Responder) => responder;
export function createEvent<K extends keyof ClientEvents>(
  name: K,
  run: (bot: Bot, ...args: ClientEvents[K]) => Promise<void>,
): Event {
  return {
    attach(bot) {
      bot.client.on(
        name,
        (...args) =>
          void run(bot, ...args).catch(() =>
            console.error(`Falha no evento ${name}.`),
          ),
      );
    },
  };
}

async function load<T>(directory: string): Promise<T[]> {
  const base = new URL(`./${directory}/`, import.meta.url);
  const files = await readdir(base, { recursive: true });
  const modules = await Promise.all(
    files
      .filter((file) => file.endsWith(".js"))
      .sort()
      .map((file) => import(new URL(file.replaceAll("\\", "/"), base).href)),
  );
  return modules.flatMap((module) => module.default ?? []);
}

export const privateReply = (payload: Payload): InteractionReplyOptions => ({
  ...payload,
  flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
});
export const isAdmin = (
  interaction:
    ButtonInteraction | ModalSubmitInteraction | ChatInputCommandInteraction,
) =>
  interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ?? false;

export class Bot {
  readonly client: Client;
  commands = new Map<string, Command>();
  private readonly syncs = new Map<string, Promise<void>>();

  constructor(
    readonly config: Config,
    readonly store: Store,
    readonly sales: OrderServices,
    readonly secrets: Secrets,
  ) {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        ...(config.prefixEnabled
          ? [GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
          : []),
      ],
    });
    this.client.on(Events.Error, () =>
      console.error("Falha na conexão com Discord."),
    );
  }

  async sync(guild: string, force = false) {
    const previous = this.syncs.get(guild) ?? Promise.resolve();
    const current = previous
      .catch(() => {})
      .then(async () => {
        const settings = await this.store.settings(guild);
        if (!force && settings.command_revision === settings.synced_revision)
          return;
        const body = [...this.commands.values()]
          .filter(
            ({ data }) =>
              !this.config.prefixEnabled ||
              commandMode(settings, data.name) !== "prefix",
          )
          .map(({ data, admin }) => ({
            ...data,
            default_member_permissions: admin
              ? PermissionFlagsBits.ManageGuild.toString()
              : undefined,
          }));
        await this.client.rest.put(
          Routes.applicationGuildCommands(this.config.applicationId, guild),
          { body },
        );
        await this.store.setSynced(guild, settings.command_revision);
      });
    this.syncs.set(guild, current);
    try {
      await current;
    } finally {
      if (this.syncs.get(guild) === current) this.syncs.delete(guild);
    }
  }

  async start() {
    const [commands, responders, events] = await Promise.all([
      load<Command>("commands"),
      load<Responder>("responders"),
      load<Event>("events"),
    ]);
    this.commands = new Map(
      commands.map((command) => [command.data.name, command]),
    );
    const components = new Map(
      responders.map((responder) => [responder.key, responder]),
    );
    if (
      this.commands.size !== commands.length ||
      components.size !== responders.length
    ) {
      throw new Error(
        "Há comandos ou responders com identificadores duplicados.",
      );
    }
    for (const event of events) event.attach(this);
    this.client.on(Events.InteractionCreate, async (interaction) => {
      if (!interaction.inGuild() || !interaction.guild) return;
      try {
        if (interaction.isChatInputCommand()) await this.slash(interaction);
        else if (interaction.isButton() || interaction.isModalSubmit()) {
          const [group, action, ...args] = interaction.customId.split(":");
          const responder = components.get(`${group}:${action}`);
          if (!responder) return;
          if (responder.admin && !isAdmin(interaction))
            throw new UserError(
              "Você precisa da permissão Gerenciar Servidor.",
            );
          await responder.run(interaction, this, args);
        }
      } catch (error) {
        if (!(
          interaction.isChatInputCommand() ||
          interaction.isButton() ||
          interaction.isModalSubmit()
        ))
          return;
        const payload = privateReply(
          panel(
            "Aviso",
            error instanceof UserError
              ? error.message
              : "Não foi possível concluir a ação. Tente novamente.",
          ),
        );
        if (!(error instanceof UserError))
          console.error(`Falha na interação ${interaction.id}.`);
        await (
          interaction.deferred && !interaction.replied
            ? interaction.editReply(
                panel(
                  "Aviso",
                  error instanceof UserError
                    ? error.message
                    : "Não foi possível concluir a ação. Consulte seus pedidos antes de tentar novamente.",
                ),
              )
            : interaction.replied
              ? interaction.followUp(payload)
              : interaction.reply(payload)
        ).catch(() => {});
      }
    });
    if (this.config.prefixEnabled)
      this.client.on(
        Events.MessageCreate,
        (message) =>
          void this.prefix(message).catch(() =>
            console.error(`Falha no comando ${message.id}.`),
          ),
      );
    const application = (await this.client.rest
      .setToken(this.secrets.token)
      .get(Routes.oauth2CurrentApplication())) as { id: string };
    if (application.id !== this.config.applicationId)
      throw new Error("DISCORD_TOKEN não pertence a applicationId.");
    await this.client.login(this.secrets.token);
  }

  private async slash(interaction: ChatInputCommandInteraction) {
    const command = this.commands.get(interaction.commandName);
    if (!command) return;
    const guild = interaction.guild!;
    const settings = await this.store.settings(guild.id);
    if (
      this.config.prefixEnabled &&
      commandMode(settings, command.data.name) === "prefix"
    )
      throw new UserError(`Use ${settings.prefix}${command.data.name}.`);
    const admin = isAdmin(interaction);
    if (command.admin && !admin)
      throw new UserError("Você precisa da permissão Gerenciar Servidor.");
    const publish = interaction.options.getBoolean("publicar") ?? false;
    await command.run(
      {
        guild,
        id: interaction.id,
        user: interaction.user.id,
        admin,
        args: [
          interaction.options.getString("acao") ?? (publish ? "publicar" : ""),
          interaction.options.getString("id") ?? "",
        ],
        async respond(payload) {
          await interaction.reply(privateReply(payload));
        },
        async publish(payload) {
          await interaction.reply(payload);
        },
      },
      this,
    );
  }

  private async prefix(message: Message) {
    if (!message.inGuild() || message.author.bot || !message.member) return;
    const settings = await this.store.settings(message.guild.id);
    if (!message.content.startsWith(settings.prefix)) return;
    const [name, ...args] = message.content
      .slice(settings.prefix.length)
      .trim()
      .toLowerCase()
      .split(/\s+/);
    const command = this.commands.get(name);
    if (!command || commandMode(settings, name) === "slash") return;
    const admin = message.member.permissions.has(
      PermissionFlagsBits.ManageGuild,
    );
    const respond = async (payload: Payload) => {
      await message.reply({
        ...payload,
        allowedMentions: { parse: [], repliedUser: false },
      });
    };
    try {
      if (command.admin && !admin)
        throw new UserError("Você precisa da permissão Gerenciar Servidor.");
      await command.run(
        {
          guild: message.guild,
          user: message.author.id,
          id: message.id,
          admin,
          args,
          respond,
          publish: respond,
        },
        this,
      );
    } catch (error) {
      if (!(error instanceof UserError))
        console.error(`Falha no comando ${message.id}.`);
      await respond(
        panel(
          "Aviso",
          error instanceof UserError
            ? error.message
            : "Não foi possível concluir a ação.",
        ),
      );
    }
  }
}
