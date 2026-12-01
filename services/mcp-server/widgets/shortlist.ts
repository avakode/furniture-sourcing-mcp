/** Shortlist carousel for search_pieces and shortlist_for_brief. */
import type { App } from "@modelcontextprotocol/ext-apps";
import { callTool, connect, h, injectStyles, money, pieceImage, tellModel, type ToolResultLike } from "./shared";

type Card = {
  id: string; title: string; maker: string; period: string; dimensions: string; width_cm: number; height_cm: number;
  price_label: string; availability: string; availability_label: string; image_url: string; url: string;
};
type Group = { label: string; note?: string; cards: Card[] };
type Project = { id: string; name: string };

injectStyles(`
body { margin: 0; padding: 12px 0 8px; }
.group { margin-bottom: 18px; }
.group h2 { font-size: 15px; margin: 0 16px 8px; font-family: var(--font); font-weight: 600; text-transform: capitalize; }
.group h2 small { font-weight: 400; text-transform: none; margin-left: 6px; }
.row { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(220px, 260px); gap: 12px; overflow-x: auto;
  scroll-snap-type: x mandatory; padding: 2px 16px 8px; scrollbar-width: thin; }
.card { scroll-snap-align: start; border-radius: var(--radius); padding: 10px; display: flex; flex-direction: column; gap: 6px; }
.card h3 { font-size: 15px; margin: 2px 0 0; line-height: 1.3; }
.card .meta { font-size: 13px; }
.card .price { font-weight: 600; }
.actions { display: flex; gap: 8px; align-items: center; margin-top: auto; padding-top: 4px; flex-wrap: wrap; }
.actions label { display: inline-flex; gap: 6px; align-items: center; font-size: 13px; cursor: pointer; }
.actions input { accent-color: var(--accent); width: 16px; height: 16px; }
.save { display: grid; gap: 6px; padding: 8px; border-radius: var(--radius-sm); background: var(--surface-2); }
.save select, .save input { min-height: 32px; border: 1px solid var(--line); border-radius: var(--radius-sm); background: var(--surface); padding: 0 8px; width: 100%; }
.bar { position: sticky; bottom: 0; display: flex; gap: 10px; align-items: center; justify-content: space-between;
  padding: 8px 16px; background: var(--color-background-primary, var(--bg)); border-top: 1px solid var(--line); }
.compare { margin: 8px 16px 0; padding: 12px; border-radius: var(--radius); overflow-x: auto; }
.compare table { border-collapse: collapse; width: 100%; font-size: 13px; min-width: 420px; }
.compare th, .compare td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
.compare th { font-weight: 600; white-space: nowrap; }
.compare ul { margin: 10px 0 0; padding-left: 18px; }
.empty { padding: 16px; }
`);

const root = h("main", { "aria-label": "Shortlist" });
document.body.append(root);
let app: App;
let projects: Project[] | null = null;
const selected = new Set<string>();

function groupsFrom(data: Record<string, any>): Group[] {
  if (Array.isArray(data.slots)) {
    return data.slots.map((s: any) => ({ label: `${s.need.category.replace(/_/g, " ")}${s.need.quantity > 1 ? ` ×${s.need.quantity}` : ""}`, note: s.budget_share_usd ? `share ${money(s.budget_share_usd)}` : undefined, cards: s.options }));
  }
  if (Array.isArray(data.results)) return [{ label: `${data.results.length} of ${data.total}`, cards: data.results }];
  return [];
}

async function loadProjects(): Promise<Project[]> {
  if (projects) return projects;
  const res = await callTool(app, "list_projects", {});
  projects = ((res.structuredContent?.projects as Project[]) ?? []).map((p) => ({ id: p.id, name: p.name }));
  return projects;
}

function savePanel(card: Card, holder: HTMLElement) {
  const status = h("div", { class: "status", role: "status" }, "Loading projects…");
  const panel = h("div", { class: "save" }, status);
  holder.replaceChildren(panel);
  loadProjects().then((list) => {
    const select = h("select", { "aria-label": "Project" },
      ...list.map((p) => h("option", { value: p.id }, p.name)),
      h("option", { value: "__new" }, "New project…"));
    const newName = h("input", { type: "text", "aria-label": "New project name", placeholder: "New project name", maxlength: 120, hidden: list.length > 0 });
    if (!list.length) select.value = "__new";
    select.addEventListener("change", () => { newName.hidden = select.value !== "__new"; });
    const room = h("input", { type: "text", "aria-label": "Room", placeholder: "Room (e.g. Living room)", maxlength: 60 });
    const go = h("button", { class: "btn primary", type: "button" }, "Save");
    go.addEventListener("click", async () => {
      // Project ids, not names: two projects may share a name.
      const name = select.value === "__new" ? newName.value.trim() : select.value;
      if (!name) { status.textContent = "Enter a project name."; status.className = "status error"; return; }
      go.disabled = true;
      status.className = "status"; status.textContent = "Saving…";
      try {
        const res = await callTool(app, "save_to_project", { project: name, create_if_missing: select.value === "__new", items: [{ piece_id: card.id, ...(room.value.trim() ? { room: room.value.trim() } : {}) }] });
        const s = res.structuredContent as any;
        status.textContent = s.skipped.length ? `Not saved: ${s.skipped[0].reason}` : `Saved to ${s.project.name}.`;
        if (select.value === "__new") projects = null;
        await tellModel(app, `The user saved ${card.title} (${card.id}) to project "${s.project.name}" from the shortlist widget.`);
      } catch (e) {
        status.className = "status error"; status.textContent = (e as Error).message;
      } finally { go.disabled = false; }
    });
    status.textContent = "";
    panel.replaceChildren(select, newName, room, go, status);
    select.focus();
  }).catch((e: Error) => { status.className = "status error"; status.textContent = e.message; });
}

