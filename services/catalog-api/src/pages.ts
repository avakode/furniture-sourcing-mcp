import { PIECES, imageUrl, rawMaker, rawSeller, toPiece, type RawPiece, type RawSeller } from "./catalog";
import { IMAGE_VIEWS } from "./contract";
import { COUNTRY_NAMES, labelOf } from "./vocab";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const STYLE = `
:root{color-scheme:light dark;--bg:#f6f3ee;--fg:#27231e;--mute:#7a7266;--card:#fff;--line:#e3ddd2}
@media(prefers-color-scheme:dark){:root{--bg:#1b1916;--fg:#ece6dc;--mute:#9c9487;--card:#24211d;--line:#38332c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 ui-sans-serif,system-ui,sans-serif}
main{max-width:960px;margin:0 auto;padding:32px 20px 64px}h1{font-size:1.7rem;line-height:1.2;margin:.2em 0}
h2{font-size:1.05rem;margin:2em 0 .6em}a{color:inherit}.mute{color:var(--mute)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.grid img{width:100%;height:auto;border-radius:10px;background:var(--card);display:block}
dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 18px;margin:0}dt{color:var(--mute)}dd{margin:0}
code,pre{font:13px ui-monospace,monospace;background:var(--card);border:1px solid var(--line);border-radius:6px}
code{padding:1px 5px}pre{padding:12px;overflow:auto}table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top;font-size:.92rem}
.pill{display:inline-block;border:1px solid var(--line);border-radius:99px;padding:1px 10px;font-size:.8rem;margin-right:6px}
`;

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${esc(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

export const htmlResponse = (html: string, status = 200) =>
  new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });

function money(p: RawPiece): string {
  if (!p.price) return "Price on request";
  const listing = `${p.price.currency} ${p.price.amount.toLocaleString("en-US")}`;
  return p.price.currency === "USD" || p.price_usd === null ? listing : `${listing} (about USD ${p.price_usd.toLocaleString("en-US")})`;
}
const cm = (v: number) => `${v} cm`;

export function pieceListing(p: RawPiece, base: string): string {
  const piece = toPiece(p, base);
  const d = p.dimensions_cm;
  const dims = [`W ${cm(d.width)}`, `D ${cm(d.depth)}`, `H ${cm(d.height)}`, d.seat_height ? `seat ${cm(d.seat_height)}` : "", d.diameter ? `Ø ${cm(d.diameter)}` : ""].filter(Boolean).join(" · ");
  const stock = piece.stock.status === "made_to_order" ? `Made to order, about ${piece.stock.lead_time_weeks} weeks`
    : piece.stock.status === "in_stock" ? `In stock (${piece.stock.quantity})` : labelOf(piece.stock.status);
  const s = piece.seller;
  return page(`${p.title} · Mock catalog`, `
<p class="mute"><a href="/">Mock furniture catalog</a> · ${esc(labelOf(p.category))}</p>
<h1>${esc(p.title)}</h1>
<p><span class="pill">${esc(piece.period)}</span><span class="pill">${esc(stock)}</span><span class="pill">${esc(labelOf(piece.condition))}</span></p>
<p>${esc(p.description)}</p>
<div class="grid">${IMAGE_VIEWS.map((v) => `<a href="${esc(imageUrl(base, p.id, v))}"><img loading="lazy" src="${esc(imageUrl(base, p.id, v))}" alt="${esc(p.title)}, ${v} view" width="1200" height="900"></a>`).join("")}</div>
<h2>Details</h2>
<dl>
<dt>Price</dt><dd>${esc(money(p))}</dd>
<dt>Dimensions</dt><dd>${esc(dims)}</dd>
<dt>Maker</dt><dd>${esc(piece.maker.name)} · ${esc(COUNTRY_NAMES[p.origin_country] ?? p.origin_country)}${p.year ? `, c. ${p.year}` : ""}</dd>
<dt>Materials</dt><dd>${esc(p.materials.join(", "))}${p.finish ? ` · ${esc(p.finish)} finish` : ""}</dd>
<dt>Seller</dt><dd><a href="/sellers/${esc(s.id)}">${esc(s.name)}</a> · ${esc(s.city)}, ${esc(COUNTRY_NAMES[s.country] ?? s.country)}</dd>
<dt>Ships to</dt><dd>${esc(p.ships_to.join(", "))}</dd>
<dt>Tags</dt><dd>${esc(p.tags.join(", "))}</dd>
<dt>API</dt><dd><a href="/v1/pieces/${esc(p.id)}"><code>/v1/pieces/${esc(p.id)}</code></a></dd>
</dl>
<p class="mute">Fictional listing from a demo catalog. Nothing here is for sale.</p>`);
}

