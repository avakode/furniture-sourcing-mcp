import { describe, expect, it, vi } from "vitest";
import { getCostSummary } from "../src/tools/cost";
import { formatDimensions, toCm } from "../src/tools/format";
import { comparePieces, getPieceDetails } from "../src/tools/pieces";
import { editProject, getProject, listProjects, saveToProject } from "../src/tools/projects";
import { relaxations, searchPieces } from "../src/tools/search";
import { scorePiece, shortlistForBrief, sizeCaps } from "../src/tools/shortlist";
import { runTool, TOOLS, type ToolDefinition } from "../src/tools";
import { errorText } from "../src/tools/types";
import { CatalogError } from "../src/catalog-client";
import { normalizeMaterial, styleProfile } from "../src/tools/vocab";
import { DEALER, makeCtx, PIECES, RATES } from "./fake-catalog";

const run = <T extends ToolDefinition>(def: T, input: unknown, ctx: ReturnType<typeof makeCtx>["ctx"]) =>
  runTool(def as never, input, ctx) as Promise<{ isError?: boolean; text: string; structured?: any }>;

describe("units and formatting", () => {
  it("prints both units", () => {
    expect(formatDimensions({ width: 172, depth: 45, height: 78 })).toBe("W 172 × D 45 × H 78 cm (67.7 × 17.7 × 30.7 in)");
  });
  it("converts inches to cm", () => {
    expect(toCm(70, "in")).toBe(177.8);
  });
  it("search takes inches when the account uses inches", async () => {
    const { ctx, catalog } = makeCtx({ units: "in" });
    const spy: unknown[] = [];
    const orig = catalog.searchPieces.bind(catalog);
    catalog.searchPieces = async (q) => { spy.push(q); return orig(q); };
    await run(searchPieces, { category: ["sideboard"], dimensions: { width: { max: 70 } } }, ctx);
    expect((spy[0] as { max_width: number }).max_width).toBe(177.8);
  });
});

describe("material normalisation", () => {
  it.each([["walnut wood", "walnut"], ["Walnut", "walnut"], ["solid oak", "oak"], ["boucle", "bouclé"], ["aluminum", "aluminium"], ["Travertine stone", "travertine"]])("%s → %s", (input, out) => {
    expect(normalizeMaterial(input)).toBe(out);
  });
  it("unknown material lists closest values", async () => {
    const { ctx } = makeCtx();
    const res = await run(searchPieces, { materials: ["wallnut"], category: ["sideboard"] }, ctx);
    expect(res.isError).toBe(true);
    expect(res.text).toContain('"wallnut" (closest: walnut');
    expect(res.text).toContain("Next:");
  });
});

