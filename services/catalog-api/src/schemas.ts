import { z } from "zod";
import { LIMITS, USER_ROLES } from "./contract";
import { validationFailed } from "./problem";

const text = (max: number) => z.string().trim().max(max);
const name = (max: number) => z.string().trim().min(1).max(max);

export const createUserSchema = z.strictObject({ template: z.enum(USER_ROLES), name: name(80) });

export const createProjectSchema = z.strictObject({
  name: name(120),
  client: text(120).nullish().transform((v) => v || undefined),
  budget_usd: z.number().min(0).max(1e9).nullish().transform((v) => v ?? undefined),
  notes: text(2000).nullish().transform((v) => v || undefined),
});

export const updateProjectSchema = z.strictObject({
  name: name(120).optional(),
  client: text(120).nullable().optional(),
  budget_usd: z.number().min(0).max(1e9).nullable().optional(),
  notes: text(2000).nullable().optional(),
});

const quantity = z.number().int().min(1).max(LIMITS.quantity_max);
const piece = z.string().regex(/^pc_[0-9a-z]{8}$/, "must look like pc_xxxxxxxx");

export const addItemSchema = z.strictObject({
  piece_id: piece, room: name(80).optional(), quantity: quantity.optional(), note: text(500).optional(),
});

export const updateItemSchema = z.strictObject({
  piece_id: piece.optional(), room: name(80).optional(), quantity: quantity.optional(), note: text(500).nullable().optional(),
});

/** Parse a JSON body with a schema; failures become a 422 problem with one error per field. */
export function parseBody<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  throw validationFailed("The request body is not valid.", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
}
