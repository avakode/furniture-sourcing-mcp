/**
 * Demo sign-in and consent at /authorize. In production this page would hand off to the
 * platform's own login; here every approval creates a private sandbox account.
 *
 * CSRF and replay: the provider's consent transaction (beginConsent/approveConsent) binds a
 * one-time handle to this browser with a cookie, so a forged or replayed POST fails.
 */
import { AuthorizationError, type AuthRequest, type ConsentDescription } from "@cloudflare/workers-oauth-provider";
import { CatalogError, HttpCatalogClient } from "../catalog-client";
import type { User } from "../contract";
import { escapeHtml, nonce, type Env, type GrantProps } from "../env";
import { ALL_SCOPES, SCOPES, type Scope } from "../tools/types";
import { TOKENS_CSS } from "../ui/styles";
import { allow, RETRY_AFTER_SECONDS } from "./ratelimit";

export const NAME_MAX = 60;

const ROLES = {
  designer: { label: "Interior designer", line: "Two sample client projects to work in, centimetres and USD." },
  dealer: { label: "Gallery salesperson", line: "Owns one gallery's listings and a client wishlist." },
  homeowner: { label: "Homeowner", line: "One room already started, inches and USD." },
} as const;
type Role = keyof typeof ROLES;

/** Strips control characters and collapses whitespace; empty means invalid. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
}

/** form-action must allow the client's redirect origin, or browsers block the post-approval redirect. */
function redirectSource(uri: string): string {
  try {
    const u = new URL(uri);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : u.protocol;
  } catch {
    return "'none'";
  }
}

const isRole = (r: string): r is Role => Object.hasOwn(ROLES, r);

/** What the consent page shows. Kept in the form, signed, so a rejected submission can be shown again without the provider's one-time handle. */
type ConsentView = Pick<ConsentDescription, "clientName" | "clientDomain" | "redirectUri" | "redirectHost" | "redirectIsLoopback" | "scope">;

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function viewKey(env: Env) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(`consent-view:${env.INTERNAL_KEY}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function sealView(env: Env, handle: string, d: ConsentDescription): Promise<string> {
  const view: ConsentView = { clientName: d.clientName, clientDomain: d.clientDomain, redirectUri: d.redirectUri, redirectHost: d.redirectHost, redirectIsLoopback: d.redirectIsLoopback, scope: d.scope };
  const body = b64url(new TextEncoder().encode(JSON.stringify(view)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await viewKey(env), new TextEncoder().encode(`${handle}.${body}`)));
  return `${body}.${b64url(sig)}`;
}

async function openView(env: Env, handle: string, sealed: string): Promise<ConsentView | null> {
  const [body, sig] = sealed.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await viewKey(env), fromB64url(sig), new TextEncoder().encode(`${handle}.${body}`));
    return ok ? (JSON.parse(new TextDecoder().decode(fromB64url(body))) as ConsentView) : null;
  } catch {
    return null;
  }
}

function securityHeaders(styleNonce: string, redirectUri: string | null, base?: Headers): Headers {
  const headers = new Headers(base);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set(
    "content-security-policy",
    [
      "default-src 'none'",
      `style-src 'nonce-${styleNonce}'`,
      `script-src 'nonce-${styleNonce}'`,
      "img-src 'self' data:",
      `form-action 'self'${redirectUri ? ` ${redirectSource(redirectUri)}` : ""}`,
      "frame-ancestors 'none'",
      "base-uri 'none'",
    ].join("; "),
  );
  headers.set("x-frame-options", "DENY");
  headers.set("referrer-policy", "no-referrer");
  headers.set("x-content-type-options", "nosniff");
  headers.set("cache-control", "no-store");
  return headers;
}

const PAGE_CSS = `
main { max-width: 520px; margin: 0 auto; padding: 40px 16px 56px; }
.card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 24px; }
h1 { font-size: 26px; margin: 0 0 6px; }
.client { margin: 0 0 22px; color: var(--muted); }
.client strong { color: var(--ink); }
fieldset { border: 0; margin: 0 0 20px; padding: 0; }
.scopes { margin-top: 20px; }
legend { font-weight: 600; margin-bottom: 8px; }
.role { display: flex; gap: 10px; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--radius-sm); margin-bottom: 8px; cursor: pointer; }
.role:has(input:checked) { border-color: var(--accent); background: var(--surface-2); }
.role input, .scope input { margin-top: 4px; accent-color: var(--accent); }
.role span { display: block; } .role small, .scope small { color: var(--muted); display: block; }
label.field { display: block; font-weight: 600; margin-bottom: 6px; }
input[type=text] { width: 100%; min-height: 40px; padding: 0 12px; border: 1px solid var(--line); border-radius: var(--radius-sm); background: var(--bg); }
.scope { display: flex; gap: 10px; margin-bottom: 8px; }
.actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 24px; }
.note { font-size: 13px; color: var(--muted); margin-top: 18px; }
.error { color: var(--bad); margin: 0 0 16px; }
`;

function page(title: string, body: string, styleNonce: string, script = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><style nonce="${styleNonce}">${TOKENS_CSS}${PAGE_CSS}</style></head>
<body><main>${body}</main>${script ? `<script nonce="${styleNonce}">${script}</script>` : ""}</body></html>`;
}

