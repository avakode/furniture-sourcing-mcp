/** Free-text normalisation for the catalog vocabulary, with closest matches for unknown values. */
import { CATEGORIES, MATERIALS, PERIODS, type Category, type Material, type Period } from "../contract";
import { ToolError } from "./types";

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

export function closest<T extends string>(input: string, values: readonly T[], n = 3): T[] {
  const needle = fold(input);
  return [...values]
    .map((value) => {
      const v = fold(value);
      const score = v.startsWith(needle) || needle.startsWith(v) ? 0 : levenshtein(needle, v) / Math.max(v.length, 1);
      return { value, score };
    })
    .sort((a, b) => a.score - b.score)
    .slice(0, n)
    .map((x) => x.value);
}

const MATERIAL_SYNONYMS: Record<string, Material> = {
  aluminum: "aluminium", boucle: "bouclé", "stainless steel": "steel", "stainless": "steel", iron: "steel",
  wicker: "rattan", "chromed steel": "chrome", chromed: "chrome", lacquered: "lacquer", "rice paper": "paper",
  wool: "wool", sheepskin: "wool", suede: "leather", "travertino": "travertine", "carrara": "marble",
  smoked: "glass", "smoked glass": "glass", stoneware: "ceramic", porcelain: "ceramic", terracotta: "ceramic",
};
const FILLER = /\b(solid|real|genuine|wood|wooden|veneer|veneered|stone|metal|natural|polished|brushed|oiled|fabric|upholstery|upholstered|top|frame|base|finish|hardware|material)\b/g;
/** Hyphens, brackets and commas from free text ("solid-oak", "oak (solid)") become spaces. */
const words = (s: string) => s.replace(/[^\p{L}\p{N}&]+/gu, " ").replace(/\s+/g, " ").trim();

export function normalizeMaterial(input: string): Material | null {
  const raw = fold(input);
  const spaced = words(raw);
  if (spaced !== raw) return normalizeMaterial(spaced);
  const direct = MATERIALS.find((m) => fold(m) === raw);
  if (direct) return direct;
  if (MATERIAL_SYNONYMS[raw]) return MATERIAL_SYNONYMS[raw];
  const stripped = raw.replace(FILLER, " ").replace(/\s+/g, " ").trim();
  const strippedHit = MATERIALS.find((m) => fold(m) === stripped) ?? MATERIAL_SYNONYMS[stripped];
  if (strippedHit) return strippedHit;
  const plural = stripped.replace(/s$/, "");
  return MATERIALS.find((m) => fold(m) === plural) ?? null;
}

const CATEGORY_FILLER = /\b(piece|pieces|furniture|item|items|vintage|style)\b/g;

export function normalizeCategory(input: string): Category | null {
  const raw = words(fold(input).replace(CATEGORY_FILLER, " ")).replace(/[\s-]+/g, "_");
  const candidates = [raw, raw.replace(/s$/, ""), raw.replace(/es$/, ""), raw.replace(/ies$/, "y")];
  const aliases: Record<string, Category> = {
    buffet: "sideboard", dresser: "cabinet", chest_of_drawers: "cabinet", shelf: "bookcase", shelving: "bookcase",
    table: "dining_table", chair: "dining_chair", couch: "sofa", settee: "sofa", lamp: "table_lamp", pendant: "pendant_lamp",
    sconce: "wall_sconce", console: "console_table", nightstand: "nightstand", bedside_table: "nightstand", ottoman: "stool",
    lounge: "lounge_chair", coffee: "coffee_table", carpet: "rug",
  };
  for (const c of candidates) {
    const hit = CATEGORIES.find((cat) => cat === c) ?? aliases[c];
    if (hit) return hit;
  }
  return null;
}

const PERIOD_FILLER = /\b(style|styled|design|era|period|inspired|furniture)\b/g;

export function normalizePeriod(input: string): Period | null {
  const raw = words(fold(input).replace(/[_-]+/g, " ").replace(PERIOD_FILLER, " "));
  const direct = PERIODS.find((p) => fold(p).replace(/-/g, " ") === raw);
  if (direct) return direct;
  const aliases: Record<string, Period> = {
    "mid century": "Mid-Century Modern", midcentury: "Mid-Century Modern", mcm: "Mid-Century Modern",
    "mid century modern": "Mid-Century Modern", scandinavian: "Scandinavian Modern", danish: "Scandinavian Modern",
    "danish modern": "Scandinavian Modern", nordic: "Scandinavian Modern", deco: "Art Deco", "space age": "Space Age",
    brutalism: "Brutalist", "post modern": "Postmodern", memphis: "Postmodern", contemporary: "Contemporary",
    modern: "Contemporary", antique: "Antique", antiques: "Antique", japandi: "Japandi", bauhaus: "Bauhaus",
  };
  return aliases[raw] ?? null;
}

