import * as z from "zod";
import type { Currency, PieceCompact } from "../contract";
import { count, formatMoney, fromUsd, toUsd } from "./format";
import { fetchPieces } from "./pieces";
import { requireProject } from "./projects";
import { budgetSchema, currencySchema, pieceIdSchema, readBudget } from "./schemas";
import { defineTool, requireScope, ToolError } from "./types";

const lineSchema = z.object({
  piece_id: z.string(),
  title: z.string(),
  room: z.string().nullable(),
  quantity: z.number(),
  unit_price: z.object({ amount: z.number(), currency: z.string() }).nullable().describe("Listing price"),
  unit_usd: z.number().nullable(),
  line_total: z.number().nullable().describe("In the summary currency"),
  status: z.string(),
});

const outputSchema = z.object({
  currency: z.enum(["USD", "EUR", "GBP"]),
  scope: z.string().describe("What was summed: a project, one room, or an ad-hoc list"),
  lines: z.array(lineSchema).describe("Priced, available lines that make up the total"),
  subtotals_by_room: z.array(z.object({ room: z.string(), total: z.number() })),
  total: z.number(),
  price_on_request: z.array(lineSchema),
  unavailable: z.array(lineSchema).describe("Sold, on hold or removed; not in the total"),
  budget: z.number().nullable(),
  remaining: z.number().nullable(),
  over_budget_by: z.number().nullable(),
  most_expensive: z.array(z.object({ piece_id: z.string(), title: z.string(), line_total: z.number() })),
  rates_note: z.string(),
});

type Line = z.infer<typeof lineSchema>;

