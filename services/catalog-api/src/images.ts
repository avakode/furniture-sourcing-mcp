/**
 * Generated product drawings. Every piece gets four SVG views drawn from its own data:
 * proportions come from dimensions_cm, colours from the primary material, small variations
 * (leg style, door layout, shade shape, ...) from a hash of the piece id. Same piece, same drawing.
 *
 * Figures are drawn in centimetres inside a group flipped to y-up with the floor at y = 0;
 * labels, backdrop and dimension lines are drawn in pixels around it.
 */
import type { Category, ImageView } from "./contract";
import type { RawPiece } from "./catalog";
import { labelOf } from "./vocab";

const VW = 1200, VH = 900, FLOOR = 730;
const AREA_W = 860, AREA_H = 540;

// ── Random and number helpers ─────────────────────────────────────────────────

function hash(s: string): number {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return h >>> 0;
}
function rngFor(seed: string) {
  let a = hash(seed);
  const next = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    pick: <T,>(a: readonly T[]): T => a[Math.floor(next() * a.length)] as T,
    range: (lo: number, hi: number) => lo + next() * (hi - lo),
    chance: (p: number) => next() < p,
  };
}
type Rng = ReturnType<typeof rngFor>;
const f = (n: number) => String(Math.round(n * 100) / 100);

// ── Materials ─────────────────────────────────────────────────────────────────

type Tex = "grain" | "vein" | "brush" | "weave" | "none";
type Mat = { id: string; base: string; dark: string; light: string; tex: Tex; opacity?: number };

const WOODS: Record<string, [string, string, string]> = {
  walnut: ["#6b4a33", "#4a3122", "#8a6246"], oak: ["#b58d5a", "#8f6a3d", "#cfa874"], teak: ["#9a6a3c", "#744b24", "#b88650"],
  rosewood: ["#5a2f26", "#3d1d17", "#7a443a"], ash: ["#cdb48a", "#a89068", "#e2cfa8"], elm: ["#a98456", "#85633a", "#c4a173"],
  pine: ["#d2b07a", "#b08c55", "#e6cb9c"], cherry: ["#96502f", "#6f3a20", "#b56a45"], mahogany: ["#6e3326", "#4b2017", "#8e4a3a"],
  birch: ["#dbc294", "#bba172", "#ecdcb4"],
};
const METALS: Record<string, [string, string, string]> = {
  brass: ["#c2993f", "#8f6d22", "#e8cd7c"], steel: ["#8d949b", "#5f656b", "#c3c9cf"], chrome: ["#c8ced3", "#8b9298", "#f4f6f8"],
  aluminium: ["#b6bcc2", "#8a9096", "#e2e5e8"], bronze: ["#8a6035", "#5c3d1e", "#b8895a"],
};
const STONES: Record<string, [string, string, string]> = {
  marble: ["#e6e2dc", "#bdb8b0", "#f9f7f3"], travertine: ["#d9c7a4", "#b3a07c", "#eee3c8"], granite: ["#7c7f84", "#55585c", "#9fa2a7"],
  ceramic: ["#e8e4da", "#c4bfb2", "#f8f6ef"], plaster: ["#e5dfd4", "#c2bbae", "#f5f1e9"], paper: ["#efe8d6", "#cfc6ae", "#fbf7ec"],
  rattan: ["#c9a46a", "#9f7c46", "#e2c58f"], cane: ["#d8be8a", "#b09560", "#eed9ab"],
};
const FABRICS: Record<string, [string, string, string][]> = {
  leather: [["#7b4a2f", "#52301d", "#9a6644"], ["#3a2a22", "#241a15", "#54402f"], ["#b58a5a", "#8a6338", "#d1a876"], ["#26231f", "#12100e", "#403b35"]],
  linen: [["#d6cdb9", "#b5ab94", "#ebe5d6"], ["#c9bfa8", "#a69b82", "#e0d8c6"], ["#a8b0a0", "#838b7b", "#c4cbbd"]],
  velvet: [["#3f5e55", "#27403a", "#5a7d72"], ["#6a3144", "#471f2d", "#8a4c61"], ["#2f3f5a", "#1c2840", "#4a5d7d"], ["#b07a3c", "#80551f", "#d09a5a"]],
  wool: [["#b7a58f", "#8f7e69", "#d0c1ae"], ["#8d8a85", "#66635e", "#aeaba5"], ["#c8b79c", "#a09076", "#ddd0ba"]],
  "bouclé": [["#e9e1d2", "#c9bfab", "#f8f4ea"], ["#d7cdbb", "#b3a791", "#ece5d6"], ["#c3b5a0", "#9d8f7a", "#ddd2c0"]],
};
const LACQUERS: [string, string, string][] = [["#7a1f24", "#531418", "#9a343a"], ["#1f2a3a", "#121a26", "#33445c"], ["#ece6d8", "#cbc4b2", "#fbf8f0"], ["#2f4a3a", "#1d3226", "#476b55"]];

const UPHOLSTERY_SET = new Set(["leather", "linen", "velvet", "wool", "bouclé"]);

let REG: Mat[] = [];
function material(name: string, rng: Rng, slot: string): Mat {
  const m = makeMaterial(name, rng, slot);
  REG.push(m);
  return m;
}
function makeMaterial(name: string, rng: Rng, slot: string): Mat {
  const id = `m${slot}`;
  if (WOODS[name]) { const [base, dark, light] = WOODS[name] as [string, string, string]; return { id, base, dark, light, tex: "grain" }; }
  if (METALS[name]) { const [base, dark, light] = METALS[name] as [string, string, string]; return { id, base, dark, light, tex: "brush" }; }
  if (name === "marble" || name === "travertine" || name === "granite") { const [base, dark, light] = STONES[name] as [string, string, string]; return { id, base, dark, light, tex: "vein" }; }
  if (STONES[name]) { const [base, dark, light] = STONES[name] as [string, string, string]; return { id, base, dark, light, tex: name === "cane" || name === "rattan" ? "weave" : "none" }; }
  if (FABRICS[name]) { const [base, dark, light] = rng.pick(FABRICS[name] as [string, string, string][]); return { id, base, dark, light, tex: "weave" }; }
  if (name === "lacquer") { const [base, dark, light] = rng.pick(LACQUERS); return { id, base, dark, light, tex: "none" }; }
  if (name === "glass") return { id, base: "#bfd6da", dark: "#8fb0b6", light: "#e9f4f5", tex: "none", opacity: 0.55 };
  return { id, base: "#a0968a", dark: "#7a7166", light: "#c6beb2", tex: "none" };
}

type Mats = { body: Mat; accent: Mat; uph: Mat | null; frame: Mat; primaryName: string };
function materialsFor(p: RawPiece, rng: Rng): Mats {
  const names = p.materials as string[];
  const upName = names.find((n) => UPHOLSTERY_SET.has(n));
  const rest = names.filter((n) => !UPHOLSTERY_SET.has(n));
  const frameName = rest.find((n) => n !== "glass") ?? "walnut";
  const accentName = names.find((n) => METALS[n] && n !== frameName) ?? rest.find((n) => n !== frameName && n !== "glass") ?? frameName;
  const frame = material(frameName, rng, "f");
  const uph = upName ? material(upName, rng, "u") : null;
  return { body: uph && p.category === "rug" ? uph : frame, accent: material(accentName, rng, "a"), uph, frame, primaryName: names[0] ?? frameName };
}

// ── Drawing primitives (centimetres, y up) ────────────────────────────────────

