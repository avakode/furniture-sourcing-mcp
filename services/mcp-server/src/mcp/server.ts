/**
 * The only module that knows the MCP SDK: registers the framework-agnostic tool definitions,
 * the two MCP Apps widgets, the prompts and the server instructions.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import * as z from "zod";
import { SERVER_NAME, SERVER_VERSION } from "../env";
import { TOOLS, runTool, type ToolContext, type ToolDefinition, type WidgetName } from "../tools";

export const WIDGET_URIS: Record<WidgetName, string> = {
  shortlist: "ui://furniture/shortlist.html",
  board: "ui://furniture/project-board.html",
};

export const INSTRUCTIONS = `Furniture sourcing on a demo catalog: every maker, gallery and listing is fictional.
Workflow: shortlist_for_brief turns a room brief into options per slot; search_pieces finds one kind of piece with exact size, price and material limits and suggests near misses; get_piece_details and compare_pieces help choose; list_projects, get_project, save_to_project and edit_project keep the client's selection; get_cost_summary totals a room, a project or any list against a budget.
Units: lengths are in the account's unit (cm unless the account says inches) unless you pass unit; answers show both cm and inches. Money: budgets and price filters are in the account's currency (USD by default); answers show listing prices and USD. Price-on-request pieces are listed apart, never added to totals silently.
Pass piece ids exactly as returned. When a tool returns an error, it says what to call next.`;

export type WidgetHtml = Record<WidgetName, string>;

/** Appends a next step to the SDK's own argument-validation error, which otherwise reaches the model bare. */
export function withSchemaHint(message: string): string {
  if (!message.startsWith("Input validation error:")) return message;
  const detail = message.replace(/^Input validation error: Invalid arguments for tool [^:]+: /, "");
  const paths = [...new Set(detail.split(", ").map((part) => /^([\w.]+): /.exec(part)?.[1]).filter((p): p is string => !!p))].slice(0, 3);
  return `${message}\nNext: check ${paths.length ? paths.join(", ") : "the arguments"} against the tool's input schema and call again.`;
}

function toCallResult(result: Awaited<ReturnType<typeof runTool>>) {
  if (result.isError) return { isError: true, content: [{ type: "text" as const, text: result.text }] };
  return { content: [{ type: "text" as const, text: result.text }], structuredContent: result.structured as Record<string, unknown> };
}

export function createMcpServer(ctx: ToolContext, widgets: WidgetHtml, catalogOrigin: string): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION, title: "Furniture Sourcing (demo)" }, { instructions: INSTRUCTIONS });
  // The SDK validates arguments before our handler runs and has no hook for that error; its private
  // createToolError is wrapped instead (SDK version is pinned, and the e2e checks the hint).
  const sdk = server as unknown as { createToolError(message: string): unknown };
  const createToolError = sdk.createToolError.bind(server);
  sdk.createToolError = (message: string) => createToolError(withSchemaHint(message));

  for (const def of TOOLS as ToolDefinition[]) {
    const config = {
      title: def.title,
      description: def.description,
      inputSchema: def.inputSchema,
      outputSchema: def.outputSchema,
      annotations: { title: def.title, ...def.annotations },
    };
    const handler = async (args: unknown) => toCallResult(await runTool(def, args, ctx));
    if (def.widget) {
      registerAppTool(server, def.name, { ...config, _meta: { ui: { resourceUri: WIDGET_URIS[def.widget] } } }, handler as never);
    } else {
      server.registerTool(def.name, config, handler as never);
    }
  }

  // Images come from the public catalog origin; the widgets make no network calls of their own.
  const csp = { resourceDomains: [catalogOrigin], connectDomains: [] as string[] };
  const widgetDescriptions: Record<WidgetName, string> = {
    shortlist: "Carousel of piece cards with Save to project and Compare",
    board: "Project board: rooms as columns, subtotals, budget bar, quantity and remove controls",
  };
  for (const name of Object.keys(WIDGET_URIS) as WidgetName[]) {
    const uri = WIDGET_URIS[name];
    registerAppResource(
      server,
      name === "shortlist" ? "Shortlist carousel" : "Project board",
      uri,
      { description: widgetDescriptions[name], mimeType: RESOURCE_MIME_TYPE, _meta: { ui: { csp, prefersBorder: true } } },
      async () => ({ contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: widgets[name], _meta: { ui: { csp, prefersBorder: true } } }] }),
    );
  }

  server.registerPrompt(
    "furnish_room_from_brief",
    {
      title: "Furnish a room from a brief",
      description: "Shortlist pieces for one room from the client's brief, then save the chosen ones to a project",
      argsSchema: z.object({
        room: z.string().describe("living_room, dining_room, bedroom, home_office or entryway"),
        brief: z.string().describe("Who the client is, the mood, budget and room size in words"),
        project: z.string().optional().describe("Project to save to"),
      }),
    },
    ({ room, brief, project }) => ({
      messages: [{
        role: "user" as const,
        content: {
          type: "text" as const,
          text: `Furnish the ${room.replace(/_/g, " ")} for this brief:\n${brief}\n\n` +
            "1. Call shortlist_for_brief with the room type, style words, room_size and budget you can read from the brief (state any you had to assume).\n" +
            "2. Present the plan per slot with sizes and prices, and the assumptions the tool reports.\n" +
            "3. For any unmet slot, offer the nearest alternative or a search_pieces call with relaxed limits.\n" +
            `4. When I confirm, save the picks with save_to_project${project ? ` to "${project}"` : ""} (create_if_missing: true), then show get_cost_summary for the room.`,
        },
      }],
    }),
  );
  server.registerPrompt(
    "source_one_piece",
    {
      title: "Source one piece",
      description: "Find one piece to exact constraints and explain the near misses",
      argsSchema: z.object({ request: z.string().describe('e.g. "a walnut sideboard under 180 cm wide for under $4,000"') }),
    },
    ({ request }) => ({
      messages: [{
        role: "user" as const,
        content: {
          type: "text" as const,
          text: `Find me ${request}.\n` +
            "Call search_pieces with the category, materials, dimensions and price from the request. Show the best matches with size in both units, price and availability. " +
            "If near_misses come back, say what each relaxation would unlock (e.g. 10 cm wider, 15% more budget). Offer compare_pieces for the top two.",
        },
      }],
    }),
  );
  return server;
}
