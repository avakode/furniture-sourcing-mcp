import { CATEGORIES, MATERIALS, PERIODS, SORTS, STOCK_STATUSES, type Category, type Material, type Period, type Sort, type StockStatus } from "./contract";
import { ApiProblem } from "./problem";

export const COUNTRY_NAMES: Record<string, string> = {
  US: "United States", CA: "Canada", MX: "Mexico", BR: "Brazil", GB: "United Kingdom", FR: "France", DE: "Germany",
  DK: "Denmark", SE: "Sweden", NO: "Norway", FI: "Finland", NL: "Netherlands", BE: "Belgium", IT: "Italy",
  ES: "Spain", PT: "Portugal", AT: "Austria", CH: "Switzerland", JP: "Japan", AU: "Australia", ZA: "South Africa",
  SG: "Singapore", KR: "South Korea",
};

export const labelOf = (v: string) => { const s = v.replace(/_/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); };

/** Lowercase, accents stripped, everything but letters and digits removed. */
export function key(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
}

function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0] as number;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j] as number;
      prev[j] = Math.min((prev[j] as number) + 1, (prev[j - 1] as number) + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length] as number;
}

/** Valid values closest to `input` by edit distance (also counting prefix and substring hits). */
export function closest(input: string, valid: readonly string[], max = 3): string[] {
  const k = key(input);
  const scored = valid.map((v) => {
    const vk = key(v);
    let d = distance(k, vk);
    if (k.length >= 3 && (vk.includes(k) || k.includes(vk))) d = Math.min(d, 1);
    return { v, d };
  }).sort((x, y) => x.d - y.d);
  const limit = Math.max(2, Math.ceil(k.length * 0.4));
  return scored.filter((s) => s.d <= limit).slice(0, max).map((s) => s.v);
}

type Vocabulary<T extends string> = { name: string; valid: readonly T[]; aliases: Record<string, T>; plural?: boolean };

const CATEGORY_VOCAB: Vocabulary<Category> = {
  name: "category", valid: CATEGORIES, plural: true,
  aliases: {
    buffet: "sideboard", bedsidetable: "nightstand", bedsidecabinet: "nightstand", endtable: "side_table",
    occasionaltable: "side_table", diningchair: "dining_chair", sidechair: "dining_chair", coffeetable: "coffee_table",
    writingdesk: "desk", wallmirror: "mirror", floormirror: "mirror", wallsconce: "wall_sconce", pendant: "pendant_lamp",
    pendantlight: "pendant_lamp", floorlamp: "floor_lamp", tablelamp: "table_lamp", shelving: "bookcase", bookshelf: "bookcase",
    loungechair: "lounge_chair", consoletable: "console_table", diningtable: "dining_table",
  },
};
const PERIOD_VOCAB: Vocabulary<Period> = {
  name: "period", valid: PERIODS,
  aliases: {
    midcentury: "Mid-Century Modern", mcm: "Mid-Century Modern", midcenturymodern: "Mid-Century Modern", midcenturymodernism: "Mid-Century Modern",
    scandinavian: "Scandinavian Modern", nordic: "Scandinavian Modern", danishmodern: "Scandinavian Modern", deco: "Art Deco",
    postmodernism: "Postmodern", modern: "Contemporary", spaceage: "Space Age", brutalism: "Brutalist",
  },
};
const MATERIAL_VOCAB: Vocabulary<Material> = {
  name: "material", valid: MATERIALS, plural: true,
  aliases: { aluminum: "aluminium", boucle: "bouclé", marbles: "marble", metal: "steel", stainlesssteel: "steel" },
};

function lookup<T extends string>(v: Vocabulary<T>, raw: string): T | null {
  let k = key(raw);
  if (k.endsWith("wood") && k.length > 6) k = k.slice(0, -4); // "walnut wood"
  const tries = [k];
  if (v.plural && k.endsWith("s")) tries.push(k.slice(0, -1));
  for (const t of tries) {
    const hit = v.valid.find((x) => key(x) === t);
    if (hit) return hit;
    const alias = v.aliases[t];
    if (alias) return alias;
  }
  return null;
}

function unknown<T extends string>(v: Vocabulary<T>, raw: string): ApiProblem {
  const near = closest(raw, v.valid);
  const detail = near.length
    ? `${v.name} '${raw}' is not in the catalog; closest: ${near.join(", ")}`
    : `${v.name} '${raw}' is not in the catalog; valid values: ${v.valid.join(", ")}`;
  return new ApiProblem(422, "unknown_value", detail, `GET /v1/meta lists every valid ${v.name} with counts.`,
    [{ path: v.name, message: detail }]);
}

export function resolveCategory(raw: string): Category { const r = lookup(CATEGORY_VOCAB, raw); if (!r) throw unknown(CATEGORY_VOCAB, raw); return r; }
export function resolvePeriod(raw: string): Period { const r = lookup(PERIOD_VOCAB, raw); if (!r) throw unknown(PERIOD_VOCAB, raw); return r; }
export function resolveMaterial(raw: string): Material { const r = lookup(MATERIAL_VOCAB, raw); if (!r) throw unknown(MATERIAL_VOCAB, raw); return r; }

const STOCK_ALIASES: Record<string, StockStatus[]> = {
  available: ["in_stock", "made_to_order"], any: [...STOCK_STATUSES], all: [...STOCK_STATUSES],
  instock: ["in_stock"], madetoorder: ["made_to_order"], onhold: ["on_hold"], sold: ["sold"],
};
export function resolveStock(raw: string): StockStatus[] {
  const r = STOCK_ALIASES[key(raw)];
  if (r) return r;
  const detail = `stock '${raw}' is not a stock status; valid values: ${STOCK_STATUSES.join(", ")} (or 'available', 'any')`;
  throw new ApiProblem(422, "unknown_value", detail, undefined, [{ path: "stock", message: detail }]);
}

export function resolveSort(raw: string): Sort {
  const hit = SORTS.find((s) => s === raw.toLowerCase().trim());
  if (hit) return hit;
  const near = closest(raw, SORTS);
  const detail = `sort '${raw}' is not supported; ${near.length ? "closest: " + near.join(", ") : "valid values: " + SORTS.join(", ")}`;
  throw new ApiProblem(422, "unknown_value", detail, undefined, [{ path: "sort", message: detail }]);
}
