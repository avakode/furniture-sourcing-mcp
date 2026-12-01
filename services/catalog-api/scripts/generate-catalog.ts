/**
 * Deterministic generator for the mock furniture catalog.
 *
 *   npm run generate        (from services/catalog-api)
 *
 * Writes src/data/catalog.json. Everything in it is fictional: makers, studios, galleries,
 * dealers and listings are invented from word lists. The same seed always yields the same file.
 * The run fails if one of the demo guarantees (see assertGuarantees) is not met.
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CATEGORIES, PERIODS,
  type Category, type Condition, type Currency, type Material, type Period, type SellerType, type StockStatus,
} from "../../../packages/contract/src/index";

const SEED = 20261201;
const OUT = join(dirname(fileURLToPath(import.meta.url)), "../src/data/catalog.json");
const CATALOG_VERSION = "2026.12.0";
const RATES: Record<Currency, number> = { USD: 1, EUR: 1.08, GBP: 1.27 };

// ── Seeded random ─────────────────────────────────────────────────────────────

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED);
const chance = (p: number) => rnd() < p;
const int = (lo: number, hi: number) => Math.floor(lo + rnd() * (hi - lo + 1));
const range = (lo: number, hi: number) => lo + rnd() * (hi - lo);
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)] as T;
function weighted<T>(items: readonly (readonly [T, number])[]): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rnd() * total;
  for (const [v, w] of items) { r -= w; if (r <= 0) return v; }
  return (items[items.length - 1] as readonly [T, number])[0];
}
function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j] as T, a[i] as T]; }
  return a;
}
function gauss() { return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()); }
const b36 = (n: number) => Array.from({ length: n }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[int(0, 35)]).join("");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const label = (s: string) => s.replace(/_/g, " ");

// Real designer, brand, gallery and marketplace names that must never appear in the data. Stored as
// hashes so this public file does not list them: the first 16 hex characters of SHA-256 over the
// term lowercased, accents stripped, words joined by one space. Every banned term is one or two words.
const BANNED_HASHES = new Set([
  "0e79172671f59f0f", "1032d666231f75e8", "1b655480bea5d70b", "1cd05afd1d317025", "226110be5a8fb04a", "2ad3ca48bc59956b",
  "2c5846ee1be14033", "2ce2c277148ffa4b", "32b857b3e924ce1a", "33112b857f22b1c3", "3e44e6dc4fb1f401", "41fdd3314341c016",
  "476cdcf18f3a65cb", "4d0becbf40a7dd5f", "4e30ea25cda1c18c", "50538f7f25c7d397", "612953514513306a", "6428a8fbbb0e1205",
  "69bfe1e6e44821df", "6cde71f5abdf7a4d", "743598aceb5d73b9", "7782cd8cece46486", "85cf75a0ee7afcda", "8d53d63d6f438c29",
  "8e2df731f7575ccd", "8e667ae4633ef07a", "908aa043e7c01be3", "911cc85038834134", "98d1e8ae6162bcca", "9ec8dcdf7048c115",
  "a0c79d2925043ee6", "a430700b5e88b103", "a831f1ff1a6c6f0e", "b337951cb83ffa44", "b374af652b1c7458", "b6be139c49937b4a",
  "b7c75032c320bb02", "b98d7a9b82bf1f1c", "ba27444a56b47322", "c2cdeb9f3334e28a", "c40727c66d04b725", "c42e00fca29d6172",
  "c4b4e11faa29862c", "c56760b0c359d457", "c62abf5f7e98ca4b", "cade43cd82a25cfc", "cfb01a11f5344eea", "d0f12c3df400e6fd",
  "d5a747cf10fc537e", "d625c658d5be0035", "dfbf85cc71c7dd60", "e0e2087b3efad83c", "e26bf3f5bc0eee72", "e509dc8b2493027f",
  "e63971ad8dfe4dc3", "fe9d9907da5ee9a7",
]);
const termHash = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 16);
/** One- and two-word phrases of a name, normalised like the banned terms. */
function phrases(name: string): string[] {
  const words = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return [...words, ...words.slice(1).map((w, i) => `${words[i]} ${w}`)];
}

// ── Vocabulary and tables ─────────────────────────────────────────────────────

const COUNTRY_NAMES: Record<string, string> = {
  US: "the United States", CA: "Canada", MX: "Mexico", BR: "Brazil", GB: "England", FR: "France", DE: "Germany",
  DK: "Denmark", SE: "Sweden", NO: "Norway", FI: "Finland", NL: "the Netherlands", BE: "Belgium", IT: "Italy",
  ES: "Spain", PT: "Portugal", AT: "Austria", CH: "Switzerland", JP: "Japan", AU: "Australia", ZA: "South Africa", SG: "Singapore",
  KR: "Korea",
};

const CITIES: { city: string; country: string }[] = [
  { city: "New York", country: "US" }, { city: "Los Angeles", country: "US" }, { city: "Chicago", country: "US" },
  { city: "Toronto", country: "CA" }, { city: "Mexico City", country: "MX" }, { city: "São Paulo", country: "BR" },
  { city: "London", country: "GB" }, { city: "Manchester", country: "GB" }, { city: "Paris", country: "FR" },
  { city: "Berlin", country: "DE" }, { city: "Copenhagen", country: "DK" }, { city: "Stockholm", country: "SE" },
  { city: "Oslo", country: "NO" }, { city: "Helsinki", country: "FI" }, { city: "Amsterdam", country: "NL" },
  { city: "Antwerp", country: "BE" }, { city: "Milan", country: "IT" }, { city: "Barcelona", country: "ES" },
  { city: "Lisbon", country: "PT" }, { city: "Vienna", country: "AT" }, { city: "Zurich", country: "CH" },
  { city: "Tokyo", country: "JP" }, { city: "Sydney", country: "AU" }, { city: "Cape Town", country: "ZA" },
  { city: "Singapore", country: "SG" },
];

function currencyFor(country: string): Currency {
  if (country === "GB") return "GBP";
  if (["US", "CA", "MX", "BR", "JP", "AU", "ZA", "SG", "KR"].includes(country)) return "USD";
  return "EUR";
}

