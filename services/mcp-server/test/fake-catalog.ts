/** In-memory CatalogApi with a small fictional fixture, close enough to the REST contract for tool tests. */
import { CatalogError, type CatalogApi, type PieceQuery } from "../src/catalog-client";
import type {
  AddItemBody, Category, CreateProjectBody, Currency, Material, Meta, Period, Piece, Project, ProjectItem, ProjectSummary,
  StockStatus, UpdateItemBody, UpdateProjectBody, User,
} from "../src/contract";
import type { ToolContext, ToolUser } from "../src/tools";

export const RATES: Record<Currency, number> = { USD: 1, EUR: 1.08, GBP: 1.27 };

type Seed = {
  id: string; title: string; category: Category; materials: Material[]; period?: Period;
  w: number; d: number; h: number; price: number | null; currency?: Currency;
  status?: StockStatus; lead?: number | null; seller?: string; city?: string; country?: string; tags?: string[];
};

const SELLERS: Record<string, { name: string; type: "gallery" | "dealer" | "studio" }> = {
  sl_north: { name: "Gallery Nordlys", type: "gallery" },
  sl_dealer: { name: "Fernhall Dealers", type: "dealer" },
  sl_studio: { name: "Studio Calder Row", type: "studio" },
};

const SEEDS: Seed[] = [
  { id: "pc_sb000001", title: "Walnut sideboard with tambour doors", category: "sideboard", materials: ["walnut", "brass"], period: "Mid-Century Modern", w: 172, d: 45, h: 78, price: 3800, tags: ["warm"] },
  { id: "pc_sb000002", title: "Long walnut sideboard", category: "sideboard", materials: ["walnut"], period: "Mid-Century Modern", w: 186, d: 46, h: 76, price: 3650, status: "made_to_order", lead: 10 },
  { id: "pc_sb000003", title: "Walnut sideboard, brass pulls", category: "sideboard", materials: ["walnut"], period: "Scandinavian Modern", w: 175, d: 44, h: 80, price: 4400 },
  { id: "pc_sb000004", title: "Oak sideboard", category: "sideboard", materials: ["oak"], period: "Scandinavian Modern", w: 170, d: 45, h: 75, price: 3000, seller: "sl_dealer" },
  { id: "pc_sb000005", title: "Walnut credenza", category: "credenza", materials: ["walnut"], period: "Mid-Century Modern", w: 160, d: 45, h: 70, price: 3200 },
  { id: "pc_sb000006", title: "Sold walnut sideboard", category: "sideboard", materials: ["walnut"], period: "Mid-Century Modern", w: 168, d: 45, h: 78, price: 3500, status: "sold" },
  { id: "pc_so000001", title: "Bouclé three-seat sofa", category: "sofa", materials: ["bouclé", "oak"], period: "Contemporary", w: 220, d: 95, h: 72, price: 5200, tags: ["warm", "soft"] },
  { id: "pc_so000002", title: "Low teak sofa", category: "sofa", materials: ["teak", "wool"], period: "Mid-Century Modern", w: 300, d: 90, h: 70, price: 6100 },
  { id: "pc_ct000001", title: "Travertine coffee table", category: "coffee_table", materials: ["travertine"], period: "Brutalist", w: 120, d: 70, h: 35, price: null, tags: ["sculptural"] },
  { id: "pc_ct000002", title: "Walnut coffee table", category: "coffee_table", materials: ["walnut"], period: "Mid-Century Modern", w: 110, d: 60, h: 38, price: 1400, currency: "EUR" },
  { id: "pc_lc000001", title: "Teak lounge chair", category: "lounge_chair", materials: ["teak", "leather"], period: "Mid-Century Modern", w: 75, d: 80, h: 78, price: 2600, seller: "sl_dealer" },
  { id: "pc_rg000001", title: "Hand-knotted wool rug", category: "rug", materials: ["wool"], period: "Contemporary", w: 300, d: 200, h: 1, price: 2200 },
  { id: "pc_fl000001", title: "Brass floor lamp", category: "floor_lamp", materials: ["brass"], period: "Mid-Century Modern", w: 40, d: 40, h: 160, price: 900 },
  { id: "pc_st000001", title: "Oak side table", category: "side_table", materials: ["oak"], period: "Scandinavian Modern", w: 45, d: 45, h: 50, price: 450, status: "on_hold" },
  { id: "pc_st000002", title: "Cherry side table", category: "side_table", materials: ["cherry"], period: "Mid-Century Modern", w: 50, d: 40, h: 52, price: 520, lead: 16, status: "made_to_order" },
  { id: "pc_dt000001", title: "Oak dining table", category: "dining_table", materials: ["oak"], period: "Scandinavian Modern", w: 200, d: 95, h: 74, price: 4100, currency: "GBP" },
  { id: "pc_dc000001", title: "Ash dining chair", category: "dining_chair", materials: ["ash", "linen"], period: "Scandinavian Modern", w: 48, d: 50, h: 80, price: 480 },
];

