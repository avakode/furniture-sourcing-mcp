import type { AppliedFilters, Category, Material, Period, Sort, StockStatus } from "./contract";
import { LIMITS } from "./contract";
import { PIECES, SELLERS, rawMaker, rawSeller, type RawPiece } from "./catalog";
import { ApiProblem, validationFailed } from "./problem";
import { COUNTRY_NAMES, closest, key, resolveCategory, resolveMaterial, resolvePeriod, resolveSort, resolveStock } from "./vocab";

// ── Parameter parsing ─────────────────────────────────────────────────────────

const PARAMS = [
  "q", "category", "material", "period", "maker", "seller_id", "country", "city", "stock",
  "min_width", "max_width", "min_depth", "max_depth", "min_height", "max_height", "min_price", "max_price",
  "include_price_on_request", "sort", "limit", "cursor",
] as const;

function list(sp: URLSearchParams, name: string): string[] {
  return sp.getAll(name).flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
}

const COUNTRY_ALIASES: Record<string, string> = { uk: "GB", usa: "US", england: "GB", unitedkingdom: "GB", unitedstates: "US" };

function resolveCountry(raw: string): string {
  const codes = Object.keys(COUNTRY_NAMES);
  const k = key(raw);
  const byCode = codes.find((c) => c.toLowerCase() === k);
  if (byCode) return byCode;
  const byName = codes.find((c) => key(COUNTRY_NAMES[c] as string) === k) ?? COUNTRY_ALIASES[k];
  if (byName) return byName;
  const near = closest(raw, [...codes, ...Object.values(COUNTRY_NAMES)]);
  const detail = `country '${raw}' is not in the catalog; ${near.length ? "closest: " + near.join(", ") : "use an ISO 3166-1 alpha-2 code such as US, GB, DK"}`;
  throw new ApiProblem(422, "unknown_value", detail, "GET /v1/meta lists the countries sellers are based in.", [{ path: "country", message: detail }]);
}

function resolveCity(raw: string): string {
  const cities = [...new Set(SELLERS.map((s) => s.city))];
  const hit = cities.find((c) => key(c) === key(raw));
  if (hit) return hit;
  const near = closest(raw, cities);
  const detail = `city '${raw}' is not in the catalog; ${near.length ? "closest: " + near.join(", ") : "valid values: " + cities.join(", ")}`;
  throw new ApiProblem(422, "unknown_value", detail, "GET /v1/meta lists the cities sellers are based in.", [{ path: "city", message: detail }]);
}

export type ParsedSearch = { filters: AppliedFilters; cursor: string | null };

export function parseSearch(sp: URLSearchParams): ParsedSearch {
  const errors: { path: string; message: string }[] = [];
  for (const name of new Set(sp.keys())) {
    if (!(PARAMS as readonly string[]).includes(name)) {
      const near = closest(name, PARAMS, 1);
      errors.push({ path: name, message: `unknown parameter${near.length ? `; did you mean '${near[0]}'?` : ""}` });
    }
  }
  if (errors.length) throw validationFailed("Unknown query parameter.", errors, `Valid parameters: ${PARAMS.join(", ")}.`);

  const num = (name: string): number | undefined => {
    const v = sp.get(name);
    if (v === null || v === "") return undefined;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) { errors.push({ path: name, message: "must be a non-negative number" }); return undefined; }
    return n;
  };

  const f: AppliedFilters = { stock: [], include_price_on_request: true, sort: "relevance", limit: LIMITS.search_limit_default };
  // Longer text is refused rather than cut, so a caller never gets results for a query it did not send.
  const q = sp.get("q")?.trim();
  if (q && q.length > LIMITS.q_max_chars) errors.push({ path: "q", message: `at most ${LIMITS.q_max_chars} characters (got ${q.length})` });
  else if (q && tokens(q).length > LIMITS.q_max_words) errors.push({ path: "q", message: `at most ${LIMITS.q_max_words} words (got ${tokens(q).length})` });
  else if (q) f.q = q;
  const cats = list(sp, "category"); if (cats.length) f.category = [...new Set(cats.map(resolveCategory))] as Category[];
  const mats = list(sp, "material"); if (mats.length) f.material = [...new Set(mats.map(resolveMaterial))] as Material[];
  const pers = list(sp, "period"); if (pers.length) f.period = [...new Set(pers.map(resolvePeriod))] as Period[];
  const makers = list(sp, "maker"); if (makers.length) f.maker = makers;
  const sellers = list(sp, "seller_id"); if (sellers.length) f.seller_id = sellers;
  const countries = list(sp, "country"); if (countries.length) f.country = [...new Set(countries.map(resolveCountry))];
  const cities = list(sp, "city"); if (cities.length) f.city = [...new Set(cities.map(resolveCity))];
  const stock = list(sp, "stock");
  f.stock = stock.length ? ([...new Set(stock.flatMap(resolveStock))] as StockStatus[]) : ["in_stock", "made_to_order"];

  for (const dim of ["width", "depth", "height", "price"] as const) {
    const lo = num(`min_${dim}`), hi = num(`max_${dim}`);
    if (lo !== undefined) f[`min_${dim}`] = lo;
    if (hi !== undefined) f[`max_${dim}`] = hi;
    if (lo !== undefined && hi !== undefined && lo > hi) errors.push({ path: `min_${dim}`, message: `min_${dim} (${lo}) is greater than max_${dim} (${hi})` });
  }

  const priced = f.min_price !== undefined || f.max_price !== undefined;
  const ipr = sp.get("include_price_on_request");
  if (ipr !== null && ipr !== "") {
    if (!["true", "false", "1", "0"].includes(ipr.toLowerCase())) errors.push({ path: "include_price_on_request", message: "must be true or false" });
    f.include_price_on_request = ipr === "true" || ipr === "1";
  } else f.include_price_on_request = !priced;

  const sort = sp.get("sort"); if (sort) f.sort = resolveSort(sort);
  const limit = sp.get("limit");
  if (limit !== null && limit !== "") {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > LIMITS.search_limit_max) errors.push({ path: "limit", message: `must be an integer between 1 and ${LIMITS.search_limit_max}` });
    else f.limit = n;
  }
  if (errors.length) {
    throw validationFailed("Invalid query parameters.", errors, errors.some((e) => e.path === "q") ? "Shorten q to the key words (material, category, style) and pass sizes and prices as filters." : undefined);
  }
  return { filters: f, cursor: sp.get("cursor") || null };
}