describe("search_pieces", () => {
  it("finds the walnut sideboard and reports near misses that add results", async () => {
    const { ctx } = makeCtx();
    const res = await run(searchPieces, { category: ["sideboard"], materials: ["walnut wood"], dimensions: { width: { max: 180 } }, price: { max: 4000 } }, ctx);
    expect(res.isError).toBeFalsy();
    expect(res.structured.results.map((r: { id: string }) => r.id)).toEqual(["pc_sb000001"]);
    const misses = res.structured.near_misses as { relax: string; adds: number; example: { id: string } }[];
    expect(misses.length).toBeGreaterThan(0);
    expect(misses.length).toBeLessThanOrEqual(4);
    expect(misses[0]!.relax).toBe("width up to 200 cm (+20)");
    expect(misses[0]!.example.id).toBe("pc_sb000002");
    expect(misses.map((m) => m.relax)).toContain("budget up to $4,600 (+15%)");
    expect(misses.map((m) => m.relax)).toContain("also oak or teak");
    expect(misses.every((m) => m.adds > 0)).toBe(true);
    expect(res.text).toContain("W 172 × D 45 × H 78 cm (67.7 × 17.7 × 30.7 in)");
    expect(res.structured.results[0].image_url).toBe("https://catalog.example.test/images/pc_sb000001/front.svg");
    expect(res.text).not.toContain("/images/");
  });
  it("orders relaxations by size of change", () => {
    const r = relaxations({ categories: ["sideboard"], materials: ["walnut"], dims: { width: { max: 180 } }, priceUsd: { max: 4000 }, availability: "available" }, "cm", "USD", RATES);
    expect(r.map((x) => x.label)).toEqual([
      "width up to 200 cm (+20)", "budget up to $4,600 (+15%)", "also oak or teak", "also credenzas", "also pieces on hold",
    ]);
  });
  it("explains when nothing matches even relaxed", async () => {
    const { ctx } = makeCtx();
    const res = await run(searchPieces, { category: ["mirror"], materials: ["marble"] }, ctx);
    expect(res.structured.total).toBe(0);
    expect(res.structured.no_results_reason).toContain("no marble mirrors");
  });
  it("converts a EUR price filter to USD", async () => {
    const { ctx } = makeCtx();
    const res = await run(searchPieces, { category: ["coffee_table"], price: { max: 1500, currency: "EUR" } }, ctx);
    expect(res.structured.applied_filters.max_price).toBe(1620);
    expect(res.structured.results[0].id).toBe("pc_ct000002");
  });
  it("defaults to 8 results and never returns more than asked", async () => {
    const { ctx } = makeCtx();
    const all = await run(searchPieces, { availability: "any", query: "a" }, ctx);
    expect(all.structured.results.length).toBe(8);
    expect(all.structured.next_cursor).toBe("8");
    const two = await run(searchPieces, { availability: "any", query: "a", limit: 2 }, ctx);
    expect(two.structured.results.length).toBe(2);
    expect(two.structured.results[0].summary.length).toBeLessThanOrEqual(200);
  });
  it("rejects limits over 20", async () => {
    const { ctx } = makeCtx();
    const res = await run(searchPieces, { query: "oak", limit: 50 }, ctx);
    expect(res.isError).toBe(true);
  });
  it("needs a query or a filter", async () => {
    const { ctx } = makeCtx();
    const res = await run(searchPieces, { limit: 3 }, ctx);
    expect(res.text).toContain("shortlist_for_brief");
  });
  it("dealer inventory: mine_first and mine_only; non-dealers get a clear error", async () => {
    const dealer = makeCtx({ user: DEALER });
    const first = await run(searchPieces, { category: ["sideboard"], inventory: "mine_first" }, dealer.ctx);
    expect(first.structured.results[0].id).toBe("pc_sb000004");
    expect(first.structured.results[0].from_your_inventory).toBe(true);
    const pages: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await run(searchPieces, { category: ["sideboard"], inventory: "mine_first", limit: 2, ...(cursor ? { cursor } : {}) }, dealer.ctx);
      pages.push(...page.structured.results.map((r: { id: string }) => r.id));
      cursor = page.structured.next_cursor ?? undefined;
    } while (cursor);
    const plain = await run(searchPieces, { category: ["sideboard"], limit: 20 }, dealer.ctx);
    expect(new Set(pages).size).toBe(pages.length);
    expect([...pages].sort()).toEqual(plain.structured.results.map((r: { id: string }) => r.id).sort());
    const only = await run(searchPieces, { query: "e", inventory: "mine_only" }, dealer.ctx);
    expect(only.structured.results.every((r: { from_your_inventory?: boolean }) => r.from_your_inventory)).toBe(true);
    const designer = makeCtx();
    const err = await run(searchPieces, { category: ["sideboard"], inventory: "mine_only" }, designer.ctx);
    expect(err.isError).toBe(true);
    expect(err.text).toContain("dealer");
  });
});

