import * as z from "zod";
import { CatalogError } from "../catalog-client";
import { LIMITS, type Project, type ProjectItem, type ProjectSummary } from "../contract";
import { availabilityLabel, count, displayNote, formatDimensions, formatMoney, imageUrl, priceLabel, toUsd, userMoney, type Rates } from "./format";
import { budgetSchema, currencySchema, pieceIdSchema, readBudget } from "./schemas";
import { defineTool, ToolError, type ToolContext } from "./types";
import { levenshtein } from "./vocab";

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const LONG_LEAD_WEEKS = 12;

export const projectRefSchema = z.string().min(1).max(120).describe('Project id, or its name; a close name such as "hale" for "Hale residence" also works when it matches exactly one project');

export type Resolved = { summary: ProjectSummary; note?: string };

function listNames(projects: ProjectSummary[]): string {
  return projects.length ? projects.map((p) => `"${p.name}" (${p.id})`).join(", ") : "none yet";
}

/**
 * Finds a project by id, exact name, or one unambiguous close name. With `exactOnly` (save_to_project
 * with create_if_missing) a close name does not count, so "Hall" creates "Hall" instead of landing in "Hale residence".
 */
export async function resolveProject(ctx: ToolContext, ref: string, opts: { exactOnly?: boolean } = {}): Promise<{ match: Resolved | null; projects: ProjectSummary[] }> {
  const { items: projects } = await ctx.catalog.listProjects();
  const byId = projects.find((p) => p.id === ref.trim());
  if (byId) return { match: { summary: byId }, projects };
  const needle = fold(ref);
  const exact = projects.find((p) => fold(p.name) === needle);
  if (exact) return { match: { summary: exact }, projects };
  if (opts.exactOnly) return { match: null, projects };
  const tokens = needle.split(" ").filter(Boolean);
  const close = projects.filter((p) => {
    const name = fold(p.name);
    return (
      name.includes(needle) || needle.includes(name) ||
      levenshtein(name, needle) <= Math.max(2, Math.floor(needle.length * 0.25)) ||
      tokens.every((t) => name.split(" ").some((w) => w.startsWith(t) || levenshtein(w, t) <= 1))
    );
  });
  if (close.length === 1) return { match: { summary: close[0]!, note: `Matched "${ref}" to project "${close[0]!.name}".` }, projects };
  if (close.length > 1) {
    throw new ToolError(`"${ref}" matches several projects: ${listNames(close)}.`, "Call again with the project id.");
  }
  return { match: null, projects };
}

export async function requireProject(ctx: ToolContext, ref: string): Promise<Resolved> {
  const { match, projects } = await resolveProject(ctx, ref);
  if (match) return match;
  throw new ToolError(`No project named "${ref}". Your projects: ${listNames(projects)}.`, "Call list_projects, or use save_to_project with create_if_missing: true to create it.");
}

export const projectSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  client: z.string().nullable(),
  items: z.number(),
  rooms: z.array(z.string()),
  total_usd: z.number(),
  budget_usd: z.number().nullable(),
  remaining_usd: z.number().nullable(),
  price_on_request_count: z.number(),
  updated_at: z.string(),
});

export function summaryOut(p: ProjectSummary): z.infer<typeof projectSummarySchema> {
  return {
    id: p.id, name: p.name, client: p.client, items: p.item_count, rooms: p.rooms, total_usd: p.total_usd,
    budget_usd: p.budget_usd, remaining_usd: p.budget_usd === null ? null : p.budget_usd - p.total_usd,
    price_on_request_count: p.price_on_request_count, updated_at: p.updated_at,
  };
}