const PERIOD_YEARS: Record<Period, [number, number]> = {
  "Antique": [1840, 1915], "Art Deco": [1921, 1939], "Bauhaus": [1925, 1938], "Mid-Century Modern": [1948, 1969],
  "Scandinavian Modern": [1950, 1972], "Brutalist": [1965, 1985], "Space Age": [1965, 1975], "Postmodern": [1980, 1994],
  "Japandi": [2016, 2026], "Contemporary": [2008, 2026],
};
const PERIOD_COUNTRIES: Record<Period, string[]> = {
  "Antique": ["GB", "FR", "DE", "NL", "AT", "BE"], "Art Deco": ["FR", "GB", "BE", "US", "NL"],
  "Bauhaus": ["DE", "AT", "NL", "CH"], "Mid-Century Modern": ["US", "DK", "IT", "GB", "CA"],
  "Scandinavian Modern": ["DK", "SE", "NO", "FI"], "Brutalist": ["FR", "GB", "IT", "BR", "US"],
  "Space Age": ["IT", "FR", "US", "FI", "NL"], "Postmodern": ["IT", "US", "ES", "FR"],
  "Japandi": ["JP", "SE", "DK", "NL", "KR"], "Contemporary": ["PT", "ES", "IT", "US", "AU", "ZA", "MX", "DE", "NL", "CA"],
};
const PERIOD_PRICE: Record<Period, number> = {
  "Antique": 1.1, "Art Deco": 1.3, "Bauhaus": 1.35, "Mid-Century Modern": 1.25, "Scandinavian Modern": 1.15,
  "Brutalist": 1.2, "Space Age": 1.2, "Postmodern": 1.0, "Japandi": 0.95, "Contemporary": 0.85,
};
const PERIOD_ADJ: Record<Period, string[]> = {
  "Antique": ["period", "antique", "classical"], "Art Deco": ["Art Deco", "streamlined", "Deco-era"],
  "Bauhaus": ["Bauhaus-era", "functionalist", "modernist"], "Mid-Century Modern": ["mid-century", "postwar", "mid-century modern"],
  "Scandinavian Modern": ["Scandinavian", "Nordic", "Scandinavian modern"], "Brutalist": ["Brutalist", "heavy-set", "monolithic"],
  "Space Age": ["Space Age", "futurist", "pod-era"], "Postmodern": ["Postmodern", "graphic", "playful"],
  "Japandi": ["Japandi", "quiet", "pared-back"], "Contemporary": ["contemporary", "current", "studio-made"],
};
const PERIOD_TAGS: Record<Period, string[]> = {
  "Antique": ["heirloom", "ornate", "traditional"], "Art Deco": ["glamorous", "geometric", "streamlined"],
  "Bauhaus": ["functional", "geometric", "graphic"], "Mid-Century Modern": ["warm", "organic", "tapered"],
  "Scandinavian Modern": ["warm", "light", "crafted"], "Brutalist": ["monolithic", "bold", "sculptural"],
  "Space Age": ["playful", "curved", "futurist"], "Postmodern": ["playful", "graphic", "statement"],
  "Japandi": ["calm", "minimal", "tactile"], "Contemporary": ["clean", "refined", "understated"],
};
const COMMON_TAGS = ["minimal", "sculptural", "warm", "sleek", "organic", "tactile", "refined", "airy", "compact", "layered", "bold", "understated", "rustic", "curved"];

const WOODS: Record<string, number> = {
  walnut: 3, oak: 3, teak: 2.4, rosewood: 0.9, ash: 1.4, elm: 1, pine: 0.8, cherry: 0.9, mahogany: 1, birch: 0.8,
};
const MATERIAL_PRICE: Record<string, number> = {
  walnut: 1.2, oak: 0.9, teak: 1.25, rosewood: 1.7, ash: 0.9, elm: 0.95, pine: 0.6, cherry: 1, mahogany: 1.15, birch: 0.7,
  rattan: 0.8, cane: 0.8, brass: 1.1, steel: 0.85, chrome: 0.9, aluminium: 0.8, bronze: 1.4, glass: 0.9, marble: 1.5,
  travertine: 1.4, granite: 1.2, ceramic: 1, leather: 1.3, "bouclé": 1.1, wool: 1, linen: 0.9, velvet: 1, lacquer: 1, paper: 0.8, plaster: 1,
};
const UPHOLSTERY = ["leather", "linen", "velvet", "wool", "bouclé"] as const;
const METALS = ["brass", "steel", "chrome", "aluminium", "bronze"];

type CategoryGroup = "case" | "table" | "chair" | "lounge" | "bench" | "bed" | "lamp" | "rug" | "mirror";
type Spec = {
  group: CategoryGroup; count: number; base: number;
  w: [number, number]; d: [number, number]; h: [number, number];
  seat?: [number, number]; round?: number; nouns: string[]; features: string[]; rooms: string[];
};

