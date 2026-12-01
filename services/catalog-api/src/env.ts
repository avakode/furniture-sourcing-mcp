import type { UserAccount } from "./account";
import type { SignupCounter } from "./signups";

export interface Env {
  ACCOUNTS: DurableObjectNamespace<UserAccount>;
  /** Singleton daily counter of new sandbox accounts. */
  SIGNUPS: DurableObjectNamespace<SignupCounter>;
  /** Shared secret with the MCP server (wrangler secret, or .dev.vars locally). */
  INTERNAL_KEY?: string;
  /** Optional fixed origin for piece, image and listing URLs. */
  PUBLIC_BASE_URL?: string;
}