const fill = (m: Mat, dir: "H" | "V") => `url(#${m.id}${dir})`;
function rect(x0: number, y0: number, x1: number, y1: number, m: Mat, dir: "H" | "V" = "V", o = ""): string {
  const a = `x="${f(Math.min(x0, x1))}" y="${f(Math.min(y0, y1))}" width="${f(Math.abs(x1 - x0))}" height="${f(Math.abs(y1 - y0))}"`;
  const op = m.opacity ? ` opacity="${m.opacity}"` : "";
  return `<rect ${a} fill="${fill(m, dir)}"${op} ${o}/>` + (m.tex !== "none" ? `<rect ${a} fill="url(#tex_${m.id})" ${o}/>` : "");
}
function flat(x0: number, y0: number, x1: number, y1: number, color: string, o = ""): string {
  return `<rect x="${f(Math.min(x0, x1))}" y="${f(Math.min(y0, y1))}" width="${f(Math.abs(x1 - x0))}" height="${f(Math.abs(y1 - y0))}" fill="${color}" ${o}/>`;
}
function poly(pts: [number, number][], m: Mat, dir: "H" | "V" = "H", o = ""): string {
  const d = pts.map(([x, y]) => `${f(x)},${f(y)}`).join(" ");
  const op = m.opacity ? ` opacity="${m.opacity}"` : "";
  return `<polygon points="${d}" fill="${fill(m, dir)}"${op} ${o}/>` + (m.tex !== "none" ? `<polygon points="${d}" fill="url(#tex_${m.id})" ${o}/>` : "");
}
function ellipse(cx: number, cy: number, rx: number, ry: number, m: Mat, dir: "H" | "V" = "H", o = ""): string {
  return `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill(m, dir)}" ${o}/>`;
}
const line = (x0: number, y0: number, x1: number, y1: number, color: string, w = 1, o = "") =>
  `<line x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}" stroke="${color}" stroke-width="${w}" vector-effect="non-scaling-stroke" stroke-linecap="round" ${o}/>`;
const hl = (x0: number, y0: number, x1: number, y1: number, m: Mat) => line(x0, y0, x1, y1, m.light, 1.5, 'opacity=".55"');
const gap = (x0: number, y0: number, x1: number, y1: number, m: Mat) => line(x0, y0, x1, y1, m.dark, 1.5, 'opacity=".7"');

function defs(mats: Mat[], rng: Rng): string {
  let out = "";
  const seen = new Set<string>();
  for (const m of mats) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    out += `<linearGradient id="${m.id}H" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${m.light}"/><stop offset=".45" stop-color="${m.base}"/><stop offset="1" stop-color="${m.dark}"/></linearGradient>`;
    out += `<linearGradient id="${m.id}V" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${m.dark}"/><stop offset=".25" stop-color="${m.base}"/><stop offset="1" stop-color="${m.light}"/></linearGradient>`;
    const id = `tex_${m.id}`;
    if (m.tex === "grain") {
      let paths = "";
      for (let i = 0; i < 9; i++) {
        const y = 1 + i * 1.1 + rng.range(-0.3, 0.3), amp = rng.range(0.1, 0.5), ph = rng.range(0, 6);
        paths += `<path d="M0 ${f(y)} C 12 ${f(y + amp * Math.sin(ph))}, 24 ${f(y - amp)}, 40 ${f(y + amp * 0.4)}" stroke="${m.dark}" stroke-width="${f(rng.range(0.08, 0.22))}" fill="none" opacity="${f(rng.range(0.12, 0.3))}"/>`;
      }
      out += `<pattern id="${id}" width="40" height="10.5" patternUnits="userSpaceOnUse">${paths}</pattern>`;
    } else if (m.tex === "vein") {
      let paths = "";
      for (let i = 0; i < 4; i++) {
        const y = rng.range(3, 37);
        paths += `<path d="M0 ${f(y)} C 20 ${f(y + rng.range(-12, 12))}, 40 ${f(y + rng.range(-14, 14))}, 70 ${f(y + rng.range(-8, 8))} S 100 ${f(y + rng.range(-9, 9))}, 110 ${f(y)}" stroke="${m.dark}" stroke-width="${f(rng.range(0.15, 0.5))}" fill="none" opacity="${f(rng.range(0.2, 0.45))}"/>`;
      }
      out += `<pattern id="${id}" width="110" height="40" patternUnits="userSpaceOnUse">${paths}</pattern>`;
    } else if (m.tex === "brush") {
      let paths = "";
      for (let i = 0; i < 14; i++) paths += `<line x1="0" x2="30" y1="${f(i * 0.6 + rng.range(0, 0.3))}" y2="${f(i * 0.6 + rng.range(0, 0.3))}" stroke="${i % 2 ? m.light : m.dark}" stroke-width="0.07" opacity="${f(rng.range(0.15, 0.4))}"/>`;
      out += `<pattern id="${id}" width="30" height="8.4" patternUnits="userSpaceOnUse">${paths}</pattern>`;
    } else if (m.tex === "weave") {
      out += `<pattern id="${id}" width="2" height="2" patternUnits="userSpaceOnUse"><path d="M0 0.5H2M0 1.5H2" stroke="${m.dark}" stroke-width="0.18" opacity=".22"/><path d="M0.5 0V2M1.5 0V2" stroke="${m.light}" stroke-width="0.16" opacity=".2"/></pattern>`;
    }
  }
  return out;
}

// ── Figures ───────────────────────────────────────────────────────────────────

type Ctx = { p: RawPiece; cat: Category; W: number; D: number; H: number; view: "front" | "side"; mats: Mats; rng: Rng };
type Figure = { svg: string; extW: number; extH: number; kind: "floor" | "wall" | "ceiling" };

const GROUPS: Record<Category, "case" | "table" | "chair" | "stool" | "bench" | "lounge" | "bed" | "floor_lamp" | "table_lamp" | "pendant" | "sconce" | "rug" | "mirror"> = {
  sideboard: "case", credenza: "case", cabinet: "case", bookcase: "case", nightstand: "case",
  dining_table: "table", coffee_table: "table", side_table: "table", console_table: "table", desk: "table",
  dining_chair: "chair", lounge_chair: "lounge", armchair: "lounge", sofa: "lounge", daybed: "lounge", bench: "bench", stool: "stool",
  bed: "bed", floor_lamp: "floor_lamp", table_lamp: "table_lamp", pendant_lamp: "pendant", wall_sconce: "sconce", rug: "rug", mirror: "mirror",
};

function legs(xs: number[], height: number, w: number, m: Mat, style: "tapered" | "straight" | "splayed", spread = 0): string {
  return xs.map((x) => {
    const dir = x < 0 ? -1 : 1;
    if (style === "splayed") return poly([[x - w / 2, height], [x + w / 2, height], [x + w / 3 + dir * spread, 0], [x - w / 3 + dir * spread, 0]], m, "H");
    if (style === "tapered") return poly([[x - w / 2, height], [x + w / 2, height], [x + w / 4, 0], [x - w / 4, 0]], m, "H");
    return rect(x - w / 2, 0, x + w / 2, height, m, "H");
  }).join("");
}

function books(x0: number, x1: number, y: number, maxH: number, rng: Rng): string {
  let out = "", x = x0 + 1;
  const cols = ["#8a5a44", "#5b6b5e", "#c4b59a", "#3f4b5c", "#a8815b", "#d9d2c3", "#6e4a52"];
  while (x < x1 - 4) {
    const w = rng.range(1.6, 3.4), h = rng.range(maxH * 0.55, maxH * 0.95);
    if (x + w > x1 - 1) break;
    out += flat(x, y, x + w, y + h, rng.pick(cols));
    x += w + 0.15;
    if (rng.chance(0.12)) x += rng.range(3, 10);
  }
  return out;
}

