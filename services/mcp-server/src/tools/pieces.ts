import * as z from "zod";
import type { Piece } from "../contract";
import { availabilityLabel, formatDimensions, formatMoney, fromCm, imageUrl, priceLabel, publicUrl, toCard, toCm, toUsd } from "./format";
import { budgetSchema, currencySchema, pieceIdSchema, readBudget, unitSchema } from "./schemas";
import { defineTool, ToolError, type ToolContext } from "./types";

/** Batch fetch that fails with the ids that do not exist and how to find valid ones. */
export async function fetchPieces(ctx: ToolContext, ids: string[]): Promise<Piece[]> {
  const unique = [...new Set(ids)];
  const res = await ctx.catalog.getPieces(unique);
  if (res.missing.length) {
    throw new ToolError(
      `No piece with id ${res.missing.map((m) => `"${m}"`).join(", ")} in the catalog.` +
        (res.items.length ? ` Found: ${res.items.map((p) => p.id).join(", ")}.` : ""),
      "Use ids exactly as returned by search_pieces or shortlist_for_brief (they start with \"pc_\").",
    );
  }
  return unique.map((id) => res.items.find((p) => p.id === id)!);
}

const detailSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  maker: z.object({ id: z.string(), name: z.string() }),
  period: z.string(),
  year: z.number().nullable(),
  origin_country: z.string(),
  materials: z.array(z.string()),
  finish: z.string().nullable(),
  dimensions: z.string(),
  dimensions_cm: z.object({ width: z.number(), depth: z.number(), height: z.number(), seat_height: z.number().optional(), diameter: z.number().optional() }),
  price: z.object({ amount: z.number(), currency: z.string() }).nullable(),
  price_usd: z.number().nullable(),
  price_label: z.string(),
  condition: z.string(),
  availability: z.string(),
  availability_label: z.string(),
  quantity_available: z.number(),
  lead_time_weeks: z.number().nullable(),
  seller: z.object({ id: z.string(), name: z.string(), type: z.string(), city: z.string(), country: z.string() }),
  ships_to: z.array(z.string()),
  description: z.string(),
  tags: z.array(z.string()),
  images: z.array(z.object({ url: z.string(), view: z.string(), width: z.number(), height: z.number() })),
  scale_image_url: z.string(),
  listed_at: z.string(),
  url: z.string(),
  similar: z.array(z.object({ id: z.string(), title: z.string(), price_label: z.string() })),
});

export const getPieceDetails = defineTool({
  name: "get_piece_details",
  title: "Piece details",
  description: [
    "Full specs for 1–5 pieces you already have ids for: every field, full description, all image URLs (vector drawings, usable at any size, good for mood boards), a scale drawing, condition, shipping countries, lead time, seller, and 3 similar pieces.",
    "Use it when the user asks about one piece in depth or about a detail that search cards leave out (condition, shipping, full description, more images), or before quoting a piece to a client. Search cards already carry size, price, availability and location, so it is not needed to present or recommend search results. To weigh pieces against each other, use compare_pieces.",
    'Example: { "piece_ids": ["pc_7k2m9q4x"] }',
  ].join("\n"),
  inputSchema: z.object({ piece_ids: z.array(pieceIdSchema).min(1).max(5).describe("1 to 5 piece ids") }),
  outputSchema: z.object({ pieces: z.array(detailSchema) }),
  annotations: { readOnlyHint: true, openWorldHint: false },
  scopes: ["catalog:read"],
  async handler(input, ctx) {
    const pieces = await fetchPieces(ctx, input.piece_ids);
    const similar = await Promise.all(
      pieces.map(async (p) => {
        try {
          const res = await ctx.catalog.searchPieces({ category: [p.category], period: [p.period], limit: 4 });
          return res.items.filter((x) => x.id !== p.id).slice(0, 3).map((x) => ({ id: x.id, title: x.title, price_label: priceLabel(x) }));
        } catch {
          return [];
        }
      }),
    );
    const out = pieces.map((p, i) => ({
      id: p.id, title: p.title, category: p.category, maker: p.maker, period: p.period, year: p.year,
      origin_country: p.origin_country, materials: p.materials, finish: p.finish,
      dimensions: formatDimensions(p.dimensions_cm), dimensions_cm: p.dimensions_cm,
      price: p.price, price_usd: p.price_usd, price_label: priceLabel(p), condition: p.condition,
      availability: p.stock.status, availability_label: availabilityLabel(p.stock), quantity_available: p.stock.quantity,
      lead_time_weeks: p.stock.lead_time_weeks, seller: p.seller, ships_to: p.ships_to, description: p.description, tags: p.tags,
      images: p.images.map((img) => ({ ...img, url: publicUrl(img.url, ctx.config) })),
      scale_image_url: imageUrl(p, ctx.config, "scale"),
      listed_at: p.listed_at, url: publicUrl(p.url, ctx.config), similar: similar[i]!,
    }));
    const text = out
      .map((p) =>
        [
          `${p.title}, ${p.maker.name} (${p.period}${p.year ? `, c. ${p.year}` : ""}, ${p.origin_country})`,
          `${p.dimensions} · ${p.materials.join(", ")}${p.finish ? `, ${p.finish}` : ""} · condition ${p.condition}`,
          `${p.price_label} · ${p.availability_label}${p.quantity_available > 1 ? ` (${p.quantity_available} available)` : ""} · ${p.seller.name}, ${p.seller.city} · ships to ${p.ships_to.join(", ")}`,
          p.description,
          `Images: ${p.images.map((img) => `${img.view} ${img.url}`).join(" · ")}`,
          `Listing ${p.url} · id ${p.id}`,
          p.similar.length ? `Similar: ${p.similar.map((s) => `${s.title} (${s.id})`).join("; ")}` : "",
        ].filter(Boolean).join("\n"),
      )
      .join("\n\n");
    return { text, structured: { pieces: out } };
  },
});

