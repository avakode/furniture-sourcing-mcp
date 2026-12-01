/**
 * Contract of the mock platform API (services/catalog-api, base path /v1).
 * Both services import these types, so the REST shapes have one source of truth.
 * See docs/design.md, section 2.
 */

// ── Vocabulary ────────────────────────────────────────────────────────────────

export const CATEGORIES = [
  "sideboard", "credenza", "cabinet", "bookcase",
  "dining_table", "coffee_table", "side_table", "console_table", "desk",
  "dining_chair", "lounge_chair", "armchair", "sofa", "daybed", "bench", "stool",
  "bed", "nightstand",
  "floor_lamp", "table_lamp", "pendant_lamp", "wall_sconce",
  "rug", "mirror",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const PERIODS = [
  "Art Deco", "Bauhaus", "Mid-Century Modern", "Scandinavian Modern", "Brutalist",
  "Space Age", "Postmodern", "Japandi", "Contemporary", "Antique",
] as const;
export type Period = (typeof PERIODS)[number];

export const MATERIALS = [
  "walnut", "oak", "teak", "rosewood", "ash", "elm", "pine", "cherry", "mahogany", "birch",
  "rattan", "cane",
  "brass", "steel", "chrome", "aluminium", "bronze",
  "glass", "marble", "travertine", "granite", "ceramic",
  "leather", "bouclé", "wool", "linen", "velvet",
  "lacquer", "paper", "plaster",
] as const;
export type Material = (typeof MATERIALS)[number];

export const CURRENCIES = ["USD", "EUR", "GBP"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const STOCK_STATUSES = ["in_stock", "made_to_order", "on_hold", "sold"] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];

export const CONDITIONS = ["new", "excellent", "good", "restored", "patina"] as const;
export type Condition = (typeof CONDITIONS)[number];

export const SELLER_TYPES = ["gallery", "studio", "maker", "dealer"] as const;
export type SellerType = (typeof SELLER_TYPES)[number];

export const IMAGE_VIEWS = ["front", "side", "detail", "scale"] as const;
export type ImageView = (typeof IMAGE_VIEWS)[number];

export const SORTS = ["relevance", "price_asc", "price_desc", "newest", "width_asc", "width_desc"] as const;
export type Sort = (typeof SORTS)[number];

export const USER_ROLES = ["designer", "dealer", "homeowner"] as const;
export type UserRole = (typeof USER_ROLES)[number];

// ── Catalog ───────────────────────────────────────────────────────────────────

export type DimensionsCm = {
  width: number;
  depth: number;
  height: number;
  seat_height?: number;
  diameter?: number;
};

export type Money = { amount: number; currency: Currency };

export type SellerRef = { id: string; name: string; type: SellerType; city: string; country: string };

export type PieceImage = { url: string; view: ImageView; width: number; height: number };

export type Piece = {
  /** "pc_" + 8 base36 chars, stable across catalog builds */
  id: string;
  title: string;
  category: Category;
  maker: { id: string; name: string };
  period: Period;
  /** circa */
  year: number | null;
  /** ISO 3166-1 alpha-2 */
  origin_country: string;
  /** normalized, primary material first */
  materials: Material[];
  finish: string | null;
  dimensions_cm: DimensionsCm;
  /** null = price on request */
  price: Money | null;
  /** normalized with the static demo rates from GET /v1/meta */
  price_usd: number | null;
  condition: Condition;
  stock: { status: StockStatus; quantity: number; lead_time_weeks: number | null };
  seller: SellerRef;
  /** ISO country codes or ["worldwide"] */
  ships_to: string[];
  description: string;
  tags: string[];
  images: PieceImage[];
  /** ISO date */
  listed_at: string;
  /** listing page on the mock platform */
  url: string;
};

export type Seller = SellerRef & {
  about: string;
  founded: number | null;
  piece_count: number;
  url: string;
};

export type FacetCount = { value: string; label: string; count: number };

export type Meta = {
  catalog_version: string;
  total_pieces: number;
  categories: FacetCount[];
  periods: FacetCount[];
  materials: FacetCount[];
  countries: FacetCount[];
  cities: FacetCount[];
  /** units of USD per one unit of the currency, e.g. { USD: 1, EUR: 1.08, GBP: 1.27 } */
  currency_rates: Record<Currency, number>;
};

/** Normalized filters echoed back by GET /v1/pieces */
export type AppliedFilters = {
  q?: string;
  category?: Category[];
  material?: Material[];
  period?: Period[];
  maker?: string[];
  seller_id?: string[];
  country?: string[];
  city?: string[];
  stock: StockStatus[];
  min_width?: number; max_width?: number;
  min_depth?: number; max_depth?: number;
  min_height?: number; max_height?: number;
  min_price?: number; max_price?: number;
  include_price_on_request: boolean;
  sort: Sort;
  limit: number;
};

export type PieceSearchResponse = {
  items: Piece[];
  total: number;
  next_cursor: string | null;
  applied: AppliedFilters;
};

export type PieceBatchResponse = { items: Piece[]; missing: string[] };

// ── Users and projects ────────────────────────────────────────────────────────

export type User = {
  id: string;
  name: string;
  role: UserRole;
  /** set for dealers: the seller whose listings they own */
  seller_id: string | null;
  units: "cm" | "in";
  currency: Currency;
};

/** POST /v1/users (internal): create a sandbox account from a template */
export type CreateUserBody = { template: UserRole; name: string };

/** Compact piece embedded in project items */
export type PieceCompact = Pick<
  Piece,
  "id" | "title" | "category" | "maker" | "period" | "materials" | "dimensions_cm" | "price" | "price_usd" | "stock" | "seller" | "url"
> & { image_url: string };

export type ProjectItem = {
  id: string;
  piece_id: string;
  /** free text, "General" when not given */
  room: string;
  quantity: number;
  note: string | null;
  added_at: string;
  /** null when the piece is no longer in the catalog */
  piece: PieceCompact | null;
};

export type ProjectSummary = {
  id: string;
  name: string;
  client: string | null;
  budget_usd: number | null;
  notes: string | null;
  item_count: number;
  rooms: string[];
  /** sum of price_usd × quantity over priced items */
  total_usd: number;
  price_on_request_count: number;
  created_at: string;
  updated_at: string;
};

export type Project = ProjectSummary & { items: ProjectItem[] };

export type ProjectListResponse = { items: ProjectSummary[] };

export type CreateProjectBody = { name: string; client?: string; budget_usd?: number; notes?: string };
export type UpdateProjectBody = { name?: string; client?: string | null; budget_usd?: number | null; notes?: string | null };
export type AddItemBody = { piece_id: string; room?: string; quantity?: number; note?: string };
export type UpdateItemBody = { piece_id?: string; room?: string; quantity?: number; note?: string | null };

/** POST /v1/projects/{id}/items → the item plus whether it was created or merged into an existing one */
export type AddItemResponse = { item: ProjectItem; outcome: "added" | "updated"; project: ProjectSummary };

/** PATCH /v1/projects/{id}/items/{item_id} → the changed item and the project's new totals */
export type UpdateItemResponse = { item: ProjectItem; project: ProjectSummary };

/** DELETE /v1/projects/{id}/items/{item_id} → the id that was removed and the project's new totals */
export type DeleteItemResponse = { removed_item_id: string; project: ProjectSummary };

// ── Errors (application/problem+json) ─────────────────────────────────────────

export const PROBLEM_CODES = [
  "validation_failed", "unknown_value", "not_found", "unauthorized", "forbidden",
  "conflict", "limit_exceeded", "piece_unavailable", "method_not_allowed", "internal_error",
] as const;
export type ProblemCode = (typeof PROBLEM_CODES)[number];

export type Problem = {
  type: string;
  title: string;
  status: number;
  code: ProblemCode;
  detail: string;
  /** what the caller can do next */
  hint?: string;
  errors?: { path: string; message: string }[];
};

// ── Limits ────────────────────────────────────────────────────────────────────

export const LIMITS = {
  search_limit_default: 20,
  search_limit_max: 50,
  batch_ids_max: 20,
  projects_per_user: 50,
  items_per_project: 200,
  quantity_max: 99,
  q_max_chars: 200,
  q_max_words: 16,
} as const;

/** Headers used between the MCP server and the platform API */
export const HEADERS = {
  internalKey: "X-Internal-Key",
  userId: "X-User-Id",
  idempotencyKey: "Idempotency-Key",
} as const;
