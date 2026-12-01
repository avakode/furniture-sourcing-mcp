import * as z from "zod";
import type { PieceQuery } from "../catalog-client";
import { CATEGORIES, MATERIALS, PERIODS, SORTS, type Category, type Currency, type Material, type Period, type Piece, type StockStatus } from "../contract";
import { cardText, count, displayNote, formatMoney, fromCm, pieceCardSchema, toCard, toCm, toUsd, fromUsd, type Rates } from "./format";
import { currencySchema, locationSchema, rangeSchema, unitSchema } from "./schemas";
import { defineTool, ToolError, type ToolContext } from "./types";
import { collectList, NEIGHBOUR_CATEGORIES, normalizeCategory, normalizeMaterial, normalizePeriod, siblingMaterials, throwUnknown, type UnknownValues } from "./vocab";

export const DEFAULT_LIMIT = 8;
export const MAX_LIMIT = 20;
const NEAR_MISS_THRESHOLD = 3;
const MAX_NEAR_MISSES = 4;

const AVAILABILITY: Record<"available" | "in_stock" | "with_on_hold" | "any", StockStatus[]> = {
  available: ["in_stock", "made_to_order"],
  in_stock: ["in_stock"],
  // Near misses only: sold pieces cannot be saved to a project, so a relaxation never offers them.
  with_on_hold: ["in_stock", "made_to_order", "on_hold"],
  any: ["in_stock", "made_to_order", "on_hold", "sold"],
};
type Availability = keyof typeof AVAILABILITY;
type Axis = "width" | "depth" | "height";
type Range = { min?: number; max?: number };

/** Normalised search constraints, all lengths in cm and money in USD. */
export type Constraints = {
  q?: string;
  categories?: Category[];
  materials?: Material[];
  periods?: Period[];
  makers?: string[];
  country?: string;
  city?: string;
  dims: Partial<Record<Axis, Range>>;
  priceUsd: Range;
  availability: Availability;
  sellerId?: string;
};

export function toQuery(c: Constraints, extra: Pick<PieceQuery, "sort" | "limit" | "cursor"> = {}): PieceQuery {
  return {
    q: c.q,
    category: c.categories,
    material: c.materials,
    period: c.periods,
    maker: c.makers,
    country: c.country ? [c.country.toUpperCase()] : undefined,
    city: c.city ? [c.city] : undefined,
    seller_id: c.sellerId ? [c.sellerId] : undefined,
    stock: AVAILABILITY[c.availability],
    min_width: c.dims.width?.min, max_width: c.dims.width?.max,
    min_depth: c.dims.depth?.min, max_depth: c.dims.depth?.max,
    min_height: c.dims.height?.min, max_height: c.dims.height?.max,
    min_price: c.priceUsd.min, max_price: c.priceUsd.max,
    ...extra,
  };
}

type Relaxation = { label: string; magnitude: number; constraints: Constraints };

const stepUp = (value: number, step: number) => Math.ceil(value / step) * step;
const stepDown = (value: number, step: number) => Math.floor(value / step) * step;
const plural = (category: Category) => `${category.replace(/_/g, " ")}${category.endsWith("s") ? "" : "s"}`;
const orList = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);

