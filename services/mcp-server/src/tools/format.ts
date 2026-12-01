/** Shared output shapes and the compact text every tool prints. */
import * as z from "zod";
import type { Currency, DimensionsCm, Meta, Piece, PieceCompact, StockStatus } from "../contract";
import type { ToolConfig, ToolContext, ToolUser } from "./types";

export const CM_PER_IN = 2.54;

export const round1 = (n: number) => Math.round(n * 10) / 10;
export const cmToIn = (cm: number) => round1(cm / CM_PER_IN);
export const toCm = (value: number, unit: "cm" | "in") => round1(unit === "in" ? value * CM_PER_IN : value);
export const fromCm = (cm: number, unit: "cm" | "in") => (unit === "in" ? cmToIn(cm) : round1(cm));

export function formatDimensions(d: DimensionsCm): string {
  const parts = d.diameter
    ? [`Ø ${d.diameter}`, `H ${d.height}`]
    : [`W ${d.width}`, `D ${d.depth}`, `H ${d.height}`];
  const inches = d.diameter ? [cmToIn(d.diameter), cmToIn(d.height)] : [cmToIn(d.width), cmToIn(d.depth), cmToIn(d.height)];
  const seat = d.seat_height ? `, seat ${d.seat_height} cm` : "";
  return `${parts.join(" × ")} cm (${inches.join(" × ")} in)${seat}`;
}

export function formatMoney(amount: number, currency: Currency): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
}

/** USD per one unit of each currency, from GET /v1/meta. */
export type Rates = Meta["currency_rates"];
export const toUsd = (amount: number, currency: Currency, rates: Rates) => Math.round(amount * rates[currency]);
export const fromUsd = (usd: number, currency: Currency, rates: Rates) => Math.round(usd / rates[currency]);

export function priceLabel(piece: Pick<Piece, "price" | "price_usd">): string {
  if (!piece.price) return "Price on request";
  const listing = formatMoney(piece.price.amount, piece.price.currency);
  return piece.price.currency === "USD" || piece.price_usd === null ? listing : `${listing} (≈ ${formatMoney(piece.price_usd, "USD")})`;
}

export function availabilityLabel(stock: { status: StockStatus; lead_time_weeks: number | null }): string {
  switch (stock.status) {
    case "in_stock": return "In stock";
    case "made_to_order": return stock.lead_time_weeks ? `Made to order, ${count(stock.lead_time_weeks, "week")}` : "Made to order";
    case "on_hold": return "On hold";
    case "sold": return "Sold";
  }
}

/** "1 room", "2 rooms": every count composed into tool text goes through this. */
export function count(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * Links from the catalog may carry the internal host of the service binding. Image and listing
 * paths are served by the public catalog origin, so links are rebuilt on it.
 */
export function publicUrl(url: string, config: ToolConfig): string {
  try {
    const parsed = new URL(url, config.catalogPublicUrl);
    return new URL(parsed.pathname + parsed.search, config.catalogPublicUrl).toString();
  } catch {
    return url;
  }
}

export function imageUrl(piece: Pick<Piece, "id"> & { images?: Piece["images"]; image_url?: string }, config: ToolConfig, view = "front") {
  const fromImages = piece.images?.find((i) => i.view === view)?.url;
  const source = fromImages ?? (view === "front" ? piece.image_url : undefined) ?? `/images/${piece.id}/${view}.svg`;
  return publicUrl(source, config);
}

export const moneySchema = z.object({ amount: z.number(), currency: z.enum(["USD", "EUR", "GBP"]) });

export const pieceCardSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  maker: z.string(),
  period: z.string(),
  year: z.number().nullable(),
  materials: z.array(z.string()),
  dimensions: z.string().describe("Human-readable, both units"),
  width_cm: z.number(),
  depth_cm: z.number(),
  height_cm: z.number(),
  price: moneySchema.nullable().describe("Listing price; null = price on request"),
  price_usd: z.number().nullable(),
  price_label: z.string(),
  availability: z.enum(["in_stock", "made_to_order", "on_hold", "sold"]),
  availability_label: z.string(),
  lead_time_weeks: z.number().nullable(),
  location: z.string(),
  seller: z.string(),
  summary: z.string().optional(),
  image_url: z.string(),
  url: z.string(),
  from_your_inventory: z.boolean().optional(),
});
export type PieceCard = z.infer<typeof pieceCardSchema>;

export function toCard(piece: Piece | PieceCompact, ctx: Pick<ToolContext, "config" | "user">, withSummary = true): PieceCard {
  const card: PieceCard = {
    id: piece.id,
    title: piece.title,
    category: piece.category,
    maker: piece.maker.name,
    period: piece.period,
    year: "year" in piece ? piece.year : null,
    materials: piece.materials,
    dimensions: formatDimensions(piece.dimensions_cm),
    width_cm: piece.dimensions_cm.width,
    depth_cm: piece.dimensions_cm.depth,
    height_cm: piece.dimensions_cm.height,
    price: piece.price,
    price_usd: piece.price_usd,
    price_label: priceLabel(piece),
    availability: piece.stock.status,
    availability_label: availabilityLabel(piece.stock),
    lead_time_weeks: piece.stock.lead_time_weeks,
    location: `${piece.seller.city}, ${piece.seller.country}`,
    seller: piece.seller.name,
    image_url: imageUrl(piece, ctx.config),
    url: publicUrl(piece.url, ctx.config),
  };
  if (withSummary && "description" in piece) card.summary = truncate(piece.description, 200);
  if (ctx.user.sellerId && piece.seller.id === ctx.user.sellerId) card.from_your_inventory = true;
  return card;
}

/** Three short lines per piece. Image links stay in structured content; in a 50-card list they would cost more than they say. */
/**
 * Appended to the text of tools that have a widget. The server is stateless and cannot see whether the host
 * renders MCP Apps, so the note is conditional. Without it Claude repeated every card as a table under the carousel.
 */
export function displayNote(view: string, instead: string): string {
  return `Display: hosts with MCP Apps show this result to the user as ${view}. If it is shown, do not repeat it as a list or table; ${instead}`;
}

export function cardText(card: PieceCard, index?: number): string {
  const head = `${index !== undefined ? `${index}. ` : ""}${card.title}, ${card.maker} (${card.period}${card.year ? `, c. ${card.year}` : ""})`;
  const mine = card.from_your_inventory ? " · your listing" : "";
  return [
    head,
    `   ${card.dimensions} · ${card.price_label} · ${card.availability_label} · ${card.location}${mine}`,
    `   id ${card.id}`,
  ].join("\n");
}

export function userMoney(usd: number, user: ToolUser, rates: Rates): string {
  if (user.currency === "USD") return formatMoney(usd, "USD");
  return `${formatMoney(fromUsd(usd, user.currency, rates), user.currency)} (${formatMoney(usd, "USD")})`;
}
