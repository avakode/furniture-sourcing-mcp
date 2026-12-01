/**
 * Framework-agnostic tool layer. A tool is a plain definition object; `src/mcp/server.ts` is the
 * only place that knows the MCP SDK. Another framework needs another thin adapter, nothing else.
 */
import type * as z from "zod";
import type { CatalogApi } from "../catalog-client";
import { CatalogError } from "../catalog-client";
import { LIMITS, type Currency, type UserRole } from "../contract";

export const SCOPES = {
  "catalog:read": "Search the catalog and read piece details",
  "projects:read": "See your projects and their totals",
  "projects:write": "Save pieces to projects and change them",
} as const;
export type Scope = keyof typeof SCOPES;
export const ALL_SCOPES = Object.keys(SCOPES) as Scope[];

export type ToolUser = {
  id: string;
  name: string;
  role: UserRole;
  sellerId: string | null;
  units: "cm" | "in";
  currency: Currency;
};

export type ToolConfig = {
  /** Public origin of the catalog API: image and listing links point here. */
  catalogPublicUrl: string;
};

export type ToolContext = {
  catalog: CatalogApi;
  user: ToolUser;
  scopes: readonly string[];
  config: ToolConfig;
};

export type ToolAnnotations = {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
};

export type ToolSuccess<S> = { isError?: false; text: string; structured: S };
export type ToolFailure = { isError: true; text: string };
export type ToolResult<S> = ToolSuccess<S> | ToolFailure;

export type WidgetName = "shortlist" | "board";

export type ToolDefinition<I extends z.ZodObject = z.ZodObject, O extends z.ZodObject = z.ZodObject> = {
  name: string;
  title: string;
  description: string;
  inputSchema: I;
  outputSchema: O;
  annotations: ToolAnnotations;
  /** Scopes the tool always needs. A handler may ask for more depending on its input. */
  scopes: Scope[];
  /** In-chat view a host with MCP Apps renders for this tool's result. */
  widget?: WidgetName;
  handler: (input: z.infer<I>, ctx: ToolContext) => Promise<ToolSuccess<z.infer<O>>>;
};

export function defineTool<I extends z.ZodObject, O extends z.ZodObject>(def: ToolDefinition<I, O>): ToolDefinition<I, O> {
  return def;
}

/** An error the model can act on: what was wrong, valid values, and the next call to make. */
export class ToolError extends Error {
  constructor(message: string, readonly next?: string) {
    super(message);
    this.name = "ToolError";
  }
}

export function requireScope(ctx: ToolContext, scope: Scope, toolName: string): void {
  if (ctx.scopes.includes(scope)) return;
  throw new ToolError(
    `This connection was not granted the ${scope} scope ("${SCOPES[scope]}"), which ${toolName} needs. ` +
      `Granted: ${ctx.scopes.length ? ctx.scopes.join(", ") : "none"}.`,
    `Ask the user to disconnect and reconnect the connector, and approve "${SCOPES[scope]}" on the sign-in page.`,
  );
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 6)
    .map((issue) => `${issue.path.length ? issue.path.join(".") : "input"}: ${issue.message}`)
    .join("; ");
}

/** Validates input, checks scopes and turns every failure into a helpful error result. */
export async function runTool<I extends z.ZodObject, O extends z.ZodObject>(
  def: ToolDefinition<I, O>,
  rawInput: unknown,
  ctx: ToolContext,
): Promise<ToolResult<z.infer<O>>> {
  try {
    for (const scope of def.scopes) requireScope(ctx, scope, def.name);
    const parsed = def.inputSchema.safeParse(rawInput ?? {});
    if (!parsed.success) {
      throw new ToolError(`Invalid input for ${def.name}: ${formatZodIssues(parsed.error)}.`, "Fix the listed fields and call again.");
    }
    return await def.handler(parsed.data as z.infer<I>, ctx);
  } catch (error) {
    // Only the error itself: inputs and context may hold account details.
    if (!(error instanceof ToolError) && !(error instanceof CatalogError)) console.error(def.name, error);
    return { isError: true, text: errorText(error) };
  }
}

/** REST hints name HTTP verbs and paths the model cannot call; those are replaced or dropped. */
const REST_HINT = /\b(GET|POST|PUT|PATCH|DELETE)\b|\/v1\//;

function catalogNext(error: CatalogError): string | undefined {
  switch (error.code) {
    case "unauthorized":
      return "The sandbox for this connection no longer exists (sandboxes idle for 30 days are deleted). Ask the user to disconnect and reconnect the connector to get a new one.";
    case "limit_exceeded":
      if (/projects/.test(error.detail)) {
        return `The account already has the maximum of ${LIMITS.projects_per_user} projects. Reuse an existing one: save_to_project with its name, or edit_project to rename it.`;
      }
      if (/items/.test(error.detail)) {
        return `A project holds at most ${LIMITS.items_per_project} items. Remove some with edit_project, or save to another project with save_to_project.`;
      }
      break;
    case "piece_unavailable":
      return "Call search_pieces for a similar piece that is available.";
  }
  if (error.hint && !REST_HINT.test(error.hint)) return error.hint;
  if (error.code === "network_error" || error.status >= 500) return "try the same call again in a moment.";
  return undefined;
}

export function errorText(error: unknown): string {
  if (error instanceof ToolError) return error.next ? `${error.message}\nNext: ${error.next}` : error.message;
  if (error instanceof CatalogError) {
    const lines = [error.detail];
    if (error.errors?.length) lines.push(error.errors.map((e) => `${e.path}: ${e.message}`).join("; "));
    const next = catalogNext(error);
    if (next) lines.push(`Next: ${next}`);
    return lines.join("\n");
  }
  return "The server hit an unexpected problem while running this tool. Try the call again; if it fails twice, tell the user the catalog is unavailable.";
}