describe("shortlist_for_brief", () => {
  it("builds slots, splits the budget, caps sizes and states its rules", async () => {
    const { ctx } = makeCtx();
    const res = await run(shortlistForBrief, { room: "living_room", style: "warm mid-century", room_size: { length: 520, width: 400 }, budget: { total: 20000 } }, ctx);
    expect(res.isError).toBeFalsy();
    const s = res.structured;
    expect(s.slots.map((x: { need: { category: string } }) => x.need.category)).toEqual(["sofa", "lounge_chair", "coffee_table", "rug", "sideboard", "side_table", "floor_lamp"]);
    const sofa = s.slots[0];
    expect(sofa.budget_share_usd).toBe(6000);
    expect(sofa.size_limits.max_width_cm).toBe(347);
    expect(sofa.options.map((o: { id: string }) => o.id)).toEqual(["pc_so000001"]);
    expect(s.assumptions.join(" ")).toContain("2/3 of the longer wall");
    expect(s.assumptions.join(" ")).toContain("Mid-Century Modern");
    const total = s.plan.picks.reduce((a: number, p: { line_usd: number | null }) => a + (p.line_usd ?? 0), 0);
    expect(s.plan.total_usd).toBe(total);
    expect(s.plan.remaining_usd).toBe(20000 - total);
  });
  it("works without budget or room size and says so", async () => {
    const { ctx } = makeCtx();
    const res = await run(shortlistForBrief, { room: "living_room" }, ctx);
    const a = res.structured.assumptions.join(" ");
    expect(a).toContain("No room size given");
    expect(a).toContain("No budget given");
  });
  it("keep drops the slot and caps the coffee table from the kept sofa", async () => {
    const { ctx } = makeCtx();
    const res = await run(shortlistForBrief, { room: "living_room", keep: [{ category: "sofa", width: 150 }] }, ctx);
    const cats = res.structured.slots.map((x: { need: { category: string } }) => x.need.category);
    expect(cats).not.toContain("sofa");
    const coffee = res.structured.slots.find((x: { need: { category: string } }) => x.need.category === "coffee_table");
    expect(coffee.size_limits.max_width_cm).toBe(100);
    expect(res.structured.unmet.find((u: { category: string }) => u.category === "coffee_table").nearest.id).toBe("pc_ct000002");
  });
  it("lists unmet slots with the nearest alternative", async () => {
    const { ctx } = makeCtx();
    const res = await run(shortlistForBrief, { room: "living_room", needs: [{ category: "sideboard", max_width: 100 }], budget: { total: 2000 } }, ctx);
    const unmet = res.structured.unmet[0];
    expect(unmet.category).toBe("sideboard");
    expect(unmet.nearest).not.toBeNull();
  });
  it("catches room sizes given in metres", async () => {
    const { ctx } = makeCtx();
    const res = await run(shortlistForBrief, { room: "bedroom", room_size: { length: 4.2, width: 3.6 } }, ctx);
    expect(res.isError).toBe(true);
    expect(res.text).toContain("not metres");
  });
  it("reads room_size in metres or feet when room_size.unit says so", async () => {
    const { ctx } = makeCtx();
    const metres = await run(shortlistForBrief, { room: "living_room", room_size: { length: 5.2, width: 4, unit: "m" }, budget: 20000 }, ctx);
    const cm = await run(shortlistForBrief, { room: "living_room", room_size: { length: 520, width: 400 }, budget: { total: 20000 } }, ctx);
    expect(metres.isError).toBeFalsy();
    expect(metres.structured.slots).toEqual(cm.structured.slots);
    const feet = await run(shortlistForBrief, { room: "living_room", room_size: { length: 17, width: 13, unit: "ft" } }, ctx);
    expect(feet.isError).toBeFalsy();
  });
  it("size rules and style scoring", () => {
    expect(sizeCaps("dining_table", { long: 500, short: 380 }).limits).toEqual({ max_width_cm: 320, max_depth_cm: 200 });
    const style = styleProfile("warm mid-century");
    const mcm = PIECES.find((p) => p.id === "pc_sb000001")!;
    const oak = PIECES.find((p) => p.id === "pc_sb000004")!;
    expect(scorePiece(mcm, style, [], 4000)).toBeGreaterThan(scorePiece(oak, style, [], 4000));
  });
});

