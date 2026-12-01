import * as z from "zod";
import { CATEGORIES, MATERIALS, type Category, type Material, type Piece } from "../contract";
import { cardText, count, displayNote, formatMoney, fromCm, pieceCardSchema, toCard, toCm, toUsd, userMoney, type Rates } from "./format";
import { budgetSchema, currencySchema, locationSchema, readBudget, unitSchema } from "./schemas";
import { toQuery, type Constraints } from "./search";
import { defineTool, ToolError, type ToolContext } from "./types";
import { closest, normalizeCategory, normalizeList, normalizeMaterial, styleProfile, type StyleProfile } from "./vocab";

export const ROOMS = ["living_room", "dining_room", "bedroom", "home_office", "entryway", "other"] as const;
type Room = (typeof ROOMS)[number];

type TemplateSlot = { category: Category; quantity: number; weight: number; note?: string };

/** Slots and budget weights per room type. Weights cover the whole slot (all units), sum to 1. */
export const ROOM_TEMPLATES: Record<Exclude<Room, "other">, TemplateSlot[]> = {
  living_room: [
    { category: "sofa", quantity: 1, weight: 0.3 },
    { category: "lounge_chair", quantity: 1, weight: 0.18 },
    { category: "coffee_table", quantity: 1, weight: 0.12 },
    { category: "rug", quantity: 1, weight: 0.12 },
    { category: "sideboard", quantity: 1, weight: 0.14 },
    { category: "side_table", quantity: 1, weight: 0.07 },
    { category: "floor_lamp", quantity: 1, weight: 0.07 },
  ],
  dining_room: [
    { category: "dining_table", quantity: 1, weight: 0.4 },
    { category: "dining_chair", quantity: 4, weight: 0.3 },
    { category: "sideboard", quantity: 1, weight: 0.18 },
    { category: "pendant_lamp", quantity: 1, weight: 0.12 },
  ],
  bedroom: [
    { category: "bed", quantity: 1, weight: 0.4 },
    { category: "nightstand", quantity: 2, weight: 0.14 },
    { category: "cabinet", quantity: 1, weight: 0.18, note: "for clothes or linen" },
    { category: "table_lamp", quantity: 2, weight: 0.08 },
    { category: "rug", quantity: 1, weight: 0.12 },
    { category: "mirror", quantity: 1, weight: 0.08 },
  ],
  home_office: [
    { category: "desk", quantity: 1, weight: 0.32 },
    { category: "dining_chair", quantity: 1, weight: 0.14, note: "as the desk chair" },
    { category: "bookcase", quantity: 1, weight: 0.22 },
    { category: "lounge_chair", quantity: 1, weight: 0.18, note: "reading corner" },
    { category: "table_lamp", quantity: 1, weight: 0.07 },
    { category: "rug", quantity: 1, weight: 0.07 },
  ],
  entryway: [
    { category: "console_table", quantity: 1, weight: 0.35 },
    { category: "mirror", quantity: 1, weight: 0.2 },
    { category: "bench", quantity: 1, weight: 0.25 },
    { category: "wall_sconce", quantity: 1, weight: 0.1 },
    { category: "rug", quantity: 1, weight: 0.1 },
  ],
};

/** Default weight for a category the caller asked for in `needs`. */
const CATEGORY_WEIGHT: Partial<Record<Category, number>> = {
  sofa: 0.3, bed: 0.35, dining_table: 0.35, desk: 0.3, sideboard: 0.16, credenza: 0.16, cabinet: 0.16, bookcase: 0.18,
  lounge_chair: 0.16, armchair: 0.14, daybed: 0.2, console_table: 0.16, coffee_table: 0.12, rug: 0.1, dining_chair: 0.06,
};

type SizeLimits = { max_width_cm?: number; max_depth_cm?: number; max_height_cm?: number };
type Room2D = { long: number; short: number; ceiling?: number };

const WALKWAY = 90;

