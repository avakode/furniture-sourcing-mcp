/**
 * Limits on the public sign-in endpoints. Each step lists Rate Limiting bindings (see wrangler.jsonc);
 * per-IP buckets are checked before the global one so one noisy client does not drain the shared budget.
 */
import type { Env } from "../env";

export type LimitStep = "register" | "authorize" | "approve";

type Bucket = { binding: keyof RateLimitBindings; key: (ip: string) => string };

export type RateLimitBindings = {
  RL_REGISTER_IP?: RateLimit;
  RL_REGISTER_GLOBAL?: RateLimit;
  RL_AUTHORIZE_IP?: RateLimit;
  RL_APPROVE_IP?: RateLimit;
  RL_APPROVE_GLOBAL?: RateLimit;
};

const STEPS: Record<LimitStep, Bucket[]> = {
  register: [
    { binding: "RL_REGISTER_IP", key: (ip) => `register:${ip}` },
    { binding: "RL_REGISTER_GLOBAL", key: () => "register:global" },
  ],
  authorize: [{ binding: "RL_AUTHORIZE_IP", key: (ip) => `authorize:${ip}` }],
  approve: [
    { binding: "RL_APPROVE_IP", key: (ip) => `approve:${ip}` },
    { binding: "RL_APPROVE_GLOBAL", key: () => "approve:global" },
  ],
};

/** Every binding uses a 60-second period, so a minute is always enough to wait. */
export const RETRY_AFTER_SECONDS = 60;

let warned = false;

/** True when the request may go on. Without the bindings (unit tests) it fails open and warns once. */
export async function allow(step: LimitStep, request: Request, env: Env): Promise<boolean> {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  for (const bucket of STEPS[step]) {
    const limiter = env[bucket.binding];
    if (!limiter) {
      if (!warned) {
        warned = true;
        console.warn(`Rate limiting binding ${bucket.binding} is missing; sign-in endpoints are not limited.`);
      }
      continue;
    }
    if (!(await limiter.limit({ key: bucket.key(ip) })).success) return false;
  }
  return true;
}

export function tooManyJson(): Response {
  return new Response(
    JSON.stringify({ error: "too_many_requests", error_description: "Too many requests. Wait a minute and try again." }),
    { status: 429, headers: { "content-type": "application/json", "retry-after": String(RETRY_AFTER_SECONDS), "cache-control": "no-store" } },
  );
}