function cardView(card: Card): HTMLElement {
  const saveHolder = h("div");
  const check = h("input", { type: "checkbox", "aria-label": `Compare ${card.title}` }) as HTMLInputElement;
  check.checked = selected.has(card.id);
  check.addEventListener("change", () => {
    if (check.checked) { if (selected.size >= 4) { check.checked = false; return; } selected.add(card.id); } else selected.delete(card.id);
    renderBar();
  });
  return h("article", { class: "card surface" },
    pieceImage(card.image_url, card.width_cm, card.height_cm, card.title),
    h("h3", {}, card.title),
    h("div", { class: "meta muted" }, `${card.maker} · ${card.period}`),
    h("div", { class: "meta" }, card.dimensions),
    h("div", { class: "meta" }, h("span", { class: "price" }, card.price_label), " ", h("span", { class: `badge ${card.availability}` }, card.availability_label)),
    h("div", { class: "actions" },
      h("button", { class: "btn", type: "button", onclick: () => savePanel(card, saveHolder) }, "Save to project"),
      h("label", {}, check, "Compare")),
    saveHolder,
  );
}

const bar = h("div", { class: "bar", hidden: true });
const compareBox = h("section", { class: "compare surface", hidden: true, "aria-live": "polite" });

function renderBar() {
  bar.hidden = selected.size === 0;
  const btn = h("button", { class: "btn primary", type: "button", disabled: selected.size < 2 }, `Compare ${selected.size}`);
  btn.addEventListener("click", runCompare);
  bar.replaceChildren(h("span", { class: "muted" }, selected.size < 2 ? "Pick 2 to 4 pieces" : `${selected.size} selected`),
    h("span", {}, h("button", { class: "btn", type: "button", onclick: () => { selected.clear(); render(lastData); } }, "Clear"), " ", btn));
}

async function runCompare() {
  compareBox.hidden = false;
  compareBox.replaceChildren(h("div", { class: "status" }, "Comparing…"));
  try {
    const res = await callTool(app, "compare_pieces", { piece_ids: [...selected] });
    const s = res.structuredContent as any;
    const fields: [string, (r: any) => string][] = [
      ["Size", (r) => r.dimensions], ["Price", (r) => r.price_label], ["Availability", (r) => r.availability],
      ["Materials", (r) => r.materials.join(", ")], ["Period", (r) => r.period], ["Condition", (r) => r.condition], ["Seller", (r) => r.location],
    ];
    const table = h("table", {},
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, h("span", { class: "visually-hidden" }, "Field")), ...s.rows.map((r: any) => h("th", { scope: "col" }, `${r.label}. ${r.title}`)))),
      h("tbody", {}, ...fields.map(([name, get]) => h("tr", {}, h("th", { scope: "row" }, name), ...s.rows.map((r: any) => h("td", {}, get(r)))))));
    compareBox.replaceChildren(table, h("ul", {}, ...s.differences.map((d: string) => h("li", {}, d))),
      h("button", { class: "btn", type: "button", onclick: () => { compareBox.hidden = true; } }, "Close comparison"));
  } catch (e) {
    compareBox.replaceChildren(h("div", { class: "status error" }, (e as Error).message));
  }
}

let lastData: Record<string, any> = {};
function render(data: Record<string, any>) {
  lastData = data;
  const groups = groupsFrom(data);
  if (!groups.some((g) => g.cards.length)) {
    root.replaceChildren(h("p", { class: "empty muted" }, "No pieces to show. The assistant's reply lists near misses and next steps."), compareBox);
    return;
  }
  root.replaceChildren(
    ...groups.map((g) => h("section", { class: "group", "aria-label": g.label },
      h("h2", {}, g.label, g.note ? h("small", { class: "muted" }, g.note) : null),
      g.cards.length ? h("div", { class: "row", tabindex: 0, role: "list" }, ...g.cards.map((c) => { const el = cardView(c); el.setAttribute("role", "listitem"); return el; }))
        : h("p", { class: "muted empty" }, "No options within the limits."))),
    compareBox, bar,
  );
  renderBar();
}

connect("furniture-shortlist", (result: ToolResultLike) => {
  if (result.structuredContent) render(result.structuredContent);
}).then((a) => { app = a; });