const SPECS: Record<Category, Spec> = {
  sideboard: { group: "case", count: 36, base: 4200, w: [120, 240], d: [38, 52], h: [62, 85], nouns: ["sideboard", "low sideboard", "long sideboard"],
    features: ["tambour doors", "sliding doors", "three central drawers", "brass pulls", "fluted doors", "cane-panelled doors", "tapered legs", "a recessed plinth", "leather pulls", "carved finger grips"], rooms: ["dining room", "living room", "entryway"] },
  credenza: { group: "case", count: 22, base: 3800, w: [140, 220], d: [40, 50], h: [60, 80], nouns: ["credenza", "media credenza"],
    features: ["sliding doors", "a pull-out shelf", "fluted fronts", "pencil legs", "brass inlay", "hidden cable routing"], rooms: ["living room", "home office"] },
  cabinet: { group: "case", count: 18, base: 3200, w: [70, 140], d: [35, 55], h: [100, 190], nouns: ["cabinet", "display cabinet", "drinks cabinet", "storage cabinet"],
    features: ["glazed doors", "an interior mirror", "adjustable shelves", "a fold-down bar", "lock and key", "turned feet"], rooms: ["dining room", "living room"] },
  bookcase: { group: "case", count: 16, base: 2600, w: [70, 200], d: [28, 45], h: [150, 230], nouns: ["bookcase", "open bookcase", "shelving unit"],
    features: ["adjustable shelves", "a ladder rail", "integrated lighting", "closed lower doors", "offset shelves", "a slim steel frame"], rooms: ["home office", "living room"] },
  dining_table: { group: "table", count: 24, base: 3600, w: [140, 280], d: [80, 110], h: [72, 76], round: 0.3, nouns: ["dining table", "extending dining table"],
    features: ["two extension leaves", "a pedestal base", "a rounded edge", "trestle legs", "a thin top", "a hand-chamfered edge"], rooms: ["dining room"] },
  coffee_table: { group: "table", count: 28, base: 1500, w: [70, 140], d: [45, 90], h: [30, 48], round: 0.4, nouns: ["coffee table", "low table"],
    features: ["a lower shelf", "a stone top", "a floating top", "rounded corners", "a drum base", "nesting parts"], rooms: ["living room"] },
  side_table: { group: "table", count: 24, base: 800, w: [35, 60], d: [35, 60], h: [40, 65], round: 0.5, nouns: ["side table", "end table", "occasional table"],
    features: ["a tray top", "a single drawer", "a pedestal base", "three legs", "a sculpted base"], rooms: ["living room", "bedroom"] },
  console_table: { group: "table", count: 16, base: 1700, w: [90, 180], d: [25, 45], h: [75, 92], nouns: ["console table", "hall console"],
    features: ["one drawer", "a marble top", "slim tapered legs", "a lower shelf", "brass feet"], rooms: ["entryway", "living room"] },
  desk: { group: "table", count: 22, base: 2400, w: [110, 190], d: [55, 90], h: [72, 78], nouns: ["desk", "writing desk", "pedestal desk"],
    features: ["three drawers", "a leather writing surface", "a locking drawer", "cable management", "a pedestal of drawers", "tapered legs"], rooms: ["home office"] },
  dining_chair: { group: "chair", count: 30, base: 450, w: [42, 60], d: [45, 60], h: [78, 92], seat: [43, 48], nouns: ["dining chair", "side chair"],
    features: ["a curved back", "a woven seat", "a slatted back", "an upholstered seat", "a sculpted rail", "splayed legs"], rooms: ["dining room"] },
  lounge_chair: { group: "lounge", count: 24, base: 1900, w: [68, 90], d: [70, 100], h: [70, 100], seat: [35, 42], nouns: ["lounge chair", "reclining lounge chair"],
    features: ["a deep seat", "a swivel base", "a low profile", "loose cushions", "a wraparound back"], rooms: ["living room", "bedroom"] },
  armchair: { group: "lounge", count: 24, base: 1500, w: [58, 82], d: [60, 85], h: [75, 95], seat: [40, 46], nouns: ["armchair", "club armchair", "tub armchair"],
    features: ["open arms", "a high back", "a tapered frame", "a rounded back", "turned legs"], rooms: ["living room", "home office", "bedroom"] },
  sofa: { group: "lounge", count: 26, base: 3800, w: [160, 260], d: [80, 105], h: [70, 90], seat: [38, 44], nouns: ["sofa", "three-seat sofa", "two-seat sofa", "low-profile sofa"],
    features: ["loose back cushions", "a tight back", "slim arms", "channel stitching", "a plinth base", "feather-wrapped seats"], rooms: ["living room"] },
  daybed: { group: "lounge", count: 12, base: 2800, w: [180, 210], d: [75, 95], h: [40, 75], seat: [38, 44], nouns: ["daybed", "chaise daybed"],
    features: ["a bolster", "a sloped back", "caned sides", "a slatted base"], rooms: ["living room", "bedroom"] },
  bench: { group: "bench", count: 16, base: 900, w: [80, 180], d: [30, 50], h: [42, 50], seat: [42, 50], nouns: ["bench", "upholstered bench", "hall bench"],
    features: ["a padded seat", "a slatted seat", "a thick slab seat", "tapered legs", "a leather strap"], rooms: ["entryway", "bedroom", "dining room"] },
  stool: { group: "bench", count: 16, base: 350, w: [30, 45], d: [30, 45], h: [45, 75], seat: [45, 75], round: 0.6, nouns: ["stool", "bar stool", "counter stool"],
    features: ["a swivel seat", "a footrest ring", "a leather seat", "a turned shaft", "a stackable form"], rooms: ["living room", "dining room"] },
  bed: { group: "bed", count: 20, base: 3400, w: [150, 200], d: [200, 230], h: [90, 130], nouns: ["bed", "platform bed", "bed frame"],
    features: ["an upholstered headboard", "a floating base", "a slatted headboard", "integrated nightstands", "a low footboard"], rooms: ["bedroom"] },
  nightstand: { group: "case", count: 20, base: 700, w: [38, 60], d: [32, 45], h: [40, 62], nouns: ["nightstand", "bedside table", "bedside cabinet"],
    features: ["a single drawer", "an open shelf", "a pull-out tray", "tapered legs", "a rounded top"], rooms: ["bedroom"] },
  floor_lamp: { group: "lamp", count: 20, base: 750, w: [25, 50], d: [25, 50], h: [130, 190], round: 1, nouns: ["floor lamp", "reading floor lamp", "arc floor lamp"],
    features: ["an adjustable arm", "a dimmer in the base", "a weighted base", "a fabric shade", "a tripod base"], rooms: ["living room", "home office"] },
  table_lamp: { group: "lamp", count: 20, base: 400, w: [20, 40], d: [20, 40], h: [35, 70], round: 1, nouns: ["table lamp", "desk lamp"],
    features: ["a pleated shade", "a cord switch", "a glazed base", "an articulated arm", "a column base"], rooms: ["bedroom", "home office", "living room"] },
  pendant_lamp: { group: "lamp", count: 16, base: 900, w: [25, 90], d: [25, 90], h: [25, 120], round: 1, nouns: ["pendant lamp", "pendant light"],
    features: ["a handblown shade", "an adjustable drop", "a spun-metal shade", "a pleated paper shade", "a cluster of globes"], rooms: ["dining room", "living room", "entryway"] },
  wall_sconce: { group: "lamp", count: 14, base: 380, w: [10, 35], d: [8, 25], h: [15, 50], round: 0.3, nouns: ["wall sconce", "wall light"],
    features: ["a swing arm", "a frosted glass shade", "a hardwired back plate", "a shielded bulb"], rooms: ["bedroom", "entryway", "living room"] },
  rug: { group: "rug", count: 18, base: 1800, w: [120, 300], d: [80, 400], h: [1, 3], round: 0.15, nouns: ["rug", "hand-knotted rug", "flatweave rug"],
    features: ["a bordered edge", "a tonal stripe", "a hand-tufted pile", "a loose geometric pattern", "a fringed end"], rooms: ["living room", "bedroom", "dining room"] },
  mirror: { group: "mirror", count: 20, base: 900, w: [30, 120], d: [2, 6], h: [40, 180], round: 0.3, nouns: ["mirror", "wall mirror", "floor mirror"],
    features: ["a slim frame", "an arched top", "bevelled glass", "a leaning stand", "a hand-patinated frame"], rooms: ["entryway", "bedroom", "living room"] },
};

// ── Makers ────────────────────────────────────────────────────────────────────

type Maker = {
  id: string; name: string; country: string; kind: "designer" | "studio" | "workshop"; tier: 1 | 2 | 3;
  periods: Period[]; categories: Category[]; woods: string[];
};

const FIELDS: Record<string, Category[]> = {
  case: ["sideboard", "credenza", "cabinet", "bookcase", "nightstand", "console_table"],
  tables: ["dining_table", "coffee_table", "side_table", "console_table", "desk"],
  seating: ["dining_chair", "lounge_chair", "armchair", "sofa", "daybed", "bench", "stool"],
  bedroom: ["bed", "nightstand", "mirror", "bench"],
  lighting: ["floor_lamp", "table_lamp", "pendant_lamp", "wall_sconce"],
  decor: ["rug", "mirror", "side_table"],
};
const FIELD_WEIGHTS: [string, number][] = [["case", 22], ["tables", 24], ["seating", 28], ["bedroom", 8], ["lighting", 12], ["decor", 8]];

const SUR_A = ["Hal", "Ver", "Tor", "Mar", "Kes", "Orl", "Bren", "Dal", "Fen", "Lun", "Sel", "Wyn", "Ard", "Cal", "Rov", "Ily", "Nor", "Tess", "Quin", "Bar", "Ost", "Pel", "Vik", "Sor", "Ren", "Alm", "Dov", "Gil", "Hav", "Jor", "Lis", "Mer", "Sav", "Tam"];
const SUR_B = ["ven", "mark", "by", "dahl", "ric", "lund", "ford", "wick", "sen", "ton", "ley", "ovic", "etti", "man", "stad", "berg", "ard", "ham", "ini", "eau", "ski", "holm", "garde"];
const FIRST = ["Anja", "Mateo", "Ines", "Tomas", "Lena", "Rafael", "Noor", "Ilse", "Teodor", "Marit", "Julien", "Sofia", "Emil", "Clara", "Ravi", "Greta", "Lucas", "Mina", "Oskar", "Petra", "Kasper", "Elin", "Nico", "Vera", "Anselm", "Dora", "Felix", "Hanne", "Isak", "Livia", "Mirko", "Odile", "Pavel", "Rosa", "Stellan", "Thea", "Viktor", "Wilma", "Yara", "Zoe"];
const WORKSHOP_WORDS = ["Cedar", "Ridge", "Loom", "Anvil", "Marrow", "Plane", "Tenon", "Lathe", "Dovetail", "Grain", "Rivet", "Spindle", "Mortise", "Kiln", "Shaker", "Harbour", "Quarry", "Ember"];