describe("pieces", () => {
  it("details return full text, public image links and similar pieces", async () => {
    const { ctx } = makeCtx();
    const res = await run(getPieceDetails, { piece_ids: ["pc_sb000001"] }, ctx);
    const p = res.structured.pieces[0];
    expect(p.description.length).toBeGreaterThan(200);
    expect(p.images[0].url).toBe("https://catalog.example.test/images/pc_sb000001/front.svg");
    expect(p.scale_image_url).toBe("https://catalog.example.test/images/pc_sb000001/scale.svg");
    expect(p.similar.length).toBeGreaterThan(0);
  });
  it("unknown ids are named with a next step", async () => {
    const { ctx } = makeCtx();
    const res = await run(getPieceDetails, { piece_ids: ["pc_sb000001", "pc_nope0000"] }, ctx);
    expect(res.isError).toBe(true);
    expect(res.text).toContain('"pc_nope0000"');
  });
  it("compare spells out differences and fit", async () => {
    const { ctx } = makeCtx();
    const res = await run(comparePieces, { piece_ids: ["pc_sb000001", "pc_sb000002", "pc_sb000004"], fit: { max_width: 180, budget: 3700 } }, ctx);
    const d = res.structured.differences as string[];
    expect(d).toContain("B is 14 cm wider and $150 cheaper than A.");
    expect(d).toContain("C is 2 cm narrower, 3 cm lower and $800 cheaper than A.");
    expect(d.some((x) => x.includes("made to order, 10 weeks"))).toBe(true);
    expect(d).toContain("Only A uses brass.");
    const fits = res.structured.fits as { id: string; fits: boolean; reasons: string[] }[];
    expect(fits.map((f) => f.fits)).toEqual([false, false, true]);
    expect(fits[1]!.reasons[0]).toContain("width 186 cm is over 180 cm");
  });
});