function toPiece(s: Seed): Piece {
  const currency = s.currency ?? "USD";
  const seller = s.seller ?? "sl_north";
  return {
    id: s.id, title: s.title, category: s.category, maker: { id: "mk_1", name: "Atelier Vell" }, period: s.period ?? "Contemporary",
    year: 1964, origin_country: "DK", materials: s.materials, finish: "oiled",
    dimensions_cm: { width: s.w, depth: s.d, height: s.h },
    price: s.price === null ? null : { amount: s.price, currency },
    price_usd: s.price === null ? null : Math.round(s.price * RATES[currency]),
    condition: "excellent",
    stock: { status: s.status ?? "in_stock", quantity: 1, lead_time_weeks: s.lead ?? null },
    seller: { id: seller, name: SELLERS[seller]!.name, type: SELLERS[seller]!.type, city: s.city ?? "Copenhagen", country: s.country ?? "DK" },
    ships_to: ["worldwide"], description: `${s.title}. A fictional piece used in tests; the description is long enough to be cut in lists. `.repeat(4).trim(),
    tags: s.tags ?? [], images: [{ url: `https://catalog.internal/images/${s.id}/front.svg`, view: "front", width: 800, height: 600 }],
    listed_at: "2026-10-01", url: `https://catalog.internal/pieces/${s.id}`,
  };
}

export const PIECES: Piece[] = SEEDS.map(toPiece);

export class FakeCatalog implements CatalogApi {
  pieces = PIECES.map((p) => structuredClone(p));
  projects: Project[] = [];
  calls: string[] = [];
  private seq = 1;
  failOn?: (op: string) => boolean;

  constructor(readonly user: User) {
    this.projects.push(this.newProject({ name: "Hale residence", client: "Hale family", budget_usd: 20000 }));
    this.projects.push(this.newProject({ name: "Showroom wishlist" }));
  }

  private newProject(body: CreateProjectBody): Project {
    const now = "2026-11-30T10:00:00Z";
    return { id: `pj_${this.seq++}`, name: body.name, client: body.client ?? null, budget_usd: body.budget_usd ?? null, notes: body.notes ?? null, item_count: 0, rooms: [], total_usd: 0, price_on_request_count: 0, created_at: now, updated_at: now, items: [] };
  }

  private summary(p: Project): ProjectSummary {
    const { items, ...rest } = p;
    void items;
    return { ...rest };
  }

  private recompute(p: Project) {
    p.item_count = p.items.length;
    p.rooms = [...new Set(p.items.map((i) => i.room))];
    p.total_usd = p.items.reduce((s, i) => s + (i.piece?.price_usd ?? 0) * i.quantity, 0);
    p.price_on_request_count = p.items.filter((i) => i.piece && i.piece.price_usd === null).length;
  }

  private compact(id: string) {
    const p = this.pieces.find((x) => x.id === id);
    if (!p) return null;
    const { year, origin_country, finish, condition, ships_to, description, tags, images, listed_at, ...rest } = p;
    void [year, origin_country, finish, condition, ships_to, description, tags, images, listed_at];
    return { ...rest, image_url: `/images/${p.id}/front.svg` };
  }

  private project(id: string): Project {
    const p = this.projects.find((x) => x.id === id);
    if (!p) throw new CatalogError(404, "not_found", `No project ${id}.`);
    return p;
  }

  async meta(): Promise<Meta> {
    return { catalog_version: "test", total_pieces: this.pieces.length, categories: [], periods: [], materials: [], countries: [], cities: [], currency_rates: RATES };
  }

  async searchPieces(q: PieceQuery) {
    this.calls.push("search");
    const stock = q.stock ?? ["in_stock", "made_to_order"];
    const hasPrice = q.min_price !== undefined || q.max_price !== undefined;
    const includePor = q.include_price_on_request ?? !hasPrice;
    let items = this.pieces.filter((p) => {
      const d = p.dimensions_cm;
      if (q.category && !q.category.includes(p.category)) return false;
      if (q.material && !p.materials.some((m) => q.material!.includes(m))) return false;
      if (q.period && !q.period.includes(p.period)) return false;
      if (q.seller_id && !q.seller_id.includes(p.seller.id)) return false;
      if (q.country && !q.country.includes(p.seller.country)) return false;
      if (!stock.includes(p.stock.status)) return false;
      if (q.q && !`${p.title} ${p.description}`.toLowerCase().includes(q.q.toLowerCase())) return false;
      if (q.min_width !== undefined && d.width < q.min_width) return false;
      if (q.max_width !== undefined && d.width > q.max_width) return false;
      if (q.max_depth !== undefined && d.depth > q.max_depth) return false;
      if (q.max_height !== undefined && d.height > q.max_height) return false;
      if (p.price_usd === null) return includePor;
      if (q.min_price !== undefined && p.price_usd < q.min_price) return false;
      if (q.max_price !== undefined && p.price_usd > q.max_price) return false;
      return true;
    });
    if (q.sort === "price_asc") items = [...items].sort((a, b) => (a.price_usd ?? 1e9) - (b.price_usd ?? 1e9));
    if (q.sort === "width_asc") items = [...items].sort((a, b) => a.dimensions_cm.width - b.dimensions_cm.width);
    const offset = q.cursor ? Number(q.cursor) : 0;
    const limit = q.limit ?? 20;
    const page = items.slice(offset, offset + limit);
    return {
      items: page, total: items.length, next_cursor: offset + limit < items.length ? String(offset + limit) : null,
      applied: { stock, include_price_on_request: includePor, sort: q.sort ?? "relevance", limit },
    };
  }