function summaryLine(p: ProjectSummary, ctx: ToolContext, rates: Rates): string {
  const budget = p.budget_usd === null ? "no budget" : `budget ${userMoney(p.budget_usd, ctx.user, rates)}`;
  const por = p.price_on_request_count ? `, ${p.price_on_request_count} price on request` : "";
  return `${p.name}${p.client ? ` (client: ${p.client})` : ""} · ${count(p.item_count, "item")} in ${count(p.rooms.length, "room")} · ${userMoney(p.total_usd, ctx.user, rates)}${por} · ${budget} · id ${p.id}`;
}

export const listProjects = defineTool({
  name: "list_projects",
  title: "List projects",
  description: [
    "The signed-in user's account (name, role, units, currency) and their projects with item counts, rooms, totals and budgets.",
    "Call it first when the user mentions a project or client, to get exact names and ids for get_project, save_to_project and edit_project. Takes no input.",
  ].join("\n"),
  inputSchema: z.object({}),
  outputSchema: z.object({
    account: z.object({ name: z.string(), role: z.string(), units: z.string(), currency: z.string() }),
    projects: z.array(projectSummarySchema),
  }),
  annotations: { readOnlyHint: true, openWorldHint: false },
  scopes: ["projects:read"],
  async handler(_input, ctx) {
    const [{ items }, meta] = await Promise.all([ctx.catalog.listProjects(), ctx.catalog.meta()]);
    const account = { name: ctx.user.name, role: ctx.user.role, units: ctx.user.units, currency: ctx.user.currency };
    const lines = [`${account.name} · ${account.role} · ${account.units}, ${account.currency}`];
    lines.push(items.length ? `${count(items.length, "project")}:` : "No projects yet. save_to_project with create_if_missing: true creates one.");
    for (const p of items) lines.push(`- ${summaryLine(p, ctx, meta.currency_rates)}`);
    return { text: lines.join("\n"), structured: { account, projects: items.map(summaryOut) } };
  },
});

const boardItemSchema = z.object({
  item_id: z.string(),
  piece_id: z.string(),
  title: z.string(),
  maker: z.string(),
  quantity: z.number(),
  unit_price_usd: z.number().nullable(),
  line_usd: z.number().nullable(),
  price_label: z.string(),
  availability: z.string(),
  availability_label: z.string(),
  dimensions: z.string(),
  image_url: z.string(),
  note: z.string().nullable(),
});

const projectDetailSchema = z.object({
  project: projectSummarySchema,
  rooms: z.array(z.object({ name: z.string(), subtotal_usd: z.number(), items: z.array(boardItemSchema) })),
  warnings: z.array(z.string()),
  note: z.string().optional(),
});
export type ProjectDetail = z.infer<typeof projectDetailSchema>;

function itemTitle(item: ProjectItem) {
  return item.piece?.title ?? `removed piece ${item.piece_id}`;
}

export function projectDetail(project: Project, ctx: ToolContext): ProjectDetail {
  const rooms = new Map<string, ProjectDetail["rooms"][number]>();
  const warnings: string[] = [];
  for (const item of project.items) {
    const room = rooms.get(item.room) ?? { name: item.room, subtotal_usd: 0, items: [] };
    rooms.set(item.room, room);
    const p = item.piece;
    const unit = p?.price_usd ?? null;
    const line = unit === null ? null : unit * item.quantity;
    if (line !== null) room.subtotal_usd += line;
    room.items.push({
      item_id: item.id, piece_id: item.piece_id, title: itemTitle(item), maker: p?.maker.name ?? "",
      quantity: item.quantity, unit_price_usd: unit, line_usd: line,
      price_label: p ? priceLabel(p) : "Not in the catalog",
      availability: p?.stock.status ?? "removed", availability_label: p ? availabilityLabel(p.stock) : "Removed from the catalog",
      dimensions: p ? formatDimensions(p.dimensions_cm) : "", image_url: p ? imageUrl(p, ctx.config) : "", note: item.note,
    });
    if (!p) warnings.push(`Item ${item.id} (${item.piece_id}, ${item.room}) is no longer in the catalog: remove or swap it.`);
    else if (p.stock.status === "sold") warnings.push(`${p.title} (${item.room}) is sold: swap it with edit_project.`);
    else if (p.stock.status === "on_hold") warnings.push(`${p.title} (${item.room}) is on hold for another buyer.`);
    else if ((p.stock.lead_time_weeks ?? 0) >= LONG_LEAD_WEEKS) warnings.push(`${p.title} (${item.room}) has a ${p.stock.lead_time_weeks}-week lead time.`);
    if (p && p.price_usd === null) warnings.push(`${p.title} (${item.room}) is price on request and not in the total.`);
  }
  if (project.budget_usd !== null && project.total_usd > project.budget_usd) {
    warnings.push(`Over budget by ${formatMoney(project.total_usd - project.budget_usd, "USD")}.`);
  }
  return { project: summaryOut(project), rooms: [...rooms.values()], warnings };
}