describe("projects", () => {
  it("list_projects shows account and projects", async () => {
    const { ctx } = makeCtx();
    const res = await run(listProjects, {}, ctx);
    expect(res.structured.account.role).toBe("designer");
    expect(res.structured.projects.map((p: { name: string }) => p.name)).toEqual(["Hale residence", "Showroom wishlist"]);
  });
  it("save resolves a close name, dedupes and skips sold pieces", async () => {
    const { ctx, catalog } = makeCtx();
    const res = await run(saveToProject, { project: "hale", items: [
      { piece_id: "pc_sb000001", room: "Living room" }, { piece_id: "pc_sb000006" }, { piece_id: "pc_missing00" },
    ] }, ctx);
    expect(res.structured.note).toContain('"Hale residence"');
    expect(res.structured.added).toHaveLength(1);
    expect(res.structured.skipped.map((s: { reason: string }) => s.reason)).toEqual(["sold", "not in the catalog; check the id"]);
    const again = await run(saveToProject, { project: "Hale residence", items: [{ piece_id: "pc_sb000001", room: "Living room" }] }, ctx);
    expect(again.structured.updated).toHaveLength(1);
    expect(catalog.projects[0]!.items).toHaveLength(1);
  });
  it("unknown project lists the real ones and suggests create_if_missing", async () => {
    const { ctx } = makeCtx();
    const res = await run(saveToProject, { project: "Smith loft", items: [{ piece_id: "pc_sb000001" }] }, ctx);
    expect(res.text).toContain('No project named "Smith loft". Your projects: "Hale residence" (pj_1), "Showroom wishlist" (pj_2).');
    expect(res.text).toContain("create_if_missing: true");
    const created = await run(saveToProject, { project: "Smith loft", create_if_missing: true, budget: { total: 10000 }, items: [{ piece_id: "pc_sb000001" }] }, ctx);
    expect(created.structured.created).toBe(true);
    expect(created.structured.project.budget_usd).toBe(10000);
  });
  it("get_project groups by room with warnings", async () => {
    const { ctx } = makeCtx();
    await run(saveToProject, { project: "Hale residence", items: [
      { piece_id: "pc_sb000001", room: "Living room" }, { piece_id: "pc_ct000001", room: "Living room" },
      { piece_id: "pc_st000002", room: "Bedroom", quantity: 2 }, { piece_id: "pc_st000001", room: "Bedroom" },
    ] }, ctx);
    const res = await run(getProject, { project: "Hale residence" }, ctx);
    const rooms = res.structured.rooms as { name: string; subtotal_usd: number }[];
    expect(rooms.map((r) => [r.name, r.subtotal_usd])).toEqual([["Living room", 3800], ["Bedroom", 1490]]);
    const w = (res.structured.warnings as string[]).join(" ");
    expect(w).toContain("price on request");
    expect(w).toContain("16-week lead time");
    expect(w).toContain("on hold");
  });
  it("edit_project applies nothing when one operation is invalid", async () => {
    const { ctx, catalog } = makeCtx();
    await run(saveToProject, { project: "Hale residence", items: [{ piece_id: "pc_sb000001", room: "Living room" }] }, ctx);
    const before = structuredClone(catalog.projects[0]);
    catalog.calls = [];
    const res = await run(editProject, { project: "Hale residence", operations: [
      { op: "set_quantity", item: "pc_sb000001", quantity: 2 }, { op: "swap", item: "it_99", with_piece_id: "pc_sb000003" },
    ] }, ctx);
    expect(res.isError).toBe(true);
    expect(res.text).toContain("No changes applied. Operation 2 (swap)");
    expect(catalog.calls.filter((c) => c !== "search")).toEqual([]);
    expect(catalog.projects[0]).toEqual(before);
  });
  it("edit_project logs cost deltas", async () => {
    const { ctx } = makeCtx();
    await run(saveToProject, { project: "Hale residence", items: [{ piece_id: "pc_sb000001", room: "Living room" }] }, ctx);
    const res = await run(editProject, { project: "Hale residence", operations: [
      { op: "swap", item: "pc_sb000001", with_piece_id: "pc_sb000004" }, { op: "set_budget", budget: 25000 }, { op: "rename", name: "Hale house" },
    ] }, ctx);
    expect(res.structured.changes[0].cost_delta_usd).toBe(-800);
    expect(res.structured.project.name).toBe("Hale house");
    expect(res.structured.project.budget_usd).toBe(25000);
  });
  it("create_if_missing takes only an id or the exact name", async () => {
    const { ctx, catalog } = makeCtx();
    const hall = await run(saveToProject, { project: "Hall", create_if_missing: true, items: [{ piece_id: "pc_sb000001" }] }, ctx);
    expect(hall.structured.created).toBe(true);
    expect(hall.structured.project.name).toBe("Hall");
    const exact = await run(saveToProject, { project: "  hale RESIDENCE ", create_if_missing: true, items: [{ piece_id: "pc_sb000001" }] }, ctx);
    expect(exact.structured.created).toBe(false);
    expect(exact.structured.project.id).toBe("pj_1");
    expect(catalog.projects.map((p) => p.name)).toEqual(["Hale residence", "Showroom wishlist", "Hall"]);
  });
  it("edit_project rejects a swap into a room that already holds the piece, before any write", async () => {
    const { ctx, catalog } = makeCtx();
    await run(saveToProject, { project: "Hale residence", items: [
      { piece_id: "pc_sb000001", room: "Living room" }, { piece_id: "pc_sb000003", room: "Living room" }, { piece_id: "pc_sb000004", room: "living room " },
    ] }, ctx);
    const before = structuredClone(catalog.projects[0]);
    catalog.calls = [];
    const res = await run(editProject, { project: "Hale residence", operations: [
      { op: "remove", item: "pc_sb000001" }, { op: "swap", item: "pc_sb000003", with_piece_id: "pc_sb000004" },
    ] }, ctx);
    expect(res.isError).toBe(true);
    expect(res.text).toContain("No changes applied. Operation 2 (swap)");
    expect(res.text).toContain("already in Living room");
    expect(catalog.calls).toEqual([]);
    expect(catalog.projects[0]).toEqual(before);
  });
  it("edit_project prices later steps with the piece an earlier swap put in", async () => {
    const { ctx } = makeCtx();
    await run(saveToProject, { project: "Hale residence", items: [{ piece_id: "pc_sb000001", room: "Living room" }] }, ctx);
    const res = await run(editProject, { project: "Hale residence", operations: [
      { op: "swap", item: "pc_sb000001", with_piece_id: "pc_sb000004" }, { op: "set_quantity", item: "pc_sb000001", quantity: 2 },
    ] }, ctx);
    const swapped = PIECES.find((p) => p.id === "pc_sb000004")!.price_usd!;
    expect(res.structured.changes[1].cost_delta_usd).toBe(swapped);
    expect(res.structured.changes[1].description).toContain(PIECES.find((p) => p.id === "pc_sb000004")!.title);
  });
  it("edit_project names a failing step and logs unexpected errors", async () => {
    const { ctx, catalog } = makeCtx();
    await run(saveToProject, { project: "Hale residence", items: [{ piece_id: "pc_sb000001", room: "Living room" }] }, ctx);
    catalog.updateProject = async () => { throw new TypeError("boom"); };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await run(editProject, { project: "Hale residence", operations: [{ op: "set_quantity", item: "pc_sb000001", quantity: 2 }, { op: "rename", name: "Hale house" }] }, ctx);
    expect(res.text).toContain("Saving the rename failed: an unexpected error. Already applied: ");
    expect(res.text).toContain("quantity 1 → 2");
    expect(err).toHaveBeenCalledWith("edit_project", expect.any(TypeError));
    err.mockRestore();
  });
  it("creates projects without an idempotency key, so a renamed project's old name can be reused", async () => {
    const { ctx, catalog } = makeCtx();
    const create = vi.spyOn(catalog, "createProject");
    await run(saveToProject, { project: "Smith loft", create_if_missing: true, items: [{ piece_id: "pc_sb000001" }] }, ctx);
    await run(editProject, { project: "Smith loft", operations: [{ op: "rename", name: "Smith house" }] }, ctx);
    const again = await run(saveToProject, { project: "Smith loft", create_if_missing: true, items: [{ piece_id: "pc_sb000001" }] }, ctx);
    expect(again.structured.created).toBe(true);
    expect(create.mock.calls.every((c) => (c as unknown[])[1] === undefined)).toBe(true);
  });
  it("logs unexpected tool errors by tool name", async () => {
    const { ctx, catalog } = makeCtx();
    catalog.listProjects = async () => { throw new TypeError("broken"); };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await run(listProjects, {}, ctx);
    expect(res.isError).toBe(true);
    expect(err).toHaveBeenCalledWith("list_projects", expect.any(TypeError));
    err.mockRestore();
  });
  it("edit_project rejects a swap to a sold piece", async () => {
    const { ctx } = makeCtx();
    await run(saveToProject, { project: "Hale residence", items: [{ piece_id: "pc_sb000001" }] }, ctx);
    const res = await run(editProject, { project: "Hale residence", operations: [{ op: "swap", item: "pc_sb000001", with_piece_id: "pc_sb000006" }] }, ctx);
    expect(res.text).toContain("is sold");
  });
});

