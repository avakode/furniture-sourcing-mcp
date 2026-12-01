import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { handleAuthorize } from "./auth/authorize";
import { allow, tooManyJson } from "./auth/ratelimit";
import { HttpCatalogClient } from "./catalog-client";
import type { Env, GrantProps } from "./env";
import { createMcpServer } from "./mcp/server";
import { landingPage } from "./pages/landing";
import { ALL_SCOPES, type ToolContext } from "./tools";
import shortlistHtml from "../dist-widgets/shortlist.html";
import boardHtml from "../dist-widgets/board.html";

const HOUR = 3600;

const authHandler: ExportedHandler<Env> = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/authorize") return handleAuthorize(request, env);
    if (url.pathname === "/" && request.method === "GET") return landingPage(env);
    return new Response("Not found. The MCP endpoint is /mcp; this page explains how to connect: /", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};

const mcpHandler: ExportedHandler<Env> = {
  async fetch(request, env, ctx) {
    const props = (ctx as ExecutionContext & { props?: GrantProps }).props;
    const handler = createMcpHandler(({ authInfo }) => {
      const granted = (authInfo?.extra?.props as GrantProps | undefined) ?? props;
      if (!granted?.userId) throw new Error("Missing grant props");
      const toolCtx: ToolContext = {
        catalog: new HttpCatalogClient({ fetcher: env.CATALOG, internalKey: env.INTERNAL_KEY, userId: granted.userId }),
        user: { id: granted.userId, name: granted.name, role: granted.role, sellerId: granted.sellerId, units: granted.units, currency: granted.currency },
        scopes: authInfo?.scopes ?? [],
        config: { catalogPublicUrl: env.CATALOG_PUBLIC_URL },
      };
      return createMcpServer(toolCtx, { shortlist: shortlistHtml, board: boardHtml }, new URL(env.CATALOG_PUBLIC_URL).origin);
    });
    return handler(request, env, ctx);
  },
};

let provider: OAuthProvider<Env> | undefined;

/** Built on first request because the resource URL comes from the environment. */
function getProvider(env: Env): OAuthProvider<Env> {
  provider ??= new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: mcpHandler as never,
    defaultHandler: authHandler,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: ALL_SCOPES,
    accessTokenTTL: HOUR,
    refreshTokenTTL: 30 * 24 * HOUR,
    refreshTokenIdleTTL: 14 * 24 * HOUR,
    resourceMetadata: {
      resource: env.MCP_RESOURCE,
      authorization_servers: [env.PUBLIC_URL],
      resource_name: "Furniture Sourcing (demo)",
      bearer_methods_supported: ["header"],
    },
  });
  return provider;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    // Registration is served by the provider itself, so its limit has to sit in front of it.
    if (new URL(request.url).pathname === "/oauth/register" && request.method === "POST" && !(await allow("register", request, env))) {
      return tooManyJson();
    }
    return getProvider(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