  async getPiece(id: string) {
    const p = this.pieces.find((x) => x.id === id);
    if (!p) throw new CatalogError(404, "not_found", `No piece ${id}.`);
    return p;
  }
  async getPieces(ids: string[]) {
    return { items: ids.flatMap((id) => this.pieces.filter((p) => p.id === id)), missing: ids.filter((id) => !this.pieces.some((p) => p.id === id)) };
  }
  async me() { return this.user; }
  async listProjects() { return { items: this.projects.map((p) => this.summary(p)) }; }
  async createProject(body: CreateProjectBody) {
    const p = this.newProject(body);
    this.projects.push(p);
    return this.summary(p);
  }
  async getProject(id: string) { return structuredClone(this.project(id)); }
  async updateProject(id: string, body: UpdateProjectBody) {
    const p = this.project(id);
    if (body.name !== undefined) p.name = body.name;
    if (body.budget_usd !== undefined) p.budget_usd = body.budget_usd;
    return this.summary(p);
  }
  async addItem(projectId: string, body: AddItemBody) {
    this.calls.push("addItem");
    const p = this.project(projectId);
    const room = body.room ?? "General";
    const existing = p.items.find((i) => i.piece_id === body.piece_id && i.room === room);
    if (existing) {
      if (body.quantity) existing.quantity = body.quantity;
      this.recompute(p);
      return { item: existing, outcome: "updated" as const, project: this.summary(p) };
    }
    const item: ProjectItem = { id: `it_${this.seq++}`, piece_id: body.piece_id, room, quantity: body.quantity ?? 1, note: body.note ?? null, added_at: "2026-11-30", piece: this.compact(body.piece_id) };
    p.items.push(item);
    this.recompute(p);
    return { item, outcome: "added" as const, project: this.summary(p) };
  }
  async updateItem(projectId: string, itemId: string, body: UpdateItemBody) {
    this.calls.push("updateItem");
    if (this.failOn?.("updateItem")) throw new CatalogError(500, "internal_error", "Storage failed.");
    const p = this.project(projectId);
    const item = p.items.find((i) => i.id === itemId);
    if (!item) throw new CatalogError(404, "not_found", `No item ${itemId}.`);
    if (body.piece_id) { item.piece_id = body.piece_id; item.piece = this.compact(body.piece_id); }
    if (body.room) item.room = body.room;
    if (body.quantity) item.quantity = body.quantity;
    if (body.note !== undefined) item.note = body.note;
    this.recompute(p);
    return { item, project: this.summary(p) };
  }
  async removeItem(projectId: string, itemId: string) {
    this.calls.push("removeItem");
    const p = this.project(projectId);
    p.items = p.items.filter((i) => i.id !== itemId);
    this.recompute(p);
    return { removed_item_id: itemId, project: this.summary(p) };
  }
}

export const DESIGNER: User = { id: "us_designer", name: "Test Studio", role: "designer", seller_id: null, units: "cm", currency: "USD" };
export const DEALER: User = { id: "us_dealer", name: "Test Dealer", role: "dealer", seller_id: "sl_dealer", units: "cm", currency: "USD" };

export function makeCtx(opts: { user?: User; scopes?: string[]; units?: "cm" | "in"; currency?: Currency } = {}) {
  const u = opts.user ?? DESIGNER;
  const catalog = new FakeCatalog(u);
  const user: ToolUser = { id: u.id, name: u.name, role: u.role, sellerId: u.seller_id, units: opts.units ?? u.units, currency: opts.currency ?? u.currency };
  const ctx: ToolContext = {
    catalog, user,
    scopes: opts.scopes ?? ["catalog:read", "projects:read", "projects:write"],
    config: { catalogPublicUrl: "https://catalog.example.test" },
  };
  return { ctx, catalog };
}