function caseGoods(c: Ctx): Figure {
  const { cat, W, D, H, mats, rng, view } = c;
  const { body, accent, frame } = mats;
  const bookcase = cat === "bookcase";
  const style = bookcase ? "plinth" : rng.pick(["legs", "legs", "plinth", "legs"]);
  const lh = style === "plinth" ? (bookcase ? 6 : 9) : Math.min(cat === "nightstand" ? 18 : 24, H * 0.3);
  const top = 2.5;
  const span = view === "front" ? W : D;
  let s = "";
  if (style === "legs") {
    const inset = 5;
    const xs = [-span / 2 + inset + 2, span / 2 - inset - 2];
    s += legs(xs, lh + 1, 4, accent.tex === "brush" && rng.chance(0.4) ? accent : frame, "tapered");
  } else s += rect(-span / 2 + 3, 0, span / 2 - 3, lh, body, "H", 'opacity=".92"') + flat(-span / 2 + 3, 0, span / 2 - 3, lh, "#000", 'opacity=".25"');
  s += rect(-span / 2, lh, span / 2, H - top, body, "H");
  s += rect(-span / 2 - 0.8, H - top, span / 2 + 0.8, H, body, "V");
  s += hl(-span / 2 - 0.8, H, span / 2 + 0.8, H, body);
  if (view === "side") {
    s += flat(-span / 2 + 4, lh + 3, span / 2 - 4, H - top - 3, "#000", 'opacity=".07"');
    s += gap(-span / 2 + 4, lh + 3, span / 2 - 4, lh + 3, body);
    return { svg: s, extW: span, extH: H, kind: "floor" };
  }
  const y0 = lh + 1.2, y1 = H - top - 1.2;
  if (bookcase) {
    s += flat(-W / 2 + 2, y0 + 1, W / 2 - 2, y1, "#000", 'opacity=".3"');
    const rows = Math.max(3, Math.round((y1 - y0) / 34));
    const rh = (y1 - y0) / rows;
    for (let i = 0; i < rows; i++) {
      const y = y0 + i * rh;
      if (i > 0) s += rect(-W / 2 + 1, y - 1, W / 2 - 1, y + 0.8, body, "V");
      if (rng.chance(0.7)) s += books(-W / 2 + 2, W / 2 - 2, y + (i > 0 ? 0.8 : 1), rh - 4, rng);
    }
    if (W > 100) s += rect(-0.7, y0, 0.7, y1, body, "H");
    return { svg: s, extW: W, extH: H, kind: "floor" };
  }
  const tall = H > 100;
  const kind = tall ? "doors" : rng.pick(["doors", "doors", "drawers", "mixed"]);
  const doorStyle = rng.pick(["flat", "fluted", "flat", accent.tex === "weave" ? "cane" : "flat", "frame"]);
  const n = W < 60 ? 1 : W < 100 ? 2 : W < 150 ? 3 : W < 200 ? 3 : 4;
  const handle = (cx: number, cy: number, vertical: boolean) => {
    if (rng.chance(0.2) && !tall) return "";
    return vertical ? rect(cx - 0.5, cy - 4, cx + 0.5, cy + 4, accent, "H") : rect(cx - 5, cy - 0.5, cx + 5, cy + 0.5, accent, "V");
  };
  const panel = (x0: number, x1: number, ya: number, yb: number) => {
    let out = rect(x0 + 0.5, ya, x1 - 0.5, yb, body, "H");
    if (doorStyle === "fluted") for (let x = x0 + 2; x < x1 - 1; x += 1.8) out += line(x, ya + 1, x, yb - 1, frame.dark, 1, 'opacity=".4"');
    if (doorStyle === "cane") out += rect(x0 + 3, ya + 3, x1 - 3, yb - 3, accent, "H");
    if (doorStyle === "frame") out += flat(x0 + 3, ya + 3, x1 - 3, yb - 3, "#000", 'opacity=".1"') + gap(x0 + 3, ya + 3, x1 - 3, ya + 3, body) + hl(x0 + 3, yb - 3, x1 - 3, yb - 3, body);
    return out + gap(x0 + 0.5, ya, x0 + 0.5, yb, body);
  };
  const iw = W / n;
  if (kind === "drawers" || (kind === "mixed" && n >= 3)) {
    const rows = kind === "drawers" ? (H > 55 ? 3 : 2) : 1;
    for (let i = 0; i < n; i++) {
      const x0 = -W / 2 + i * iw, x1 = x0 + iw;
      const mid = kind === "mixed" && i === Math.floor(n / 2);
      if (kind === "drawers" || mid) {
        const r = mid ? 2 : rows, dh = (y1 - y0) / r;
        for (let j = 0; j < r; j++) { s += panel(x0, x1, y0 + j * dh, y0 + (j + 1) * dh - 0.4); s += handle((x0 + x1) / 2, y0 + (j + 0.5) * dh, false); }
      } else { s += panel(x0, x1, y0, y1); s += handle(i < n / 2 ? x1 - 4 : x0 + 4, (y0 + y1) / 2, true); }
    }
  } else {
    for (let i = 0; i < n; i++) {
      const x0 = -W / 2 + i * iw, x1 = x0 + iw;
      s += panel(x0, x1, y0, y1);
      s += handle(i % 2 === 0 ? x1 - 4 : x0 + 4, (y0 + y1) / 2, true);
    }
  }
  return { svg: s, extW: W, extH: H, kind: "floor" };
}

function tables(c: Ctx): Figure {
  const { cat, W, D, H, mats, rng, view, p } = c;
  const { body, accent, frame } = mats;
  const span = view === "front" ? W : D;
  const glass = (p.materials as string[])[0] === "glass";
  const top = glass ? 1.2 : cat === "coffee_table" || cat === "side_table" ? rng.range(2.5, 5) : rng.range(2.5, 4);
  const topMat = glass ? body : p.materials[0] && ["marble", "travertine", "granite", "ceramic"].includes(p.materials[0]) ? body : body;
  const legMat = (p.materials as string[]).length > 1 && ["steel", "brass", "chrome", "aluminium", "bronze"].includes(p.materials[1] as string) ? accent : frame;
  const base = p.dimensions_cm.diameter ? rng.pick(["pedestal", "pedestal", "legs"]) : rng.pick(["legs", "legs", "trestle", "pedestal"]);
  let s = "";
  const cat3 = cat === "coffee_table" && rng.chance(0.3);
  if (cat3) {
    // drum base
    s += rect(-span * 0.32, 0, span * 0.32, H - top, legMat === frame ? body : legMat, "H");
  } else if (base === "pedestal" && cat !== "desk" && cat !== "console_table") {
    s += ellipse(0, 1.2, Math.min(span * 0.28, 32), 1.4, legMat, "H");
    s += rect(-3.2, 0.5, 3.2, H - top, legMat, "H");
    s += poly([[-3.2, 4], [-Math.min(span * 0.22, 26), 0.2], [Math.min(span * 0.22, 26), 0.2], [3.2, 4]], legMat, "H");
  } else if (base === "trestle" && span > 100) {
    for (const sx of [-1, 1]) {
      const x = sx * (span / 2 - 22);
      s += poly([[x - 3, H - top], [x + 3, H - top], [x + 12, 0], [x - 12, 0]], legMat, "H");
    }
    s += rect(-span / 2 + 22, H * 0.28, span / 2 - 22, H * 0.28 + 3, frame, "V");
  } else {
    const t = cat === "desk" || cat === "dining_table" ? 5 : cat === "side_table" ? 3 : 4.4;
    const inset = cat === "desk" ? 4 : rng.range(3, 8);
    const style = rng.pick(["tapered", "straight", "splayed", "tapered"] as const);
    const xs = [-span / 2 + inset + t / 2, span / 2 - inset - t / 2];
    s += legs(xs, H - top, t, legMat, style, style === "splayed" ? 3 : 0);
    if (view === "front" && span > 90 && cat !== "coffee_table") s += rect(xs[0]! + t / 2, H - top - 9, xs[1]! - t / 2, H - top, frame, "V");
  }
  if (cat === "desk" && view === "front") {
    const pw = Math.min(46, W * 0.28);
    const left = rng.chance(0.5);
    const x0 = left ? -W / 2 + 4 : W / 2 - 4 - pw;
    s += rect(x0, 8, x0 + pw, H - top, body, "H");
    const rows = 3, dh = (H - top - 9) / rows;
    for (let i = 0; i < rows; i++) { s += gap(x0, 8 + i * dh, x0 + pw, 8 + i * dh, body); s += rect(x0 + pw / 2 - 4, 8 + (i + 0.5) * dh - 0.4, x0 + pw / 2 + 4, 8 + (i + 0.5) * dh + 0.4, accent, "V"); }
  }
  s += rect(-span / 2, H - top, span / 2, H, topMat, "V");
  s += hl(-span / 2, H, span / 2, H, topMat);
  if (glass) s += flat(-span / 2, H - top, span / 2, H, "#fff", 'opacity=".35"');
  return { svg: s, extW: span, extH: H, kind: "floor" };
}