export type UnknownValues = { field: string; problems: string[]; vocabulary: readonly string[] }[];

/** Normalises a list; unknown values go to `unknown` so several fields can be reported in one error. */
export function collectList<T extends string>(
  field: string,
  inputs: string[] | undefined,
  normalize: (s: string) => T | null,
  vocabulary: readonly T[],
  unknown: UnknownValues,
): T[] | undefined {
  if (!inputs?.length) return undefined;
  const out: T[] = [];
  const problems: string[] = [];
  for (const input of inputs) {
    const hit = normalize(input);
    if (hit) {
      if (!out.includes(hit)) out.push(hit);
    } else {
      problems.push(`"${input}" (closest: ${closest(input, vocabulary).join(", ")})`);
    }
  }
  if (problems.length) unknown.push({ field, problems, vocabulary });
  return out;
}

/** One error naming every unknown value per field, with the full vocabulary only for the fields that failed. */
export function throwUnknown(unknown: UnknownValues): void {
  if (!unknown.length) return;
  const fields = unknown.map((u) => u.field);
  throw new ToolError(
    `Unknown ${unknown.map((u) => `${u.field}: ${u.problems.join("; ")}`).join(". Unknown ")}. ` +
      unknown.map((u) => `Valid ${u.field}: ${u.vocabulary.join(", ")}.`).join(" "),
    `Call again with one of the closest values, or drop ${fields.join(" and ")}.`,
  );
}

/** Normalises a list or throws one error that names every unknown value with its closest matches. */
export function normalizeList<T extends string>(
  field: string,
  inputs: string[] | undefined,
  normalize: (s: string) => T | null,
  vocabulary: readonly T[],
): T[] | undefined {
  const unknown: UnknownValues = [];
  const out = collectList(field, inputs, normalize, vocabulary, unknown);
  throwUnknown(unknown);
  return out;
}

export const MATERIAL_FAMILIES: Record<string, readonly Material[]> = {
  wood: ["walnut", "oak", "teak", "rosewood", "ash", "elm", "pine", "cherry", "mahogany", "birch"],
  stone: ["marble", "travertine", "granite"],
  metal: ["brass", "bronze", "steel", "chrome", "aluminium"],
};

/** Nearest relatives first: walnut → teak, rosewood, oak. */
const SIBLING_ORDER: Partial<Record<Material, Material[]>> = {
  walnut: ["oak", "teak"], teak: ["walnut", "rosewood"], rosewood: ["walnut", "teak"], oak: ["ash", "elm"],
  ash: ["oak", "elm"], elm: ["oak", "ash"], pine: ["birch", "oak"], birch: ["ash", "pine"], cherry: ["walnut", "mahogany"],
  mahogany: ["cherry", "rosewood"], marble: ["travertine", "granite"], travertine: ["marble"], granite: ["marble"],
  brass: ["bronze"], bronze: ["brass"], steel: ["chrome", "aluminium"], chrome: ["steel"], aluminium: ["steel"],
};

export function siblingMaterials(material: Material): Material[] {
  return SIBLING_ORDER[material] ?? [];
}

export const NEIGHBOUR_CATEGORIES: Partial<Record<Category, Category[]>> = {
  sideboard: ["credenza"], credenza: ["sideboard"], cabinet: ["sideboard"], bookcase: ["cabinet"],
  coffee_table: ["side_table"], side_table: ["nightstand"], nightstand: ["side_table"], console_table: ["desk"],
  desk: ["console_table"], lounge_chair: ["armchair"], armchair: ["lounge_chair"], sofa: ["daybed"], daybed: ["sofa"],
  bench: ["stool"], stool: ["bench"], floor_lamp: ["table_lamp"], table_lamp: ["floor_lamp"],
  pendant_lamp: ["wall_sconce"], wall_sconce: ["pendant_lamp"], dining_chair: ["armchair"],
};

export type StyleProfile = { periods: Period[]; materials: Material[]; tags: string[] };