/** One constraint loosened at a time, smallest change first. */
export function relaxations(c: Constraints, unit: "cm" | "in", currency: Currency, rates: Rates): Relaxation[] {
  const out: Relaxation[] = [];
  const step = unit === "cm" ? 5 : 1;
  for (const axis of ["width", "depth", "height"] as const) {
    const range = c.dims[axis];
    if (range?.max !== undefined) {
      const current = fromCm(range.max, unit);
      const next = stepUp(current * 1.1, step);
      out.push({
        label: `${axis} up to ${next} ${unit} (+${Math.round((next - current) * 10) / 10})`,
        magnitude: 0.1,
        constraints: { ...c, dims: { ...c.dims, [axis]: { ...range, max: toCm(next, unit) } } },
      });
    }
    if (range?.min !== undefined) {
      const current = fromCm(range.min, unit);
      const next = stepDown(current * 0.9, step);
      out.push({
        label: `${axis} from ${next} ${unit} (−${Math.round((current - next) * 10) / 10})`,
        magnitude: 0.1,
        constraints: { ...c, dims: { ...c.dims, [axis]: { ...range, min: toCm(next, unit) } } },
      });
    }
  }
  if (c.priceUsd.max !== undefined) {
    const current = fromUsd(c.priceUsd.max, currency, rates);
    const next = stepUp(current * 1.15, 50);
    out.push({
      label: `budget up to ${formatMoney(next, currency)} (+15%)`,
      magnitude: 0.15,
      constraints: { ...c, priceUsd: { ...c.priceUsd, max: toUsd(next, currency, rates) } },
    });
  }
  if (c.priceUsd.min !== undefined) {
    const current = fromUsd(c.priceUsd.min, currency, rates);
    const next = stepDown(current * 0.85, 50);
    out.push({
      label: `price from ${formatMoney(next, currency)} (−15%)`,
      magnitude: 0.15,
      constraints: { ...c, priceUsd: { ...c.priceUsd, min: toUsd(next, currency, rates) } },
    });
  }
  if (c.availability === "in_stock") {
    out.push({ label: "also made to order", magnitude: 0.25, constraints: { ...c, availability: "available" } });
  } else if (c.availability === "available") {
    out.push({ label: "also pieces on hold", magnitude: 0.5, constraints: { ...c, availability: "with_on_hold" } });
  }
  if (c.materials?.length) {
    const siblings = [...new Set(c.materials.flatMap(siblingMaterials))].filter((m) => !c.materials!.includes(m));
    if (siblings.length) {
      out.push({ label: `also ${orList(siblings)}`, magnitude: 0.3, constraints: { ...c, materials: [...c.materials, ...siblings] } });
    }
  }
  if (c.categories?.length) {
    const neighbours = [...new Set(c.categories.flatMap((cat) => NEIGHBOUR_CATEGORIES[cat] ?? []))].filter((n) => !c.categories!.includes(n));
    if (neighbours.length) {
      out.push({ label: `also ${orList(neighbours.map(plural))}`, magnitude: 0.4, constraints: { ...c, categories: [...c.categories, ...neighbours] } });
    }
  }
  return out.sort((a, b) => a.magnitude - b.magnitude);
}

const nearMissSchema = z.object({
  relax: z.string(),
  adds: z.number().describe("How many more pieces match with this one change"),
  example: z.object({ id: z.string(), title: z.string(), width_cm: z.number(), price_usd: z.number().nullable() }),
});

const outputSchema = z.object({
  results: z.array(pieceCardSchema),
  total: z.number(),
  next_cursor: z.string().nullable(),
  applied_filters: z.record(z.string(), z.unknown()),
  near_misses: z.array(nearMissSchema).optional(),
  no_results_reason: z.string().optional(),
});
export type SearchOutput = z.infer<typeof outputSchema>;

