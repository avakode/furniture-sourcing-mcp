import * as z from "zod";
import type { Currency } from "../contract";

export const unitSchema = z
  .enum(["cm", "in"])
  .optional()
  .describe('Unit for every length in this call: "cm" or "in". Default: the account\'s unit (cm unless the account says otherwise).');

export const currencySchema = z
  .enum(["USD", "EUR", "GBP"])
  .optional()
  .describe("Currency of the amounts in this call. Default: the account's currency (USD unless the account says otherwise).");

const bound = z.number().positive();
export const rangeSchema = z
  .object({ min: bound.optional(), max: bound.optional() })
  .refine((r) => r.min === undefined || r.max === undefined || r.min <= r.max, { message: "min must not exceed max" });

/** Models naturally send `"budget": 9000`, so every budget takes a plain number as well as the object. */
export function budgetSchema(where: string) {
  return z
    .union([z.number().positive(), z.object({ total: z.number().positive(), currency: currencySchema })])
    .describe(`${where}: a number in the call's \`currency\` if the tool has one, else the account's currency; or { "total": 9000, "currency": "EUR" }`);
}
export type BudgetInput = number | { total: number; currency?: Currency };
export function readBudget(b: BudgetInput, fallback: Currency): { total: number; currency: Currency } {
  return typeof b === "number" ? { total: b, currency: fallback } : { total: b.total, currency: b.currency ?? fallback };
}

export const locationSchema = z
  .object({
    country: z.string().length(2).optional().describe('ISO 3166-1 alpha-2 code of the seller\'s country, e.g. "DK"'),
    city: z.string().max(60).optional().describe('Seller\'s city, e.g. "Copenhagen"'),
  })
  .optional()
  .describe("Only pieces offered by sellers in this place");

export const pieceIdSchema = z.string().min(3).max(40).describe('Piece id from a previous result, e.g. "pc_7k2m9q4x"');
