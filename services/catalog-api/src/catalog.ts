import raw from "./data/catalog.json";
import type {
  Category, Condition, Currency, DimensionsCm, FacetCount, ImageView, Material, Meta, Money, Period, Piece, PieceCompact,
  Seller, SellerRef, SellerType, StockStatus,
} from "./contract";
import { IMAGE_VIEWS } from "./contract";
import { COUNTRY_NAMES, labelOf } from "./vocab";

export type RawPiece = {
  id: string; title: string; category: Category; maker_id: string; period: Period; year: number | null;
  origin_country: string; materials: Material[]; finish: string | null; dimensions_cm: DimensionsCm;
  price: Money | null; price_usd: number | null; condition: Condition;
  stock: { status: StockStatus; quantity: number; lead_time_weeks: number | null };
  seller_id: string; ships_to: string[]; description: string; tags: string[]; listed_at: string;
};
export type RawSeller = { id: string; name: string; type: SellerType; city: string; country: string; about: string; founded: number | null };
export type RawMaker = { id: string; name: string; country: string; kind: string; tier: number };
type RawCatalog = {
  catalog_version: string; dealer_seller_id: string; currency_rates: Record<Currency, number>;
  makers: RawMaker[]; sellers: RawSeller[]; pieces: RawPiece[];
};

const data = raw as unknown as RawCatalog;

/** The seller whose inventory the `dealer` account template owns. */
export const DEALER_SELLER_ID: string = data.dealer_seller_id;
export const CATALOG_VERSION = data.catalog_version;
export const CURRENCY_RATES = data.currency_rates;

export const PIECES: readonly RawPiece[] = data.pieces;
const pieceById = new Map(PIECES.map((p) => [p.id, p]));
const sellerById = new Map(data.sellers.map((s) => [s.id, s]));
const makerById = new Map(data.makers.map((m) => [m.id, m]));
export const SELLERS: readonly RawSeller[] = data.sellers;
export const MAKERS: readonly RawMaker[] = data.makers;

export const rawPiece = (id: string) => pieceById.get(id);
export const rawSeller = (id: string) => sellerById.get(id);
export const rawMaker = (id: string) => makerById.get(id);

const IMAGE_SIZE = { width: 1200, height: 900 };

export const imageUrl = (base: string, id: string, view: ImageView) => `${base}/images/${id}/${view}.svg`;
export const pieceUrl = (base: string, id: string) => `${base}/pieces/${id}`;
export const sellerUrl = (base: string, id: string) => `${base}/sellers/${id}`;

export function sellerRef(s: RawSeller): SellerRef {
  return { id: s.id, name: s.name, type: s.type, city: s.city, country: s.country };
}

export function toPiece(p: RawPiece, base: string): Piece {
  const maker = makerById.get(p.maker_id) as RawMaker;
  return {
    id: p.id, title: p.title, category: p.category, maker: { id: maker.id, name: maker.name }, period: p.period,
    year: p.year, origin_country: p.origin_country, materials: p.materials, finish: p.finish,
    dimensions_cm: p.dimensions_cm, price: p.price, price_usd: p.price_usd, condition: p.condition, stock: p.stock,
    seller: sellerRef(sellerById.get(p.seller_id) as RawSeller), ships_to: p.ships_to, description: p.description,
    tags: p.tags, images: IMAGE_VIEWS.map((view) => ({ url: imageUrl(base, p.id, view), view, ...IMAGE_SIZE })),
    listed_at: p.listed_at, url: pieceUrl(base, p.id),
  };
}

export function toCompact(p: RawPiece, base: string): PieceCompact {
  const maker = makerById.get(p.maker_id) as RawMaker;
  return {
    id: p.id, title: p.title, category: p.category, maker: { id: maker.id, name: maker.name }, period: p.period,
    materials: p.materials, dimensions_cm: p.dimensions_cm, price: p.price, price_usd: p.price_usd, stock: p.stock,
    seller: sellerRef(sellerById.get(p.seller_id) as RawSeller), url: pieceUrl(base, p.id),
    image_url: imageUrl(base, p.id, "front"),
  };
}

export function toSeller(s: RawSeller, base: string): Seller {
  return {
    ...sellerRef(s), about: s.about, founded: s.founded,
    piece_count: PIECES.filter((p) => p.seller_id === s.id && p.stock.status !== "sold").length,
    url: sellerUrl(base, s.id),
  };
}

function facet(values: string[], labelFn: (v: string) => string, order: readonly string[] | null): FacetCount[] {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const keys = order ? order.filter((k) => counts.has(k)) : [...counts.keys()].sort((a, b) => (counts.get(b) as number) - (counts.get(a) as number) || a.localeCompare(b));
  return keys.map((value) => ({ value, label: labelFn(value), count: counts.get(value) as number }));
}

let metaCache: Meta | null = null;
export function meta(): Meta {
  if (metaCache) return metaCache;
  const sellerOf = (p: RawPiece) => sellerById.get(p.seller_id) as RawSeller;
  metaCache = {
    catalog_version: CATALOG_VERSION,
    total_pieces: PIECES.length,
    categories: facet(PIECES.map((p) => p.category), labelOf, null),
    periods: facet(PIECES.map((p) => p.period), (v) => v, null),
    materials: facet(PIECES.flatMap((p) => p.materials), labelOf, null),
    countries: facet(PIECES.map((p) => sellerOf(p).country), (v) => COUNTRY_NAMES[v] ?? v, null),
    cities: facet(PIECES.map((p) => sellerOf(p).city), (v) => v, null),
    currency_rates: CURRENCY_RATES,
  };
  return metaCache;
}