const STYLE_WORDS: Record<string, StyleProfile> = {
  "mid-century": { periods: ["Mid-Century Modern", "Scandinavian Modern"], materials: ["walnut", "teak", "oak"], tags: ["warm"] },
  scandinavian: { periods: ["Scandinavian Modern", "Japandi"], materials: ["oak", "ash", "birch", "wool", "linen"], tags: ["light", "minimal"] },
  japandi: { periods: ["Japandi", "Scandinavian Modern"], materials: ["oak", "ash", "paper", "linen", "ceramic"], tags: ["minimal", "calm"] },
  minimal: { periods: ["Contemporary", "Japandi", "Bauhaus"], materials: [], tags: ["minimal"] },
  industrial: { periods: ["Bauhaus", "Brutalist"], materials: ["steel", "aluminium", "leather"], tags: ["industrial"] },
  brutalist: { periods: ["Brutalist"], materials: ["travertine", "oak", "bronze", "plaster"], tags: ["sculptural"] },
  "art deco": { periods: ["Art Deco"], materials: ["brass", "marble", "velvet", "lacquer", "glass"], tags: ["glamorous"] },
  bauhaus: { periods: ["Bauhaus"], materials: ["chrome", "steel", "leather", "glass"], tags: ["minimal"] },
  "space age": { periods: ["Space Age", "Postmodern"], materials: ["chrome", "lacquer", "velvet"], tags: ["playful"] },
  postmodern: { periods: ["Postmodern"], materials: ["lacquer", "marble"], tags: ["playful", "bold"] },
  warm: { periods: [], materials: ["walnut", "teak", "wool", "bouclé"], tags: ["warm"] },
  sculptural: { periods: ["Brutalist", "Contemporary"], materials: [], tags: ["sculptural"] },
  natural: { periods: ["Japandi"], materials: ["oak", "rattan", "cane", "linen", "travertine", "ceramic"], tags: ["natural", "organic"] },
  coastal: { periods: [], materials: ["rattan", "cane", "linen", "oak"], tags: ["light", "natural"] },
  traditional: { periods: ["Antique", "Art Deco"], materials: ["mahogany", "cherry", "velvet"], tags: ["classic"] },
  contemporary: { periods: ["Contemporary"], materials: [], tags: ["minimal"] },
  cozy: { periods: [], materials: ["bouclé", "wool", "velvet"], tags: ["warm", "soft"] },
  glam: { periods: ["Art Deco"], materials: ["brass", "velvet", "marble"], tags: ["glamorous"] },
};
const STYLE_ALIASES: Record<string, string> = {
  "mid century": "mid-century", midcentury: "mid-century", mcm: "mid-century", retro: "mid-century", "mid-century modern": "mid-century",
  nordic: "scandinavian", danish: "scandinavian", hygge: "scandinavian", zen: "japandi", minimalist: "minimal", "art-deco": "art deco",
  deco: "art deco", modernist: "bauhaus", "70s": "space age", seventies: "space age", memphis: "postmodern", "80s": "postmodern",
  organic: "natural", earthy: "natural", boho: "coastal", bohemian: "coastal", classic: "traditional", antique: "traditional",
  modern: "contemporary", cosy: "cozy", luxe: "glam", glamorous: "glam", brutalism: "brutalist",
};

/** Finds style words in free text and maps them to periods, materials and tags. */
export function styleProfile(text: string): StyleProfile & { matched: string[] } {
  const haystack = ` ${fold(text).replace(/[^a-z0-9\s-]/g, " ")} `;
  const matched: string[] = [];
  const profile: StyleProfile = { periods: [], materials: [], tags: [] };
  const keys = [...Object.keys(STYLE_WORDS), ...Object.keys(STYLE_ALIASES)].sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (!haystack.includes(` ${key} `) && !haystack.includes(` ${key}s `)) continue;
    const canonical = STYLE_ALIASES[key] ?? key;
    if (matched.includes(canonical)) continue;
    matched.push(canonical);
    const p = STYLE_WORDS[canonical]!;
    for (const x of p.periods) if (!profile.periods.includes(x)) profile.periods.push(x);
    for (const x of p.materials) if (!profile.materials.includes(x)) profile.materials.push(x);
    for (const x of p.tags) if (!profile.tags.includes(x)) profile.tags.push(x);
  }
  for (const period of PERIODS) {
    if (haystack.includes(` ${fold(period)} `) && !profile.periods.includes(period)) profile.periods.unshift(period);
  }
  for (const material of MATERIALS) {
    if (haystack.includes(` ${fold(material)} `) && !profile.materials.includes(material)) profile.materials.unshift(material);
  }
  return { ...profile, matched };
}
