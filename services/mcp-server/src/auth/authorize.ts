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

function securityHeaders(styleNonce: string, redirectUri: string | null, base?: Headers): Headers {
  const headers = new Headers(base);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set(
    "content-security-policy",
    [
      "default-src 'none'",
      `style-src 'nonce-${styleNonce}'`,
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

function page(title: string, body: string, styleNonce: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><style nonce="${styleNonce}">${TOKENS_CSS}${PAGE_CSS}</style></head>
<body><main>${body}</main></body></html>`;
}

function consentForm(d: ConsentDescription, handle: string, values: { role?: string; name?: string; scopes?: string[]; error?: string }): string {
  const requested = d.scope.filter((s): s is Scope => (ALL_SCOPES as string[]).includes(s));
  const offered = requested.length ? requested : ALL_SCOPES;
  const checked = new Set(values.scopes ?? offered);
  const role = (values.role && values.role in ROLES ? values.role : "designer") as Role;
  const client = `<strong>${escapeHtml(d.clientName || "An MCP client")}</strong>${d.clientDomain ? ` (${escapeHtml(d.clientDomain)})` : ""}`;
  const redirect = d.redirectIsLoopback ? "an app on this computer" : `<strong>${escapeHtml(d.redirectHost)}</strong>`;
  return `<div class="card">
<h1>Connect to the furniture catalog</h1>
<p class="client">${client} wants access. After you approve, you return to ${redirect}.</p>
${values.error ? `<p class="error" role="alert">${escapeHtml(values.error)}</p>` : ""}
<form method="post" action="/authorize">
<input type="hidden" name="handle" value="${escapeHtml(handle)}">
<fieldset><legend>Try it as</legend>
${(Object.keys(ROLES) as Role[]).map((r) => `<label class="role"><input type="radio" name="role" value="${r}"${r === role ? " checked" : ""}><span>${ROLES[r].label}<small>${ROLES[r].line}</small></span></label>`).join("")}
</fieldset>
<label class="field" for="name">Display name</label>
<input type="text" id="name" name="name" maxlength="${NAME_MAX}" required autocomplete="nickname" placeholder="e.g. Studio Ash" value="${escapeHtml(values.name ?? "")}">
<fieldset class="scopes"><legend>Allow it to</legend>
${offered.map((s) => `<label class="scope"><input type="checkbox" name="scope" value="${s}"${checked.has(s) ? " checked" : ""}${s === "catalog:read" ? " disabled" : ""}><span>${SCOPES[s]}<small>${s}${s === "catalog:read" ? ", always on" : ""}</small></span></label>`).join("")}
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
    return new Response(page("Connect to the furniture catalog", consentForm(description, tx.handle, {}), n), {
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
    const chosen = new Set(form.getAll("scope").map(String).filter((s) => (ALL_SCOPES as string[]).includes(s)));
    chosen.add("catalog:read");
    if (!(role in ROLES) || !name) {
      return errorPage(!name ? "Enter a display name." : "Pick one of the three roles.");
    }
    // Checked before the handle is consumed, so the same page can be approved again after the wait.
    if (!(await allow("approve", request, env))) return tooMany();
    const approved = await env.OAUTH_PROVIDER.approveConsent(request, handle, { scope: [...chosen] });

    const catalog = new HttpCatalogClient({ fetcher: env.CATALOG, internalKey: env.INTERNAL_KEY });
    let user: User;
    try {
      user = await catalog.createUser({ template: role as Role, name });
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
      role: user.role ?? (role as Role),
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
