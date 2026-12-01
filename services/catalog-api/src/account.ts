import { DurableObject } from "cloudflare:workers";
import { Hono } from "hono";
import type { CreateProjectBody, UpdateItemBody, UpdateProjectBody, User } from "./contract";
import { HEADERS } from "./contract";
import { ApiProblem, conflict, unauthorized, validationFailed } from "./problem";
import { addItemSchema, createProjectSchema, createUserSchema, parseBody, updateItemSchema, updateProjectSchema } from "./schemas";
import { IDLE_MS, Store } from "./store";

const HOUR = 3600 * 1000;

type AccountEnv = { account: UserAccount };
type Vars = { store: Store; base: string };

/** Routes served inside each user's Durable Object. The Worker proxies the public paths here. */
export const accountApp = new Hono<{ Bindings: AccountEnv; Variables: Vars }>();

accountApp.onError((err) => {
  if (err instanceof ApiProblem) return err.toResponse();
  console.error("account error", err);
  return new ApiProblem(500, "internal_error", "Something went wrong on our side.", "Retry the request; if it keeps failing the demo backend needs a look.").toResponse();
});

accountApp.use("*", async (c, next) => {
  c.set("store", c.env.account.store);
  c.set("base", c.req.header("x-base-url") ?? new URL(c.req.url).origin);
  await next();
});

// Account creation happens before a profile exists, so it sits ahead of the profile check.
accountApp.post("/_create", async (c) => {
  const body = parseBody(createUserSchema, await c.req.json().catch(() => null));
  const id = c.req.header(HEADERS.userId) as string;
  const store = c.get("store");
  const existing = store.user();
  if (existing) {
    if (existing.role !== body.template || existing.name !== body.name) throw conflict("This Idempotency-Key was already used to create a different account.");
    return c.json(existing, 200);
  }
  const user: User = store.create(id, body.template, body.name);
  await c.env.account.schedule();
  return c.json(user, 201);
});

accountApp.use("*", async (c, next) => {
  const store = c.get("store");
  if (!store.profile()) throw unauthorized("Unknown user.", "Create a sandbox account with POST /v1/users and send its id in X-User-Id.");
  await c.env.account.touch();

  // Idempotent writes: same key and same request replays the first response.
  const method = c.req.method;
  const key = c.req.header(HEADERS.idempotencyKey);
  if (!key || !["POST", "PATCH", "DELETE"].includes(method)) return next();
  if (key.length > 200) throw validationFailed("Idempotency-Key is too long.", [{ path: "Idempotency-Key", message: "at most 200 characters" }]);
  const fingerprint = `${method} ${new URL(c.req.url).pathname} ${await c.req.text()}`;
  const prior = store.idem(key);
  if (prior) {
    if (prior.fingerprint !== fingerprint) {
      throw conflict("This Idempotency-Key was already used with a different request.", "Use a new key for a new request, or repeat the original request unchanged.");
    }
    return new Response(prior.status === 204 ? null : prior.body, {
      status: prior.status, headers: { ...(prior.content_type ? { "content-type": prior.content_type } : {}), "idempotent-replay": "true" },
    });
  }
  await next();
  if (c.res.status < 500) {
    const body = c.res.status === 204 ? "" : await c.res.clone().text();
    store.saveIdem(key, fingerprint, c.res.status, body, c.res.headers.get("content-type"));
  }
});

accountApp.get("/v1/me", (c) => c.json(c.get("store").user()));

accountApp.get("/v1/projects", (c) => c.json({ items: c.get("store").listProjects() }));
accountApp.post("/v1/projects", async (c) => {
  const body = parseBody(createProjectSchema, await readJson(c.req)) as CreateProjectBody;
  return c.json(c.get("store").createProject(body, c.get("base")), 201);
});
accountApp.get("/v1/projects/:id", (c) => c.json(c.get("store").getProject(c.req.param("id"), c.get("base"))));
accountApp.patch("/v1/projects/:id", async (c) => {
  const body = parseBody(updateProjectSchema, await readJson(c.req)) as UpdateProjectBody;
  return c.json(c.get("store").updateProject(c.req.param("id"), body, c.get("base")));
});
accountApp.delete("/v1/projects/:id", (c) => {
  c.get("store").deleteProject(c.req.param("id"));
  return c.body(null, 204);
});

accountApp.post("/v1/projects/:id/items", async (c) => {
  const body = parseBody(addItemSchema, await readJson(c.req));
  const result = c.get("store").addItem(c.req.param("id"), body, c.get("base"));
  return c.json(result, result.outcome === "added" ? 201 : 200);
});
accountApp.patch("/v1/projects/:id/items/:item_id", async (c) => {
  const body = parseBody(updateItemSchema, await readJson(c.req)) as UpdateItemBody;
  return c.json(c.get("store").updateItem(c.req.param("id"), c.req.param("item_id"), body, c.get("base")));
});
accountApp.delete("/v1/projects/:id/items/:item_id", (c) => c.json(c.get("store").deleteItem(c.req.param("id"), c.req.param("item_id"))));

async function readJson(req: { text(): Promise<string> }): Promise<unknown> {
  const text = await req.text();
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch {
    throw new ApiProblem(400, "validation_failed", "The request body is not valid JSON.", "Send a JSON object with Content-Type: application/json.");
  }
}

export class UserAccount extends DurableObject {
  readonly store = new Store(this.ctx.storage.sql);

  override async fetch(request: Request): Promise<Response> {
    return accountApp.fetch(request, { account: this });
  }

  /** Records an access and keeps the idle-deletion alarm 30 days ahead. */
  async touch(): Promise<void> {
    const now = Date.now();
    const p = this.store.profile();
    if (p && now - p.last_access > HOUR) this.store.touchedAt(now);
    await this.schedule(now);
  }

  async schedule(now = Date.now()): Promise<void> {
    const target = now + IDLE_MS;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || target - current > HOUR) await this.ctx.storage.setAlarm(target);
  }

  /** Fires after 30 quiet days: removes the whole sandbox. A recently used account just re-arms. */
  override async alarm(): Promise<void> {
    const p = this.store.profile();
    if (!p) return;
    if (Date.now() - p.last_access >= IDLE_MS - 2 * HOUR) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return;
    }
    await this.ctx.storage.setAlarm(p.last_access + IDLE_MS);
  }
}