const surnames = new Set<string>();
function surname(): string {
  for (;;) {
    const s = pick(SUR_A) + pick(SUR_B);
    if (!surnames.has(s)) { surnames.add(s); return s; }
  }
}

function makeMakers(n: number): Maker[] {
  const makers: Maker[] = [];
  const used = new Set<string>();
  for (let i = 0; i < n; i++) {
    const kind = weighted<Maker["kind"]>([["designer", 4], ["studio", 4], ["workshop", 3]]);
    let name = "";
    do {
      const s = surname();
      name = kind === "designer" ? `${pick(FIRST)} ${s}`
        : kind === "studio" ? pick([`Studio ${s}`, `${s} & ${surname()}`, `${s} Design`, `Atelier ${s}`])
        : pick([`${pick(WORKSHOP_WORDS)} & ${s}`, `${s} Works`, `${s} Workshop`, `${pick(WORKSHOP_WORDS)} House ${s}`]);
    } while (used.has(name));
    used.add(name);
    const periods = [weighted(PERIODS.map((p) => [p, p === "Contemporary" ? 3 : p === "Antique" ? 1 : 2] as const))];
    if (chance(0.35)) { const p2 = pick(PERIODS); if (p2 !== periods[0]) periods.push(p2); }
    const fields = [weighted(FIELD_WEIGHTS)];
    if (chance(0.55)) fields.push(weighted(FIELD_WEIGHTS));
    const categories = [...new Set(fields.flatMap((f) => FIELDS[f] ?? []))];
    makers.push({
      id: `mk_${b36(6)}`, name, kind, tier: weighted<1 | 2 | 3>([[1, 4], [2, 5], [3, 1.3]]),
      country: pick(PERIOD_COUNTRIES[periods[0] as Period]), periods, categories,
      woods: shuffle(Object.keys(WOODS)).slice(0, 3),
    });
  }
  return makers;
}

// ── Sellers ───────────────────────────────────────────────────────────────────

type Seller = {
  id: string; name: string; type: SellerType; city: string; country: string; about: string; founded: number;
  focus: Category[]; ships: string[];
};
const SELLER_WORDS = ["Larch", "Fennel", "Quarry", "Tallow", "Marlow", "Saltmarsh", "Ember", "Plinth", "Cobble", "Juniper", "Wren", "Harrow", "Gantry", "Linden", "Basalt", "Tidewater", "Foundry", "Orchard", "Lantern", "Granary", "Kiln", "Sable", "Copper Beech", "Alder Row", "Mill Lane", "Pilot", "Heron", "Vesper", "Bracken", "Cinder", "Thistle", "Gable", "Holloway", "Ironbark", "Jetty", "Kestrel", "Lodestar", "Moorgate", "Nettle", "Oriel", "Pennant", "Quill", "Rookery", "Sorrel", "Tern", "Umber", "Vane", "Whinn", "Yarrow", "Zephyr", "Bellwether", "Cask", "Dunmore", "Ewer", "Fallow", "Garnet", "Hearth", "Isle", "Jasper", "Knot"];
const SELLER_SUFFIX: Record<SellerType, string[]> = {
  gallery: ["Gallery", "Salon", "Editions", "House"],
  studio: ["Studio", "Atelier", "Design", "Collective"],
  maker: ["Workshop", "Works", "Furniture Makers", "Joinery"],
  dealer: ["Antiques", "Modern", "Interiors", "& Co", "Vintage Rooms"],
};

function makeSellers(n: number): Seller[] {
  const types: SellerType[] = [];
  const counts: [SellerType, number][] = [["gallery", 16], ["studio", 14], ["maker", 14], ["dealer", n - 44]];
  for (const [t, c] of counts) for (let i = 0; i < c; i++) types.push(t);
  const words = shuffle([...SELLER_WORDS]);
  const cities = shuffle([...CITIES, ...shuffle([...CITIES]), ...shuffle([...CITIES])]).slice(0, n);
  for (const c of CITIES) if (!cities.includes(c)) cities[cities.indexOf(cities.find((x, i) => cities.indexOf(x) !== i) as typeof c)] = c;
  const sellers: Seller[] = [];
  const allCats = [...CATEGORIES];
  types.forEach((type, i) => {
    const loc = cities[i] as { city: string; country: string };
    const w = words[i] as string;
    const name = `${w} ${pick(SELLER_SUFFIX[type])}`;
    const focus = type === "dealer" ? shuffle([...allCats]).slice(0, 14) : shuffle([...allCats]).slice(0, int(6, 11));
    const worldwide = chance(0.62);
    const ships = worldwide ? ["worldwide"] : [...new Set([loc.country, ...shuffle(Object.keys(COUNTRY_NAMES)).slice(0, int(5, 10))])];
    const founded = type === "maker" ? int(1992, 2018) : int(1978, 2021);
    const about = {
      gallery: `${name} shows and sells collectible furniture and lighting from ${loc.city}. The programme changes with the seasons and every piece is documented before it is listed.`,
      studio: `${name} is a small design studio in ${loc.city} that edits a catalogue of its own pieces and a few trusted collaborators. Most work is made to order.`,
      maker: `${name} builds furniture to commission in ${loc.city}. Everything on this page is made in the workshop, with lead times stated per piece.`,
      dealer: `${name} sources vintage and period furniture across Europe and North America from its base in ${loc.city}. Each piece is inspected, cleaned and described honestly before sale.`,
    }[type];
    sellers.push({ id: `sl_${b36(6)}`, name, type, city: loc.city, country: loc.country, about, founded, focus, ships });
  });
  return sellers;
}

// ── Pieces ────────────────────────────────────────────────────────────────────

type PieceRecord = {
  id: string; title: string; category: Category; maker_id: string; period: Period; year: number | null;
  origin_country: string; materials: Material[]; finish: string | null;
  dimensions_cm: { width: number; depth: number; height: number; seat_height?: number; diameter?: number };
  price: { amount: number; currency: Currency } | null; price_usd: number | null; condition: Condition;
  stock: { status: StockStatus; quantity: number; lead_time_weeks: number | null };
  seller_id: string; ships_to: string[]; description: string; tags: string[]; listed_at: string;
};

type Blueprint = {
  category: Category; period?: Period; primary?: Material; widthRange?: [number, number]; usdRange?: [number, number];
  stock?: StockStatus; quantity?: number; sellerId?: string; excludeMakers?: Set<string>; vintage?: boolean;
};

function makerFor(category: Category, period: Period | undefined, exclude: Set<string> | undefined, makers: Maker[]): Maker {
  const ok = (m: Maker) => !exclude?.has(m.id) && m.categories.includes(category);
  let pool = makers.filter((m) => ok(m) && (!period || m.periods.includes(period)));
  if (pool.length === 0 && period) {
    // Widen one maker's range so the requested combination exists.
    const m = pick(makers.filter(ok));
    m.periods.push(period);
    pool = [m];
  }
  return weighted(pool.map((m) => [m, m.tier === 3 ? 0.6 : 1] as const));
}

