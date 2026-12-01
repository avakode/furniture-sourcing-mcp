/** Project board for get_project: rooms as columns, budget bar, quantity and remove controls. */
import type { App } from "@modelcontextprotocol/ext-apps";
import { callTool, connect, h, injectStyles, money, pieceImage, tellModel, type ToolResultLike } from "./shared";

type Item = {
  item_id: string; piece_id: string; title: string; maker: string; quantity: number; line_usd: number | null;
  price_label: string; availability: string; availability_label: string; dimensions: string; image_url: string; note: string | null;
};
type Detail = {
  project: { id: string; name: string; client: string | null; items: number; total_usd: number; budget_usd: number | null; remaining_usd: number | null };
  rooms: { name: string; subtotal_usd: number; items: Item[] }[];
  warnings: string[];
};

injectStyles(`
body { margin: 0; padding: 12px 16px; }
header { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: baseline; justify-content: space-between; margin-bottom: 10px; }
header h1 { font-size: 19px; margin: 0; }
.budget { margin: 4px 0 14px; }
.track { height: 8px; border-radius: 999px; background: var(--surface-2); overflow: hidden; }
.fill { height: 100%; background: var(--accent); border-radius: 999px; transition: width .25s ease; }
.fill.over { background: var(--bad); }
.budget p { margin: 6px 0 0; font-size: 13px; }
.columns { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(240px, 1fr); gap: 12px; overflow-x: auto; padding-bottom: 6px; }
@media (max-width: 520px) { .columns { grid-auto-flow: row; grid-auto-columns: auto; } }
.room { border-radius: var(--radius); padding: 10px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.room h2 { font-size: 15px; margin: 0; font-family: var(--font); display: flex; justify-content: space-between; gap: 8px; }
.item { display: grid; grid-template-columns: 72px 1fr; gap: 10px; padding: 8px; border-radius: var(--radius-sm); background: var(--color-background-primary, var(--bg)); }
.item .thumb { width: 72px; }
.item h3 { font-size: 14px; margin: 0; line-height: 1.3; }
.item .meta { font-size: 12px; }
.controls { display: flex; gap: 6px; align-items: center; margin-top: 6px; flex-wrap: wrap; }
.qty { display: inline-flex; align-items: center; border: 1px solid var(--line); border-radius: var(--radius-sm); }
.qty button { border: 0; background: none; min-width: 30px; min-height: 30px; cursor: pointer; }
.qty output { min-width: 22px; text-align: center; font-variant-numeric: tabular-nums; }
.remove { min-height: 30px; font-size: 13px; }
.remove.confirm { border-color: var(--bad); color: var(--bad); }
.warnings { margin: 14px 0 0; padding: 10px 12px 10px 28px; border-radius: var(--radius-sm); font-size: 13px; }
.warnings li { margin: 2px 0; }
`);

const root = h("main", { "aria-label": "Project board" });
const status = h("div", { class: "status", role: "status", "aria-live": "polite" });
document.body.append(root);
let app: App;
let current: Detail | null = null;
let busy = false;

async function edit(operation: Record<string, unknown>, summary: string) {
  if (!current || busy) return;
  busy = true;
  status.className = "status"; status.textContent = "Updating…";
  try {
    await callTool(app, "edit_project", { project: current.project.id, operations: [operation] });
    const fresh = await callTool(app, "get_project", { project: current.project.id });
    render(fresh.structuredContent as unknown as Detail);
    status.textContent = summary;
    await tellModel(app, `In the project board the user changed "${current.project.name}": ${summary}`);
  } catch (e) {
    status.className = "status error"; status.textContent = (e as Error).message;
  } finally { busy = false; }
}

function itemView(item: Item): HTMLElement {
  const dec = h("button", { type: "button", "aria-label": `Fewer ${item.title}`, disabled: item.quantity <= 1 }, "−");
  const inc = h("button", { type: "button", "aria-label": `More ${item.title}`, disabled: item.quantity >= 99 }, "+");
  dec.addEventListener("click", () => edit({ op: "set_quantity", item: item.item_id, quantity: item.quantity - 1 }, `${item.title} quantity ${item.quantity - 1}`));
  inc.addEventListener("click", () => edit({ op: "set_quantity", item: item.item_id, quantity: item.quantity + 1 }, `${item.title} quantity ${item.quantity + 1}`));
  const remove = h("button", { class: "btn remove", type: "button" }, "Remove");
  let armed = false;
  remove.addEventListener("click", () => {
    if (!armed) { armed = true; remove.textContent = "Confirm remove"; remove.classList.add("confirm"); return; }
    edit({ op: "remove", item: item.item_id }, `removed ${item.title}`);
  });
  remove.addEventListener("blur", () => { armed = false; remove.textContent = "Remove"; remove.classList.remove("confirm"); });
  return h("article", { class: "item" },
    pieceImage(item.image_url, 100, 70, item.title),
    h("div", {},
      h("h3", {}, item.title),
      h("div", { class: "meta muted" }, item.maker),
      h("div", { class: "meta" }, `${item.price_label}${item.quantity > 1 && item.line_usd !== null ? ` · ${money(item.line_usd)} total` : ""}`),
      h("div", { class: "meta" }, h("span", { class: `badge ${item.availability}` }, item.availability_label)),
      item.note ? h("div", { class: "meta muted" }, `“${item.note}”`) : null,
      h("div", { class: "controls" }, h("span", { class: "qty", role: "group", "aria-label": "Quantity" }, dec, h("output", {}, String(item.quantity)), inc), remove)));
}

function fillBar(pct: number, over: boolean): HTMLElement {
  const fill = h("div", { class: `fill${over ? " over" : ""}` });
  fill.style.width = `${pct}%`;
  return fill;
}

function render(d: Detail) {
  current = d;
  const p = d.project;
  const pct = p.budget_usd ? Math.min(100, Math.round((p.total_usd / p.budget_usd) * 100)) : 0;
  const over = p.budget_usd !== null && p.total_usd > p.budget_usd;
  root.replaceChildren(
    h("header", {}, h("h1", {}, p.name), h("span", { class: "muted" }, `${p.client ? `${p.client} · ` : ""}${p.items} items`)),
    h("section", { class: "budget", "aria-label": "Budget" },
      p.budget_usd !== null
        ? h("div", { class: "track", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct, "aria-label": "Budget used" },
            fillBar(pct, over))
        : null,
      h("p", {}, h("strong", {}, money(p.total_usd)),
        p.budget_usd !== null ? ` of ${money(p.budget_usd)} · ${over ? `over by ${money(p.total_usd - p.budget_usd)}` : `${money(p.remaining_usd ?? 0)} left`}` : " · no budget set")),
    d.rooms.length
      ? h("div", { class: "columns" }, ...d.rooms.map((r) => h("section", { class: "room surface", "aria-label": r.name },
          h("h2", {}, h("span", {}, r.name), h("span", { class: "muted" }, money(r.subtotal_usd))), ...r.items.map(itemView))))
      : h("p", { class: "muted" }, "No items yet. Ask the assistant to save pieces to this project."),
    d.warnings.length ? h("ul", { class: "warnings surface", "aria-label": "Warnings" }, ...d.warnings.map((w) => h("li", {}, w))) : "",
    status,
  );
}

connect("furniture-project-board", (result: ToolResultLike) => {
  if (result.structuredContent && "rooms" in result.structuredContent) render(result.structuredContent as unknown as Detail);
}).then((a) => { app = a; });