function chairs(c: Ctx): Figure {
  const { cat, W, D, H, mats, rng, view, p } = c;
  const { frame, uph, accent } = mats;
  const seatH = p.dimensions_cm.seat_height ?? H * 0.5;
  const seatMat = uph ?? (["cane", "rattan"].includes(p.materials[1] ?? "") ? accent : frame);
  const upholstered = !!uph;
  const span = view === "front" ? W : D;
  let s = "";
  const tube = frame.tex === "brush";
  const lw = tube ? 1.6 : 4;
  if (view === "front") {
    const inset = 2.5;
    s += legs([-span / 2 + inset + lw / 2, span / 2 - inset - lw / 2], seatH - 2, lw, frame, tube ? "straight" : "tapered");
    // back posts and panel
    const back = rng.pick(["slats", "panel", "rail", "cane"] as const);
    s += rect(-span / 2 + 2, seatH, -span / 2 + 2 + lw, H, frame, "H");
    s += rect(span / 2 - 2 - lw, seatH, span / 2 - 2, H, frame, "H");
    if (back === "slats") for (let i = 1; i < 4; i++) { const x = -span / 2 + 2 + (span - 4) * i / 4; s += rect(x - 1, seatH + 6, x + 1, H - 2, frame, "H"); }
    if (back === "panel") s += rect(-span / 2 + 2 + lw, H - 18, span / 2 - 2 - lw, H - 4, upholstered ? seatMat : frame, "V");
    if (back === "cane") s += rect(-span / 2 + 2 + lw, seatH + 8, span / 2 - 2 - lw, H - 4, accent.tex === "weave" ? accent : seatMat, "V");
    s += rect(-span / 2 + 2, H - 4, span / 2 - 2, H, frame, "V");
    s += rect(-span / 2, seatH - 2, span / 2, seatH + (upholstered ? 3.5 : 2.2), seatMat, "V");
    s += hl(-span / 2, seatH + 3.5, span / 2, seatH + 3.5, seatMat);
  } else {
    const front = span / 2 - 3, rear = -span / 2 + 3;
    s += `<polygon points="${f(front - lw)},${f(seatH)} ${f(front)},${f(seatH)} ${f(front + 1.5)},0 ${f(front - 0.5)},0" fill="${fill(frame, "H")}"/>`;
    // rear leg continues into the back, leaning
    s += poly([[rear, seatH], [rear + lw, seatH], [rear + lw - 1 - (H - seatH) * 0.1, 0], [rear - 3, 0]], frame, "H");
    const lean = (H - seatH) * 0.14;
    s += poly([[rear, seatH], [rear + lw, seatH], [rear + lw - lean, H], [rear - lean - 0.5, H]], frame, "H");
    s += rect(rear - 1, seatH - 2, front + 1, seatH + (upholstered ? 3.5 : 2), seatMat, "V");
    if (upholstered) s += poly([[rear + 1, seatH + 3.5], [rear + 5, seatH + 3.5], [rear + 3 - lean, H - 6], [rear - lean - 1, H - 6]], seatMat, "H");
  }
  return { svg: s, extW: span, extH: H, kind: "floor" };
}

function stools(c: Ctx): Figure {
  const { cat, W, D, H, mats, rng, view, p } = c;
  const { frame, uph, accent } = mats;
  const span = view === "front" ? W : D;
  const seat = uph ?? (["travertine", "marble"].includes(p.materials[0] ?? "") ? mats.body : frame);
  const bench = cat === "bench";
  const seatH = bench ? H - 1 : H - 5;
  let s = "";
  const lw = frame.tex === "brush" ? 2 : 3.6;
  if (bench) {
    const inset = 6;
    s += legs([-span / 2 + inset, span / 2 - inset], seatH, lw, frame, rng.pick(["tapered", "straight"] as const));
    s += rect(-span / 2, seatH - 1, span / 2, H + (uph ? 3 : 0), seat, "V");
  } else {
    const style = rng.pick(["splayed", "pedestal", "four"] as const);
    if (style === "pedestal") {
      s += ellipse(0, 1.2, span * 0.4, 1.3, frame, "H") + rect(-2, 0.5, 2, seatH, frame, "H");
    } else {
      s += legs([-span * 0.36, span * 0.36], seatH, lw, frame, "splayed", span * 0.1);
      if (H > 55) s += rect(-span * 0.36 - 1, H * 0.3, span * 0.36 + 1, H * 0.3 + 1.5, accent.tex === "brush" ? accent : frame, "V");
    }
    s += rect(-span / 2, seatH, span / 2, H, seat, "V");
  }
  s += hl(-span / 2, H, span / 2, H, seat);
  return { svg: s, extW: span, extH: H + 3, kind: "floor" };
}