function chooseMaterials(category: Category, maker: Maker, primary?: Material): Material[] {
  const spec = SPECS[category];
  const woodPick = (): Material => primary ?? (weighted(Object.entries(WOODS).map(([k, w]) => [k, w * (maker.woods.includes(k) ? 3 : 1)] as const)) as Material);
  const upholstery = (): Material => pick(UPHOLSTERY);
  const metal = (): Material => pick(METALS) as Material;
  switch (spec.group) {
    case "case": {
      if (!primary && chance(0.06)) return ["lacquer", pick(["brass", "steel"]) as Material];
      const w = woodPick();
      const accent = weighted<Material | null>([["brass", 3], ["steel", 1], ["cane", 1.5], ["glass", 1], ["marble", 0.7], ["travertine", 0.5], [null, 3]]);
      return accent ? [w, accent] : [w];
    }
    case "table": {
      if (primary) return chance(0.3) ? [primary, metal()] : [primary];
      const kind = weighted<string>([["wood", 60], ["stone", 20], ["glass", 8], ["metal", 7], ["ceramic", 5]]);
      if (kind === "wood") return chance(0.3) ? [woodPick(), metal()] : [woodPick()];
      if (kind === "stone") return [pick(["travertine", "marble", "granite"]) as Material, pick(["steel", "brass", "walnut", "oak"]) as Material];
      if (kind === "glass") return ["glass", pick(["steel", "chrome", "brass"]) as Material];
      if (kind === "metal") return [pick(["steel", "aluminium", "bronze"]) as Material];
      return ["ceramic", pick(["oak", "steel"]) as Material];
    }
    case "chair": {
      const w = woodPick();
      const k = weighted<string>([["uph", 35], ["cane", 25], ["plain", 20], ["tube", 12], ["steel", 8]]);
      if (k === "uph") return [w, upholstery()];
      if (k === "cane") return [w, pick(["cane", "rattan"]) as Material];
      if (k === "plain") return [w];
      if (k === "tube") return [pick(["chrome", "steel"]) as Material, "leather"];
      return ["steel", upholstery()];
    }
    case "lounge": {
      const u = chance(0.18) ? "leather" : upholstery();
      return [u, chance(0.7) ? woodPick() : metal()];
    }
    case "bench": {
      if (category === "stool") {
        const k = weighted<string>([["wood", 50], ["steel", 15], ["stone", 10], ["leather", 25]]);
        if (k === "wood") return [woodPick()];
        if (k === "steel") return ["steel", "leather"];
        if (k === "stone") return ["travertine", "steel"];
        return [woodPick(), "leather"];
      }
      return chance(0.45) ? [woodPick(), upholstery()] : [woodPick()];
    }
    case "bed":
      return chance(0.5) ? [woodPick(), pick(["linen", "velvet", "leather", "wool"]) as Material] : [woodPick()];
    case "lamp": {
      if (category === "floor_lamp") return [metal(), pick(["linen", "paper", "glass"]) as Material];
      if (category === "table_lamp") return [pick(["ceramic", "glass", "brass", "marble", "bronze", "travertine"]) as Material, "linen"];
      if (category === "pendant_lamp") return [pick(["glass", "paper", "brass", "aluminium", "plaster"]) as Material];
      return [pick(["brass", "bronze", "steel"]) as Material, pick(["glass", "plaster", "linen"]) as Material];
    }
    case "rug":
      return chance(0.35) ? ["wool", pick(["linen", "paper"]) as Material] : ["wool"];
    case "mirror":
      return [pick(["walnut", "oak", "brass", "steel", "bronze", "lacquer", "rattan"]) as Material, "glass"];
  }
}

function finishFor(materials: Material[]): string | null {
  const m = materials[0] as Material;
  if (m in WOODS) return pick(["oiled", "waxed", "satin lacquer", "shellac", "matte", "natural"]);
  if (["marble", "travertine", "granite"].includes(m)) return pick(["honed", "polished"]);
  if (METALS.includes(m)) return pick(["brushed", "patinated", "polished", "powder-coated"]);
  if (m === "lacquer") return pick(["high-gloss", "satin"]);
  if (m === "ceramic") return pick(["glazed", "matte glaze"]);
  return null;
}

function dimensions(category: Category, widthRange?: [number, number]) {
  const s = SPECS[category];
  const t = () => Math.min(1, Math.max(0, 0.5 + gauss() * 0.22));
  const w = widthRange ? int(widthRange[0], widthRange[1]) : Math.round(s.w[0] + (s.w[1] - s.w[0]) * t());
  const wt = (w - s.w[0]) / Math.max(1, s.w[1] - s.w[0]);
  const lerp = (r: [number, number], k: number) => Math.round(r[0] + (r[1] - r[0]) * Math.min(1, Math.max(0, k)));
  let d = lerp(s.d, 0.5 * wt + 0.5 * t());
  let h = lerp(s.h, t());
  const out: PieceRecord["dimensions_cm"] = { width: w, depth: d, height: h };
  if (s.round && chance(s.round)) {
    const dia = s.group === "lamp" ? Math.max(w, d) : Math.round((w + d) / 2);
    out.width = dia; out.depth = dia; out.diameter = dia;
    if (category === "rug") { out.height = h; }
  } else if (category === "rug") {
    out.depth = Math.round(Math.max(80, w * range(0.65, 1.45)));
  }
  if (s.seat) out.seat_height = category === "stool" || category === "bench" ? h : lerp(s.seat, t());
  if (category === "mirror") out.depth = int(2, 6);
  if (category === "wall_sconce" || category === "table_lamp") { d = out.depth; h = out.height; }
  return out;
}

function conditionFor(period: Period, year: number): Condition {
  if (year >= 2008) return weighted<Condition>([["new", 90], ["excellent", 10]]);
  return weighted<Condition>([["excellent", 26], ["good", 34], ["restored", 25], ["patina", 15]]);
}

const CONDITION_PRICE: Record<Condition, number> = { new: 1, excellent: 0.95, good: 0.78, restored: 0.85, patina: 0.65 };

function roundPrice(v: number): number {
  const step = v < 1000 ? 10 : v < 5000 ? 50 : 100;
  return Math.max(step, Math.round(v / step) * step);
}

function chooseSeller(sellers: Seller[], category: Category, maker: Maker, year: number): Seller {
  return weighted(sellers.map((s) => {
    if (s.type === "dealer" && s.id === dealerId) return [s, 0] as const;
    let w = 1;
    if (s.focus.includes(category)) w *= 4;
    if (s.country === maker.country) w *= 2;
    const modern = year >= 2008;
    if (modern && (s.type === "maker" || s.type === "studio")) w *= 3;
    if (!modern && (s.type === "dealer" || s.type === "gallery")) w *= 3;
    if (modern && s.type === "dealer") w *= 0.3;
    return [s, w] as const;
  }));
}

let dealerId = "";
const usedIds = new Set<string>();
const newPieceId = () => { for (;;) { const id = `pc_${b36(8)}`; if (!usedIds.has(id)) { usedIds.add(id); return id; } } };

