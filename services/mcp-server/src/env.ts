import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { RateLimitBindings } from "./auth/ratelimit";

export type Env = RateLimitBindings & {
  OAUTH_KV: KVNamespace;
  /** Service binding to the catalog API Worker */
  CATALOG: Fetcher;
  /** Shared secret for the catalog API's internal routes */
  INTERNAL_KEY: string;
  /** Canonical URL of the MCP endpoint; access tokens are bound to it */
  MCP_RESOURCE: string;
  /** Public origin of this Worker */
  PUBLIC_URL: string;
  /** Public origin of the catalog API (images, listings, docs) */
  CATALOG_PUBLIC_URL: string;
  REPO_URL: string;
  OAUTH_PROVIDER: OAuthHelpers;
};

/** What the sign-in page stores in the grant; every MCP request carries it. */
export type GrantProps = {
  userId: string;
  name: string;
  role: "designer" | "dealer" | "homeowner";
  sellerId: string | null;
  units: "cm" | "in";
  currency: "USD" | "EUR" | "GBP";
};

export const SERVER_NAME = "furniture-sourcing";
export const SERVER_VERSION = "0.1.0";

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function nonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