const inputSchema = z.object({
  query: z.string().max(200).optional().describe('Free text over title, maker, tags and description, e.g. "sculptural travertine coffee table"'),
  category: z.array(z.string()).max(5).optional().describe(`One or more of: ${CATEGORIES.join(", ")}. Plurals and spaces are accepted ("dining tables").`),
  materials: z.array(z.string()).max(6).optional().describe('Any of these materials, e.g. ["walnut"]. "walnut wood" or "Walnut" also work; unknown values return the closest matches.'),
  maker: z.string().max(80).optional().describe("Maker or studio name"),
  period: z.array(z.string()).max(4).optional().describe(`Design period(s): ${PERIODS.join(", ")}`),
  location: locationSchema,
  dimensions: z
    .object({ width: rangeSchema.optional(), depth: rangeSchema.optional(), height: rangeSchema.optional() })
    .optional()
    .describe('Size limits in `unit`, e.g. { "width": { "max": 180 } }'),
  unit: unitSchema,
  price: z
    .object({ min: z.number().nonnegative().optional(), max: z.number().positive().optional(), currency: currencySchema })
    .optional()
    .describe("Price limits per piece. Pieces with price on request are left out when a price limit is set."),
  availability: z.enum(["available", "in_stock", "any"]).optional().describe('"available" (default: in stock or made to order), "in_stock", or "any" (also on hold and sold)'),
  inventory: z.enum(["all", "mine_first", "mine_only"]).optional().describe('Dealer accounts only: "mine_first" lifts your own listings to the top within each page (marked from_your_inventory), "mine_only" shows only them. Default "all".'),
  sort: z.enum(SORTS).optional().describe('Default "relevance"'),
  limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Results per page, default ${DEFAULT_LIMIT}, max ${MAX_LIMIT}`),
  cursor: z.string().max(500).optional().describe("next_cursor from the previous page; repeat the same filters with it"),
});
export type SearchInput = z.infer<typeof inputSchema>;

export async function buildConstraints(input: SearchInput, ctx: ToolContext, rates: Rates): Promise<Constraints> {
  const unit = input.unit ?? ctx.user.units;
  const currency = input.price?.currency ?? ctx.user.currency;
  const dims: Constraints["dims"] = {};
  for (const axis of ["width", "depth", "height"] as const) {
    const r = input.dimensions?.[axis];
    if (r && (r.min !== undefined || r.max !== undefined)) {
      dims[axis] = { min: r.min === undefined ? undefined : toCm(r.min, unit), max: r.max === undefined ? undefined : toCm(r.max, unit) };
    }
  }
  const unknown: UnknownValues = [];
  const categories = collectList("category", input.category, normalizeCategory, CATEGORIES, unknown);
  const materials = collectList("materials", input.materials, normalizeMaterial, MATERIALS, unknown);
  const periods = collectList("period", input.period, normalizePeriod, PERIODS, unknown);
  throwUnknown(unknown);
  const c: Constraints = {
    q: input.query?.trim() || undefined,
    categories,
    materials,
    periods,
    makers: input.maker ? [input.maker] : undefined,
    country: input.location?.country,
    city: input.location?.city,
    dims,
    priceUsd: {
      min: input.price?.min === undefined ? undefined : toUsd(input.price.min, currency, rates),
      max: input.price?.max === undefined ? undefined : toUsd(input.price.max, currency, rates),
    },
    availability: input.availability ?? "available",
  };
  const inventory = input.inventory ?? "all";
  if (inventory !== "all") {
    if (ctx.user.role !== "dealer" || !ctx.user.sellerId) {
      throw new ToolError(
        `inventory "${inventory}" works for dealer accounts that own listings; this account is a ${ctx.user.role}.`,
        'Call again without inventory (or with inventory: "all").',
      );
    }
    if (inventory === "mine_only") c.sellerId = ctx.user.sellerId;
  }
  return c;
}

function describeFilters(input: SearchInput, c: Constraints, unit: "cm" | "in", currency: Currency, rates: Rates): string {
  const parts: string[] = [];
  if (c.q) parts.push(`"${c.q}"`);
  if (c.materials) parts.push(c.materials.join("/"));
  if (c.categories) parts.push(c.categories.map(plural).join("/"));
  if (c.periods) parts.push(c.periods.join("/"));
  for (const axis of ["width", "depth", "height"] as const) {
    const r = c.dims[axis];
    if (r?.min !== undefined) parts.push(`${axis} ≥ ${fromCm(r.min, unit)} ${unit}`);
    if (r?.max !== undefined) parts.push(`${axis} ≤ ${fromCm(r.max, unit)} ${unit}`);
  }
  if (c.priceUsd.min !== undefined) parts.push(`price ≥ ${formatMoney(fromUsd(c.priceUsd.min, currency, rates), currency)}`);
  if (c.priceUsd.max !== undefined) parts.push(`price ≤ ${formatMoney(fromUsd(c.priceUsd.max, currency, rates), currency)}`);
  if (c.country || c.city) parts.push(`in ${[c.city, c.country].filter(Boolean).join(", ")}`);
  if (c.availability !== "available") parts.push(`availability: ${c.availability}`);
  if (input.inventory && input.inventory !== "all") parts.push(`inventory: ${input.inventory}`);
  return parts.join(", ") || "no filters";
}

async function findNearMisses(ctx: ToolContext, c: Constraints, base: Piece[], baseTotal: number, unit: "cm" | "in", currency: Currency, rates: Rates) {
  const seen = new Set(base.map((p) => p.id));
  const probes = relaxations(c, unit, currency, rates);
  const results = await Promise.all(
    probes.map(async (r) => {
      try {
        const res = await ctx.catalog.searchPieces(toQuery(r.constraints, { limit: Math.min(baseTotal + 1, NEAR_MISS_THRESHOLD) }));
        const example = res.items.find((p) => !seen.has(p.id));
        const adds = res.total - baseTotal;
        if (adds <= 0 || !example) return null;
        return {
          relax: r.label,
          adds,
          example: { id: example.id, title: example.title, width_cm: example.dimensions_cm.width, price_usd: example.price_usd },
        };
      } catch {
        return null;
      }
    }),
  );
  return results.filter((x): x is NonNullable<typeof x> => x !== null).slice(0, MAX_NEAR_MISSES);
}

async function explainNoResults(ctx: ToolContext, c: Constraints): Promise<string> {
  const loose: Constraints = { categories: c.categories, materials: c.materials, dims: {}, priceUsd: {}, availability: "any" };
  const what = [c.materials?.join("/"), c.categories?.map(plural).join("/") ?? "pieces"].filter(Boolean).join(" ");
  if (!c.categories && !c.materials) {
    return "Nothing matches these filters, even with one limit relaxed. Drop the text query or one filter and search again.";
  }
  const res = await ctx.catalog.searchPieces(toQuery(loose, { limit: 1 }));
  if (res.total === 0) {
    return `The catalog has no ${what} at all. Try a neighbouring material or category, or call search_pieces with only the category.`;
  }
  return `The catalog has ${res.total} ${what} in total, but none meets the size, price, place and availability limits together, even with one limit relaxed. Relax two limits at once or drop one.`;
}

export const searchPieces = defineTool({
  name: "search_pieces",
  title: "Search pieces",
  description: [
    "Search the furniture catalog for one kind of piece with exact constraints: category, materials, size range per axis, price, period, maker, seller location, availability.",
    "Use it when the user wants a specific piece (\"a walnut sideboard under 180 cm wide for under $4,000\"). For furnishing a whole room from a brief, use shortlist_for_brief instead; for full specs of pieces you already have ids for, use get_piece_details.",
    `Returns ${DEFAULT_LIMIT} compact cards by default (max ${MAX_LIMIT}) with total and next_cursor. When fewer than 3 pieces match, near_misses lists what one relaxed constraint would add (e.g. "width up to 200 cm (+20)", "budget up to $4,600 (+15%)", "also oak or teak"), so you can offer alternatives without another search. Cards already carry size in cm and inches, price, availability, lead time and location: present results straight from them, without a get_piece_details call.`,
    'Example: { "category": ["sideboard"], "materials": ["walnut"], "dimensions": { "width": { "max": 180 } }, "price": { "max": 4000 } }',
  ].join("\n"),
  inputSchema,
  outputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  scopes: ["catalog:read"],
  widget: "shortlist",
  async handler(input, ctx) {
    const hasFilter = Object.entries(input).some(([k, v]) => !["unit", "sort", "limit", "cursor"].includes(k) && v !== undefined);
    if (!hasFilter && !input.cursor) {
      throw new ToolError(
        "search_pieces needs a query or at least one filter.",
        'Pass query (e.g. "walnut sideboard") or a filter such as category: ["sideboard"]. To furnish a whole room, call shortlist_for_brief.',
      );
    }
    const rates = (await ctx.catalog.meta()).currency_rates;
    const unit = input.unit ?? ctx.user.units;
    const currency = input.price?.currency ?? ctx.user.currency;
    const c = await buildConstraints(input, ctx, rates);
    const limit = input.limit ?? DEFAULT_LIMIT;
    const query = toQuery(c, { sort: input.sort, limit, cursor: input.cursor });

    const res = await ctx.catalog.searchPieces(query);
    const { total } = res;
    const nextCursor = res.next_cursor;
    // mine_first reorders each page instead of merging a second query, so the cursor stays honest:
    // every piece appears exactly once across pages.
    const items = input.inventory === "mine_first"
      ? [...res.items.filter((p) => p.seller.id === ctx.user.sellerId), ...res.items.filter((p) => p.seller.id !== ctx.user.sellerId)]
      : res.items;

    const results = items.slice(0, limit).map((p) => toCard(p, ctx));
    const output: SearchOutput = {
      results,
      total,
      next_cursor: nextCursor,
      applied_filters: {
        ...Object.fromEntries(Object.entries(query).filter(([k, v]) => v !== undefined && k !== "cursor")),
        unit_in: unit,
        currency_in: currency,
        inventory: input.inventory ?? "all",
      },
    };
    if (total < NEAR_MISS_THRESHOLD && !input.cursor) {
      const misses = await findNearMisses(ctx, c, items, total, unit, currency, rates);
      if (misses.length) output.near_misses = misses;
      else if (total === 0) output.no_results_reason = await explainNoResults(ctx, c);
    }

    const lines = [`${total === 0 ? "No" : `${results.length} of`} ${count(total, "match", "matches").replace(/^0 /, "")} for ${describeFilters(input, c, unit, currency, rates)}.`];
    results.forEach((card, i) => lines.push(cardText(card, i + 1)));
    if (nextCursor) lines.push(`More results: call again with the same filters and cursor "${nextCursor}".`);
    if (output.near_misses) {
      lines.push("Near misses (one constraint relaxed):");
      for (const m of output.near_misses) lines.push(`- ${m.relax}: +${m.adds}, e.g. ${m.example.title} (${m.example.id})`);
    }
    if (output.no_results_reason) lines.push(output.no_results_reason);
    if (results.length) lines.push(displayNote("a card carousel (image, maker, size, price, availability, Save to project, Compare)", "say in two or three sentences which pieces stand out and why, and offer the near misses if there are any."));
    return { text: lines.join("\n"), structured: output };
  },
});
