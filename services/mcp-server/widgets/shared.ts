/** Shared widget plumbing: host connection, theme, DOM helpers and the drawn image fallback. */
import { App, applyDocumentTheme, applyHostStyleVariables, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { TOKENS_CSS } from "../src/ui/styles";

/**
 * Host variables win when the host provides them; our tokens are the fallback.
 *
 * Hosts do not size the frame the same way. The MCP Apps SDK reports the height of the html element. In
 * ChatGPT the frame ended up as tall as the root element, and the spacing that sat outside it was cut off.
 * So body has no spacing of its own, each widget puts its outer padding on main, and main keeps its
 * children's margins inside (flow-root): every way of measuring gives the same height.
 */
const BRIDGE_CSS = `
/* Rules below set display on elements that are toggled with the hidden attribute; keep hidden winning. */
[hidden] { display: none !important; }
body { margin: 0; padding: 0; }
main { display: flow-root; }
body { background: var(--color-background-primary, var(--bg)); color: var(--color-text-primary, var(--ink));
  font-family: var(--font-sans, var(--font)); font-size: 14px; }
.muted { color: var(--color-text-secondary, var(--muted)); }
.surface { background: var(--color-background-secondary, var(--surface)); border: 1px solid var(--color-border-primary, var(--line)); }
.badge { display: inline-block; font-size: 12px; padding: 1px 8px; border-radius: 999px; border: 1px solid currentColor; white-space: nowrap; }
.badge.in_stock { color: var(--ok); } .badge.made_to_order { color: var(--muted); } .badge.on_hold { color: var(--warn); } .badge.sold, .badge.removed { color: var(--bad); }
.status { min-height: 20px; font-size: 13px; }
.status.error { color: var(--bad); }
.thumb { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: contain; background: var(--surface-2); border-radius: var(--radius-sm); }
button.icon { min-width: 32px; min-height: 32px; padding: 0 8px; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
`;

export function injectStyles(css: string): void {
  const style = document.createElement("style");
  style.textContent = TOKENS_CSS + BRIDGE_CSS + css;
  document.head.appendChild(style);
}

type Attrs = Record<string, string | number | boolean | EventListener | undefined>;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === "function") el.addEventListener(k.replace(/^on/, ""), v);
    else if (k === "class") el.className = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** A plain outline of the piece's proportions, used when the image cannot load. */
export function fallbackDrawing(widthCm: number, heightCm: number, label: string): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 400 300");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  svg.classList.add("thumb");
  const scale = Math.min(320 / Math.max(widthCm, 1), 200 / Math.max(heightCm, 1));
  const w = Math.max(widthCm * scale, 20), hgt = Math.max(heightCm * scale, 8);
  const rect = document.createElementNS(ns, "rect");
  Object.entries({ x: (400 - w) / 2, y: 250 - hgt, width: w, height: hgt, rx: 4, fill: "none", stroke: "currentColor", "stroke-width": 2, opacity: 0.55 })
    .forEach(([k, v]) => rect.setAttribute(k, String(v)));
  const floor = document.createElementNS(ns, "line");
  Object.entries({ x1: 30, x2: 370, y1: 251, y2: 251, stroke: "currentColor", "stroke-width": 1, opacity: 0.3 }).forEach(([k, v]) => floor.setAttribute(k, String(v)));
  svg.append(floor, rect);
  return svg;
}

export function pieceImage(url: string, widthCm: number, heightCm: number, title: string): HTMLElement | SVGSVGElement {
  if (!url) return fallbackDrawing(widthCm, heightCm, title);
  const img = h("img", { class: "thumb", src: url, alt: `Drawing of ${title}`, loading: "lazy", decoding: "async" });
  img.addEventListener("error", () => img.replaceWith(fallbackDrawing(widthCm, heightCm, title)), { once: true });
  return img;
}

export const money = (usd: number | null) => (usd === null ? "Price on request" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(usd));

function applyHost(ctx: McpUiHostContext | undefined) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

export type ToolResultLike = { structuredContent?: Record<string, unknown>; content?: { type: string; text?: string }[]; isError?: boolean };

export async function connect(name: string, onResult: (r: ToolResultLike) => void): Promise<App> {
  const app = new App({ name, version: "0.1.0" });
  app.ontoolresult = (params) => onResult(params as ToolResultLike);
  app.onhostcontextchanged = (ctx) => applyHost(ctx as McpUiHostContext);
  await app.connect();
  applyHost(app.getHostContext());
  return app;
}

export async function callTool(app: App, name: string, args: Record<string, unknown>): Promise<ToolResultLike> {
  const res = (await app.callServerTool({ name, arguments: args })) as ToolResultLike;
  if (res.isError) throw new Error(res.content?.find((c) => c.type === "text")?.text ?? `${name} failed`);
  return res;
}

export async function tellModel(app: App, text: string): Promise<void> {
  try {
    await app.updateModelContext({ content: [{ type: "text", text }] });
  } catch {
    // Hosts without model-context updates still see the change on the next tool call.
  }
}
