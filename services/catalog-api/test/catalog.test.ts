import { describe, expect, it } from "vitest";
import app from "../src/index";
import { call, getJson } from "./helpers";

type Piece = any;
type SearchRes = { items: Piece[]; total: number; next_cursor: string | null; applied: any; code?: string; detail?: string; errors?: any[] };
const search = (qs: string) => getJson<SearchRes>(`/v1/pieces?${qs}`);

describe("meta and basics", () => {
  it("serves vocabulary, counts and rates", async () => {
    const { status, body } = await getJson("/v1/meta");
    expect(status).toBe(200);
    expect(body.total_pieces).toBeGreaterThan(450);
    expect(body.categories).toHaveLength(24);
    expect(body.currency_rates).toEqual({ USD: 1, EUR: 1.08, GBP: 1.27 });
    expect(body.categories.every((c: any) => c.count >= 12)).toBe(true);
  });

  it("answers 404 with a hint and 405 with Allow", async () => {
    const nf = await getJson("/v1/pieces/pc_nope0000");
    expect(nf.status).toBe(404);
    expect(nf.res.headers.get("content-type")).toContain("application/problem+json");
    expect(nf.body.code).toBe("not_found");
    expect(nf.body.hint).toBeTruthy();
    const res = await call("/v1/pieces", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toContain("GET");
    expect(((await res.json()) as any).code).toBe("method_not_allowed");
  });

  it("sends CORS headers on GET routes, images and errors", async () => {
    const ok = await call("/v1/pieces?limit=1");
    expect(ok.headers.get("access-control-allow-origin")).toBe("*");
    const err = await call("/v1/pieces/pc_nope0000");
    expect(err.headers.get("access-control-allow-origin")).toBe("*");
    const pre = await call("/v1/pieces", { method: "OPTIONS", headers: { origin: "https://example.org", "access-control-request-method": "GET" } });
    expect(pre.status).toBe(204);
  });
});

describe("search filters", () => {
  it("applies each dimension bound", async () => {
    const w = await search("category=sideboard&min_width=150&max_width=190&stock=any&limit=50");
    expect(w.body.items.length).toBeGreaterThan(3);
    for (const p of w.body.items) expect(p.dimensions_cm.width).toBeGreaterThanOrEqual(150), expect(p.dimensions_cm.width).toBeLessThanOrEqual(190);
    const d = await search("category=sideboard&min_depth=40&max_depth=45&limit=50");
    for (const p of d.body.items) expect(p.dimensions_cm.depth).toBeGreaterThanOrEqual(40), expect(p.dimensions_cm.depth).toBeLessThanOrEqual(45);
    const h = await search("category=bookcase&min_height=180&max_height=210&limit=50");
    expect(h.body.total).toBeGreaterThan(0);
    for (const p of h.body.items) expect(p.dimensions_cm.height).toBeGreaterThanOrEqual(180), expect(p.dimensions_cm.height).toBeLessThanOrEqual(210);
    expect(w.body.applied.min_width).toBe(150);
  });

  it("finds walnut sideboards under 180 cm and $4,000, plus near misses", async () => {
    const hits = await search("category=sideboard&material=walnut&max_width=179.9&max_price=3999.99&limit=50");
    expect(hits.body.total).toBeGreaterThanOrEqual(5);
    expect(new Set(hits.body.items.map((p) => p.maker.id)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(hits.body.items.map((p) => p.period)).size).toBeGreaterThanOrEqual(5);
    const wider = await search("category=sideboard&material=walnut&min_width=180&max_width=195&max_price=3999.99");
    const pricier = await search("category=sideboard&material=walnut&max_width=179.9&min_price=4000&max_price=4800");
    expect(wider.body.total + pricier.body.total).toBeGreaterThanOrEqual(4);
  });

  it("treats price-on-request pieces by the include flag", async () => {
    const withFlag = await search("stock=any&min_price=0&include_price_on_request=true&limit=1");
    const without = await search("stock=any&min_price=0&limit=1");
    expect(withFlag.body.applied.include_price_on_request).toBe(true);
    expect(without.body.applied.include_price_on_request).toBe(false);
    expect(withFlag.body.total).toBeGreaterThan(without.body.total);
    const noFilter = await search("stock=any&limit=1");
    expect(noFilter.body.applied.include_price_on_request).toBe(true);
    const meta = await getJson("/v1/meta");
    expect(noFilter.body.total).toBe(meta.body.total_pieces);
    const priced = await search("stock=any&max_price=2000&limit=50");
    expect(priced.body.items.every((p) => p.price_usd !== null && p.price_usd <= 2000)).toBe(true);
  });

  it("ORs list parameters and ANDs filters", async () => {
    const both = await search("material=walnut,oak&limit=50&stock=any");
    const repeated = await search("material=walnut&material=oak&limit=50&stock=any");
    expect(both.body.total).toBe(repeated.body.total);
    for (const p of both.body.items) expect(p.materials.some((m: string) => m === "walnut" || m === "oak")).toBe(true);
    const walnut = await search("material=walnut&stock=any&limit=1");
    expect(both.body.total).toBeGreaterThan(walnut.body.total);
    const narrow = await search("material=walnut,oak&category=sofa,armchair&limit=50&stock=any");
    for (const p of narrow.body.items) expect(["sofa", "armchair"]).toContain(p.category);
  });

  it("defaults to available stock and can show everything", async () => {
    const def = await search("limit=50");
    expect(def.body.applied.stock).toEqual(["in_stock", "made_to_order"]);
    expect(def.body.items.every((p) => ["in_stock", "made_to_order"].includes(p.stock.status))).toBe(true);
    const sold = await search("stock=sold&limit=50");
    expect(sold.body.total).toBeGreaterThan(0);
    expect(sold.body.items.every((p) => p.stock.status === "sold")).toBe(true);
  });

  it("sorts", async () => {
    const asc = await search("sort=price_asc&limit=50");
    const prices = asc.body.items.map((p) => p.price_usd).filter((x) => x !== null);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    const wd = await search("category=sofa&sort=width_desc&limit=50");
    const widths = wd.body.items.map((p) => p.dimensions_cm.width);
    expect([...widths].sort((a, b) => b - a)).toEqual(widths);
  });

  it("ranks relevant pieces first", async () => {
    const r = await search("q=walnut+sideboard&limit=10");
    expect(r.body.items.length).toBe(10);
    for (const p of r.body.items.slice(0, 5)) {
      expect(p.category).toBe("sideboard");
      expect(p.materials[0]).toBe("walnut");
    }
    const plural = await search("q=walnut+sideboards&limit=3");
    expect(plural.body.items[0].id).toBe(r.body.items[0].id);
  });

  it("refuses free text longer than 200 characters or 16 words", async () => {
    const words = await search(`q=${encodeURIComponent(Array(17).fill("oak").join(" "))}`);
    expect(words.status).toBe(422);
    const problem = words.body as unknown as { errors: { path: string }[]; hint: string };
    expect(problem.errors[0]).toMatchObject({ path: "q" });
    expect(problem.hint).toContain("Shorten q");
    expect((await search(`q=${"a".repeat(201)}`)).status).toBe(422);
    expect((await search(`q=${encodeURIComponent(Array(16).fill("oak").join(" "))}`)).status).toBe(200);
  });

  it("pages with an opaque cursor, no duplicates, and rejects a changed filter", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let total = 0;
    do {
      const r = await search(`category=sofa,armchair,lounge_chair&limit=7${cursor ? `&cursor=${cursor}` : ""}`);
      expect(r.status).toBe(200);
      total = r.body.total;
      seen.push(...r.body.items.map((p) => p.id));
      cursor = r.body.next_cursor;
    } while (cursor);
    expect(seen.length).toBe(total);
    expect(new Set(seen).size).toBe(total);
    const first = await search("category=sofa&limit=2");
    const bad = await search(`category=bed&limit=2&cursor=${first.body.next_cursor}`);
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe("validation_failed");
    expect((await search("limit=2&cursor=garbage")).status).toBe(422);
  });
});

describe("validation", () => {
  it("names the closest valid value for unknown vocabulary", async () => {
    const m = await search("material=wallnut");
    expect(m.status).toBe(422);
    expect(m.res.headers.get("content-type")).toContain("application/problem+json");
    expect(m.body.code).toBe("unknown_value");
    expect(m.body.detail).toBe("material 'wallnut' is not in the catalog; closest: walnut");
    expect(m.body.errors![0].path).toBe("material");
    const c = await search("category=sidebord");
    expect(c.body.detail).toContain("closest: sideboard");
    const per = await search("period=Mid-Centry+Modern");
    expect(per.status).toBe(422);
  });

  it("accepts obvious variants", async () => {
    const a = await search("material=Walnut&period=mid-century+modern&category=Sideboards");
    expect(a.status).toBe(200);
    expect(a.body.applied.material).toEqual(["walnut"]);
    expect(a.body.applied.period).toEqual(["Mid-Century Modern"]);
    expect(a.body.applied.category).toEqual(["sideboard"]);
    expect((await search("period=mid+century")).body.applied.period).toEqual(["Mid-Century Modern"]);
    expect((await search("material=walnut+wood")).status).toBe(200);
  });

  it("reports bad numbers, limits and unknown parameters", async () => {
    const r = await search("min_width=abc&limit=500&bogus=1");
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("validation_failed");
    const r2 = await search("min_width=200&max_width=100");
    expect(r2.body.errors![0].path).toBe("min_width");
    const r3 = await search("max_widht=100");
    expect(r3.body.errors![0].message).toContain("max_width");
  });
});

describe("single, batch, sellers, pages", () => {
  it("fetches one piece and a batch with missing ids, order preserved", async () => {
    const list = await search("limit=3");
    const [a, b] = list.body.items;
    const one = await getJson(`/v1/pieces/${a.id}`);
    expect(one.body.id).toBe(a.id);
    expect(one.body.images.map((i: any) => i.view)).toEqual(["front", "side", "detail", "scale"]);
    expect(one.body.url).toBe(`https://catalog.test/pieces/${a.id}`);
    const batch = await getJson(`/v1/pieces?ids=${b.id},pc_missing1,${a.id}`);
    expect(batch.body.items.map((p: Piece) => p.id)).toEqual([b.id, a.id]);
    expect(batch.body.missing).toEqual(["pc_missing1"]);
    const many = await getJson(`/v1/pieces?ids=${Array.from({ length: 21 }, (_, i) => "pc_" + i).join(",")}`);
    expect(many.status).toBe(422);
  });

  it("listing page shows the USD equivalent only for non-USD prices", async () => {
    const items = (await search("limit=50&stock=any")).body.items;
    const usd = items.find((p) => p.price?.currency === "USD")!;
    const other = items.find((p) => p.price && p.price.currency !== "USD")!;
    expect(await (await call(`/pieces/${usd.id}`)).text()).not.toContain("(about USD");
    expect(await (await call(`/pieces/${other.id}`)).text()).toContain("(about USD");
  });

  it("serves the dealer seller with 12-18 listings across 6+ categories", async () => {
    const { DEALER_SELLER_ID } = await import("../src/catalog");
    const s = await getJson(`/v1/sellers/${DEALER_SELLER_ID}`);
    expect(s.status).toBe(200);
    expect(["dealer", "gallery"]).toContain(s.body.type);
    const inv = await search(`seller_id=${DEALER_SELLER_ID}&stock=any&limit=50`);
    expect(inv.body.total).toBeGreaterThanOrEqual(12);
    expect(inv.body.total).toBeLessThanOrEqual(18);
    expect(new Set(inv.body.items.map((p) => p.category)).size).toBeGreaterThanOrEqual(6);
    expect(inv.body.items.some((p) => p.category === "sideboard" && p.materials[0] === "walnut")).toBe(true);
    expect((await getJson("/v1/sellers/sl_nope")).status).toBe(404);
  });

  it("renders listing and docs pages", async () => {
    const list = await search("limit=1");
    const page = await call(`/pieces/${list.body.items[0].id}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain(list.body.items[0].title);
    expect((await call("/pieces/pc_nope0000")).status).toBe(404);
    expect(await (await call("/")).text()).toContain("<h1>");
  });
});

describe("images", () => {
  it("draws four deterministic SVG views per piece with long cache headers", async () => {
    const p = (await search("category=sideboard&limit=1")).body.items[0];
    for (const view of ["front", "side", "detail", "scale"]) {
      const res = await call(`/images/${p.id}/${view}.svg`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("image/svg+xml");
      expect(res.headers.get("cache-control")).toContain("max-age=31536000");
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      const svg = await res.text();
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg.length).toBeGreaterThan(2000);
      if (view === "scale") { expect(svg).toContain(`W ${p.dimensions_cm.width} cm`); expect(svg).toContain("175 cm"); }
      expect(await (await call(`/images/${p.id}/${view}.svg`)).text()).toBe(svg);
    }
    expect((await call(`/images/${p.id}/top.svg`)).status).toBe(404);
    expect((await call(`/images/pc_nope0000/front.svg`)).status).toBe(404);
  });

  it("renders every category in every view", async () => {
    const meta = await getJson("/v1/meta");
    for (const c of meta.body.categories) {
      const p = (await search(`category=${c.value}&limit=1&stock=any`)).body.items[0];
      for (const view of ["front", "side", "detail", "scale"]) {
        const svg = await (await call(`/images/${p.id}/${view}.svg`)).text();
        expect(svg).not.toContain("NaN");
        expect(svg).not.toContain("undefined");
      }
    }
  });
});

describe("escaping and SVG headers", () => {
  it("escapes quotes and angle brackets in SVG and HTML, and locks SVG down", async () => {
    const { PIECES } = await import("../src/catalog");
    const p = PIECES[0]!;
    const original = p.title;
    p.title = `Bad "quote" <b>x</b> & 'y'`;
    try {
      const res = await call(`/images/${p.id}/front.svg`);
      expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      const svg = await res.text();
      expect(svg).toContain("&quot;quote&quot; &lt;b&gt;x&lt;/b&gt; &amp; &#39;y&#39;");
      expect(svg).not.toContain("<b>");
      const html = await (await call(`/pieces/${p.id}`)).text();
      expect(html).toContain("&quot;quote&quot; &lt;b&gt;x&lt;/b&gt; &amp; &#39;y&#39;");
      expect(html).not.toContain("<b>x</b>");
    } finally {
      p.title = original;
    }
  });
});

describe("openapi", () => {
  it("lists every route and nothing else", async () => {
    const doc = (await getJson("/openapi.json")).body;
    expect(doc.openapi).toBe("3.1.0");
    const registered = new Set<string>();
    for (const r of app.routes) {
      if (r.method === "ALL" || r.path.includes("*")) continue;
      const path = r.path.replace(/:([a-z_]+)/g, "{$1}").replace("/images/{piece_id}/{file}", "/images/{piece_id}/{view}.svg");
      registered.add(`${r.method.toLowerCase()} ${path}`);
      expect(doc.paths[path]?.[r.method.toLowerCase()], `${r.method} ${path} missing from openapi`).toBeTruthy();
    }
    for (const [path, ops] of Object.entries<any>(doc.paths)) {
      for (const method of Object.keys(ops)) expect(registered.has(`${method} ${path}`), `${method} ${path} is documented but not served`).toBe(true);
    }
    expect(registered.size).toBeGreaterThanOrEqual(17);
  });
});