/** Size caps from the room, each with the rule that produced it (stated back in `assumptions`). */
export function sizeCaps(category: Category, room: Room2D | null, keptSofaWidth?: number): { limits: SizeLimits; rule?: string } {
  const r = (n: number) => Math.max(0, Math.round(n));
  if (category === "coffee_table" && keptSofaWidth) {
    return { limits: { max_width_cm: r(keptSofaWidth * (2 / 3)) }, rule: "coffee table at most 2/3 of the width of the sofa the client keeps" };
  }
  if (!room) return { limits: {} };
  const { long, short, ceiling } = room;
  switch (category) {
    case "sofa": case "daybed":
      return { limits: { max_width_cm: r(long * (2 / 3)), max_depth_cm: r(short - 2 * WALKWAY) }, rule: `${category} at most 2/3 of the longer wall, leaving ${WALKWAY} cm walkways` };
    case "coffee_table":
      return { limits: { max_width_cm: r(long * 0.4), max_depth_cm: r(short * 0.3) }, rule: "coffee table at most 40% of the longer wall" };
    case "dining_table":
      return { limits: { max_width_cm: r(long - 2 * WALKWAY), max_depth_cm: r(short - 2 * WALKWAY) }, rule: `dining table leaves ${WALKWAY} cm on every side for chairs and passage` };
    case "bed":
      return { limits: { max_width_cm: r(short - 120), max_depth_cm: r(long - WALKWAY) }, rule: `bed leaves 60 cm each side for nightstands and ${WALKWAY} cm at the foot` };
    case "rug":
      return { limits: { max_width_cm: r(long - 60), max_depth_cm: r(short - 60) }, rule: "rug leaves 30 cm of floor along each wall" };
    case "sideboard": case "credenza": case "cabinet": case "bookcase": case "console_table":
      return {
        limits: { max_width_cm: r(long * 0.75), max_depth_cm: r(Math.min(60, short * 0.2)), ...(ceiling ? { max_height_cm: r(ceiling - 15) } : {}) },
        rule: "wall pieces at most 3/4 of the longer wall and 60 cm deep",
      };
    case "desk":
      return { limits: { max_width_cm: r(long * 0.6) }, rule: "desk at most 60% of the longer wall" };
    case "floor_lamp":
      return ceiling ? { limits: { max_height_cm: r(ceiling - 30) }, rule: "floor lamp at least 30 cm below the ceiling" } : { limits: {} };
    default:
      return { limits: {} };
  }
}

/** Fit to style and budget; higher is better. */
export function scorePiece(piece: Piece, style: StyleProfile, preferred: Material[], unitBudgetUsd: number | null): number {
  let score = 0;
  const periodRank = style.periods.indexOf(piece.period);
  if (periodRank >= 0) score += 3 - Math.min(periodRank, 2) * 0.5;
  const materialHits = piece.materials.filter((m) => preferred.includes(m) || style.materials.includes(m)).length;
  score += Math.min(materialHits, 2) * 1;
  score += Math.min(piece.tags.filter((t) => style.tags.includes(t)).length, 2) * 0.5;
  if (piece.stock.status === "in_stock") score += 0.3;
  if (piece.price_usd === null) score -= 0.5;
  else if (unitBudgetUsd) {
    const ratio = piece.price_usd / unitBudgetUsd;
    // Best between 50% and 100% of the share: good use of the money without going over.
    score += ratio <= 1 ? (ratio >= 0.5 ? 1 : 0.5 + ratio) : -2 * (ratio - 1);
  }
  return Math.round(score * 100) / 100;
}

const slotSchema = z.object({
  need: z.object({ category: z.string(), quantity: z.number(), notes: z.string().optional() }),
  budget_share_usd: z.number().nullable().describe("Budget for the whole slot (all units)"),
  size_limits: z.object({ max_width_cm: z.number().optional(), max_depth_cm: z.number().optional(), max_height_cm: z.number().optional() }),
  options: z.array(pieceCardSchema.extend({ fit_score: z.number() })),
  note: z.string(),
});

const outputSchema = z.object({
  slots: z.array(slotSchema),
  plan: z.object({
    picks: z.array(z.object({ category: z.string(), piece_id: z.string(), title: z.string(), quantity: z.number(), line_usd: z.number().nullable() })),
    total_usd: z.number(),
    budget_usd: z.number().nullable(),
    remaining_usd: z.number().nullable(),
    price_on_request: z.array(z.string()),
  }),
  assumptions: z.array(z.string()),
  unmet: z.array(z.object({
    category: z.string(),
    reason: z.string(),
    nearest: pieceCardSchema.nullable(),
  })),
});

const ROOM_UNIT_CM = { cm: 1, in: 2.54, m: 100, ft: 30.48 } as const;