function buildPiece(bp: Blueprint, makers: Maker[], sellers: Seller[]): PieceRecord {
  const category = bp.category;
  const spec = SPECS[category];
  const maker = makerFor(category, bp.period, bp.excludeMakers, makers);
  const period = bp.period ?? pick(maker.periods);
  const [y0, y1] = PERIOD_YEARS[period];
  const year = int(y0, y1);
  const materials = chooseMaterials(category, maker, bp.primary);
  const dims = dimensions(category, bp.widthRange);
  const condition = bp.vintage && year >= 2008 ? "excellent" : conditionFor(period, year);
  const modern = year >= 2008 && !bp.vintage;

  const seller = bp.sellerId ? (sellers.find((s) => s.id === bp.sellerId) as Seller) : chooseSeller(sellers, category, maker, year);
  const currency = currencyFor(seller.country);

  // Stock
  let status: StockStatus = bp.stock ?? weighted<StockStatus>(modern
    ? [["in_stock", 55], ["made_to_order", 37], ["on_hold", 3], ["sold", 5]]
    : [["in_stock", 84], ["on_hold", 6], ["sold", 10], ["made_to_order", 0]]);
  if (!modern && status === "made_to_order") status = "in_stock";
  const multi = category === "dining_chair" || category === "stool";
  let quantity = status === "sold" || status === "made_to_order" ? 0 : status === "on_hold" ? 1 : modern ? int(1, multi ? 8 : 4) : multi ? weighted([[1, 3], [2, 2], [4, 3], [6, 2]]) : 1;
  if (!modern && status === "in_stock" && multi && quantity < 1) quantity = 1;
  if (bp.quantity && status === "in_stock") quantity = bp.quantity;
  const stock = { status, quantity, lead_time_weeks: status === "made_to_order" ? int(6, 20) : null };

  // Price
  const typical = (spec.w[0] + spec.w[1]) / 2;
  const sizeFactor = Math.pow(Math.max(0.35, dims.width / typical), 0.7);
  const matFactor = (materials as string[]).reduce((p, m, i) => p * (i === 0 ? (MATERIAL_PRICE[m] ?? 1) : 1 + ((MATERIAL_PRICE[m] ?? 1) - 1) * 0.35), 1);
  const tierFactor = maker.tier === 1 ? 0.7 : maker.tier === 2 ? 1 : 1.9;
  const noise = Math.exp(gauss() * 0.28);
  let usd = spec.base * PERIOD_PRICE[period] * matFactor * tierFactor * CONDITION_PRICE[condition] * sizeFactor * noise;
  const onRequest = !bp.usdRange && !bp.sellerId && chance(maker.tier === 3 ? 0.2 : 0.065) && status !== "sold";
  let price: PieceRecord["price"] = null;
  let priceUsd: number | null = null;
  if (!onRequest) {
    let amount: number;
    if (bp.usdRange) {
      const [lo, hi] = bp.usdRange;
      amount = Math.round(range(lo + 60, hi - 60) / RATES[currency] / 10) * 10;
    } else {
      amount = roundPrice(usd / RATES[currency]);
    }
    price = { amount, currency };
    priceUsd = Math.round(amount * RATES[currency]);
  }

  // Presentation
  const primary = materials[0] as string;
  const noun = pick(spec.nouns);
  const feature = pick(spec.features);
  const title = makeTitle(noun, primary, materials, feature, period);
  const description = makeDescription({ noun, category, period, year, maker, materials, condition, modern, stock, quantity, spec });
  const tags = [...new Set([...shuffle([...PERIOD_TAGS[period]]).slice(0, 2), ...shuffle([...COMMON_TAGS]).slice(0, 3)])].slice(0, int(3, 5));
  const listed = status === "sold" ? new Date(Date.UTC(2025, 5, 1) + rnd() * 330 * 864e5) : new Date(Date.UTC(2025, 8, 1) + rnd() * 450 * 864e5);

  return {
    id: newPieceId(), title, category, maker_id: maker.id, period, year, origin_country: maker.country,
    materials, finish: finishFor(materials), dimensions_cm: dims, price, price_usd: priceUsd, condition, stock,
    seller_id: seller.id, ships_to: seller.ships, description, tags, listed_at: listed.toISOString().slice(0, 10),
  };
}

function makeTitle(noun: string, primary: string, materials: Material[], feature: string, period: Period): string {
  const second = materials[1];
  const adjective = pick(["", "", "sculptural", "slim", "generous", "low", "graphic", "softly curved", "architectural"]);
  const t = weighted<number>([[0, 4], [1, 3], [2, 3], [3, 2]]);
  const secondName = second && second !== "glass" ? second : null;
  let s: string;
  if (t === 0) s = `${primary} ${noun} with ${feature}`;
  else if (t === 1) s = `${adjective ? adjective + " " : ""}${primary} ${noun}`;
  else if (t === 2) s = secondName ? `${noun} in ${primary} and ${secondName}` : `${primary} ${noun}, ${pick(PERIOD_ADJ[period])}`;
  else s = `${pick(PERIOD_ADJ[period])} ${primary} ${noun}${chance(0.4) ? ` with ${feature}` : ""}`;
  s = s.replace(/\s+/g, " ").trim();
  return cap(s);
}

function article(w: string) { return /^[aeiou]/i.test(w) ? "an" : "a"; }

function makeDescription(a: {
  noun: string; category: Category; period: Period; year: number; maker: Maker; materials: Material[];
  condition: Condition; modern: boolean; stock: PieceRecord["stock"]; quantity: number; spec: Spec;
}): string {
  const country = COUNTRY_NAMES[a.maker.country] ?? a.maker.country;
  const adj = pick(PERIOD_ADJ[a.period]);
  const primary = a.materials[0] as string;
  const decade = `${Math.floor(a.year / 10) * 10}s`;
  const parts: string[] = [];
  parts.push(a.modern
    ? pick([
      `Made to the maker's drawings in ${country} by ${a.maker.name}.`,
      `${cap(article(adj))} ${adj} ${a.noun} from ${a.maker.name}, built in ${country}.`,
      `${a.maker.name} builds this ${a.noun} in small runs in ${country}.`,
    ])
    : pick([
      `${cap(article(adj))} ${adj} ${a.noun} from ${country}, made around ${a.year}.`,
      `${a.maker.name} produced this ${a.noun} in ${country} in the ${decade}.`,
      `${cap(a.noun)} in ${primary}, ${country}, ${decade}.`,
    ]));
  const second = a.materials[1];
  const wood = primary in WOODS;
  const build = [
    wood ? `The ${primary} is ${pick(["selected for an even figure", "book-matched across the front", "joined without visible fixings", "hand-finished"])}${second ? `, with ${second} as the counterpoint` : ""}.` : null,
    !wood && METALS.includes(primary) ? `The ${primary} is ${pick(["spun and hand-polished", "cast in small batches", "bent from solid bar", "finished by hand"])}${second ? `, paired with ${second}` : ""}.` : null,
    ["marble", "travertine", "granite"].includes(primary) ? `The ${primary} is cut from a single block and ${pick(["honed to a soft sheen", "edged by hand"])}.` : null,
    (UPHOLSTERY as readonly string[]).includes(primary) ? `Upholstered in ${primary} over ${pick(["a solid frame", "sprung seating", "a hardwood frame"])}${second ? ` with ${second} detailing` : ""}.` : null,
    primary === "wool" ? `Hand-finished in ${pick(["a dense pile", "a tight flatweave"])}${second ? ` with ${second} accents` : ""}.` : null,
    pick(["Proportions are generous without feeling heavy.", "Every edge is eased by hand.", "Details are kept simple so the materials do the talking.", "The profile is quiet and the build is solid."]),
  ].filter((s): s is string => s !== null);
  parts.push(pick(build));
  const closing: string[] = [];
  if (a.condition === "patina") closing.push("Honest surface wear gives it character; nothing structural needs attention.");
  if (a.condition === "restored") closing.push("Restored by a specialist workshop, original hardware retained.");
  if (a.condition === "good") closing.push("In good vintage condition with light, age-appropriate marks.");
  if (a.condition === "new" && a.stock.status === "made_to_order") closing.push(`Made to order, ready to ship in about ${a.stock.lead_time_weeks} weeks.`);
  if (a.condition === "new" && a.stock.status !== "made_to_order") closing.push("Ready to ship, with the maker's own packing.");
  { const room = pick(a.spec.rooms); closing.push(`Sits well in ${article(room)} ${room}.`); }
  if ((a.category === "dining_chair" || a.category === "stool") && a.quantity > 1) closing.unshift(`Set of ${a.quantity} available; priced per piece.`);
  const n = weighted<number>([[1, 2], [2, 5], [3, 3]]);
  const out = parts.slice(0, Math.min(n, 2));
  if (n >= 2 || out.length < 2) out.push(pick(closing));
  return out.slice(0, n === 1 ? 1 : n === 2 ? 2 : 3).join(" ");
}

