import { escapeHtml, nonce, type Env } from "../env";
import { TOOLS } from "../tools";
import { TOKENS_CSS } from "../ui/styles";

const PROMPTS = [
  "Find me a walnut sideboard under 180 cm wide for under $4,000",
  "Shortlist a warm mid-century living room, 520 × 400 cm, budget $15,000; the client keeps their sofa",
  "Compare the top two and tell me which one fits a 170 cm alcove",
  "Save the sideboard and the lounge chair to the Hale residence, living room",
  "Swap the coffee table in Hale residence for something in travertine and show the new total in EUR",
  "What does the dining room come to, and what is still price on request?",
];

const CSS = `
main { max-width: 760px; margin: 0 auto; padding: 48px 16px 64px; }
header p { font-size: 17px; color: var(--muted); max-width: 60ch; }
h1 { font-size: clamp(28px, 6vw, 40px); margin: 0 0 12px; }
h2 { font-size: 21px; margin: 40px 0 12px; }
.badge { display: inline-block; font-size: 12px; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 2px 10px; margin-bottom: 16px; }
.url { display: flex; gap: 8px; align-items: stretch; margin: 20px 0 4px; }
.url code { flex: 1; min-width: 0; overflow-x: auto; white-space: nowrap; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-sm); padding: 8px 12px; font-size: 14px; }
.steps { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); }
.step { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 16px; }
.step h3 { margin: 0 0 6px; font-size: 16px; } .step p { margin: 0; font-size: 14px; color: var(--muted); }
dl { margin: 0; display: grid; grid-template-columns: minmax(0, 190px) 1fr; gap: 8px 16px; }
dt { font-family: var(--font-mono); font-size: 13px; padding-top: 2px; overflow-wrap: anywhere; } dd { margin: 0; color: var(--muted); }
ul.prompts { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
ul.prompts li { background: var(--surface); border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: var(--radius-sm); padding: 10px 14px; }
footer { margin-top: 48px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 14px; color: var(--muted); display: flex; gap: 16px; flex-wrap: wrap; }
@media (max-width: 520px) { dl { grid-template-columns: 1fr; } dd { margin-bottom: 8px; } }
`;

export function landingPage(env: Env): Response {
  const n = nonce();
  const mcpUrl = escapeHtml(env.MCP_RESOURCE);
  const tools = TOOLS.map((t) => `<dt>${escapeHtml(t.name)}</dt><dd>${escapeHtml(t.description.split("\n")[0]!.split(". ")[0]!)}.</dd>`).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Furniture Sourcing MCP</title><meta name="description" content="A demo remote MCP server for furniture sourcing on a fictional catalog.">
<style nonce="${n}">${TOKENS_CSS}${CSS}</style></head><body><main>
<header><span class="badge">Demo · fictional catalog</span>
<h1>Furniture Sourcing MCP</h1>
<p>A remote MCP server that helps an AI assistant furnish a room: turn a brief into a shortlist, search by exact dimensions, compare, save to projects and total up a room. It runs on a mock catalog; every maker, gallery and listing is invented.</p>
<div class="url"><code id="mcp-url">${mcpUrl}</code><button class="btn primary" id="copy" type="button" aria-describedby="copied">Copy</button></div>
<p class="muted" id="copied" aria-live="polite"></p></header>

<h2>Connect</h2>
<div class="steps">
<div class="step"><h3>Claude</h3><p>Plugins → Connectors → Add custom connector (Settings → Connectors opens the same page). Paste the URL, then sign in on the page that opens.</p></div>
<div class="step"><h3>ChatGPT</h3><p>Plugins, Add, Add custom MCP server. Enter the URL, choose OAuth, then Connect and sign in.</p></div>
<div class="step"><h3>MCP Inspector</h3><p>Run <code>npx @modelcontextprotocol/inspector</code>, choose Streamable HTTP, paste the URL, and connect with OAuth.</p></div>
</div>
<p class="muted">Signing in asks for a role (interior designer, gallery salesperson or homeowner) and a display name, and creates a private sandbox. No password.</p>

<h2>Tools</h2><dl>${tools}</dl>

<h2>Try asking</h2><ul class="prompts">${PROMPTS.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ul>

<footer><a href="${escapeHtml(env.REPO_URL)}">Source code</a><a href="${escapeHtml(env.CATALOG_PUBLIC_URL)}">Catalog API docs</a><span>OAuth 2.1 · Streamable HTTP · MCP Apps</span></footer>
</main>
<script nonce="${n}">
const btn = document.getElementById("copy"), out = document.getElementById("copied");
btn.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(document.getElementById("mcp-url").textContent); out.textContent = "Copied."; }
  catch { out.textContent = "Select the URL and copy it."; }
});
</script></body></html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; style-src 'nonce-${n}'; script-src 'nonce-${n}'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "cache-control": "public, max-age=300",
    },
  });
}