const LETTERS = ["A", "B", "C", "D"];

/** Plain-language differences between pieces, each compared with the first one (A). */
export function describeDifferences(pieces: Piece[], unit: "cm" | "in"): string[] {
  const out: string[] = [];
  const a = pieces[0]!;
  const len = (cm: number) => `${fromCm(Math.abs(cm), unit)} ${unit}`;
  for (let i = 1; i < pieces.length; i++) {
    const p = pieces[i]!;
    const parts: string[] = [];
    const dw = p.dimensions_cm.width - a.dimensions_cm.width;
    if (Math.abs(dw) >= 2) parts.push(`${len(dw)} ${dw > 0 ? "wider" : "narrower"}`);
    const dd = p.dimensions_cm.depth - a.dimensions_cm.depth;
    if (Math.abs(dd) >= 3) parts.push(`${len(dd)} ${dd > 0 ? "deeper" : "shallower"}`);
    const dh = p.dimensions_cm.height - a.dimensions_cm.height;
    if (Math.abs(dh) >= 3) parts.push(`${len(dh)} ${dh > 0 ? "taller" : "lower"}`);
    if (p.price_usd !== null && a.price_usd !== null) {
      const dp = p.price_usd - a.price_usd;
      if (Math.abs(dp) >= 10) parts.push(`${formatMoney(Math.abs(dp), "USD")} ${dp > 0 ? "more expensive" : "cheaper"}`);
    }
    out.push(parts.length ? `${LETTERS[i]} is ${joinAnd(parts)} than A.` : `${LETTERS[i]} is about the same size and price as A.`);
  }
  const priceOnRequest = pieces.map((p, i) => (p.price_usd === null ? LETTERS[i] : null)).filter(Boolean) as string[];
  if (priceOnRequest.length) out.push(`${joinAnd(priceOnRequest)} ${priceOnRequest.length > 1 ? "are" : "is"} price on request.`);

  const inStock = pieces.map((p, i) => (p.stock.status === "in_stock" ? i : -1)).filter((i) => i >= 0);
  const others = pieces.map((_, i) => i).filter((i) => !inStock.includes(i));
  if (inStock.length && others.length) {
    const otherText = others.map((i) => `${LETTERS[i]}: ${availabilityLabel(pieces[i]!.stock).toLowerCase()}`).join("; ");
    out.push(`${joinAnd(inStock.map((i) => LETTERS[i]!))} ${inStock.length === 1 ? "is the only one" : "are"} in stock (${otherText}).`);
  } else if (!inStock.length) {
    out.push(`None is in stock: ${pieces.map((p, i) => `${LETTERS[i]} ${availabilityLabel(p.stock).toLowerCase()}`).join("; ")}.`);
  }

  const periods = new Set(pieces.map((p) => p.period));
  if (periods.size > 1) out.push(`Periods: ${pieces.map((p, i) => `${LETTERS[i]} ${p.period}`).join(", ")}.`);
  for (let i = 0; i < pieces.length; i++) {
    const unique = pieces[i]!.materials.filter((m) => pieces.every((q, j) => j === i || !q.materials.includes(m)));
    if (unique.length && pieces.length > 1) out.push(`Only ${LETTERS[i]} uses ${joinAnd(unique)}.`);
  }
  const conditions = new Set(pieces.map((p) => p.condition));
  if (conditions.size > 1) out.push(`Condition: ${pieces.map((p, i) => `${LETTERS[i]} ${p.condition}`).join(", ")}.`);
  return out;
}