function lounges(c: Ctx): Figure {
  const { cat, W, D, H, mats, rng, view, p } = c;
  const { frame, accent } = mats;
  const uph = mats.uph ?? mats.body;
  const seatH = p.dimensions_cm.seat_height ?? 41;
  const sofa = cat === "sofa" || cat === "daybed";
  const lh = rng.pick([8, 12, 14, 16]);
  const legM = frame.tex === "brush" || rng.chance(0.4) ? (accent.tex === "brush" ? accent : frame) : frame;
  const span = view === "front" ? W : D;
  let s = "";
  const armW = Math.max(9, W * (sofa ? 0.06 : 0.14));
  if (view === "front") {
    const inset = 6;
    s += legs([-span / 2 + inset, span / 2 - inset], lh + 2, 4, legM, "tapered");
    s += rect(-span / 2, lh, span / 2, seatH - 1, uph, "H");
    if (cat === "daybed") {
      s += rect(-span / 2, seatH - 1, span / 2, seatH + 10, uph, "V");
      s += rect(-span / 2, seatH + 10, -span / 2 + 8, H, uph, "H");
    } else {
      const aw = armW;
      s += rect(-span / 2 + aw, seatH - 1, span / 2 - aw, H * 0.82, uph, "H", 'opacity=".85"');
      const n = sofa ? Math.max(2, Math.round((span - 2 * aw) / 62)) : 1;
      const cw = (span - 2 * aw) / n;
      for (let i = 0; i < n; i++) {
        const x0 = -span / 2 + aw + i * cw;
        s += rect(x0 + 0.5, seatH - 1, x0 + cw - 0.5, seatH + 10, uph, "V", 'rx="3"');
        s += rect(x0 + 1, seatH + 10, x0 + cw - 1, H - 2, uph, "V", 'rx="5"');
        s += gap(x0, seatH - 1, x0, H - 4, uph);
      }
      for (const sx of [-1, 1]) {
        const x0 = sx < 0 ? -span / 2 : span / 2 - aw;
        s += rect(x0, lh, x0 + aw, seatH + (sofa ? 16 : 20), uph, "H", 'rx="4"');
        s += hl(x0 + 1, seatH + (sofa ? 16 : 20) - 0.5, x0 + aw - 1, seatH + (sofa ? 16 : 20) - 0.5, uph);
      }
    }
  } else {
    const rear = -span / 2, front = span / 2;
    s += legs([rear + 8, front - 8], lh + 2, 4, legM, "tapered");
    s += rect(rear, lh, front, seatH - 1, uph, "H", 'rx="3"');
    const lean = (H - seatH) * 0.18;
    s += poly([[rear, seatH - 1], [rear + span * 0.22, seatH - 1], [rear + span * 0.22 - lean, H], [rear - 1, H]], uph, "H", 'stroke-linejoin="round"');
    s += rect(rear + span * 0.2, seatH - 1, front - 2, seatH + 10, uph, "V", 'rx="4"');
    const armTop = seatH + (sofa ? 16 : 20);
    s += rect(rear + span * 0.15, lh, front - 1, armTop, uph, "H", 'rx="5" opacity=".7"');
    s += hl(rear + span * 0.2, armTop, front - 4, armTop, uph);
  }
  return { svg: s, extW: span, extH: H, kind: "floor" };
}

function beds(c: Ctx): Figure {
  const { W, D, H, mats, rng, view } = c;
  const { frame } = mats;
  const uph = mats.uph;
  const head = uph ?? frame;
  const lh = 14, mattressTop = 52;
  const span = view === "front" ? W : D;
  let s = "";
  const linen = material("linen", rng, "n");
  if (view === "front") {
    s += legs([-span / 2 + 4, span / 2 - 4], lh + 2, 5, frame, "tapered");
    s += rect(-span / 2 - 3, 0.5, span / 2 + 3, 0.6, frame, "V", 'opacity="0"');
    s += rect(-span / 2 - 4, H * 0.28, span / 2 + 4, H, head, "V");
    if (uph) for (let i = 1; i < 4; i++) s += gap(-span / 2 + (span * i) / 4, H * 0.3, -span / 2 + (span * i) / 4, H - 3, head);
    s += rect(-span / 2, lh, span / 2, mattressTop - 6, frame, "H");
    s += rect(-span / 2 + 1, mattressTop - 6, span / 2 - 1, mattressTop, linen, "V", 'rx="2"');
    const pw = span * 0.42;
    for (const sx of [-1, 1]) s += rect(sx * span * 0.24 - pw / 2, mattressTop, sx * span * 0.24 + pw / 2, mattressTop + 18, linen, "V", 'rx="7"');
  } else {
    const rear = -span / 2, front = span / 2;
    s += legs([rear + 6, front - 6], lh + 2, 5, frame, "tapered");
    s += rect(rear - 4, H * 0.28 - 14, rear + 5, H, head, "H");
    s += rect(rear, lh, front, mattressTop - 6, frame, "H");
    s += rect(rear + 5, mattressTop - 6, front, mattressTop, linen, "V", 'rx="2"');
    s += rect(rear + 6, mattressTop, rear + 36, mattressTop + 18, linen, "V", 'rx="7"');
    s += rect(front - 4, lh, front, mattressTop - 20, frame, "H");
  }
  return { svg: s, extW: span + 8, extH: H, kind: "floor" };
}

function shade(cx: number, yBase: number, w: number, h: number, kind: "drum" | "cone" | "dome", m: Mat, glow: boolean): string {
  let s = "";
  if (glow) s += `<ellipse cx="${f(cx)}" cy="${f(yBase + h * 0.5)}" rx="${f(w * 0.95)}" ry="${f(h * 1.3)}" fill="url(#glow)"/>`;
  const op = m.opacity ? ` opacity="${m.opacity}"` : "";
  if (kind === "drum") s += `<rect x="${f(cx - w / 2)}" y="${f(yBase)}" width="${f(w)}" height="${f(h)}" fill="${fill(m, "H")}"${op}/>` + flat(cx - w / 2, yBase, cx + w / 2, yBase + 0.6, m.dark, 'opacity=".4"');
  if (kind === "cone") s += `<polygon points="${f(cx - w / 2)},${f(yBase)} ${f(cx + w / 2)},${f(yBase)} ${f(cx + w * 0.22)},${f(yBase + h)} ${f(cx - w * 0.22)},${f(yBase + h)}" fill="${fill(m, "H")}"${op}/>`;
  if (kind === "dome") s += `<path d="M${f(cx - w / 2)} ${f(yBase)} A ${f(w / 2)} ${f(h)} 0 0 1 ${f(cx + w / 2)} ${f(yBase)} Z" fill="${fill(m, "H")}"${op}/>`;
  return s;
}

function lamp(c: Ctx): Figure {
  const { cat, W, H, mats, rng, p } = c;
  const { frame, accent } = mats;
  const shadeMat = (p.materials as string[]).includes("linen") ? material("linen", rng, "s") : (p.materials as string[]).includes("paper") ? material("paper", rng, "s") : (p.materials as string[]).includes("glass") ? material("glass", rng, "s") : mats.body.tex === "none" && mats.body !== frame ? mats.body : material("plaster", rng, "s");
  const kind = rng.pick(["drum", "cone", "dome"] as const);
  let s = "";
  const group = GROUPS[cat];
  if (group === "floor_lamp") {
    const sh = Math.min(34, H * 0.22), sw = Math.max(W * 0.8, 24);
    const stemTop = H - sh;
    s += ellipse(0, 1.5, Math.min(W * 0.4, 20), 1.8, frame, "H");
    s += rect(-1, 1, 1, stemTop, frame.tex === "brush" ? frame : accent, "H");
    if (rng.chance(0.4)) s += ellipse(0, 1.5, 12, 1.5, frame, "H");
    s += shade(0, stemTop, sw, sh, kind, shadeMat, true);
    return { svg: s, extW: Math.max(W, sw), extH: H, kind: "floor" };
  }
  if (group === "table_lamp") {
    const sh = H * 0.38, sw = Math.max(W, 16);
    const baseH = H - sh + 2;
    const bw = W * 0.42;
    const ceramic = mats.body;
    if (rng.chance(0.5)) s += `<path d="M${f(-bw * 0.4)} 0 C ${f(-bw * 1.2)} ${f(baseH * 0.3)}, ${f(-bw * 1.1)} ${f(baseH * 0.8)}, ${f(-bw * 0.25)} ${f(baseH)} L ${f(bw * 0.25)} ${f(baseH)} C ${f(bw * 1.1)} ${f(baseH * 0.8)}, ${f(bw * 1.2)} ${f(baseH * 0.3)}, ${f(bw * 0.4)} 0 Z" fill="${fill(ceramic, "H")}"/>`;
    else s += rect(-bw * 0.35, 0, bw * 0.35, baseH, ceramic, "H") + rect(-bw * 0.6, 0, bw * 0.6, 1.8, ceramic, "H");
    s += shade(0, baseH - 1, sw, sh, kind, shadeMat, true);
    return { svg: s, extW: sw, extH: H, kind: "floor" };
  }
  if (group === "pendant") {
    const cord = 40;
    s += line(0, H, 0, H + cord, "#2b2824", 2);
    s += rect(-2.5, H + cord - 1, 2.5, H + cord + 1.5, accent, "H");
    const dome = rng.pick(["dome", "globe", "cone"] as const);
    if (dome === "globe") s += `<circle cx="0" cy="${f(H / 2)}" r="${f(Math.min(W, H) / 2)}" fill="${fill(shadeMat, "H")}"${shadeMat.opacity ? ` opacity="${shadeMat.opacity}"` : ""}/>`;
    else s += shade(0, 0, W, H, dome === "cone" ? "cone" : "dome", mats.body.tex !== "none" || (p.materials[0] && METALS[p.materials[0]]) ? mats.body : shadeMat, false);
    s += `<ellipse cx="0" cy="${f(-H * 0.12)}" rx="${f(W * 0.5)}" ry="${f(H * 0.5)}" fill="url(#glow)" opacity=".7"/>`;
    return { svg: s, extW: W, extH: H + cord + 3, kind: "ceiling" };
  }
  // wall sconce
  const plate = rect(-4, 0, 4, H, accent, "H");
  const arm = rect(2, H * 0.45, W * 0.55, H * 0.45 + 1.6, accent, "V");
  s += flat(-W * 0.35, -2, W * 0.35 + 8, H + 2, "#000", 'opacity=".05"');
  s += plate + arm;
  s += shade(W * 0.5, H * 0.45, Math.min(W, 22), Math.min(H * 0.6, 22), rng.pick(["drum", "dome", "cone"] as const), shadeMat, true);
  return { svg: s, extW: W + 8, extH: H, kind: "wall" };
}