const inputSchema = z.object({
  room: z.enum(ROOMS).describe("Room type; picks the template of slots and budget weights"),
  brief: z.string().max(2000).optional().describe("Free text: who the client is, the mood, what they asked for. Style words and materials in it are used."),
  style: z.string().max(200).optional().describe('Period or style words, e.g. "warm mid-century, a little sculptural"'),
  room_size: z
    .object({
      length: z.number().positive(),
      width: z.number().positive(),
      ceiling_height: z.number().positive().optional(),
      unit: z.enum(["cm", "in", "m", "ft"]).optional().describe('Unit of these room lengths only, e.g. "m" for 5.2 × 3.8. Default: `unit`.'),
    })
    .optional()
    .describe("Room floor size; used to cap piece sizes"),
  unit: unitSchema,
  budget: budgetSchema("Total budget for everything on the list").optional(),
  needs: z
    .array(z.object({
      category: z.string().describe("Category from the catalog vocabulary"),
      quantity: z.number().int().min(1).max(12).optional().describe("Default 1"),
      max_width: z.number().positive().optional().describe("In `unit`; overrides the room-size cap"),
      notes: z.string().max(200).optional(),
    }))
    .max(10)
    .optional()
    .describe("The exact list of pieces to source. When omitted, the room template is used."),
  keep: z
    .array(z.object({ category: z.string(), width: z.number().positive().optional(), depth: z.number().positive().optional() }))
    .max(10)
    .optional()
    .describe("Pieces the client already owns; their slots are dropped and their size informs the rest"),
  materials: z.array(z.string()).max(6).optional().describe("Preferred materials; they rank options higher, they do not exclude others"),
  location: locationSchema,
  options_per_item: z.number().int().min(1).max(5).optional().describe("Options per slot, default 3, max 5"),
});

