import { readFileSync } from "node:fs";
import { z } from "zod";

export const snowflake = z.string().regex(/^\d{17,20}$/);

const publicUrl = z.url().refine((value) => {
  const url = new URL(value);
  return url.protocol === "https:" && url.origin === value;
}, "Informe uma origem HTTPS sem caminho ou barra final.");

const fileSchema = z.strictObject({
  applicationId: snowflake,
  database: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("sqlite"), path: z.string().min(1) }),
    z.strictObject({ type: z.literal("postgres") }),
  ]),
  http: z.strictObject({
    host: z.string().min(1),
    port: z.number().int().min(1).max(65535),
    publicUrl,
  }),
  prefixEnabled: z.boolean(),
});

export function readConfig() {
  return fileSchema.parse(JSON.parse(readFileSync("config.json", "utf8")));
}

export type Config = ReturnType<typeof readConfig>;

export function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Defina ${name} no ambiente.`);
  return value;
}

export function readSecrets() {
  const key = requiredEnv("CREDENTIAL_KEY");
  const credentialKey = Buffer.from(key, "base64");
  if (credentialKey.length !== 32 || credentialKey.toString("base64") !== key) {
    throw new Error("CREDENTIAL_KEY deve ter 32 bytes codificados em base64.");
  }
  return {
    token: requiredEnv("DISCORD_TOKEN"),
    clientSecret: requiredEnv("DISCORD_CLIENT_SECRET"),
    credentialKey,
  };
}

export type Secrets = ReturnType<typeof readSecrets>;
