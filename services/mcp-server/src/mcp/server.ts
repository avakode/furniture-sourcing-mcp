/**
 * The only module that knows the MCP SDK: registers the framework-agnostic tool definitions,
 * the two MCP Apps widgets, the prompts and the server instructions.
 */
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import * as z from "zod";
import { SERVER_NAME, SERVER_VERSION } from "../env";
import { TOOLS, runTool, type ToolContext, type ToolDefinition, type WidgetName } from "../tools";

const WIDGET_FILES: Record<WidgetName, string> = { shortlist: "shortlist", board: "project-board" };

export const INSTRUCTIONS = `Furniture sourcing on a demo catalog: every maker, gallery and listing is fictional.
Display: hosts that render MCP Apps show search_pieces and shortlist_for_brief results as a card carousel and get_project as a project board. When one is shown, do not repeat its contents as a list, table or chart; answer in a few sentences with what stands out, the totals and any warnings.
Workflow: shortlist_for_brief turns a room brief into options per slot; search_pieces finds one kind of piece with exact size, price and material limits and suggests near misses; get_piece_details and compare_pieces help choose; list_projects, get_project, save_to_project and edit_project keep the client's selection; get_cost_summary totals a room, a project or any list against a budget.
Units: lengths are in the account's unit (cm unless the account says inches) unless you pass unit; answers show both cm and inches. Money: budgets and price filters are in the account's currency (USD by default); answers show listing prices and USD. Price-on-request pieces are listed apart, never added to totals silently.
Pass piece ids exactly as returned. When a tool returns an error, it says what to call next.`;

export type WidgetHtml = Record<WidgetName, string>;

/** FNV-1a, 32 bit. A cache key, not a security measure. */
function contentHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

const hashes = new Map<string, string>();

/**
 * Widget addresses carry a hash of the HTML, for example ui://furniture/shortlist-1x2y3z.html.
 * A host may keep a copy of a widget under its address; OpenAI's Apps SDK guide asks for a new
 * resource identifier whenever the HTML, JavaScript or CSS changes. The hash does that on every build.
 */
export function widgetUris(widgets: WidgetHtml): Record<WidgetName, string> {
  const uri = (name: WidgetName) => {
    let hash = hashes.get(widgets[name]);
    if (!hash) hashes.set(widgets[name], (hash = contentHash(widgets[name])));
    return `ui://furniture/${WIDGET_FILES[name]}-${hash}.html`;
  };
  return { shortlist: uri("shortlist"), board: uri("board") };
}

/** Which widget an address from an earlier build points at: the same file name with another hash or none. */
export function widgetForFile(file: string): WidgetName | undefined {
  return (Object.keys(WIDGET_FILES) as WidgetName[]).find((name) => new RegExp(`^${WIDGET_FILES[name]}(-[a-z0-9]+)?\\.html$`).test(file));
}

/**
 * What the model is told about a widget once the host has rendered it. In ChatGPT the model otherwise
 * rebuilt the whole carousel and the whole board as tables and bar charts under the widget.
 */
export const WIDGET_MODEL_NOTES: Record<WidgetName, string> = {
  shortlist:
    "The user already sees these pieces as a card carousel: image, maker, size, price and availability, with Save to project and Compare on every card. Do not list the pieces again and do not build a table or chart of them. Say in two or three sentences which pieces stand out and why.",
  board:
    "The user already sees the project as a board: a budget bar with the total, the budget and what is left, rooms as columns with subtotals, every item with price and quantity, and quantity and remove controls. Do not restate any of it as a list, table, card or chart. Reply in two or three plain sentences: whether the project is within budget, any warnings, and what you would look at next.",
};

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
  const uris = widgetUris(widgets);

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
      registerAppTool(server, def.name, { ...config, _meta: { ui: { resourceUri: uris[def.widget] } } }, handler as never);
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
  // ChatGPT reads openai/widgetDescription when the widget loads; other hosts ignore the key.
  const metaFor = (name: WidgetName) => ({ ui: { csp, prefersBorder: true }, "openai/widgetDescription": WIDGET_MODEL_NOTES[name] });
  const contentsFor = (name: WidgetName, uri: string) => ({ contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: widgets[name], _meta: metaFor(name) }] });
  for (const name of Object.keys(uris) as WidgetName[]) {
    registerAppResource(
      server,
      name === "shortlist" ? "Shortlist carousel" : "Project board",
      uris[name],
      { description: widgetDescriptions[name], mimeType: RESOURCE_MIME_TYPE, _meta: metaFor(name) },
      async () => contentsFor(name, uris[name]),
    );
  }
  // A host that listed the tools before a deploy still asks for the address it saw then. It gets the
  // current build instead of an error; the template has no list callback, so it adds nothing to resources/list.
  server.registerResource(
    "Widgets at earlier addresses",
    new ResourceTemplate("ui://furniture/{file}", { list: undefined }),
    { description: "Addresses from earlier builds of the two widgets; they return the current build", mimeType: RESOURCE_MIME_TYPE },
    async (uri, variables) => {
      const name = widgetForFile(String(variables.file));
      if (!name) throw new Error(`Unknown widget address ${uri.href}. Current addresses: ${Object.values(uris).join(", ")}`);
      return contentsFor(name, uri.href);
    },
  );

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