export function sellerPage(s: RawSeller): string {
  const items = PIECES.filter((p) => p.seller_id === s.id && p.stock.status !== "sold");
  return page(`${s.name} · Mock catalog`, `
<p class="mute"><a href="/">Mock furniture catalog</a> · ${esc(labelOf(s.type))}</p>
<h1>${esc(s.name)}</h1>
<p class="mute">${esc(s.city)}, ${esc(COUNTRY_NAMES[s.country] ?? s.country)}${s.founded ? ` · since ${s.founded}` : ""}</p>
<p>${esc(s.about)}</p>
<h2>${items.length} listings</h2>
<table>${items.map((p) => `<tr><td><a href="/pieces/${esc(p.id)}">${esc(p.title)}</a></td><td>${esc(labelOf(p.category))}</td><td>${esc(money(p))}</td></tr>`).join("")}</table>
<p class="mute">Fictional seller from a demo catalog.</p>`);
}

export function notFoundPage(what: string): string {
  return page("Not found", `<h1>Not found</h1><p>${esc(what)}</p><p><a href="/">Back to the catalog docs</a></p>`);
}

export function docsPage(base: string, sample: RawPiece): string {
  const maker = rawMaker(sample.maker_id)?.name ?? "";
  const seller = rawSeller(sample.seller_id)?.name ?? "";
  return page("Mock furniture catalog API", `
<h1>Mock furniture catalog API</h1>
<p>A fictional furniture platform: about ${PIECES.length} pieces from invented makers and sellers, a search API, sandbox accounts with projects, and generated scale drawings. It is the backend of the furniture sourcing MCP demo. Machine-readable description: <a href="/openapi.json"><code>/openapi.json</code></a> (OpenAPI 3.1).</p>
<h2>Public routes (no key)</h2>
<table>
<tr><td><code>GET /v1/meta</code></td><td>Vocabulary, counts, currency rates, catalog version</td></tr>
<tr><td><code>GET /v1/pieces</code></td><td>Search: <code>q</code>, <code>category</code>, <code>material</code>, <code>period</code>, <code>maker</code>, <code>seller_id</code>, <code>country</code>, <code>city</code>, <code>stock</code>, <code>min_/max_width</code>, <code>depth</code>, <code>height</code>, <code>price</code>, <code>sort</code>, <code>limit</code>, <code>cursor</code></td></tr>
<tr><td><code>GET /v1/pieces?ids=a,b</code></td><td>Batch fetch, up to 20 ids; unknown ids come back in <code>missing</code></td></tr>
<tr><td><code>GET /v1/pieces/{id}</code></td><td>One piece</td></tr>
<tr><td><code>GET /v1/sellers/{id}</code></td><td>Seller profile</td></tr>
<tr><td><code>GET /images/{piece_id}/{view}.svg</code></td><td>Vector drawing: <code>front</code>, <code>side</code>, <code>detail</code>, <code>scale</code></td></tr>
<tr><td><code>GET /pieces/{id}</code></td><td>Listing page (HTML)</td></tr>
</table>
<h2>Internal routes (<code>X-Internal-Key</code>, plus <code>X-User-Id</code> for user routes)</h2>
<table>
<tr><td><code>POST /v1/users</code></td><td>Create a sandbox account from a template: designer, dealer or homeowner</td></tr>
<tr><td><code>GET /v1/me</code></td><td>The account</td></tr>
<tr><td><code>/v1/projects</code>, <code>/v1/projects/{id}</code>, <code>/v1/projects/{id}/items[/{item_id}]</code></td><td>Projects and their items. Writes accept an <code>Idempotency-Key</code> header.</td></tr>
</table>
<h2>Try it</h2>
<pre>curl '${esc(base)}/v1/pieces?q=walnut+sideboard&amp;max_width=180&amp;max_price=4000'
curl '${esc(base)}/v1/pieces/${esc(sample.id)}'
curl '${esc(base)}/v1/meta'</pre>
<p class="mute">Example piece: <a href="/pieces/${esc(sample.id)}">${esc(sample.title)}</a> by ${esc(maker)}, sold by ${esc(seller)}. Errors are <code>application/problem+json</code> with a <code>hint</code> that says what to do next.</p>`);
}