function mirrors(c: Ctx): Figure {
  const { W, H, D, view, mats, rng, p } = c;
  const { frame } = mats;
  const round = !!p.dimensions_cm.diameter;
  const arch = !round && rng.chance(0.3);
  const fw = rng.range(2.5, 5);
  let s = "";
  if (view === "side") {
    const lean = 8;
    const t = 4;
    s += poly([[0, 0], [t, 0], [t - lean, H], [-lean, H]], frame, "H");
    s += poly([[t, 0], [t + 1, 0], [t + 1 - lean, H], [t - lean, H]], material("glass", rng, "g"), "H");
    s += line(-lean * 0.2, H * 0.1, -lean * 0.9, H * 0.97, "#000", 1.2, 'opacity=".15"');
    return { svg: s, extW: lean + 30, extH: H, kind: H >= 130 ? "floor" : "wall" };
  }
  const glassFill = 'fill="url(#mirror)"';
  if (round) {
    const r = W / 2;
    s += `<circle cx="0" cy="${f(r)}" r="${f(r)}" fill="${fill(frame, "H")}"/>`;
    s += `<circle cx="0" cy="${f(r)}" r="${f(r - fw)}" ${glassFill}/>`;
    s += `<path d="M${f(-r * 0.5)} ${f(r * 1.5)} L ${f(-r * 0.1)} ${f(r * 1.65)}" stroke="#fff" stroke-width="3" vector-effect="non-scaling-stroke" opacity=".5" stroke-linecap="round"/>`;
  } else {
    const path = (x0: number, y0: number, x1: number, y1: number) => arch
      ? `M${f(x0)} ${f(y0)} L ${f(x1)} ${f(y0)} L ${f(x1)} ${f(y1 - (x1 - x0) / 2)} A ${f((x1 - x0) / 2)} ${f((x1 - x0) / 2)} 0 0 0 ${f(x0)} ${f(y1 - (x1 - x0) / 2)} Z`
      : `M${f(x0)} ${f(y0)} L ${f(x1)} ${f(y0)} L ${f(x1)} ${f(y1)} L ${f(x0)} ${f(y1)} Z`;
    s += `<path d="${path(-W / 2, 0, W / 2, H)}" fill="${fill(frame, "H")}"/>`;
    if (frame.tex !== "none") s += `<path d="${path(-W / 2, 0, W / 2, H)}" fill="url(#tex_${frame.id})"/>`;
    s += `<path d="${path(-W / 2 + fw, fw, W / 2 - fw, H - fw)}" ${glassFill}/>`;
    s += `<path d="M${f(-W * 0.25)} ${f(H * 0.2)} L ${f(W * 0.05)} ${f(H * 0.75)} L ${f(W * 0.12)} ${f(H * 0.75)} L ${f(-W * 0.18)} ${f(H * 0.2)} Z" fill="#fff" opacity=".18"/>`;
  }
  void D;
  return { svg: s, extW: W, extH: H, kind: H >= 130 ? "floor" : "wall" };
}

function rugs(c: Ctx): Figure {
  // Elevation: a thin slab on the floor with a curled corner, thickness exaggerated for legibility.
  const { W, D, mats, view, rng } = c;
  const span = view === "front" ? W : D;
  const m = mats.body;
  const t = 4;
  let s = rect(-span / 2, 0, span / 2, t, m, "V");
  s += `<path d="M${f(span / 2)} 0 q 5 ${f(t * 1.8)} 1 ${f(t * 2.6)} L ${f(span / 2 - 14)} ${f(t)} Z" fill="${fill(m, "H")}"/>`;
  for (let x = -span / 2 + 3; x < span / 2 - 3; x += rng.range(6, 14)) s += line(x, 0.6, x, t - 0.6, m.dark, 1, 'opacity=".25"');
  return { svg: s, extW: span, extH: t * 3, kind: "floor" };
}

function drawFigure(c: Ctx): Figure {
  switch (GROUPS[c.cat]) {
    case "case": return caseGoods(c);
    case "table": return tables(c);
    case "chair": return chairs(c);
    case "stool": case "bench": return stools(c);
    case "lounge": return lounges(c);
    case "bed": return beds(c);
    case "floor_lamp": case "table_lamp": case "pendant": case "sconce": return lamp(c);
    case "mirror": return mirrors(c);
    case "rug": return rugs(c);
  }
}

// ── Scene ─────────────────────────────────────────────────────────────────────

const BACKDROPS = [
  ["#ece7df", "#d9d1c4", "#c9c0b1"], ["#e6e9e4", "#d3d9d1", "#bfc6bd"], ["#e9e5e2", "#d8d2cd", "#c6beb8"],
  ["#e4e8ec", "#d1d8de", "#bcc5ce"], ["#efe6e2", "#e0d2cb", "#cdbdb4"],
] as const;

function sceneDefs(bd: readonly string[], mats: Mat[], rng: Rng): string {
  return `<defs>
<linearGradient id="wall" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${bd[0]}"/><stop offset="1" stop-color="${bd[1]}"/></linearGradient>
<linearGradient id="floorg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${bd[1]}"/><stop offset="1" stop-color="${bd[2]}"/></linearGradient>
<radialGradient id="glow"><stop offset="0" stop-color="#fff2c8" stop-opacity=".85"/><stop offset="1" stop-color="#fff2c8" stop-opacity="0"/></radialGradient>
<linearGradient id="mirror" x1="0" x2="1" y1="1" y2="0"><stop offset="0" stop-color="#dfe9ec"/><stop offset=".55" stop-color="#b9ccd2"/><stop offset="1" stop-color="#eef4f5"/></linearGradient>
<radialGradient id="shadow"><stop offset="0" stop-color="#2a241d" stop-opacity=".38"/><stop offset="1" stop-color="#2a241d" stop-opacity="0"/></radialGradient>
<radialGradient id="vignette" cx=".5" cy=".45" r=".75"><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".18"/></radialGradient>
${defs(mats, rng)}
</defs>`;
}

