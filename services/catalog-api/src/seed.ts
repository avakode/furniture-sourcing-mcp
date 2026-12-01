import { DEALER_SELLER_ID, PIECES, type RawPiece } from "./catalog";
import type { Category, Period, UserRole } from "./contract";

export type SeedItem = { piece_id: string; room: string; quantity: number; note?: string };
export type SeedProject = { name: string; client: string | null; budget_usd: number | null; notes: string | null; items: SeedItem[] };

const available = (p: RawPiece) => (p.stock.status === "in_stock" || p.stock.status === "made_to_order") && p.price_usd !== null;

/** Deterministic pick: the piece at roughly the 40th price percentile, preferring a style and avoiding repeats. */
function choose(category: Category, period: Period, taken: Set<string>, sellerId?: string): RawPiece {
  const pool = (filter: (p: RawPiece) => boolean) => PIECES.filter((p) => p.category === category && available(p) && !taken.has(p.id) && filter(p))
    .sort((a, b) => (a.price_usd as number) - (b.price_usd as number) || (a.id < b.id ? -1 : 1));
  let list = pool((p) => (!sellerId || p.seller_id === sellerId) && p.period === period);
  if (list.length === 0) list = pool((p) => !sellerId || p.seller_id === sellerId);
  if (list.length === 0) list = pool(() => true);
  const piece = list[Math.floor(list.length * 0.4)] as RawPiece;
  taken.add(piece.id);
  return piece;
}

export function seedFor(template: UserRole): { projects: SeedProject[]; sellerId: string | null } {
  const taken = new Set<string>();
  const item = (category: Category, period: Period, room: string, quantity = 1, note?: string, sellerId?: string): SeedItem => {
    const base = { piece_id: choose(category, period, taken, sellerId).id, room, quantity };
    return note ? { ...base, note } : base;
  };

  if (template === "designer") {
    const P: Period = "Mid-Century Modern";
    return {
      sellerId: null,
      projects: [
        {
          name: "Hale residence", client: "Hale family", budget_usd: 32000, notes: "Open-plan living and dining. Warm woods, nothing glossy.",
          items: [
            item("sofa", P, "Living room"), item("coffee_table", P, "Living room", 1, "Client prefers a lower table than the sofa seat."),
            item("armchair", P, "Living room", 2), item("dining_table", P, "Dining room"),
            item("dining_chair", P, "Dining room", 6, "Set of six needed."), item("sideboard", P, "Dining room"),
          ],
        },
        {
          name: "Harbour Street loft", client: "R. Marlow", budget_usd: 18000, notes: "Bedroom and study for a one-bedroom loft.",
          items: [item("bed", "Japandi", "Bedroom"), item("nightstand", "Japandi", "Bedroom", 2), item("desk", "Contemporary", "Study"), item("bookcase", "Contemporary", "Study"), item("floor_lamp", "Contemporary", "Study")],
        },
      ],
    };
  }

  if (template === "dealer") {
    const P: Period = "Mid-Century Modern";
    return {
      sellerId: DEALER_SELLER_ID,
      projects: [{
        name: "Client wishlist: Okafor home", client: "Okafor family", budget_usd: 15000, notes: "Shortlist from the showroom for a new-build living and dining room.",
        items: [
          item("sideboard", P, "Dining room", 1, "Walnut, under 180 cm.", DEALER_SELLER_ID),
          item("lounge_chair", "Scandinavian Modern", "Living room", 1, undefined, DEALER_SELLER_ID),
          item("coffee_table", "Space Age", "Living room", 1, undefined, DEALER_SELLER_ID),
        ],
      }],
    };
  }

  return {
    sellerId: null,
    projects: [{
      name: "Living room", client: null, budget_usd: 8000, notes: null,
      items: [item("sofa", "Contemporary", "Living room"), item("coffee_table", "Contemporary", "Living room")],
    }],
  };
}