/** Writing projects returns their names and totals, so it always comes with reading them. */
const SCOPE_SCRIPT = `const w=document.querySelector('input[value="projects:write"]'),r=document.querySelector('input[value="projects:read"]');
function sync(){if(w&&r){if(w.checked)r.checked=true;r.disabled=w.checked;}}
if(w)w.addEventListener("change",sync);sync();`;

/** Adds projects:read whenever projects:write is present. */
export function withImpliedScopes(scopes: Iterable<string>): string[] {
  const set = new Set(scopes);
  if (set.has("projects:write")) set.add("projects:read");
  return ALL_SCOPES.filter((s) => set.has(s));
}

function consentForm(d: ConsentView, handle: string, sealed: string, values: { role?: string; name?: string; scopes?: string[]; error?: string }): string {
  const requested = d.scope.filter((s): s is Scope => (ALL_SCOPES as string[]).includes(s));
  const offered = (requested.length ? withImpliedScopes(requested) : ALL_SCOPES) as Scope[];
  const checked = new Set(withImpliedScopes(values.scopes ?? offered));
  const role: Role = values.role && isRole(values.role) ? values.role : "designer";
  // A registered client's name is whatever it sent; only a metadata-document client has a domain behind it.
  const client = d.clientDomain
    ? `<strong>${escapeHtml(d.clientName || "An MCP client")}</strong> (${escapeHtml(d.clientDomain)})`
    : `An app calling itself <strong>${escapeHtml(d.clientName || "an MCP client")}</strong> (unverified)`;
  const redirect = `<strong>${escapeHtml(d.redirectHost)}</strong>${d.redirectIsLoopback ? " (an app on this computer; any local program could be listening there)" : ""}`;
  return `<div class="card">
<h1>Connect to the furniture catalog</h1>
<p class="client">${client} wants access.</p>
<p class="client">After you approve, you return to ${redirect}.</p>
${values.error ? `<p class="error" role="alert">${escapeHtml(values.error)}</p>` : ""}
<form method="post" action="/authorize">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
<input type="hidden" name="view" value="${escapeHtml(sealed)}">
<fieldset><legend>Try it as</legend>
${(Object.keys(ROLES) as Role[]).map((r) => `<label class="role"><input type="radio" name="role" value="${r}"${r === role ? " checked" : ""}><span>${ROLES[r].label}<small>${ROLES[r].line}</small></span></label>`).join("")}
</fieldset>
<label class="field" for="name">Display name</label>
<input type="text" id="name" name="name" maxlength="${NAME_MAX}" required autocomplete="nickname" placeholder="e.g. Studio Ash" value="${escapeHtml(values.name ?? "")}">
<fieldset class="scopes"><legend>Allow it to</legend>
${offered.map((s) => `<label class="scope"><input type="checkbox" name="scope" value="${s}"${checked.has(s) ? " checked" : ""}${s === "catalog:read" ? " disabled" : ""}><span>${SCOPES[s]}<small>${s}${s === "catalog:read" ? ", always on" : s === "projects:read" && offered.includes("projects:write") ? ", always on while saving is allowed" : ""}</small></span></label>`).join("")}
</fieldset>
<div class="actions"><button class="btn" type="submit" name="action" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit" name="action" value="approve">Approve</button></div>
</form>
<p class="note">This is a demo on a fictional catalog. Approving creates a private sandbox account for this connection only. No password, nothing leaves the sandbox, idle sandboxes are deleted after 30 days.</p>
</div>`;
}