function projectText(d: ProjectDetail, ctx: ToolContext, rates: Rates): string {
  const p = d.project;
  const lines = [
    `${p.name}${p.client ? ` (client: ${p.client})` : ""} · ${count(p.items, "item")} · total ${userMoney(p.total_usd, ctx.user, rates)}` +
      (p.budget_usd !== null ? ` of ${userMoney(p.budget_usd, ctx.user, rates)} (${p.remaining_usd! >= 0 ? "remaining" : "over by"} ${userMoney(Math.abs(p.remaining_usd!), ctx.user, rates)})` : " · no budget") +
      ` · id ${p.id}`,
  ];
  for (const room of d.rooms) {
    lines.push(`${room.name} · ${userMoney(room.subtotal_usd, ctx.user, rates)}`);
    for (const it of room.items) {
      lines.push(`- ${it.title}${it.quantity > 1 ? ` ×${it.quantity}` : ""} · ${it.price_label} · ${it.availability_label} · item ${it.item_id}${it.note ? ` · "${it.note}"` : ""}`);
    }
  }
  if (d.warnings.length) lines.push("Warnings:", ...d.warnings.map((w) => `- ${w}`));
  return lines.join("\n");
}

export const getProject = defineTool({
  name: "get_project",
  title: "Get project",
  description: [
    "One project grouped by room: every item with price, quantity and availability, room subtotals, total, budget and what remains, and `warnings` (sold or on hold since saved, long lead times, price on request, over budget).",
    "Use it to review a project before editing it or presenting it to a client. For totals in another currency or for one room only, use get_cost_summary.",
    'Example: { "project": "Hale residence" }',
  ].join("\n"),
  inputSchema: z.object({ project: projectRefSchema }),
  outputSchema: projectDetailSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  scopes: ["projects:read"],
  widget: "board",
  async handler(input, ctx) {
    const resolved = await requireProject(ctx, input.project);
    const [project, meta] = await Promise.all([ctx.catalog.getProject(resolved.summary.id), ctx.catalog.meta()]);
    const detail = projectDetail(project, ctx);
    if (resolved.note) detail.note = resolved.note;
    const note = displayNote("a project board (rooms as columns, items with price and quantity, subtotals, budget bar)", "give the total against the budget, what remains and any warnings.");
    return { text: [resolved.note, projectText(detail, ctx, meta.currency_rates), note].filter(Boolean).join("\n"), structured: detail };
  },
});

const saveItemSchema = z.object({
  piece_id: pieceIdSchema,
  room: z.string().min(1).max(60).optional().describe('Room label, free text, e.g. "Living room". Default "General".'),
  quantity: z.number().int().min(1).max(LIMITS.quantity_max).optional().describe("Default 1"),
  note: z.string().max(500).optional(),
});

