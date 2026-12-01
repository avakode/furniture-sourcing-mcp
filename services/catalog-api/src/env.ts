import type { UserAccount } from "./account";

export interface Env {
  ACCOUNTS: DurableObjectNamespace<UserAccount>;
  /** Shared secret with the MCP server (wrangler secret, or .dev.vars locally). */
  INTERNAL_KEY?: string;
  /** Optional fixed origin for piece, image and listing URLs. */
  PUBLIC_BASE_URL?: string;
}
