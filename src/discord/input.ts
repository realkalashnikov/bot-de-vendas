import { z } from "zod";
import { UserError } from "#database/store";

export const pageSchema = z.coerce.number().int().min(0).max(10000);

export function input<T>(
  schema: z.ZodType<T>,
  value: unknown,
  message = "Dados inválidos.",
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new UserError(message);
  return parsed.data;
}
