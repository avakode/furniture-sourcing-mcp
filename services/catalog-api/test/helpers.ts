import { exports } from "cloudflare:workers";

export const KEY = { "X-Internal-Key": "test-internal-key" };
const BASE = "https://catalog.test";

export function call(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
  return (exports as unknown as { default: Fetcher }).default.fetch(new Request(BASE + path, init));
}
export async function getJson<T = any>(path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: T; res: Response }> {
  const res = await call(path, { headers });
  return { status: res.status, body: (await res.json()) as T, res };
}
export async function send<T = any>(method: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await call(path, { method, headers: { "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T, res };
}
export async function newUser(template: "designer" | "dealer" | "homeowner" = "designer", name = "Test User") {
  const r = await send("POST", "/v1/users", { template, name }, KEY);
  const user = r.body as { id: string; seller_id: string | null };
  return { user, headers: { ...KEY, "X-User-Id": user.id } };
}