export const shortlistForBrief = defineTool({
  name: "shortlist_for_brief",
  title: "Shortlist for a brief",
  description: [
    "Turn a client brief for one room into a per-item shortlist: picks the slots for the room type (or uses `needs`), splits the budget across slots, caps sizes from the room dimensions, maps style words to periods and materials, and returns the best options per slot plus a first-pick plan with a running total.",
    "Use it to start furnishing a room. For one specific piece with exact constraints, use search_pieces. Every rule applied is listed in `assumptions`, so you can explain or override it (pass `needs` or `max_width`).",
    "Works without a budget or a room size; it then says which assumptions it made. Slots with no candidates go to `unmet` with the nearest alternative.",
    'Example: { "room": "living_room", "style": "warm mid-century", "room_size": { "length": 5.2, "width": 4, "unit": "m" }, "budget": 15000 }',
  ].join("\n"),
  inputSchema,
  outputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  scopes: ["catalog:read"],
  widget: "shortlist",
  async handler(input, ctx) {
    const rates = (await ctx.catalog.meta()).currency_rates;
    const unit = input.unit ?? ctx.user.units;
    const perSlot = input.options_per_item ?? 3;
    const assumptions: string[] = [];

    const style = styleProfile([input.style, input.brief].filter(Boolean).join(" "));
    const preferred = normalizeList("materials", input.materials, normalizeMaterial, MATERIALS) ?? [];
    if (style.matched.length) {
      assumptions.push(`Style words ${style.matched.map((s) => `"${s}"`).join(", ")} → periods ${style.periods.join(", ") || "any"}; materials ${style.materials.join(", ") || "any"}.`);
    } else {
      assumptions.push("No style words recognised; options are ranked by budget fit and availability only. Pass `style` (e.g. \"mid-century\", \"japandi\", \"art deco\") to steer them.");
    }
    if (preferred.length) assumptions.push(`Preferred materials ${preferred.join(", ")} rank higher but do not exclude other pieces.`);

    // Slots
    let slots: { category: Category; quantity: number; weight: number; note?: string; maxWidthCm?: number }[];
    if (input.needs?.length) {
      normalizeList("needs.category", input.needs.map((n) => n.category), normalizeCategory, CATEGORIES)!;
      slots = input.needs.map((n) => ({
        category: normalizeCategory(n.category)!,
        quantity: n.quantity ?? 1,
        weight: (CATEGORY_WEIGHT[normalizeCategory(n.category)!] ?? 0.08) * Math.sqrt(n.quantity ?? 1),
        note: n.notes,
        maxWidthCm: n.max_width ? toCm(n.max_width, unit) : undefined,
      }));
      assumptions.push("Slots come from `needs`; budget weights follow typical category prices.");
    } else if (input.room === "other") {
      throw new ToolError(
        'room "other" has no template, so the server cannot tell which pieces to source.',
        'Call again with needs, e.g. [{ "category": "lounge_chair" }, { "category": "side_table" }], or pick a room type.',
      );
    } else {
      slots = ROOM_TEMPLATES[input.room].map((s) => ({ ...s }));
      assumptions.push(`Template for ${input.room.replace("_", " ")}: ${slots.map((s) => `${s.category}${s.quantity > 1 ? ` ×${s.quantity}` : ""}`).join(", ")}.`);
    }

    const rs = input.room_size;
    const roomUnit = rs?.unit ?? unit;
    const roomCm = (v: number) => Math.round(v * ROOM_UNIT_CM[roomUnit] * 10) / 10;
    const room: Room2D | null = rs
      ? {
          long: roomCm(Math.max(rs.length, rs.width)),
          short: roomCm(Math.min(rs.length, rs.width)),
          ceiling: rs.ceiling_height ? roomCm(rs.ceiling_height) : undefined,
        }
      : null;
    if (room && rs && room.long < 150) {
      throw new ToolError(
        `room_size reads as ${Math.max(rs.length, rs.width)} × ${Math.min(rs.length, rs.width)} ${roomUnit}, which is smaller than a closet. Lengths are read in ${roomUnit}, not metres or feet, unless room_size.unit says so.`,
        'Pass room_size.unit with the unit the room was given in, e.g. { "length": 5.2, "width": 3.8, "unit": "m" } or "ft".',
      );
    }
    if (!room) assumptions.push("No room size given, so sizes are not capped. Pass room_size for size limits.");
    else if (input.room === "dining_room" && !input.needs && room.long * room.short >= 14e4) {
      const chairs = slots.find((s) => s.category === "dining_chair");
      if (chairs) chairs.quantity = 6;
      assumptions.push("Room is 14 m² or larger, so 6 dining chairs instead of 4.");
    }

    // Keep
    let keptSofaWidth: number | undefined;
    for (const k of input.keep ?? []) {
      const cat = normalizeCategory(k.category);
      if (!cat) throw new ToolError(`Unknown keep.category "${k.category}". Closest: ${closest(k.category, CATEGORIES).join(", ")}.`, "Call again with a category from the closest values.");
      const before = slots.length;
      slots = slots.filter((s) => s.category !== cat);
      if (cat === "sofa" && k.width) keptSofaWidth = toCm(k.width, unit);
      assumptions.push(before !== slots.length ? `Client keeps a ${cat.replace("_", " ")}; that slot is dropped.` : `Client keeps a ${cat.replace("_", " ")}; it was not on the list.`);
    }
    if (!slots.length) throw new ToolError("Every slot is covered by `keep`; nothing left to source.", "Pass needs with the pieces the client still wants.");

    // Budget
    const budget = input.budget === undefined ? null : readBudget(input.budget, ctx.user.currency);
    const currency = budget?.currency ?? ctx.user.currency;
    const budgetUsd = budget ? toUsd(budget.total, currency, rates) : null;
    const weightSum = slots.reduce((s, x) => s + x.weight, 0);
    if (budgetUsd) {
      assumptions.push(`Budget ${formatMoney(budget!.total, currency)} split by category weight over the remaining slots; each option must fit its slot share per unit.`);
    } else {
      assumptions.push("No budget given; prices are not capped and options are ranked by style fit.");
    }

    const ruleNotes = new Set<string>();
    const results = await Promise.all(
      slots.map(async (slot) => {
        const shareUsd = budgetUsd ? Math.round((budgetUsd * slot.weight) / weightSum) : null;
        const unitBudget = shareUsd ? shareUsd / slot.quantity : null;
        const caps = sizeCaps(slot.category, room, keptSofaWidth);
        if (caps.rule) ruleNotes.add(caps.rule);
        const limits: SizeLimits = { ...caps.limits };
        if (slot.maxWidthCm) limits.max_width_cm = slot.maxWidthCm;
        const c: Constraints = {
          categories: [slot.category],
          country: input.location?.country,
          city: input.location?.city,
          dims: {
            width: limits.max_width_cm ? { max: limits.max_width_cm } : undefined,
            depth: limits.max_depth_cm ? { max: limits.max_depth_cm } : undefined,
            height: limits.max_height_cm ? { max: limits.max_height_cm } : undefined,
          },
          priceUsd: unitBudget ? { max: Math.round(unitBudget) } : {},
          availability: "available",
        };
        const res = await ctx.catalog.searchPieces(toQuery(c, { limit: 30 }));
        const ranked = res.items
          .map((p) => ({ p, s: scorePiece(p, style, preferred, unitBudget) }))
          .sort((a, b) => b.s - a.s)
          .slice(0, perSlot);
        let nearest: Piece | null = null;
        let reason = "";
        if (!ranked.length) {
          const relaxed = await ctx.catalog.searchPieces(toQuery({ ...c, priceUsd: {} }, { limit: 1, sort: "price_asc" }));
          if (relaxed.items[0]) {
            nearest = relaxed.items[0];
            reason = unitBudget ? `Nothing within ${formatMoney(Math.round(unitBudget), "USD")} per piece and the size limits; the cheapest that fits the size is shown.` : "Nothing within the size limits.";
          } else {
            const any = await ctx.catalog.searchPieces(toQuery({ categories: [slot.category], dims: {}, priceUsd: {}, availability: "available" }, { limit: 1, sort: "width_asc" }));
            nearest = any.items[0] ?? null;
            reason = nearest ? "Nothing fits the size limits; the smallest available piece is shown." : `No available ${slot.category.replace("_", " ")} in the catalog.`;
          }
        }
        return { slot, shareUsd, limits, ranked, nearest, reason };
      }),
    );
    for (const rule of ruleNotes) assumptions.push(`Size rule: ${rule}.`);

    const output: z.infer<typeof outputSchema> = {
      slots: [],
      plan: { picks: [], total_usd: 0, budget_usd: budgetUsd, remaining_usd: null, price_on_request: [] },
      assumptions,
      unmet: [],
    };
    for (const r of results) {
      const options = r.ranked.map(({ p, s }) => ({ ...toCard(p, ctx), fit_score: s }));
      output.slots.push({
        need: { category: r.slot.category, quantity: r.slot.quantity, ...(r.slot.note ? { notes: r.slot.note } : {}) },
        budget_share_usd: r.shareUsd,
        size_limits: r.limits,
        options,
        note: options.length ? `${options.length} option${options.length > 1 ? "s" : ""}, best fit first` : r.reason,
      });
      const first = r.ranked[0]?.p;
      if (first) {
        const line = first.price_usd === null ? null : first.price_usd * r.slot.quantity;
        output.plan.picks.push({ category: r.slot.category, piece_id: first.id, title: first.title, quantity: r.slot.quantity, line_usd: line });
        if (line === null) output.plan.price_on_request.push(first.id);
        else output.plan.total_usd += line;
      } else {
        output.unmet.push({ category: r.slot.category, reason: r.reason, nearest: r.nearest ? toCard(r.nearest, ctx, false) : null });
      }
    }
    if (budgetUsd) output.plan.remaining_usd = budgetUsd - output.plan.total_usd;

    const lines: string[] = [`Shortlist for ${input.room.replace("_", " ")}: ${count(output.slots.length, "slot")}, ${output.unmet.length} unmet.`];
    for (const s of output.slots) {
      const share = s.budget_share_usd ? ` · share ${userMoney(s.budget_share_usd, ctx.user, rates)}` : "";
      const lim = s.size_limits.max_width_cm ? ` · max W ${fromCm(s.size_limits.max_width_cm, unit)} ${unit}` : "";
      lines.push(`\n${s.need.category}${s.need.quantity > 1 ? ` ×${s.need.quantity}` : ""}${share}${lim}`);
      s.options.forEach((o, i) => lines.push(cardText(o, i + 1)));
      if (!s.options.length) lines.push(`   ${s.note}`);
    }
    lines.push(
      `\nPlan (first option per slot): ${userMoney(output.plan.total_usd, ctx.user, rates)}` +
        (budgetUsd ? ` of ${userMoney(budgetUsd, ctx.user, rates)}, ${output.plan.remaining_usd! >= 0 ? "remaining" : "over by"} ${userMoney(Math.abs(output.plan.remaining_usd!), ctx.user, rates)}` : "") +
        (output.plan.price_on_request.length ? `; ${output.plan.price_on_request.length} price on request not included` : "") + ".",
    );
    for (const u of output.unmet) lines.push(`Unmet ${u.category}: ${u.reason}${u.nearest ? ` Nearest: ${u.nearest.title} (${u.nearest.id}, ${u.nearest.price_label}).` : ""}`);
    lines.push(`Assumptions: ${assumptions.join(" ")}`);
    lines.push("Next: save_to_project with the picks the client likes, or compare_pieces for a slot.");
    if (output.slots.some((s) => s.options.length)) lines.push(displayNote("card carousels, one per slot (image, maker, size, price, availability, Save to project, Compare)", "walk through the plan, the running total against the budget, the assumptions and any unmet slot."));
    return { text: lines.join("\n"), structured: output };
  },
});