describe("get_cost_summary", () => {
  it("lists price-on-request and unavailable apart and checks the budget in EUR", async () => {
    const { ctx } = makeCtx();
    await run(saveToProject, { project: "Hale residence", items: [
      { piece_id: "pc_sb000001", room: "Living room" }, { piece_id: "pc_ct000001", room: "Living room" },
      { piece_id: "pc_st000001", room: "Bedroom" }, { piece_id: "pc_dt000001", room: "Dining" },
    ] }, ctx);
    const res = await run(getCostSummary, { project: "Hale residence", currency: "EUR", budget: 5000 }, ctx);
    const s = res.structured;
    expect(s.currency).toBe("EUR");
    expect(s.lines.map((l: { piece_id: string }) => l.piece_id)).toEqual(["pc_sb000001", "pc_dt000001"]);
    expect(s.price_on_request[0].piece_id).toBe("pc_ct000001");
    expect(s.unavailable[0].status).toBe("on_hold");
    expect(s.total).toBe(Math.round(3800 / 1.08) + Math.round(5207 / 1.08));
    expect(s.over_budget_by).toBe(s.total - 5000);
    expect(s.most_expensive[0].piece_id).toBe("pc_dt000001");
  });
  it("ad-hoc list with quantities", async () => {
    const { ctx } = makeCtx();
    const res = await run(getCostSummary, { items: [{ piece_id: "pc_dc000001", quantity: 6 }], budget: 3000 }, ctx);
    expect(res.structured.total).toBe(2880);
    expect(res.structured.remaining).toBe(120);
  });
  it("needs exactly one of project or items", async () => {
    const { ctx } = makeCtx();
    const res = await run(getCostSummary, {}, ctx);
    expect(res.text).toContain("either project or items");
  });
});