export const getCostSummary = defineTool({
  name: "get_cost_summary",
  title: "Cost summary",
  description: [
    "Total cost of a project, one room of a project, or an ad-hoc list of pieces, in a chosen currency, checked against a budget.",
    "Returns priced lines, subtotals by room, the total, `price_on_request` and `unavailable` (sold, on hold) lines listed apart and never silently dropped, `remaining` or `over_budget_by`, and the three most expensive lines.",
    "Use it for \"what does the living room come to\" or \"what would these four pieces cost in GBP\". For the item list with warnings, use get_project.",
    'Example: { "project": "Hale residence", "room": "Living room", "currency": "EUR" } or { "items": [{ "piece_id": "pc_7k2m9q4x", "quantity": 2 }], "budget": 6000 }',
  ].join("\n"),
  inputSchema: z.object({
    project: z.string().min(1).max(120).optional().describe("Project id or name. Give either project or items."),
    room: z.string().max(60).optional().describe("Only this room of the project"),
    items: z.array(z.object({ piece_id: pieceIdSchema, quantity: z.number().int().min(1).max(99).optional() })).min(1).max(20).optional().describe("Ad-hoc list instead of a project"),
    budget: budgetSchema("Budget; default the project's budget").optional(),
    currency: currencySchema,
  }),
  outputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  scopes: ["catalog:read"],
  async handler(input, ctx) {
    if (!!input.project === !!input.items) {
      throw new ToolError("get_cost_summary needs either project or items, not both and not neither.", 'Pass { "project": "<name or id>" } or { "items": [{ "piece_id": "pc_..." }] }.');
    }
    if (input.room && !input.project) throw new ToolError("room only works together with project.", "Add project, or drop room.");
    const currency: Currency = input.currency ?? ctx.user.currency;
    const rates = (await ctx.catalog.meta()).currency_rates;
    const conv = (usd: number) => (currency === "USD" ? usd : fromUsd(usd, currency, rates));

    let entries: { piece: Pick<PieceCompact, "title" | "price" | "price_usd" | "stock"> | null; pieceId: string; room: string | null; quantity: number }[];
    let scope: string;
    const given = input.budget === undefined ? null : readBudget(input.budget, currency);
    let budgetUsd: number | null = given === null ? null : toUsd(given.total, given.currency, rates);
    if (input.project) {
      requireScope(ctx, "projects:read", "get_cost_summary with a project");
      const resolved = await requireProject(ctx, input.project);
      const project = await ctx.catalog.getProject(resolved.summary.id);
      let items = project.items;
      scope = `project "${project.name}"`;
      if (input.room) {
        const rooms = [...new Set(items.map((i) => i.room))];
        const room = rooms.find((r) => r.toLowerCase() === input.room!.trim().toLowerCase());
        if (!room) throw new ToolError(`"${project.name}" has no room "${input.room}". Rooms: ${rooms.join(", ") || "none"}.`, "Call again with one of the listed rooms, or without room.");
        items = items.filter((i) => i.room === room);
        scope = `room "${room}" of project "${project.name}"`;
      }
      entries = items.map((i) => ({ piece: i.piece, pieceId: i.piece_id, room: i.room, quantity: i.quantity }));
      if (budgetUsd === null && !input.room) budgetUsd = project.budget_usd;
    } else {
      const pieces = await fetchPieces(ctx, input.items!.map((i) => i.piece_id));
      entries = input.items!.map((i) => ({ piece: pieces.find((p) => p.id === i.piece_id)!, pieceId: i.piece_id, room: null, quantity: i.quantity ?? 1 }));
      scope = count(entries.length, "piece");
    }

    const lines: Line[] = [];
    const priceOnRequest: Line[] = [];
    const unavailable: Line[] = [];
    for (const e of entries) {
      const p = e.piece;
      const unitUsd = p?.price_usd ?? null;
      const line: Line = {
        piece_id: e.pieceId, title: p?.title ?? `removed piece ${e.pieceId}`, room: e.room, quantity: e.quantity,
        unit_price: p?.price ?? null, unit_usd: unitUsd, line_total: unitUsd === null ? null : conv(unitUsd * e.quantity),
        status: p?.stock.status ?? "removed",
      };
      if (!p || p.stock.status === "sold" || p.stock.status === "on_hold") unavailable.push(line);
      else if (unitUsd === null) priceOnRequest.push(line);
      else lines.push(line);
    }
    const total = lines.reduce((s, l) => s + (l.line_total ?? 0), 0);
    const byRoom = new Map<string, number>();
    for (const l of lines) if (l.room) byRoom.set(l.room, (byRoom.get(l.room) ?? 0) + (l.line_total ?? 0));
    const budget = budgetUsd === null ? null : conv(budgetUsd);
    const output: z.infer<typeof outputSchema> = {
      currency,
      scope,
      lines,
      subtotals_by_room: [...byRoom].map(([room, t]) => ({ room, total: t })),
      total,
      price_on_request: priceOnRequest,
      unavailable,
      budget,
      remaining: budget === null ? null : Math.max(0, budget - total),
      over_budget_by: budget === null ? null : Math.max(0, total - budget),
      most_expensive: [...lines].sort((a, b) => (b.line_total ?? 0) - (a.line_total ?? 0)).slice(0, 3).map((l) => ({ piece_id: l.piece_id, title: l.title, line_total: l.line_total! })),
      rates_note: currency === "USD" ? "Listing prices in EUR or GBP are converted with the catalog's static demo rates." : `Converted with the catalog's static demo rates: 1 ${currency} = ${rates[currency]} USD.`,
    };

    const m = (n: number) => formatMoney(n, currency);
    const text = [
      `Cost of ${scope}: ${m(total)} for ${count(lines.length, "priced line")}.`,
      budget !== null ? (total > budget ? `Over the ${m(budget)} budget by ${m(total - budget)}.` : `Within the ${m(budget)} budget; ${m(budget - total)} remaining.`) : "No budget to check against.",
      ...output.subtotals_by_room.map((r) => `- ${r.room}: ${m(r.total)}`),
      output.most_expensive.length ? `Most expensive: ${output.most_expensive.map((l) => `${l.title} ${m(l.line_total)}`).join("; ")}.` : "",
      priceOnRequest.length ? `Price on request, not in the total: ${priceOnRequest.map((l) => `${l.title} (${l.piece_id})`).join("; ")}.` : "",
      unavailable.length ? `Unavailable, not in the total: ${unavailable.map((l) => `${l.title} (${l.status})`).join("; ")}.` : "",
      output.rates_note,
    ].filter(Boolean).join("\n");
    return { text, structured: output };
  },
});