function room(bd: readonly string[], floor: boolean): string {
  let s = `<rect width="${VW}" height="${VH}" fill="url(#wall)"/>`;
  if (floor) {
    s += `<rect y="${FLOOR - 36}" width="${VW}" height="${VH - FLOOR + 36}" fill="url(#floorg)"/>`;
    s += `<rect y="${FLOOR - 40}" width="${VW}" height="6" fill="#000" opacity=".06"/><rect y="${FLOOR - 34}" width="${VW}" height="1.5" fill="#fff" opacity=".5"/>`;
  }
  void bd;
  return s;
}

const floorShadow = (cx: number, w: number) =>
  `<ellipse cx="${f(cx)}" cy="${FLOOR + 6}" rx="${f(w * 0.56)}" ry="16" fill="url(#shadow)"/>`;

function human(): string {
  // 175 cm outline in the same centimetre space as the figures; group opacity keeps overlaps clean.
  return `<g fill="#8f877a" opacity=".5">
<circle cx="0" cy="165" r="10"/><rect x="-4" y="150" width="8" height="8"/>
<rect x="-19" y="92" width="38" height="62" rx="14"/>
<rect x="-27" y="86" width="9" height="62" rx="4.5"/><rect x="18" y="86" width="9" height="62" rx="4.5"/>
<rect x="-17" y="0" width="15" height="98" rx="5"/><rect x="2" y="0" width="15" height="98" rx="5"/></g>`;
}

function dimLines(x0: number, x1: number, yFloor: number, label: string, xr: number, yTop: number, yBot: number, hLabel: string): string {
  const col = "#4a443b";
  const y = yFloor + 56;
  const t = (x: number, y2: number, txt: string, anchor: string, rot = false) =>
    `<text x="${f(x)}" y="${f(y2)}" font-family="ui-sans-serif,system-ui,Helvetica,Arial,sans-serif" font-size="26" font-weight="600" fill="${col}" text-anchor="${anchor}"${rot ? ` transform="rotate(-90 ${f(x)} ${f(y2)})"` : ""}>${txt}</text>`;
  return `<g stroke="${col}" stroke-width="1.6" fill="none">
<path d="M${f(x0)} ${y - 9} v18 M${f(x1)} ${y - 9} v18 M${f(x0)} ${y} H${f(x1)}"/>
<path d="M${f(xr - 9)} ${f(yTop)} h18 M${f(xr - 9)} ${f(yBot)} h18 M${f(xr)} ${f(yTop)} V${f(yBot)}"/></g>
<rect x="${f((x0 + x1) / 2 - 78)}" y="${y - 22}" width="156" height="36" rx="18" fill="#f8f5ef" opacity=".92"/>${t((x0 + x1) / 2, y + 5, label, "middle")}
${t(xr + 36, (yTop + yBot) / 2 + 80, hLabel, "middle", true)}`;
}