export const saveToProject = defineTool({
  name: "save_to_project",
  title: "Save to project",
  description: [
    "Save 1–20 pieces to a project (a client bundle or a wishlist), optionally creating the project. Saving the same piece to the same room again updates that item instead of duplicating it, so retrying is safe.",
    "Use it when the user wants to keep pieces. To swap, remove, move or re-quantify items already saved, use edit_project.",
    "Returns the updated project summary and what changed: `added`, `updated`, and `skipped` with the reason (e.g. sold, not in the catalog).",
    'Example: { "project": "Hale residence", "items": [{ "piece_id": "pc_7k2m9q4x", "room": "Living room" }] }',
  ].join("\n"),
  inputSchema: z.object({
    project: projectRefSchema,
    create_if_missing: z.boolean().optional().describe("Create the project with this name unless the id or the exact name (case-insensitive) exists; close names do not count. Default false."),
    items: z.array(saveItemSchema).min(1).max(20),
    client: z.string().max(120).optional().describe("Client name, only used when a new project is created"),
    budget: budgetSchema("Budget, only used when a new project is created").optional(),
  }),
  outputSchema: z.object({
    project: projectSummarySchema,
    created: z.boolean(),
    added: z.array(z.object({ item_id: z.string(), piece_id: z.string(), title: z.string(), room: z.string(), quantity: z.number() })),
    updated: z.array(z.object({ item_id: z.string(), piece_id: z.string(), title: z.string(), room: z.string(), quantity: z.number() })),
    skipped: z.array(z.object({ piece_id: z.string(), reason: z.string() })),
    note: z.string().optional(),
  }),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  scopes: ["projects:write"],
  async handler(input, ctx) {
    const meta = await ctx.catalog.meta();
    const { match, projects } = await resolveProject(ctx, input.project, { exactOnly: input.create_if_missing === true });
    let summary: ProjectSummary;
    let created = false;
    if (match) {
      summary = match.summary;
    } else if (input.create_if_missing) {
      const name = input.project.trim();
      const budget = input.budget === undefined ? null : readBudget(input.budget, ctx.user.currency);
      const budgetUsd = budget ? toUsd(budget.total, budget.currency, meta.currency_rates) : undefined;
      // No idempotency key: exact-name resolution above already turns a retry into a save to the same project.
      summary = await ctx.catalog.createProject(
        { name, ...(input.client ? { client: input.client } : {}), ...(budgetUsd ? { budget_usd: budgetUsd } : {}) },
      );
      created = true;
    } else {
      throw new ToolError(
        `No project named "${input.project}". Your projects: ${listNames(projects)}.`,
        "Pass create_if_missing: true to create it, or use one of the listed names.",
      );
    }

    const batch = await ctx.catalog.getPieces([...new Set(input.items.map((i) => i.piece_id))]);
    const added: { item_id: string; piece_id: string; title: string; room: string; quantity: number }[] = [];
    const updated: typeof added = [];
    const skipped: { piece_id: string; reason: string }[] = [];
    for (const item of input.items) {
      const piece = batch.items.find((p) => p.id === item.piece_id);
      if (!piece) { skipped.push({ piece_id: item.piece_id, reason: "not in the catalog; check the id" }); continue; }
      if (piece.stock.status === "sold") { skipped.push({ piece_id: item.piece_id, reason: "sold" }); continue; }
      try {
        const res = await ctx.catalog.addItem(summary.id, {
          piece_id: item.piece_id,
          ...(item.room ? { room: item.room } : {}),
          ...(item.quantity ? { quantity: item.quantity } : {}),
          ...(item.note ? { note: item.note } : {}),
        });
        summary = res.project;
        const row = { item_id: res.item.id, piece_id: item.piece_id, title: piece.title, room: res.item.room, quantity: res.item.quantity };
        (res.outcome === "added" ? added : updated).push(row);
      } catch (error) {
        if (!(error instanceof CatalogError) || error.status >= 500) throw error;
        skipped.push({ piece_id: item.piece_id, reason: error.detail });
        if (error.code === "limit_exceeded") break;
      }
    }
    const note = match?.note;
    const rates = meta.currency_rates;
    const lines = [
      note,
      `${created ? "Created" : "Updated"} "${summary.name}": ${added.length} added, ${updated.length} updated, ${skipped.length} skipped.`,
      ...added.map((a) => `+ ${a.title}${a.quantity > 1 ? ` ×${a.quantity}` : ""} → ${a.room} (item ${a.item_id})`),
      ...updated.map((a) => `~ ${a.title}${a.quantity > 1 ? ` ×${a.quantity}` : ""} in ${a.room} was already saved; updated (item ${a.item_id})`),
      ...skipped.map((s) => `- skipped ${s.piece_id}: ${s.reason}`),
      `Project total ${userMoney(summary.total_usd, ctx.user, rates)}${summary.budget_usd !== null ? ` of ${userMoney(summary.budget_usd, ctx.user, rates)}` : ""}.`,
    ].filter(Boolean);
    return {
      text: lines.join("\n"),
      structured: { project: summaryOut(summary), created, added, updated, skipped, ...(note ? { note } : {}) },
    };
  },
});

