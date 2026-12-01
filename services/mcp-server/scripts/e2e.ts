/**
 * End-to-end walk through the real flow against a running local pair of workers:
 *   npm --prefix ../catalog-api run dev   (port 8787)
 *   npm run dev                           (port 8788)
 *   npm run e2e                           (BASE_URL=http://localhost:8788 by default)
 * Discovery → DCR → consent page → PKCE token → MCP calls → refresh. Prints a pass/fail table.
 */
const BASE = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const MCP_URL = `${BASE}/mcp`;
const REDIRECT_URI = "http://127.0.0.1:9876/callback";

type Row = { step: string; ok: boolean; detail: string };
const rows: Row[] = [];
let ctxState: Record<string, any> = {};

async function step(name: string, fn: () => Promise<string>): Promise<boolean> {
  try {
    rows.push({ step: name, ok: true, detail: await fn() });
    return true;
  } catch (error) {
    rows.push({ step: name, ok: false, detail: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

function cookiesFrom(res: Response): string {
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

async function authorize(scope: string, action: "approve" | "cancel", opts: { badRoleFirst?: boolean } = {}) {
  const { verifier, challenge } = await pkce();
  const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const url = new URL(ctxState.as.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code", client_id: ctxState.client.client_id, redirect_uri: REDIRECT_URI, scope, state,
    code_challenge: challenge, code_challenge_method: "S256", resource: MCP_URL,
  }).toString();
  const page = await fetch(url, { redirect: "manual" });
  const html = await page.text();
  assert(page.status === 200, `GET /authorize answered ${page.status}: ${html.slice(0, 200)}`);
  assert(page.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"), "consent page lacks frame-ancestors 'none'");
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
  assert(handle, "consent form has no handle");
  assert(html.includes("(unverified)"), "a registered client's name is not marked unverified");
  const view = html.match(/name="view" value="([^"]+)"/)?.[1] ?? "";
  const submit = (role: string) => {
    const form = new URLSearchParams({ handle: handle.replace(/&amp;/g, "&"), view: view.replace(/&amp;/g, "&"), role, name: "E2E Studio", action });
    for (const s of scope.split(" ")) form.append("scope", s);
    return fetch(`${BASE}/authorize`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookiesFrom(page), origin: BASE },
      body: form,
    });
  };
  if (opts.badRoleFirst) {
    const bad = await submit("constructor");
    const again = await bad.text();
    assert(bad.status === 400 && again.includes("Pick one of the three roles") && again.includes(handle), `invalid role answered ${bad.status} without the form`);
  }
  const post = await submit("designer");
  if (post.status !== 302) throw new Error(`POST /authorize answered ${post.status}: ${(await post.text()).slice(0, 300)}`);
  const location = new URL(post.headers.get("location")!);
  assert(location.searchParams.get("state") === state, "state was not returned");
  return { location, verifier };
}

async function token(body: Record<string, string>) {
  const res = await fetch(ctxState.as.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  const json = (await res.json()) as Record<string, any>;
  assert(res.ok, `token endpoint ${res.status}: ${JSON.stringify(json)}`);
  return json;
}

let rpcId = 0;
async function rpc(method: string, params: unknown = {}, notification = false): Promise<any> {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ctxState.tokens.access_token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify(notification ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  if (notification) { assert(res.status < 300, `${method} answered ${res.status}`); return null; }
  const text = await res.text();
  assert(res.ok, `${method} answered ${res.status}: ${text.slice(0, 300)}`);
  const payload = res.headers.get("content-type")?.includes("text/event-stream")
    ? text.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5))).find((m) => m.id === rpcId)
    : JSON.parse(text);
  assert(payload && !payload.error, `${method} error: ${JSON.stringify(payload?.error)}`);
  return payload.result;
}

async function callTool(name: string, args: unknown) {
  const result = await rpc("tools/call", { name, arguments: args });
  const text = result.content?.[0]?.text ?? "";
  assert(!result.isError, `${name} returned an error: ${text.slice(0, 300)}`);
  assert(result.structuredContent, `${name} returned no structuredContent`);
  return { text, data: result.structuredContent };
}

async function main() {
  await step("401 without token", async () => {
    const res = await fetch(MCP_URL, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert(res.status === 401, `expected 401, got ${res.status}`);
    const header = res.headers.get("www-authenticate") ?? "";
    const metadata = header.match(/resource_metadata="([^"]+)"/)?.[1];
    assert(metadata, `WWW-Authenticate lacks resource_metadata: ${header}`);
    ctxState.resourceMetadataUrl = metadata;
    return header.slice(0, 90);
  });
  await step("protected resource metadata", async () => {
    const meta = (await (await fetch(ctxState.resourceMetadataUrl)).json()) as Record<string, any>;
    assert(meta.resource === MCP_URL, `resource is ${meta.resource}`);
    ctxState.issuer = meta.authorization_servers[0];
    return `resource ${meta.resource}`;
  });
  await step("authorization server metadata", async () => {
    const as = (await (await fetch(`${ctxState.issuer}/.well-known/oauth-authorization-server`)).json()) as Record<string, any>;
    assert(as.code_challenge_methods_supported?.includes("S256"), "no S256");
    assert(as.token_endpoint_auth_methods_supported?.includes("none"), "no public clients");
    assert(as.client_id_metadata_document_supported === true, "CIMD not advertised");
    assert(as.registration_endpoint, "no registration endpoint");
    ctxState.as = as;
    return `scopes ${as.scopes_supported?.join(" ")}`;
  });
  await step("dynamic client registration", async () => {
    const res = await fetch(ctxState.as.registration_endpoint, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "E2E script", redirect_uris: [REDIRECT_URI], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
    });
    const client = (await res.json()) as Record<string, any>;
    assert(res.status === 201 || res.ok, `register ${res.status}: ${JSON.stringify(client)}`);
    ctxState.client = client;
    return `client ${String(client.client_id).slice(0, 12)}…`;
  });
  await step("cancel returns access_denied", async () => {
    const { location } = await authorize("catalog:read", "cancel");
    assert(location.searchParams.get("error") === "access_denied", `got ${location}`);
    return "error=access_denied";
  });
  await step("consent page and approval", async () => {
    const { location, verifier } = await authorize("catalog:read projects:write", "approve", { badRoleFirst: true });
    const code = location.searchParams.get("code");
    assert(code, `no code in ${location}`);
    ctxState.code = code;
    ctxState.verifier = verifier;
    return `${location.origin}${location.pathname}?code=…`;
  });
  await step("PKCE token exchange", async () => {
    ctxState.tokens = await token({ grant_type: "authorization_code", code: ctxState.code, redirect_uri: REDIRECT_URI, client_id: ctxState.client.client_id, code_verifier: ctxState.verifier, resource: MCP_URL });
    assert(ctxState.tokens.access_token && ctxState.tokens.refresh_token, "missing tokens");
    assert(String(ctxState.tokens.scope).split(" ").includes("projects:read"), "projects:write was granted without projects:read");
    return `expires_in ${ctxState.tokens.expires_in}, scope ${ctxState.tokens.scope}`;
  });
  await step("initialize", async () => {
    const r = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } });
    await rpc("notifications/initialized", {}, true);
    assert(r.instructions?.includes("fictional"), "instructions missing");
    assert(r.instructions.slice(0, 512).includes("do not repeat its contents"), "display rule is not in the first 512 characters");
    return `${r.serverInfo.name} ${r.serverInfo.version}, protocol ${r.protocolVersion}`;
  });
  await step("tools/list", async () => {
    const r = await rpc("tools/list");
    const names = r.tools.map((t: { name: string }) => t.name);
    assert(names.length === 9, `got ${names.join(", ")}`);
    const search = r.tools.find((t: { name: string }) => t.name === "search_pieces");
    assert(search.outputSchema, "no outputSchema");
    const board = r.tools.find((t: { name: string }) => t.name === "get_project");
    ctxState.widgetUris = [search._meta?.ui?.resourceUri, board._meta?.ui?.resourceUri];
    assert(/^ui:\/\/furniture\/shortlist-[a-z0-9]+\.html$/.test(ctxState.widgetUris[0]), `search_pieces widget address ${ctxState.widgetUris[0]}`);
    assert(/^ui:\/\/furniture\/project-board-[a-z0-9]+\.html$/.test(ctxState.widgetUris[1]), `get_project widget address ${ctxState.widgetUris[1]}`);
    return names.join(", ").slice(0, 90);
  });

  let pieceIds: string[] = [];
  await step("search_pieces", async () => {
    const { data } = await callTool("search_pieces", { category: ["sideboard"], materials: ["walnut wood"], dimensions: { width: { max: 180 } }, price: { max: 4000 } });
    const broad = await callTool("search_pieces", { category: ["sideboard"], limit: 4 });
    pieceIds = broad.data.results.map((r: { id: string }) => r.id);
    assert(pieceIds.length >= 2, "fewer than 2 sideboards in the catalog");
    return `${data.total} matches, ${data.near_misses?.length ?? 0} near misses`;
  });
  await step("shortlist_for_brief", async () => {
    const { data } = await callTool("shortlist_for_brief", { room: "living_room", style: "warm mid-century", room_size: { length: 5.2, width: 4, unit: "m" }, budget: 15000 });
    return `${data.slots.length} slots, plan $${data.plan.total_usd}, ${data.unmet.length} unmet`;
  });
  await step("get_piece_details", async () => {
    const { data } = await callTool("get_piece_details", { piece_ids: [pieceIds[0]] });
    return `${data.pieces[0].title}, ${data.pieces[0].images.length} images`;
  });
  await step("compare_pieces", async () => {
    const { data } = await callTool("compare_pieces", { piece_ids: pieceIds.slice(0, 2), fit: { max_width: 180 } });
    return data.differences[0] ?? "no differences";
  });
  await step("list_projects", async () => {
    const { data } = await callTool("list_projects", {});
    return `${data.account.role}, ${data.projects.length} projects`;
  });
  await step("save_to_project", async () => {
    const { data } = await callTool("save_to_project", { project: "E2E check", create_if_missing: true, budget: 9000, items: [{ piece_id: pieceIds[0], room: "Living room" }] });
    assert(data.project.budget_usd === 9000, `budget ${data.project.budget_usd}`);
    ctxState.projectId = data.project.id;
    return `created ${data.created}, added ${data.added.length}, skipped ${data.skipped.length}`;
  });
  await step("get_project", async () => {
    const { data } = await callTool("get_project", { project: "e2e check" });
    return `${data.rooms.length} rooms, total $${data.project.total_usd}`;
  });
  await step("edit_project", async () => {
    const { data } = await callTool("edit_project", { project: ctxState.projectId, operations: [{ op: "set_quantity", item: pieceIds[0], quantity: 2 }, { op: "set_budget", budget: 12000 }] });
    return data.changes.map((c: { description: string }) => c.description).join("; ").slice(0, 90);
  });
  await step("get_cost_summary", async () => {
    const { data } = await callTool("get_cost_summary", { project: ctxState.projectId, currency: "EUR" });
    return `total €${data.total}, remaining ${data.remaining}`;
  });
  await step("schema error has a next step", async () => {
    const result = await rpc("tools/call", { name: "get_cost_summary", arguments: { project: ctxState.projectId, budget: "lots" } });
    const text = result.content?.[0]?.text ?? "";
    assert(result.isError && text.includes("Next: check budget"), `got ${text.slice(0, 200)}`);
    return text.split("\n").pop()!.slice(0, 90);
  });
  // The two addresses the tools point at now, then the two from before the addresses carried a hash.
  const earlier = ["ui://furniture/shortlist.html", "ui://furniture/project-board.html"];
  for (const uri of [...(ctxState.widgetUris as string[]), ...earlier]) {
    await step(`resources/read ${uri.split("/").pop()}`, async () => {
      const r = await rpc("resources/read", { uri });
      const c = r.contents[0];
      assert(c.uri === uri, `asked for ${uri}, got ${c.uri}`);
      assert(c.mimeType === "text/html;profile=mcp-app", `mimeType ${c.mimeType}`);
      assert(c.text.length > 2000, "widget HTML looks empty; run npm run build:widgets");
      assert(String(c._meta?.["openai/widgetDescription"]).startsWith("The user already sees"), "no model note for the widget");
      return `${Math.round(c.text.length / 1024)} KiB, csp ${JSON.stringify(c._meta?.ui?.csp?.resourceDomains)}`;
    });
  }
  await step("resources/list has the two widgets once", async () => {
    const r = await rpc("resources/list");
    const uris = r.resources.map((x: { uri: string }) => x.uri).sort();
    assert(JSON.stringify(uris) === JSON.stringify([...ctxState.widgetUris].sort()), `got ${uris.join(", ")}`);
    return uris.map((u: string) => u.split("/").pop()).join(", ");
  });
  await step("refresh token exchange", async () => {
    const next = await token({ grant_type: "refresh_token", refresh_token: ctxState.tokens.refresh_token, client_id: ctxState.client.client_id, resource: MCP_URL });
    assert(next.access_token && next.access_token !== ctxState.tokens.access_token, "no new access token");
    ctxState.tokens = next;
    const r = await rpc("tools/list");
    return `new token works (${r.tools.length} tools)`;
  });

  const width = Math.max(...rows.map((r) => r.step.length));
  for (const r of rows) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.step.padEnd(width)}  ${r.detail}`);
  const failed = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - failed}/${rows.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