function caption(p: RawPiece): string {
  return `<text x="48" y="${VH - 44}" font-family="ui-sans-serif,system-ui,Helvetica,Arial,sans-serif" font-size="24" fill="#4a443b" opacity=".75">${esc(labelOf(p.materials[0] ?? ""))}${p.finish ? " · " + esc(p.finish) : ""}</text>`;
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// ── Detail close-up ───────────────────────────────────────────────────────────

function detail(p: RawPiece, mats: Mats, rng: Rng, bd: readonly string[]): string {
  const m = mats.body, a = mats.accent;
  const x0 = 110, y0 = 90, x1 = 1090, y1 = 810;
  let s = `<rect width="${VW}" height="${VH}" fill="url(#wall)"/>`;
  // A large cut of the main surface, drawn in a scaled coordinate space so the textures read as macro detail.
  s += `<g transform="translate(${x0},${y1}) scale(10,-10)">`;
  const w = (x1 - x0) / 10, h = (y1 - y0) / 10;
  s += `<rect width="${w}" height="${h}" rx="3" fill="${fill(m, "V")}"/>`;
  if (m.tex !== "none") s += `<rect width="${w}" height="${h}" rx="3" fill="url(#tex_${m.id})"/>`;
  const upholstered = !!mats.uph;
  if (upholstered) {
    s += `<path d="M0 ${h * 0.5} H ${w}" stroke="${m.dark}" stroke-width="1.2" opacity=".5"/>`;
    s += `<path d="M0 ${h * 0.5 + 1.6} H ${w}" stroke="${m.light}" stroke-width=".25" stroke-dasharray="1.2 1" opacity=".9"/>`;
    s += `<rect y="${h * 0.5 - 1}" width="${w}" height="2" fill="#000" opacity=".12"/>`;
  } else if (METALS[p.materials[0] ?? ""]) {
    for (let i = 0; i < 4; i++) s += `<circle cx="${6 + i * 28}" cy="${h - 5}" r="1.2" fill="${m.dark}" opacity=".7"/>`;
    s += `<rect y="${h * 0.62}" width="${w}" height="3" fill="${m.dark}" opacity=".25"/>`;
  } else if (p.materials[0] && ["marble", "travertine", "granite", "ceramic"].includes(p.materials[0])) {
    s += `<rect y="0" width="${w}" height="2.4" fill="${m.light}" opacity=".7"/><rect y="2.4" width="${w}" height=".5" fill="${m.dark}" opacity=".4"/>`;
  } else {
    // Joinery: alternating finger joint along the lower edge.
    const fj = rng.pick([6, 8, 10]);
    for (let i = 0; i < w / fj; i++) s += `<rect x="${i * fj}" y="0" width="${fj / 2}" height="${h * 0.22}" fill="${i % 2 ? m.dark : m.light}" opacity=".35"/>`;
    s += `<rect y="${h * 0.22}" width="${w}" height=".5" fill="#000" opacity=".25"/>`;
  }
  if (!upholstered && (a.tex === "brush" || (p.materials[1] && METALS[p.materials[1]]))) {
    const cx = w * rng.range(0.55, 0.75), cy = h * 0.55;
    s += `<ellipse cx="${cx + 1.2}" cy="${cy - 1.8}" rx="10" ry="10" fill="#000" opacity=".22"/><circle cx="${cx}" cy="${cy}" r="9" fill="${fill(a, "V")}"/><circle cx="${cx}" cy="${cy}" r="9" fill="url(#tex_${a.id})"/>`;
    s += `<circle cx="${cx}" cy="${cy}" r="4.5" fill="${a.dark}" opacity=".35"/><circle cx="${cx - 2.4}" cy="${cy + 3}" r="2" fill="#fff" opacity=".45"/>`;
  }
  s += `</g>`;
  s += `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="30" fill="none" stroke="${bd[2]}" stroke-width="2" opacity=".4"/>`;
  s += `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="30" fill="url(#vignette)"/>`;
  s += `<path d="M${x0 + 30} ${y0 + 3} H ${x1 - 30}" stroke="#fff" stroke-width="3" opacity=".35" stroke-linecap="round"/>`;
  return s + caption(p);
}

// ── Entry point ───────────────────────────────────────────────────────────────

function rugPlan(p: RawPiece, mats: Mats, rng: Rng): string {
  const { width: W, depth: D } = p.dimensions_cm;
  const round = !!p.dimensions_cm.diameter;
  const s = Math.min(AREA_W / W, 600 / D);
  const pw = W * s, ph = D * s, cx = 600, cy = 430;
  const m = mats.body, a = mats.accent.tex === "none" ? mats.frame : mats.accent;
  const shape = (inset: number, fillC: string, extra = "") => round
    ? `<ellipse cx="${cx}" cy="${cy}" rx="${f(pw / 2 - inset)}" ry="${f(ph / 2 - inset)}" fill="${fillC}" ${extra}/>`
    : `<rect x="${f(cx - pw / 2 + inset)}" y="${f(cy - ph / 2 + inset)}" width="${f(pw - 2 * inset)}" height="${f(ph - 2 * inset)}" rx="3" fill="${fillC}" ${extra}/>`;
  let out = `<ellipse cx="${cx + 8}" cy="${cy + 14}" rx="${f(pw / 2 + 14)}" ry="${f(ph / 2 + 10)}" fill="#000" opacity=".12" filter="url(#blur)"/>`;
  out += shape(0, fill(m, "H")) + shape(0, "url(#tex_" + m.id + ")");
  const pattern = rng.pick(["border", "stripes", "diamonds", "blocks"] as const);
  const clip = `<clipPath id="rugclip">${shape(0, "#000")}</clipPath>`;
  out = clip + out;
  let inner = "";
  if (pattern === "border" || pattern === "diamonds") inner += shape(pw * 0.05, "none", `stroke="${a.base}" stroke-width="${f(pw * 0.012)}"`) + shape(pw * 0.085, "none", `stroke="${m.dark}" stroke-width="2" opacity=".6"`);
  if (pattern === "stripes") for (let x = cx - pw / 2 + pw * 0.12; x < cx + pw / 2; x += pw * 0.14) inner += `<rect x="${f(x)}" y="${cy - ph / 2}" width="${f(pw * 0.025)}" height="${f(ph)}" fill="${a.base}" opacity=".75"/>`;
  if (pattern === "diamonds") for (let i = 0; i < 3; i++) inner += `<path d="M${cx} ${f(cy - ph * (0.28 - i * 0.07))} L ${f(cx + pw * (0.3 - i * 0.07))} ${cy} L ${cx} ${f(cy + ph * (0.28 - i * 0.07))} L ${f(cx - pw * (0.3 - i * 0.07))} ${cy} Z" fill="none" stroke="${i % 2 ? m.dark : a.base}" stroke-width="${f(pw * 0.01)}" opacity=".75"/>`;
  if (pattern === "blocks") for (let i = 0; i < 6; i++) inner += `<rect x="${f(cx - pw * 0.34 + rng.range(0, pw * 0.5))}" y="${f(cy - ph * 0.34 + rng.range(0, ph * 0.5))}" width="${f(pw * rng.range(0.08, 0.2))}" height="${f(ph * rng.range(0.08, 0.2))}" fill="${i % 2 ? a.base : m.dark}" opacity=".4"/>`;
  out += `<g clip-path="url(#rugclip)">${inner}</g>`;
  if (!round && rng.chance(0.5)) for (let x = cx - pw / 2 + 6; x < cx + pw / 2 - 3; x += 9) out += `<path d="M${f(x)} ${f(cy - ph / 2)} v-14 M${f(x)} ${f(cy + ph / 2)} v14" stroke="${m.light}" stroke-width="2" opacity=".8"/>`;
  return out;
}

export function renderImage(p: RawPiece, view: ImageView): string {
  REG = [];
  const rng = rngFor(p.id);
  const mats = materialsFor(p, rng);
  const bd = rng.pick(BACKDROPS);
  const { width: W, depth: D, height: H } = p.dimensions_cm;
  const cat = p.category;
  const title = `${p.title} (${view} view)`;
  const wrap = (body: string, matsUsed: Mat[]) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VW} ${VH}" width="${VW}" height="${VH}" role="img" aria-label="${esc(title)}"><title>${esc(title)}</title>` +
    `${sceneDefs(bd, matsUsed, rng).replace("</defs>", '<filter id="blur"><feGaussianBlur stdDeviation="9"/></filter></defs>')}${body}</svg>`;
  const used = REG;

  if (view === "detail") return wrap(detail(p, mats, rng, bd), used);

  if (cat === "rug" && view === "front") return wrap(room(bd, true) + rugPlan(p, mats, rng) + caption(p), used);

  const drawView: "front" | "side" = view === "side" ? "side" : "front";
  const fig = drawFigure({ p, cat, W, D, H, view: drawView, mats, rng });
  const scaleView = view === "scale";

  // Where the figure sits (centimetres above the floor) and what the picture must fit.
  let lift = 0;
  if (scaleView) {
    if (fig.kind === "wall") lift = Math.max(40, 150 - H / 2);
    if (fig.kind === "ceiling") lift = Math.max(105, 270 - fig.extH);
  }
  const humanSpace = scaleView ? 95 : 0;
  const totalW = fig.extW + humanSpace;
  const totalH = Math.max(scaleView ? 175 : 0, lift + fig.extH);
  const sc = Math.min(AREA_W / totalW, AREA_H / totalH);
  const wallItem = !scaleView && fig.kind === "wall";
  const ceilItem = !scaleView && fig.kind === "ceiling";
  const floorY = wallItem ? 450 + (fig.extH * sc) / 2 : ceilItem ? 130 + fig.extH * sc : FLOOR;
  const cx = scaleView ? 600 + humanSpace * sc / 2 : 600;
  const showFloor = !wallItem && !ceilItem;

  let body = room(bd, showFloor);
  if (ceilItem) body += `<rect width="${VW}" height="130" fill="#000" opacity=".05"/><rect y="128" width="${VW}" height="3" fill="#000" opacity=".1"/>`;
  if (wallItem) body += `<ellipse cx="${cx + 10}" cy="${floorY - fig.extH * sc / 2 + 12}" rx="${f(fig.extW * sc * 0.5)}" ry="${f(fig.extH * sc * 0.5)}" fill="#000" opacity=".07" filter="url(#blur)"/>`;
  if (showFloor && fig.kind === "floor") body += floorShadow(cx, fig.extW * sc);
  if (scaleView && fig.kind === "ceiling") body += `<rect y="${f(floorY - 270 * sc - 3)}" width="${VW}" height="3" fill="#000" opacity=".12"/>`;
  const floorForScale = scaleView ? FLOOR + (AREA_H - totalH * sc) / 2 * 0 : floorY;
  body += `<g transform="translate(${f(cx)},${f(floorForScale)}) scale(${f(sc)},${f(-sc)})"><g transform="translate(0,${f(lift)})">${fig.svg}</g>`;
  if (scaleView) body += `<g transform="translate(${f(-(fig.extW / 2) - 48)},0)">${human()}</g>`;
  body += `</g>`;

  if (scaleView) {
    const x0 = cx - (fig.extW / 2) * sc, x1 = cx + (fig.extW / 2) * sc;
    const top = floorForScale - (lift + fig.extH - (fig.kind === "ceiling" ? 43 : 0)) * sc;
    const bottom = floorForScale - lift * sc;
    const round = p.dimensions_cm.diameter;
    const wl = round ? `Ø ${p.dimensions_cm.diameter} cm` : `W ${W} cm`;
    const hv = cat === "rug" ? `D ${D} cm` : `H ${H} cm`;
    body += dimLines(x0, x1, floorForScale, wl, x1 + 36, cat === "rug" ? floorForScale - 14 * sc : top, cat === "rug" ? floorForScale : bottom, hv);
    const hx = cx - (fig.extW / 2 + 48) * sc;
    body += `<text x="${f(hx)}" y="${f(floorForScale + 5 * 0 + 56 + 36)}" font-family="ui-sans-serif,system-ui,Helvetica,Arial,sans-serif" font-size="22" text-anchor="middle" fill="#6d675e">175 cm</text>`;
  }
  return wrap(body, used);
}
