import { describe, expect, it } from "vitest";
import { env as rawEnv, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { LIMITS } from "../src/contract";
import { DEALER_SELLER_ID } from "../src/catalog";
import type { Env } from "../src/env";
import { call, getJson, KEY, newUser, send } from "./helpers";

const piecesWhere = async (qs: string, n = 3) => (await getJson(`/v1/pieces?${qs}&limit=${n}`)).body.items as any[];

const env = rawEnv as unknown as Env;

describe("auth", () => {
  it("rejects missing or wrong keys and missing users", async () => {
    expect((await send("POST", "/v1/users", { template: "designer", name: "x" })).status).toBe(401);
    expect((await send("POST", "/v1/users", { template: "designer", name: "x" }, { "X-Internal-Key": "nope" })).status).toBe(401);
    const noKey = await getJson("/v1/me", { "X-User-Id": "u_x" });
    expect(noKey.status).toBe(401);
    expect(noKey.res.headers.get("content-type")).toContain("application/problem+json");
    expect((await getJson("/v1/projects", KEY)).status).toBe(401);
    expect((await getJson("/v1/me", { ...KEY, "X-User-Id": "u_unknown" })).status).toBe(401);
  });
});

describe("templates", () => {
  it("creates a designer with two projects", async () => {
    const { user, headers } = await newUser("designer", "Ada");
    const me = (await getJson("/v1/me", headers)).body;
    expect(me).toMatchObject({ id: user.id, name: "Ada", role: "designer", seller_id: null, units: "cm", currency: "USD" });
    const list = (await getJson("/v1/projects", headers)).body.items;
    expect(list).toHaveLength(2);
    expect(list.map((p: any) => p.item_count).sort()).toEqual([5, 6]);
    const full = (await getJson(`/v1/projects/${list[0].id}`, headers)).body;
    expect(full.items.length).toBe(full.item_count);
    expect(full.items[0].piece.image_url).toContain("/images/");
  });

  it("creates a dealer tied to the dealer seller, and a homeowner in inches", async () => {
    const d = await newUser("dealer", "Dee");
    const me = (await getJson("/v1/me", d.headers)).body;
    expect(me.role).toBe("dealer");
    expect(me.seller_id).toBe(DEALER_SELLER_ID);
    expect((await getJson("/v1/projects", d.headers)).body.items).toHaveLength(1);
    const h = await newUser("homeowner", "Hal");
    expect((await getJson("/v1/me", h.headers)).body.units).toBe("in");
  });

  it("validates the body", async () => {
    const r = await send("POST", "/v1/users", { template: "wizard", name: "" }, KEY);
    expect(r.status).toBe(422);
    expect(r.body.code).toMatch(/validation_failed|unknown_value/);
  });
});

describe("projects and items", () => {
  it("runs project CRUD", async () => {
    const { headers } = await newUser("homeowner");
    const c = await send("POST", "/v1/projects", { name: "Study", client: "Me", budget_usd: 5000 }, headers);
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ name: "Study", client: "Me", budget_usd: 5000, item_count: 0, total_usd: 0 });
    const id = c.body.id;
    const u = await send("PATCH", `/v1/projects/${id}`, { name: "Study v2", budget_usd: null, notes: "x" }, headers);
    expect(u.status).toBe(200);
    expect(u.body).toMatchObject({ name: "Study v2", budget_usd: null, notes: "x", client: "Me" });
    expect((await getJson(`/v1/projects/${id}`, headers)).body.items).toEqual([]);
    expect((await send("DELETE", `/v1/projects/${id}`, undefined, headers)).status).toBe(204);
    expect((await getJson(`/v1/projects/${id}`, headers)).status).toBe(404);
    expect((await send("PATCH", `/v1/projects/${id}`, { name: "x" }, headers)).status).toBe(404);
  });

  it("adds, merges, swaps and removes items", async () => {
    const { headers } = await newUser("designer");
    const pj = (await send("POST", "/v1/projects", { name: "Merge" }, headers)).body;
    const [a, b] = await piecesWhere("category=sofa&max_price=9000&include_price_on_request=false", 2);
    const first = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: a.id, room: "Living", quantity: 1 }, headers);
    expect(first.status).toBe(201);
    expect(first.body.outcome).toBe("added");
    const again = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: a.id, room: "Living", quantity: 3, note: "two more" }, headers);
    expect(again.status).toBe(200);
    expect(again.body.outcome).toBe("updated");
    expect(again.body.item.id).toBe(first.body.item.id);
    expect(again.body.item.quantity).toBe(3);
    expect(again.body.project.item_count).toBe(1);
    expect(again.body.project.total_usd).toBeCloseTo(a.price_usd * 3, 1);
    const other = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: a.id, room: "Den" }, headers);
    expect(other.status).toBe(201);
    expect(other.body.item.room).toBe("Den");
    const defaultRoom = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: b.id }, headers);
    expect(defaultRoom.body.item.room).toBe("General");
    const swap = await send("PATCH", `/v1/projects/${pj.id}/items/${other.body.item.id}`, { piece_id: b.id }, headers);
    expect(swap.status).toBe(200);
    expect(swap.body.item.piece_id).toBe(b.id);
    expect(swap.body.item.id).toBe(other.body.item.id);
    expect(swap.body.project.item_count).toBe(3);
    const clash = await send("PATCH", `/v1/projects/${pj.id}/items/${other.body.item.id}`, { piece_id: a.id, room: "Living" }, headers);
    expect(clash.status).toBe(409);
    const qty = await send("PATCH", `/v1/projects/${pj.id}/items/${first.body.item.id}`, { quantity: 2, note: null }, headers);
    expect(qty.body.item.quantity).toBe(2);
    const del = await send("DELETE", `/v1/projects/${pj.id}/items/${first.body.item.id}`, undefined, headers);
    expect(del.status).toBe(200);
    expect(del.body.removed_item_id).toBe(first.body.item.id);
    expect(del.body.project.item_count).toBe(2);
    expect((await send("DELETE", `/v1/projects/${pj.id}/items/${first.body.item.id}`, undefined, headers)).status).toBe(404);
  });

  it("counts price-on-request items separately", async () => {
    const { headers } = await newUser("designer");
    const pj = (await send("POST", "/v1/projects", { name: "POR" }, headers)).body;
    const por = (await getJson("/v1/pieces?stock=any&limit=50", headers)).body.items.find((p: any) => p.price === null);
    const r = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: por.id }, headers);
    expect(r.body.project.price_on_request_count).toBe(1);
    expect(r.body.project.total_usd).toBe(0);
  });

  it("rejects sold pieces, unknown pieces and bad input", async () => {
    const { headers } = await newUser("designer");
    const pj = (await send("POST", "/v1/projects", { name: "Edge" }, headers)).body;
    const sold = (await getJson("/v1/pieces?stock=sold&limit=1")).body.items[0];
    const r = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: sold.id }, headers);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("piece_unavailable");
    expect(r.body.hint).toBeTruthy();
    expect((await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: "pc_nope0000" }, headers)).status).toBe(404);
    expect((await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: sold.id, quantity: 0 }, headers)).status).toBe(422);
    expect((await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: sold.id, bogus: 1 }, headers)).status).toBe(422);
    expect((await send("POST", "/v1/projects/pj_nope/items", { piece_id: sold.id }, headers)).status).toBe(404);
  });

  it("enforces limits", async () => {
    const { headers } = await newUser("homeowner");
    const p = (await getJson("/v1/pieces?limit=1")).body.items[0];
    const pj = (await send("POST", "/v1/projects", { name: "Q" }, headers)).body;
    const over = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: p.id, quantity: LIMITS.quantity_max + 1 }, headers);
    expect(over.status).toBe(422);
    const ok = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: p.id, quantity: LIMITS.quantity_max }, headers);
    expect(ok.status).toBe(201);
    // projects: homeowner starts with 1 + the one above
    for (let i = 2; i < LIMITS.projects_per_user; i++) expect((await send("POST", "/v1/projects", { name: "p" + i }, headers)).status).toBe(201);
    const full = await send("POST", "/v1/projects", { name: "one too many" }, headers);
    expect(full.status).toBe(422);
    expect(full.body.code).toBe("limit_exceeded");
    // items: distinct rooms make distinct lines
    const big = (await send("POST", "/v1/projects", { name: "x" }, headers));
    expect(big.status).toBe(422);
  });

  it("enforces the item limit per project", async () => {
    const { headers } = await newUser("designer");
    const [p] = await piecesWhere("category=sofa", 1);
    const pj = (await send("POST", "/v1/projects", { name: "Big" }, headers)).body;
    for (let i = 0; i < LIMITS.items_per_project; i++) {
      const r = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: p.id, room: "r" + i }, headers);
      expect(r.status).toBe(201);
    }
    const over = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: p.id, room: "overflow" }, headers);
    expect(over.status).toBe(422);
    expect(over.body.code).toBe("limit_exceeded");
    const merge = await send("POST", `/v1/projects/${pj.id}/items`, { piece_id: p.id, room: "r0", quantity: 2 }, headers);
    expect(merge.status).toBe(200);
  }, 60000);

  it("keeps users apart", async () => {
    const a = await newUser("designer", "A");
    const b = await newUser("designer", "B");
    const pa = (await getJson("/v1/projects", a.headers)).body.items[0];
    expect((await getJson(`/v1/projects/${pa.id}`, b.headers)).status).toBe(404);
  });
});