// ── Assembly ──────────────────────────────────────────────────────────────────

function main() {
  const makers = makeMakers(110);
  const sellers = makeSellers(60);

  // The dealer template's inventory: one dealer with 15 listings across 15 categories.
  const dealer = sellers.find((s) => s.type === "dealer") as Seller;
  dealer.about = dealer.about.replace(dealer.name, "Gantry & Wren Antiques");
  dealer.name = "Gantry & Wren Antiques";
  dealerId = dealer.id;
  dealer.focus = [...CATEGORIES];
  dealer.ships = ["worldwide"];

  const pieces: PieceRecord[] = [];
  const blueprints: Blueprint[] = [];

  // Narrow, affordable walnut sideboards (in stock or made to order, distinct makers and periods).
  const used = new Set<string>();
  const exact: [Period, number, StockStatus][] = [
    ["Mid-Century Modern", 138, "in_stock"], ["Scandinavian Modern", 150, "in_stock"], ["Japandi", 158, "made_to_order"],
    ["Contemporary", 165, "made_to_order"], ["Brutalist", 170, "in_stock"], ["Postmodern", 174, "in_stock"], ["Art Deco", 178, "in_stock"],
  ];
  const p0 = pieces.length;
  for (const [period, w, stock] of exact) {
    const bp: Blueprint = { category: "sideboard", period, primary: "walnut", widthRange: [w, w], usdRange: [2400, 3900], stock, excludeMakers: used, vintage: stock === "in_stock" };
    const m = makerFor("sideboard", period, used, makers); used.add(m.id);
    pieces.push(buildPiece({ ...bp, excludeMakers: new Set([...makers.map((x) => x.id)].filter((id) => id !== m.id)) }, makers, sellers));
  }
  void p0;
  // Walnut sideboards just outside one limit: slightly wider, or slightly more expensive.
  const near: [Period, number, [number, number], StockStatus][] = [
    ["Mid-Century Modern", 183, [2900, 3800], "in_stock"], ["Contemporary", 188, [3200, 3900], "made_to_order"],
    ["Scandinavian Modern", 194, [2800, 3700], "in_stock"], ["Japandi", 160, [4150, 4500], "made_to_order"],
    ["Brutalist", 172, [4300, 4750], "in_stock"], ["Postmodern", 168, [4100, 4650], "in_stock"],
  ];
  for (const [period, w, usd, stock] of near) {
    const m = makerFor("sideboard", period, used, makers); used.add(m.id);
    pieces.push(buildPiece({
      category: "sideboard", period, primary: "walnut", widthRange: [w, w], usdRange: usd, stock, vintage: stock === "in_stock",
      excludeMakers: new Set(makers.map((x) => x.id).filter((id) => id !== m.id)),
    }, makers, sellers));
  }
  // Dealer listings.
  const dealerCats: [Category, Period | undefined, Material | undefined][] = [
    ["sideboard", "Mid-Century Modern", "walnut"], ["lounge_chair", "Scandinavian Modern", undefined], ["coffee_table", "Space Age", undefined],
    ["floor_lamp", "Art Deco", undefined], ["mirror", "Art Deco", undefined], ["dining_chair", "Mid-Century Modern", undefined],
    ["bookcase", "Brutalist", undefined], ["desk", "Mid-Century Modern", undefined], ["side_table", "Postmodern", undefined],
    ["table_lamp", "Bauhaus", undefined], ["rug", "Scandinavian Modern", undefined], ["daybed", "Mid-Century Modern", undefined],
    ["console_table", "Antique", undefined], ["cabinet", "Art Deco", undefined], ["armchair", "Scandinavian Modern", undefined],
  ];
  dealerCats.forEach(([category, period, primary], i) => {
    pieces.push(buildPiece({
      category, period, primary, sellerId: dealer.id, vintage: true, stock: i === 5 ? "on_hold" : "in_stock",
      ...(i === 0 ? { widthRange: [172, 172] as [number, number], usdRange: [3400, 3700] as [number, number] } : {}),
    }, makers, sellers));
  });

  // One affordable, in-stock kit per room, each in a single style, so that every room can be furnished
  // within $15,000 from one period.
  const kits: [Period, [Category, [number, number], number?][]][] = [
    ["Scandinavian Modern", [["sofa", [1400, 2800]], ["coffee_table", [300, 900]], ["armchair", [500, 1300]], ["side_table", [150, 450]], ["rug", [400, 1200]], ["floor_lamp", [150, 450]]]],
    ["Mid-Century Modern", [["dining_table", [1200, 3000]], ["dining_chair", [150, 350], 4], ["sideboard", [1200, 2800]], ["pendant_lamp", [200, 600]]]],
    ["Japandi", [["bed", [1200, 2800]], ["nightstand", [150, 450]], ["nightstand", [150, 450]], ["table_lamp", [100, 300]], ["table_lamp", [100, 300]], ["mirror", [200, 700]]]],
    ["Contemporary", [["desk", [900, 2200]], ["armchair", [400, 1100]], ["bookcase", [700, 1800]], ["table_lamp", [100, 300]]]],
  ];
  for (const [period, items] of kits) {
    for (const [category, usdRange, quantity] of items) {
      pieces.push(buildPiece({ category, period, usdRange, stock: "in_stock", ...(quantity ? { quantity } : {}), vintage: period !== "Contemporary" && period !== "Japandi" }, makers, sellers));
    }
  }

  // The rest, to the per-category quota.
  const have = new Map<Category, number>();
  for (const p of pieces) have.set(p.category, (have.get(p.category) ?? 0) + 1);
  for (const c of CATEGORIES) {
    const need = Math.max(0, SPECS[c].count - (have.get(c) ?? 0));
    for (let i = 0; i < need; i++) blueprints.push({ category: c });
  }
  for (const bp of shuffle(blueprints)) pieces.push(buildPiece(bp, makers, sellers));

  pieces.sort((a, b) => (a.listed_at < b.listed_at ? 1 : a.listed_at > b.listed_at ? -1 : a.id < b.id ? -1 : 1));

  const counts = new Map<string, number>();
  for (const p of pieces) counts.set(p.seller_id, (counts.get(p.seller_id) ?? 0) + 1);
  const sellersOut = sellers.map(({ focus: _f, ships: _s, ...rest }) => rest);
  const makersOut = makers.map((m) => ({ id: m.id, name: m.name, country: m.country, kind: m.kind, tier: m.tier }));

  assertGuarantees(pieces, makers, sellers);

  const out = {
    catalog_version: CATALOG_VERSION,
    dealer_seller_id: dealer.id,
    currency_rates: RATES,
    makers: makersOut,
    sellers: sellersOut,
    pieces,
  };
  writeFileSync(OUT, JSON.stringify(out) + "\n");
  console.log(`catalog written: ${pieces.length} pieces, ${sellers.length} sellers, ${makers.length} makers; dealer ${dealer.id}`);
}