const itemRef = z.string().min(1).max(40).describe("Item id (from get_project) or the piece id of a saved item");
const operationSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("swap"), item: itemRef, with_piece_id: pieceIdSchema }),
  z.object({ op: z.literal("remove"), item: itemRef }),
  z.object({ op: z.literal("move"), item: itemRef, room: z.string().min(1).max(60) }),
  z.object({ op: z.literal("set_quantity"), item: itemRef, quantity: z.number().int().min(1).max(LIMITS.quantity_max) }),
  z.object({ op: z.literal("set_note"), item: itemRef, note: z.string().max(500).nullable().describe("null or empty clears it") }),
  z.object({ op: z.literal("rename"), name: z.string().min(1).max(120) }),
  z.object({ op: z.literal("set_budget"), budget: budgetSchema("New budget; null clears it").nullable() }),
]);
type Operation = z.infer<typeof operationSchema>;
type SimItem = { piece_id: string; room: string; quantity: number; unit: number | null; title: string };

const changeSchema = z.object({ op: z.string(), item_id: z.string().optional(), description: z.string(), cost_delta_usd: z.number().nullable() });

export const editProject = defineTool({
  name: "edit_project",
  title: "Edit project",
  description: [
    "Change a saved project with 1–20 operations in one call: swap a piece for another, remove, move to another room, set quantity, set a note, rename the project, set its budget.",
    "All operations are checked first; if any one is invalid, nothing is applied and the error names it. Returns the updated project summary and a change log with the cost difference of each change.",
    "Use get_project first to see item ids. To add new pieces, use save_to_project.",
    'Example: { "project": "Hale residence", "operations": [{ "op": "swap", "item": "it_3f9a", "with_piece_id": "pc_b81x0m2c" }, { "op": "set_quantity", "item": "pc_44kz0a1d", "quantity": 6 }] }',
  ].join("\n"),
  inputSchema: z.object({
    project: projectRefSchema,
    operations: z.array(operationSchema).min(1).max(20),
    currency: currencySchema,
  }),
  outputSchema: z.object({ project: projectSummarySchema, changes: z.array(changeSchema), note: z.string().optional() }),
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  scopes: ["projects:write"],
  async handler(input, ctx) {
    const resolved = await requireProject(ctx, input.project);
    const [project, meta] = await Promise.all([ctx.catalog.getProject(resolved.summary.id), ctx.catalog.meta()]);
    const rates = meta.currency_rates;
    const swapIds = input.operations.flatMap((o) => (o.op === "swap" ? [o.with_piece_id] : []));
    const swapTargets = swapIds.length ? await ctx.catalog.getPieces([...new Set(swapIds)]) : { items: [], missing: [] };

    // Validate everything before touching the project: replay the operations on a copy, so a
    // collision the catalog would refuse halfway (same piece twice in one room) is caught up front.
    const problems: string[] = [];
    const sim = new Map(project.items.map((i) => [i.id, { piece_id: i.piece_id, room: i.room, quantity: i.quantity, unit: i.piece?.price_usd ?? null, title: itemTitle(i) }]));
    const roomKey = (room: string) => room.trim().toLowerCase() || "general";
    const twinOf = (itemId: string, pieceId: string, room: string) =>
      [...sim].find(([id, s]) => id !== itemId && s.piece_id === pieceId && roomKey(s.room) === roomKey(room))?.[0];
    const plan: { op: Operation; item?: ProjectItem; before?: SimItem }[] = [];
    const itemList = project.items.map((i) => `${i.id} (${itemTitle(i)}, ${i.room})`).join(", ") || "none";
    input.operations.forEach((op, index) => {
      const where = `Operation ${index + 1} (${op.op})`;
      if (op.op === "rename" || op.op === "set_budget") { plan.push({ op }); return; }
      const byId = project.items.find((i) => i.id === op.item);
      const byPiece = project.items.filter((i) => i.piece_id === op.item);
      if (!byId && byPiece.length > 1) {
        problems.push(`${where}: piece ${op.item} is saved in ${byPiece.length} rooms (${byPiece.map((i) => `${i.id} in ${i.room}`).join(", ")}); pass the item id.`);
        return;
      }
      const item = byId ?? byPiece[0];
      if (!item) { problems.push(`${where}: "${op.item}" is not in "${project.name}". Items: ${itemList}.`); return; }
      const cur = sim.get(item.id);
      if (!cur) { problems.push(`${where}: item ${item.id} is removed by an earlier operation.`); return; }
      const before = { ...cur };
      if (op.op === "remove") sim.delete(item.id);
      if (op.op === "swap") {
        const target = swapTargets.items.find((p) => p.id === op.with_piece_id);
        if (!target) { problems.push(`${where}: no piece "${op.with_piece_id}" in the catalog.`); return; }
        if (target.stock.status === "sold") { problems.push(`${where}: ${target.title} (${target.id}) is sold; pick another piece.`); return; }
        if (op.with_piece_id === cur.piece_id) { problems.push(`${where}: item ${item.id} already holds ${op.with_piece_id}.`); return; }
        const twin = twinOf(item.id, target.id, cur.room);
        if (twin) { problems.push(`${where}: ${target.title} is already in ${cur.room} as item ${twin}; change that item's quantity or remove one of them.`); return; }
        Object.assign(cur, { piece_id: target.id, unit: target.price_usd, title: target.title });
      }
      if (op.op === "move") {
        const twin = twinOf(item.id, cur.piece_id, op.room);
        if (twin) { problems.push(`${where}: ${cur.title} is already in ${op.room} as item ${twin}; change that item's quantity or remove one of them.`); return; }
        cur.room = op.room.trim() || "General";
      }
      if (op.op === "set_quantity") cur.quantity = op.quantity;
      plan.push({ op, item, before });
    });
    if (problems.length) {
      throw new ToolError(`No changes applied. ${problems.join(" ")}`, "Fix the listed operations and send the whole list again.");
    }

    const changes: z.infer<typeof changeSchema>[] = [];
    const projectPatch: { name?: string; budget_usd?: number | null } = {};
    // `before` is the item as the earlier operations left it, so a swap followed by set_quantity prices the new piece.
    let step = "";
    try {
      for (const [index, { op, item, before }] of plan.entries()) {
        step = `Operation ${index + 1} (${op.op})`;
        const qty = before?.quantity ?? 1;
        const oldUnit = before?.unit ?? null;
        const title = before?.title ?? "";
        const room = before?.room ?? "";
        switch (op.op) {
          case "rename":
            projectPatch.name = op.name;
            changes.push({ op: op.op, description: `Renamed "${project.name}" to "${op.name}"`, cost_delta_usd: 0 });
            break;
          case "set_budget": {
            const b = op.budget === null ? null : readBudget(op.budget, input.currency ?? ctx.user.currency);
            const usd = b === null ? null : toUsd(b.total, b.currency, rates);
            projectPatch.budget_usd = usd;
            changes.push({ op: op.op, description: usd === null ? "Cleared the budget" : `Budget set to ${userMoney(usd, ctx.user, rates)}`, cost_delta_usd: 0 });
            break;
          }
          case "swap": {
            const target = swapTargets.items.find((p) => p.id === op.with_piece_id)!;
            await ctx.catalog.updateItem(project.id, item!.id, { piece_id: target.id });
            const delta = oldUnit === null || target.price_usd === null ? null : (target.price_usd - oldUnit) * qty;
            changes.push({
              op: op.op, item_id: item!.id, cost_delta_usd: delta,
              description: `Swapped ${title} for ${target.title} in ${room}` + (delta === null ? " (price on request, difference unknown)" : ` (${delta >= 0 ? "+" : "−"}${formatMoney(Math.abs(delta), "USD")})`),
            });
            break;
          }
          case "remove":
            await ctx.catalog.removeItem(project.id, item!.id);
            changes.push({ op: op.op, item_id: item!.id, description: `Removed ${title} from ${room}`, cost_delta_usd: oldUnit === null ? null : -oldUnit * qty });
            break;
          case "move":
            await ctx.catalog.updateItem(project.id, item!.id, { room: op.room });
            changes.push({ op: op.op, item_id: item!.id, description: `Moved ${title} from ${room} to ${op.room}`, cost_delta_usd: 0 });
            break;
          case "set_quantity":
            await ctx.catalog.updateItem(project.id, item!.id, { quantity: op.quantity });
            changes.push({ op: op.op, item_id: item!.id, description: `${title}: quantity ${qty} → ${op.quantity}`, cost_delta_usd: oldUnit === null ? null : oldUnit * (op.quantity - qty) });
            break;
          case "set_note":
            await ctx.catalog.updateItem(project.id, item!.id, { note: op.note ? op.note : null });
            changes.push({ op: op.op, item_id: item!.id, description: op.note ? `Note on ${title} set` : `Note on ${title} cleared`, cost_delta_usd: 0 });
            break;
        }
      }
      if (Object.keys(projectPatch).length) {
        step = "Saving " + [projectPatch.name !== undefined ? "the rename" : "", projectPatch.budget_usd !== undefined ? "the budget" : ""].filter(Boolean).join(" and ");
        await ctx.catalog.updateProject(project.id, projectPatch);
      }
    } catch (error) {
      const done = changes.filter((c) => c.item_id !== undefined).map((c) => c.description).join("; ") || "nothing";
      if (!(error instanceof CatalogError)) console.error("edit_project", error);
      const reason = error instanceof CatalogError ? error.detail : "an unexpected error";
      throw new ToolError(`${step} failed: ${reason}. Already applied: ${done}.`, "Call get_project to see the current state before retrying the rest.");
    }

    const after = await ctx.catalog.getProject(project.id);
    const net = changes.reduce((s, c) => s + (c.cost_delta_usd ?? 0), 0);
    const lines = [
      resolved.note,
      `Applied ${count(changes.length, "change")} to "${after.name}":`,
      ...changes.map((c) => `- ${c.description}`),
      `Net change ${net >= 0 ? "+" : "−"}${userMoney(Math.abs(net), ctx.user, rates)} · total now ${userMoney(after.total_usd, ctx.user, rates)}` +
        (after.budget_usd !== null ? ` of ${userMoney(after.budget_usd, ctx.user, rates)}` : "") + ".",
    ].filter(Boolean);
    return {
      text: lines.join("\n"),
      structured: { project: summaryOut(after), changes, ...(resolved.note ? { note: resolved.note } : {}) },
    };
  },
});