function joinAnd(xs: string[]): string {
  return xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

export const comparePieces = defineTool({
  name: "compare_pieces",
  title: "Compare pieces",
  description: [
    "Side-by-side comparison of 2–4 pieces: one row each (size in both units, price, availability, lead time, materials, condition, seller) plus `differences` in plain language, e.g. \"B is 14 cm wider and $820 cheaper than A\", \"C is the only one in stock\".",
    "Pass `fit` to check each piece against size limits and a per-piece budget. Use it when the user is choosing between options; for full specs of one piece, use get_piece_details.",
    'Example: { "piece_ids": ["pc_a", "pc_b"], "fit": { "max_width": 180, "budget": 4000 } }',
  ].join("\n"),
  inputSchema: z.object({
    piece_ids: z.array(pieceIdSchema).min(2).max(4).describe("2 to 4 piece ids; the first one is A, the reference"),
    fit: z
      .object({
        max_width: z.number().positive().optional(),
        max_depth: z.number().positive().optional(),
        max_height: z.number().positive().optional(),
        budget: budgetSchema("Per-piece budget").optional(),
      })
      .optional()
      .describe("Limits in `unit` and `currency`"),
    unit: unitSchema,
    currency: currencySchema,
  }),
  outputSchema: z.object({
    rows: z.array(z.object({
      label: z.string(), id: z.string(), title: z.string(), maker: z.string(), dimensions: z.string(),
      width_cm: z.number(), depth_cm: z.number(), height_cm: z.number(), price_label: z.string(), price_usd: z.number().nullable(),
      availability: z.string(), lead_time_weeks: z.number().nullable(), materials: z.array(z.string()), condition: z.string(),
      period: z.string(), location: z.string(), image_url: z.string(),
    })),
    differences: z.array(z.string()),
    fits: z.array(z.object({ id: z.string(), fits: z.boolean(), reasons: z.array(z.string()) })).optional(),
  }),
  annotations: { readOnlyHint: true, openWorldHint: false },
  scopes: ["catalog:read"],
  async handler(input, ctx) {
    if (new Set(input.piece_ids).size < 2) throw new ToolError("compare_pieces needs at least two different piece ids.", "Pass 2 to 4 distinct ids.");
    const unit = input.unit ?? ctx.user.units;
    const currency = input.currency ?? ctx.user.currency;
    const pieces = await fetchPieces(ctx, input.piece_ids);
    const rows = pieces.map((p, i) => {
      const card = toCard(p, ctx, false);
      return {
        label: LETTERS[i]!, id: p.id, title: p.title, maker: card.maker, dimensions: card.dimensions,
        width_cm: card.width_cm, depth_cm: card.depth_cm, height_cm: card.height_cm, price_label: card.price_label,
        price_usd: p.price_usd, availability: card.availability_label, lead_time_weeks: card.lead_time_weeks,
        materials: p.materials, condition: p.condition, period: p.period, location: card.location, image_url: card.image_url,
      };
    });
    const differences = describeDifferences(pieces, unit);
    let fits: { id: string; fits: boolean; reasons: string[] }[] | undefined;
    if (input.fit) {
      const rates = (await ctx.catalog.meta()).currency_rates;
      const f = input.fit;
      fits = pieces.map((p) => {
        const reasons: string[] = [];
        const check = (axis: "width" | "depth" | "height", limit?: number) => {
          if (limit === undefined) return;
          const cm = p.dimensions_cm[axis];
          if (cm > toCm(limit, unit)) reasons.push(`${axis} ${fromCm(cm, unit)} ${unit} is over ${limit} ${unit}`);
        };
        check("width", f.max_width);
        check("depth", f.max_depth);
        check("height", f.max_height);
        if (f.budget !== undefined) {
          const b = readBudget(f.budget, currency);
          if (p.price_usd === null) reasons.push("price on request, cannot check the budget");
          else if (p.price_usd > toUsd(b.total, b.currency, rates)) reasons.push(`price ${priceLabel(p)} is over ${formatMoney(b.total, b.currency)}`);
        }
        return { id: p.id, fits: reasons.length === 0, reasons };
      });
    }
    const lines = rows.map((r) => `${r.label}. ${r.title}, ${r.maker} · ${r.dimensions} · ${r.price_label} · ${r.availability} · ${r.materials.join(", ")} · ${r.id}`);
    lines.push("Differences:", ...differences.map((d) => `- ${d}`));
    if (fits) lines.push("Fit:", ...fits.map((f, i) => `- ${LETTERS[i]} ${f.fits ? "fits" : `does not fit: ${f.reasons.join("; ")}`}`));
    return { text: lines.join("\n"), structured: { rows, differences, ...(fits ? { fits } : {}) } };
  },
});