describe("scopes", () => {
  it("names the missing scope", async () => {
    const { ctx } = makeCtx({ scopes: ["catalog:read", "projects:read"] });
    const res = await run(saveToProject, { project: "Hale residence", items: [{ piece_id: "pc_sb000001" }] }, ctx);
    expect(res.isError).toBe(true);
    expect(res.text).toContain("projects:write");
    expect(res.text).toContain("reconnect");
  });
  it("cost summary of a project needs projects:read", async () => {
    const { ctx } = makeCtx({ scopes: ["catalog:read"] });
    const res = await run(getCostSummary, { project: "Hale residence" }, ctx);
    expect(res.text).toContain("projects:read");
  });
});

describe("tool definitions", () => {
  it("has the nine tools with annotations and example in descriptions", () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      "search_pieces", "shortlist_for_brief", "get_piece_details", "compare_pieces", "list_projects", "get_project", "save_to_project", "edit_project", "get_cost_summary",
    ]);
    for (const t of TOOLS) {
      if (t.name.startsWith("get_") || ["search_pieces", "shortlist_for_brief", "compare_pieces", "list_projects"].includes(t.name)) expect(t.annotations.readOnlyHint).toBe(true);
      if (t.name !== "list_projects") expect(t.description).toContain("Example");
    }
    expect(TOOLS.find((t) => t.name === "edit_project")!.annotations.destructiveHint).toBe(true);
    expect(TOOLS.find((t) => t.name === "save_to_project")!.annotations.idempotentHint).toBe(true);
  });
  it("structured output matches each output schema", async () => {
    const { ctx } = makeCtx();
    const calls: [string, unknown][] = [
      ["search_pieces", { category: ["sideboard"] }], ["shortlist_for_brief", { room: "dining_room" }],
      ["get_piece_details", { piece_ids: ["pc_sb000001"] }], ["compare_pieces", { piece_ids: ["pc_sb000001", "pc_sb000002"] }],
      ["list_projects", {}], ["save_to_project", { project: "Hale residence", items: [{ piece_id: "pc_sb000001" }] }],
      ["get_project", { project: "pj_1" }], ["edit_project", { project: "pj_1", operations: [{ op: "set_quantity", item: "pc_sb000001", quantity: 2 }] }],
      ["get_cost_summary", { project: "pj_1" }],
    ];
    for (const [name, input] of calls) {
      const def = TOOLS.find((t) => t.name === name)!;
      const res = await run(def, input, ctx);
      expect(res.isError, `${name}: ${res.text}`).toBeFalsy();
      expect(def.outputSchema.safeParse(res.structured).success, name).toBe(true);
      expect(res.text.length, name).toBeLessThan(6000);
    }
  });
});