function errorPage(message: string, status = 400, note = "Start the connection again from your AI app."): Response {
  const n = nonce();
  const headers = securityHeaders(n, null);
  if (status === 429) headers.set("retry-after", String(RETRY_AFTER_SECONDS));
  return new Response(page("Sign-in problem", `<div class="card"><h1>Sign-in could not continue</h1><p>${escapeHtml(message)}</p><p class="note">${escapeHtml(note)}</p></div>`, n), {
    status,
    headers,
  });
}

const tooMany = () => errorPage("Too many sign-in attempts from here.", 429, "Wait a minute, then start the connection again from your AI app.");

function authErrorResponse(error: unknown): Response {
  if (error instanceof AuthorizationError) {
    if (error.redirectTo) return new Response(null, { status: 302, headers: { location: error.redirectTo } });
    return errorPage(error.description);
  }
  if (error instanceof Error && error.name === "CimdFetchError") return errorPage("The app's client metadata document could not be loaded.");
  throw error;
}

export async function handleAuthorize(request: Request, env: Env): Promise<Response> {
  if (request.method === "GET") {
    if (!(await allow("authorize", request, env))) return tooMany();
    let authReq: AuthRequest;
    try {
      authReq = await env.OAUTH_PROVIDER.parseAuthRequest(request);
    } catch (error) {
      return authErrorResponse(error);
    }
    const description = await env.OAUTH_PROVIDER.describeConsent(authReq);
    const tx = await env.OAUTH_PROVIDER.beginConsent(authReq);
    const n = nonce();
    const sealed = await sealView(env, tx.handle, description);
    return new Response(page("Connect to the furniture catalog", consentForm(description, tx.handle, sealed, {}), n, SCOPE_SCRIPT), {
      headers: securityHeaders(n, authReq.redirectUri, tx.headers),
    });
  }
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, POST" } });

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.startsWith("application/x-www-form-urlencoded") && !contentType.startsWith("multipart/form-data")) {
    return errorPage("Unexpected form submission.");
  }
  const form = await request.formData();
  const handle = String(form.get("handle") ?? "").slice(0, 512);
  try {
    if (form.get("action") !== "approve") {
      const denied = await env.OAUTH_PROVIDER.denyConsent(request, handle, { description: "The user cancelled sign-in." });
      return new Response(null, { status: 302, headers: denied.headers });
    }
    const role = String(form.get("role") ?? "");
    const name = cleanName(form.get("name"));
    const chosen = new Set(withImpliedScopes([...form.getAll("scope").map(String), "catalog:read"]));
    if (!isRole(role) || !name) {
      // Re-render without touching the handle, so the user can fix the form and approve.
      const sealed = String(form.get("view") ?? "").slice(0, 4096);
      const view = await openView(env, handle, sealed);
      const error = !name ? "Enter a display name." : "Pick one of the three roles.";
      if (!view) return errorPage(error);
      const n = nonce();
      return new Response(page("Connect to the furniture catalog", consentForm(view, handle, sealed, { role, name, scopes: [...chosen], error }), n, SCOPE_SCRIPT), {
        status: 400,
        headers: securityHeaders(n, view.redirectUri),
      });
    }
    // Checked before the handle is consumed, so the same page can be approved again after the wait.
    if (!(await allow("approve", request, env))) return tooMany();
    const approved = await env.OAUTH_PROVIDER.approveConsent(request, handle, { scope: [...chosen] });

    const catalog = new HttpCatalogClient({ fetcher: env.CATALOG, internalKey: env.INTERNAL_KEY });
    let user: User;
    try {
      user = await catalog.createUser({ template: role, name });
    } catch (error) {
      if (error instanceof CatalogError && error.code === "limit_exceeded") {
        return errorPage(
          "The demo reached today's limit of new sandbox accounts. Existing connections keep working.",
          503,
          "New sandboxes open again after midnight UTC. Start the connection again from your AI app then.",
        );
      }
      return errorPage("The sandbox account could not be created. The catalog service may be down.", 502);
    }
    const props: GrantProps = {
      userId: user.id,
      name: user.name ?? name,
      role: user.role ?? role,
      sellerId: user.seller_id ?? null,
      units: user.units ?? (role === "homeowner" ? "in" : "cm"),
      currency: user.currency ?? "USD",
    };
    const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
      request: approved.request,
      userId: user.id,
      metadata: { role: props.role, created: new Date().toISOString() },
      scope: [...chosen],
      props,
    });
    const headers = new Headers(approved.headers);
    headers.set("location", redirectTo);
    headers.set("cache-control", "no-store");
    return new Response(null, { status: 302, headers });
  } catch (error) {
    return authErrorResponse(error);
  }
}