// ── Guarantees ────────────────────────────────────────────────────────────────

function fail(msg: string): never { throw new Error(`catalog guarantee failed: ${msg}`); }

function assertGuarantees(pieces: PieceRecord[], makers: Maker[], sellers: Seller[]) {
  const mk = new Map(makers.map((m) => [m.id, m]));
  const avail = (p: PieceRecord) => p.stock.status === "in_stock" || p.stock.status === "made_to_order";

  // Fictional names only.
  for (const name of [...makers.map((m) => m.name), ...sellers.map((s) => s.name)]) {
    for (const phrase of phrases(name)) if (BANNED_HASHES.has(termHash(phrase))) fail(`name "${name}" contains a banned term ("${phrase}")`);
  }

  // Unique ids.
  if (new Set(pieces.map((p) => p.id)).size !== pieces.length) fail("duplicate piece ids");

  // Sizes.
  if (pieces.length < 480 || pieces.length > 540) fail(`piece count ${pieces.length}`);
  for (const c of CATEGORIES) {
    const n = pieces.filter((p) => p.category === c).length;
    if (n < 12) fail(`category ${c} has only ${n} pieces`);
  }
  const cities = new Set(sellers.map((s) => s.city));
  if (cities.size < 24) fail(`only ${cities.size} cities`);

  // Shares.
  const onRequest = pieces.filter((p) => p.price === null).length / pieces.length;
  const unavailable = pieces.filter((p) => p.stock.status === "sold" || p.stock.status === "on_hold").length / pieces.length;
  if (onRequest < 0.04 || onRequest > 0.09) fail(`price on request share ${onRequest.toFixed(3)}`);
  if (unavailable < 0.09 || unavailable > 0.16) fail(`sold or on hold share ${unavailable.toFixed(3)}`);
  if (!pieces.some((p) => p.stock.status === "made_to_order")) fail("no made-to-order pieces");

  // Dimension sanity per category.
  for (const p of pieces) {
    const s = SPECS[p.category];
    if (p.dimensions_cm.width < s.w[0] - 1 && !p.dimensions_cm.diameter) fail(`${p.id} width below range`);
  }

  // Walnut sideboards under 180 cm and $4,000, available, distinct makers and periods.
  const walnutSide = pieces.filter((p) => p.category === "sideboard" && p.materials[0] === "walnut");
  const hits = walnutSide.filter((p) => p.dimensions_cm.width < 180 && p.price_usd !== null && p.price_usd < 4000 && avail(p));
  if (hits.length < 5) fail(`only ${hits.length} walnut sideboards under 180 cm and $4,000`);
  if (new Set(hits.map((p) => p.maker_id)).size < 5) fail("walnut sideboard hits do not have 5 different makers");
  if (new Set(hits.map((p) => p.period)).size < 5) fail("walnut sideboard hits do not have 5 different periods");
  const nearMiss = walnutSide.filter((p) => avail(p) && p.price_usd !== null && (
    (p.dimensions_cm.width >= 180 && p.dimensions_cm.width <= 195 && p.price_usd < 4000) ||
    (p.dimensions_cm.width < 180 && p.price_usd >= 4000 && p.price_usd <= 4800)));
  if (nearMiss.length < 4) fail(`only ${nearMiss.length} walnut sideboards just outside one limit`);

  // Dealer inventory.
  const dealer = sellers.find((s) => s.type === "dealer" && s.name.startsWith("Gantry")) as Seller;
  const inv = pieces.filter((p) => p.seller_id === dealer.id);
  if (inv.length < 12 || inv.length > 18) fail(`dealer has ${inv.length} listings`);
  if (new Set(inv.map((p) => p.category)).size < 6) fail("dealer inventory spans fewer than 6 categories");
  if (!inv.some((p) => p.category === "sideboard" && p.materials[0] === "walnut")) fail("dealer has no walnut sideboard");

  // Rooms that can be furnished from one style within $15,000, in-stock pieces only.
  const rooms: Record<string, { slots: Category[][]; qty?: number[] }> = {
    living_room: { slots: [["sofa"], ["coffee_table"], ["armchair", "lounge_chair"], ["side_table"], ["rug"], ["floor_lamp"]] },
    dining_room: { slots: [["dining_table"], ["dining_chair"], ["sideboard", "credenza"], ["pendant_lamp"]], qty: [1, 4, 1, 1] },
    bedroom: { slots: [["bed"], ["nightstand"], ["table_lamp"], ["mirror"]], qty: [1, 2, 2, 1] },
    home_office: { slots: [["desk"], ["armchair", "lounge_chair"], ["bookcase"], ["table_lamp"]] },
  };
  for (const [room, def] of Object.entries(rooms)) {
    const best = PERIODS.map((period) => {
      let total = 0;
      for (const [i, cats] of def.slots.entries()) {
        const need = def.qty?.[i] ?? 1;
        const options = pieces
          .filter((p) => p.period === period && cats.includes(p.category) && p.stock.status === "in_stock" && p.price_usd !== null)
          .sort((x, y) => (x.price_usd as number) - (y.price_usd as number));
        const costs: number[] = [];
        const sameStock = options.find((p) => p.stock.quantity >= need);
        if (sameStock) costs.push((sameStock.price_usd as number) * need);
        // Lamps and nightstands can also be two separate pieces of the same style.
        if (cats[0] !== "dining_chair" && options.length >= need) costs.push(options.slice(0, need).reduce((s, p) => s + (p.price_usd as number), 0));
        if (costs.length === 0) return Infinity;
        total += Math.min(...costs);
      }
      return total;
    });
    if (Math.min(...best) > 15000) fail(`room ${room} cannot be furnished within $15,000 from one style (best ${Math.min(...best)})`);
  }
  void mk;
}

main();