describe("idempotency", () => {
  it("replays the same response and flags conflicting reuse", async () => {
    const { headers } = await newUser("designer");
    const h = { ...headers, "Idempotency-Key": "key-1" };
    const one = await send("POST", "/v1/projects", { name: "Once" }, h);
    const two = await send("POST", "/v1/projects", { name: "Once" }, h);
    expect(one.status).toBe(201);
    expect(two.status).toBe(201);
    expect(two.body.id).toBe(one.body.id);
    expect(two.res.headers.get("idempotent-replay")).toBe("true");
    expect((await getJson("/v1/projects", headers)).body.items.filter((p: any) => p.name === "Once")).toHaveLength(1);
    const clash = await send("POST", "/v1/projects", { name: "Different" }, h);
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("conflict");
  });

  it("makes POST /v1/users repeatable", async () => {
    const h = { ...KEY, "Idempotency-Key": "user-key-1" };
    const a = await send("POST", "/v1/users", { template: "designer", name: "Same" }, h);
    const b = await send("POST", "/v1/users", { template: "designer", name: "Same" }, h);
    expect(a.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    const c = await send("POST", "/v1/users", { template: "dealer", name: "Same" }, h);
    expect(c.status).toBe(409);
  });
});

describe("idle cleanup", () => {
  it("deletes an account that has been idle for 30 days", async () => {
    const { user, headers } = await newUser("designer");
    const stub = env.ACCOUNTS.get(env.ACCOUNTS.idFromName(user.id));
    expect(await runInDurableObject(stub, async (_i, state) => (await state.storage.getAlarm()) !== null)).toBe(true);
    // pretend the last touch was 31 days ago
    await runInDurableObject(stub, async (_i, state) => {
      state.storage.sql.exec("UPDATE profile SET last_access = ?", Date.now() - 31 * 86400_000);
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect((await getJson("/v1/me", headers)).status).toBe(401);
  });

  it("re-arms the alarm for an active account", async () => {
    const { user, headers } = await newUser("designer");
    const stub = env.ACCOUNTS.get(env.ACCOUNTS.idFromName(user.id));
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect((await getJson("/v1/me", headers)).status).toBe(200);
    expect(await runInDurableObject(stub, async (_i, state) => (await state.storage.getAlarm()) !== null)).toBe(true);
  });
});