// ── Text relevance ────────────────────────────────────────────────────────────

const STOPWORDS = new Set(["a", "an", "the", "for", "with", "in", "of", "and", "under", "over", "below", "above", "than", "less", "more", "to", "from", "by", "on", "cm", "usd", "wide", "my", "me", "some", "find", "show", "wood", "wooden", "furniture", "piece", "pieces", "or", "that", "is", "are", "i", "need", "want"]);

function tokens(s: string): string[] {
  return s.toLowerCase().normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
/** Light plural folding: "sideboards" and "sideboard" meet, "glass" stays. */
export function stem(t: string): string {
  if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") && !t.endsWith("us")) return t.slice(0, -1);
  return t;
}
const queryTokens = (q: string) => tokens(q).filter((t) => !STOPWORDS.has(t) && !/^\d/.test(t)).map(stem);

type Doc = { fields: [Set<string>, number][]; };
const docs = new Map<string, Doc>();
function docOf(p: RawPiece): Doc {
  let d = docs.get(p.id);
  if (d) return d;
  const set = (s: string) => new Set(tokens(s).map(stem));
  const maker = rawMaker(p.maker_id)?.name ?? "";
  d = {
    fields: [
      [set(p.title), 5],
      [set(p.category.replace(/_/g, " ")), 4],
      [set(p.materials[0] ?? ""), 5],
      [set(p.materials.slice(1).join(" ")), 3],
      [set(maker), 3],
      [set(p.period), 3],
      [set(p.tags.join(" ")), 2],
      [set(p.finish ?? ""), 2],
      [set(p.description), 1],
    ],
  };
  docs.set(p.id, d);
  return d;
}

/** Returns a relevance score, or 0 when too few query tokens match. */
function relevance(p: RawPiece, qt: string[]): number {
  if (qt.length === 0) return 1;
  const d = docOf(p);
  let score = 0, matched = 0;
  for (const t of qt) {
    let best = 0, hit = false;
    for (const [words, w] of d.fields) {
      if (words.has(t)) { score += w; hit = true; best = Math.max(best, w); continue; }
      if (t.length >= 4) for (const word of words) if (word.startsWith(t)) { score += w / 2; hit = true; break; }
    }
    if (hit) matched++;
  }
  if (matched < Math.ceil(qt.length * 0.6)) return 0;
  return score + (matched === qt.length ? qt.length * 2 : 0);
}

// ── Filtering, sorting, paging ────────────────────────────────────────────────

const STOCK_RANK: Record<StockStatus, number> = { in_stock: 0, made_to_order: 1, on_hold: 2, sold: 3 };

export function filterFingerprint(f: AppliedFilters): string {
  const { limit: _limit, ...rest } = f;
  const s = JSON.stringify(rest);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

export function encodeCursor(offset: number, f: AppliedFilters): string {
  return btoa(JSON.stringify({ o: offset, f: filterFingerprint(f) })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeCursor(c: string, f: AppliedFilters): number {
  let parsed: { o?: unknown; f?: unknown };
  try { parsed = JSON.parse(atob(c.replace(/-/g, "+").replace(/_/g, "/"))); } catch { parsed = {}; }
  if (typeof parsed.o !== "number" || typeof parsed.f !== "string" || parsed.o < 0) {
    throw validationFailed("The cursor is not valid.", [{ path: "cursor", message: "malformed cursor" }], "Repeat the search without a cursor, then pass next_cursor from its response.");
  }
  if (parsed.f !== filterFingerprint(f)) {
    throw validationFailed("The cursor belongs to a different search.", [{ path: "cursor", message: "filters changed since the cursor was issued" }],
      "A cursor only works with the exact filters and sort that produced it. Start again without a cursor.");
  }
  return parsed.o;
}

export function matches(p: RawPiece, f: AppliedFilters): boolean {
  if (!f.stock.includes(p.stock.status)) return false;
  if (f.category && !f.category.includes(p.category)) return false;
  if (f.material && !p.materials.some((m) => f.material?.includes(m))) return false;
  if (f.period && !f.period.includes(p.period)) return false;
  if (f.seller_id && !f.seller_id.includes(p.seller_id)) return false;
  if (f.maker) {
    const m = rawMaker(p.maker_id);
    const name = (m?.name ?? "").toLowerCase();
    if (!f.maker.some((x) => x === p.maker_id || name.includes(x.toLowerCase()))) return false;
  }
  if (f.country || f.city) {
    const s = rawSeller(p.seller_id);
    if (f.country && !f.country.includes(s?.country ?? "")) return false;
    if (f.city && !f.city.includes(s?.city ?? "")) return false;
  }
  const d = p.dimensions_cm;
  if (f.min_width !== undefined && d.width < f.min_width) return false;
  if (f.max_width !== undefined && d.width > f.max_width) return false;
  if (f.min_depth !== undefined && d.depth < f.min_depth) return false;
  if (f.max_depth !== undefined && d.depth > f.max_depth) return false;
  if (f.min_height !== undefined && d.height < f.min_height) return false;
  if (f.max_height !== undefined && d.height > f.max_height) return false;
  if (p.price_usd === null) {
    if (!f.include_price_on_request) return false;
  } else {
    if (f.min_price !== undefined && p.price_usd < f.min_price) return false;
    if (f.max_price !== undefined && p.price_usd > f.max_price) return false;
  }
  return true;
}

function compare(sort: Sort, scores: Map<string, number>): (a: RawPiece, b: RawPiece) => number {
  const tie = (a: RawPiece, b: RawPiece) => (a.listed_at < b.listed_at ? 1 : a.listed_at > b.listed_at ? -1 : a.id < b.id ? -1 : 1);
  const nullsLast = (get: (p: RawPiece) => number | null, dir: 1 | -1) => (a: RawPiece, b: RawPiece) => {
    const x = get(a), y = get(b);
    if (x === null && y === null) return tie(a, b);
    if (x === null) return 1;
    if (y === null) return -1;
    return x === y ? tie(a, b) : (x - y) * dir;
  };
  switch (sort) {
    case "price_asc": return nullsLast((p) => p.price_usd, 1);
    case "price_desc": return nullsLast((p) => p.price_usd, -1);
    case "width_asc": return nullsLast((p) => p.dimensions_cm.width, 1);
    case "width_desc": return nullsLast((p) => p.dimensions_cm.width, -1);
    case "newest": return tie;
    default: return (a, b) => {
      const d = (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0);
      return d !== 0 ? d : STOCK_RANK[a.stock.status] - STOCK_RANK[b.stock.status] || tie(a, b);
    };
  }
}

export function search(parsed: ParsedSearch): { items: RawPiece[]; total: number; next_cursor: string | null } {
  const { filters: f } = parsed;
  const offset = parsed.cursor ? decodeCursor(parsed.cursor, f) : 0;
  const qt = f.q ? queryTokens(f.q) : [];
  const scores = new Map<string, number>();
  const hits: RawPiece[] = [];
  for (const p of PIECES) {
    if (!matches(p, f)) continue;
    if (f.q) {
      const s = relevance(p, qt);
      if (s === 0) continue;
      scores.set(p.id, s);
    }
    hits.push(p);
  }
  hits.sort(compare(f.sort, scores));
  const items = hits.slice(offset, offset + f.limit);
  const next = offset + f.limit < hits.length ? encodeCursor(offset + f.limit, f) : null;
  return { items, total: hits.length, next_cursor: next };
}