describe("catalog errors as next steps", () => {
  it("maps problem codes to MCP-level advice and drops REST hints", () => {
    const gone = errorText(new CatalogError(401, "unauthorized", "Unknown user.", "Create a sandbox account with POST /v1/users and send its id in X-User-Id."));
    expect(gone).toContain("disconnect and reconnect the connector");
    expect(gone).not.toMatch(/POST|\/v1\//);
    const full = errorText(new CatalogError(422, "limit_exceeded", "An account can hold 50 projects.", "Delete a project you no longer need with DELETE /v1/projects/{id}."));
    expect(full).toContain("maximum of 50 projects");
    expect(full).toContain("save_to_project");
    expect(full).not.toContain("DELETE");
    const missing = errorText(new CatalogError(404, "not_found", "No piece with id 'pc_x'.", "Find ids with GET /v1/pieces."));
    expect(missing).toBe("No piece with id 'pc_x'.");
    expect(errorText(new CatalogError(409, "conflict", "Taken.", "Change that item's quantity instead."))).toContain("Next: Change that item's quantity instead.");
  });
});

describe("schema validation errors", () => {
  it("get a next step naming the failing paths", async () => {
    const { withSchemaHint } = await import("../src/mcp/server");
    const msg = "Input validation error: Invalid arguments for tool get_cost_summary: budget: Invalid input: expected number, received string, items.0.piece_id: Too small";
    expect(withSchemaHint(msg)).toContain("Next: check budget, items.0.piece_id against the tool's input schema");
    expect(withSchemaHint("Tool x disabled")).toBe("Tool x disabled");
  });
});

describe("manual-testing ergonomics", () => {
  it("budgets take a number or the object form", async () => {
    const { ctx } = makeCtx();
    const saved = await run(saveToProject, { project: "Budget test", create_if_missing: true, budget: 9000, items: [{ piece_id: "pc_sb000001" }] }, ctx);
    expect(saved.structured.project.budget_usd).toBe(9000);
    const edited = await run(editProject, { project: "Budget test", operations: [{ op: "set_budget", budget: { total: 8000, currency: "USD" } }] }, ctx);
    expect(edited.structured.project.budget_usd).toBe(8000);
    const asNumber = await run(getCostSummary, { project: "Budget test", currency: "EUR", budget: 5000 }, ctx);
    const asObject = await run(getCostSummary, { project: "Budget test", currency: "EUR", budget: { total: 5000, currency: "EUR" } }, ctx);
    expect(asObject.structured.budget).toBe(asNumber.structured.budget);
    const fit = await run(comparePieces, { piece_ids: ["pc_sb000001", "pc_sb000004"], fit: { budget: { total: 3500 } } }, ctx);
    expect(fit.isError).toBeFalsy();
  });
  it("reports every unknown field in one error, with vocabularies only for those fields", async () => {
    const { ctx } = makeCtx();
    const res = await run(searchPieces, { category: ["sidebord"], materials: ["walnutt"], period: ["Art Deco"] }, ctx);
    expect(res.isError).toBe(true);
    expect(res.text).toContain('Unknown category: "sidebord" (closest: sideboard');
    expect(res.text).toContain('Unknown materials: "walnutt" (closest: walnut');
    expect(res.text).toContain("Valid category:");
    expect(res.text).toContain("Valid materials:");
    expect(res.text).not.toContain("Valid period:");
    for (const m of ["walnut wood", "solid oak", "brass metal", "solid-oak", "oak (solid)"]) expect(normalizeMaterial(m)).not.toBeNull();
  });
  it("uses singular forms for counts of one", async () => {
    const { ctx } = makeCtx();
    await run(saveToProject, { project: "Hale residence", items: [{ piece_id: "pc_sb000001", room: "Living room" }] }, ctx);
    const list = await run(listProjects, {}, ctx);
    expect(list.text).toContain("1 item in 1 room");
    const one = await run(searchPieces, { query: "tambour" }, ctx);
    expect(one.text).toContain("1 of 1 match for");
    expect(one.text).not.toMatch(/\b1 (items|rooms|matches|projects)\b/);
  });
});

describe("display notes for hosts that render the widgets", () => {
  // Found by testing in Claude: without the note it repeated every card as a table under the carousel
  // and fetched details for five pieces before answering.
  it("search and shortlist results say the cards may already be on screen", async () => {
    const { ctx } = makeCtx();
    const search = await run(searchPieces, { category: ["sideboard"], materials: ["walnut"] }, ctx);
    expect(search.text.split("\n").at(-1)).toMatch(/^Display: hosts with MCP Apps show this result to the user as a card carousel .*do not repeat it as a list or table/);
    const brief = await run(shortlistForBrief, { room: "living_room", style: "warm mid-century", budget: { total: 20000 } }, ctx);
    expect(brief.text.split("\n").at(-1)).toMatch(/^Display: .*card carousels, one per slot/);
  });
  it("an empty search has no display note: there is no carousel to point at", async () => {
    const { ctx } = makeCtx();
    const res = await run(searchPieces, { category: ["mirror"], materials: ["marble"] }, ctx);
    expect(res.text).not.toContain("Display:");
  });
  it("get_project points at the board", async () => {
    const { ctx } = makeCtx();
    const res = await run(getProject, { project: "Hale residence" }, ctx);
    expect(res.text.split("\n").at(-1)).toMatch(/^Display: .*a project board .*give the total against the budget/);
  });
  it("search tells the model that cards are enough to present results, and details are for one piece in depth", () => {
    expect(searchPieces.description).toContain("without a get_piece_details call");
    expect(getPieceDetails.description).toContain("not needed to present or recommend search results");
    expect(getPieceDetails.description).not.toContain("before recommending");
  });
});
