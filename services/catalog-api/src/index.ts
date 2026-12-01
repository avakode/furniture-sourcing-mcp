import { Hono } from "hono";
import { cors } from "hono/cors";
import { UserAccount, accountApp } from "./account";
import { PIECES, rawPiece, rawSeller, toPiece, toSeller, meta } from "./catalog";
import { HEADERS, IMAGE_VIEWS, LIMITS, type ImageView, type PieceBatchResponse, type PieceSearchResponse } from "./contract";
import type { Env } from "./env";
import { renderImage } from "./images";
import { openApiDocument } from "./openapi";
import { docsPage, htmlResponse, notFoundPage, pieceListing, sellerPage } from "./pages";
import { ApiProblem, notFound, unauthorized, validationFailed } from "./problem";
import { createUserSchema, parseBody } from "./schemas";
import { parseSearch, search } from "./search";
import { DAILY_SIGNUP_CAP, SIGNUP_COUNTER_NAME, SignupCounter } from "./signups";

export { SignupCounter, UserAccount };

type Vars = { base: string };
const app = new Hono<{ Bindings: Env; Variables: Vars }>();

app.use("*", async (c, next) => {
  c.set("base", (c.env.PUBLIC_BASE_URL ?? new URL(c.req.url).origin).replace(/\/+$/, ""));
  await next();
});

// Read-only routes are open to browsers; project routes are not.
const open = cors({ origin: "*", allowMethods: ["GET", "HEAD", "OPTIONS"], allowHeaders: ["Content-Type"], maxAge: 86400 });
for (const path of ["/v1/meta", "/v1/pieces", "/v1/pieces/*", "/v1/sellers/*", "/images/*", "/openapi.json"]) app.use(path, open);

// ── Catalog ───────────────────────────────────────────────────────────────────

app.get("/v1/meta", (c) => c.json(meta(), 200, { "cache-control": "public, max-age=300" }));

app.get("/v1/pieces", (c) => {
  const base = c.get("base");
  const ids = c.req.query("ids");
  if (ids !== undefined) {
    const list = ids.split(",").map((s) => s.trim()).filter(Boolean);
    if (list.length === 0) throw validationFailed("ids is empty.", [{ path: "ids", message: "pass at least one piece id" }]);
    if (list.length > LIMITS.batch_ids_max) {
      throw validationFailed(`At most ${LIMITS.batch_ids_max} ids per request.`, [{ path: "ids", message: `got ${list.length}` }], "Split the list into several requests.");
    }
    const items = [], missing: string[] = [];
    for (const id of list) {
      const p = rawPiece(id);
      if (p) items.push(toPiece(p, base)); else missing.push(id);
    }
    const body: PieceBatchResponse = { items, missing };
    return c.json(body);
  }
  const parsed = parseSearch(new URL(c.req.url).searchParams);
  const r = search(parsed);
  const body: PieceSearchResponse = { items: r.items.map((p) => toPiece(p, base)), total: r.total, next_cursor: r.next_cursor, applied: parsed.filters };
  return c.json(body);
});

app.get("/v1/pieces/:id", (c) => {
  const p = rawPiece(c.req.param("id"));
  if (!p) throw notFound(`No piece with id '${c.req.param("id")}'.`, "Find ids with GET /v1/pieces, or fetch several with GET /v1/pieces?ids=a,b.");
  return c.json(toPiece(p, c.get("base")));
});

app.get("/v1/sellers/:id", (c) => {
  const s = rawSeller(c.req.param("id"));
  if (!s) throw notFound(`No seller with id '${c.req.param("id")}'.`, "Seller ids appear in each piece under seller.id.");
  return c.json(toSeller(s, c.get("base")));
});

// ── Assets and pages ──────────────────────────────────────────────────────────

app.get("/images/:piece_id/:file", (c) => {
  const p = rawPiece(c.req.param("piece_id"));
  const m = /^([a-z]+)\.svg$/.exec(c.req.param("file"));
  const view = m?.[1] as ImageView | undefined;
  if (!p) throw notFound(`No piece with id '${c.req.param("piece_id")}'.`);
  if (!view || !IMAGE_VIEWS.includes(view)) throw notFound(`No view '${c.req.param("file")}'.`, `Views: ${IMAGE_VIEWS.map((v) => v + ".svg").join(", ")}.`);
  return new Response(renderImage(p, view), {
    headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "x-content-type-options": "nosniff" },
  });
});

app.get("/pieces/:id", (c) => {
  const p = rawPiece(c.req.param("id"));
  if (!p) return htmlResponse(notFoundPage(`No listing with id ${c.req.param("id")}.`), 404);
  return htmlResponse(pieceListing(p, c.get("base")));
});
app.get("/sellers/:id", (c) => {
  const s = rawSeller(c.req.param("id"));
  if (!s) return htmlResponse(notFoundPage(`No seller with id ${c.req.param("id")}.`), 404);
  return htmlResponse(sellerPage(s));
});
app.get("/openapi.json", (c) => c.json(openApiDocument(c.get("base"))));
app.get("/", (c) => htmlResponse(docsPage(c.get("base"), PIECES.find((p) => p.category === "sideboard" && p.stock.status === "in_stock") ?? (PIECES[0] as (typeof PIECES)[number]))));

// ── Accounts and projects (internal) ──────────────────────────────────────────

async function sha(s: string) { return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))); }
async function requireKey(req: Request, env: Env) {
  const given = req.headers.get(HEADERS.internalKey);
  const ok = !!env.INTERNAL_KEY && !!given && crypto.subtle.timingSafeEqual(await sha(given), await sha(env.INTERNAL_KEY));
  if (!ok) throw unauthorized(`Missing or invalid ${HEADERS.internalKey}.`, `Send the shared key in ${HEADERS.internalKey}; user routes also need ${HEADERS.userId}.`);
}

const USER_ID = /^usr_[0-9a-z]{10}$/;
const randomId = () => "usr_" + Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => (b % 36).toString(36)).join("");
async function derivedId(key: string) {
  const h = await sha("user:" + key);
  return "usr_" + Array.from(h.slice(0, 10), (b) => (b % 36).toString(36)).join("");
}

app.post("/v1/users", async (c) => {
  await requireKey(c.req.raw, c.env);
  const body = parseBody(createUserSchema, await c.req.json().catch(() => null));
  const key = c.req.header(HEADERS.idempotencyKey);
  const id = key ? await derivedId(key) : randomId();
  const counter = c.env.SIGNUPS.get(c.env.SIGNUPS.idFromName(SIGNUP_COUNTER_NAME));
  if (!(await counter.reserve()).allowed) {
    throw new ApiProblem(429, "limit_exceeded", `New sandbox accounts are capped at ${DAILY_SIGNUP_CAP} per UTC day.`,
      "The demo reached today's limit of new sandbox accounts. Existing connections keep working; new ones open again after midnight UTC.",
      undefined, { "retry-after": String(secondsToUtcMidnight()) });
  }
  const stub = c.env.ACCOUNTS.get(c.env.ACCOUNTS.idFromName(id));
  return stub.fetch("https://account.internal/_create", {
    method: "POST", body: JSON.stringify(body), headers: { [HEADERS.userId]: id, "content-type": "application/json", "x-base-url": c.get("base") },
  });
});

function secondsToUtcMidnight(now = Date.now()) {
  const d = new Date(now);
  return Math.max(1, Math.ceil((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now) / 1000));
}

async function forward(c: { req: { raw: Request }; env: Env; get(k: "base"): string }) {
  await requireKey(c.req.raw, c.env);
  const uid = c.req.raw.headers.get(HEADERS.userId);
  if (!uid || !USER_ID.test(uid)) throw unauthorized(`Missing or malformed ${HEADERS.userId}.`, "Create a sandbox account with POST /v1/users and send its id.");
  const stub = c.env.ACCOUNTS.get(c.env.ACCOUNTS.idFromName(uid));
  const headers = new Headers(c.req.raw.headers);
  headers.set("x-base-url", c.get("base"));
  return stub.fetch(new Request(c.req.raw, { headers }));
}
for (const r of accountApp.routes) {
  if (r.method === "ALL" || !r.path.startsWith("/v1/")) continue;
  app.on(r.method, r.path, forward);
}

// ── Errors ────────────────────────────────────────────────────────────────────

const registered = () => app.routes.filter((r) => r.method !== "ALL" && !r.path.includes("*"));
function patternOf(path: string) { return new RegExp("^" + path.replace(/:[^/]+/g, "[^/]+") + "/?$"); }

app.notFound((c) => {
  const path = new URL(c.req.url).pathname;
  const allowed = [...new Set(registered().filter((r) => patternOf(r.path).test(path)).map((r) => r.method))];
  if (allowed.length) {
    if (allowed.includes("GET")) allowed.push("HEAD");
    allowed.push("OPTIONS");
    const allow = [...new Set(allowed)].join(", ");
    return new ApiProblem(405, "method_not_allowed", `${c.req.method} is not supported on ${path}.`, `Allowed: ${allow}.`, undefined, { allow }).toResponse();
  }
  return new ApiProblem(404, "not_found", `No route for ${path}.`, "See GET /openapi.json for the available routes.").toResponse();
});

app.onError((err, c) => {
  if (err instanceof ApiProblem) {
    const extra = new Headers();
    if (c.req.method === "GET" || c.req.method === "HEAD") extra.set("access-control-allow-origin", "*");
    return err.toResponse(extra);
  }
  console.error("unhandled error", err);
  return new ApiProblem(500, "internal_error", "Something went wrong on our side.", "Retry the request.").toResponse();
});

export default app;
