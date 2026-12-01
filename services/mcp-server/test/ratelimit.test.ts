import { describe, expect, it, vi } from "vitest";
import { allow, tooManyJson } from "../src/auth/ratelimit";
import type { Env } from "../src/env";

function limiter(max: number) {
  const seen = new Map<string, number>();
  const keys: string[] = [];
  return {
    keys,
    binding: {
      async limit({ key }: { key: string }) {
        keys.push(key);
        const n = (seen.get(key) ?? 0) + 1;
        seen.set(key, n);
        return { success: n <= max };
      },
    } as RateLimit,
  };
}

const req = (ip: string) => new Request("https://mcp.test/oauth/register", { method: "POST", headers: { "cf-connecting-ip": ip } });

describe("sign-in rate limits", () => {
  it("limits per IP before the global bucket", async () => {
    const ip = limiter(5), global = limiter(30);
    const env = { RL_REGISTER_IP: ip.binding, RL_REGISTER_GLOBAL: global.binding } as unknown as Env;
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await allow("register", req("203.0.113.7"), env));
    expect(results).toEqual([true, true, true, true, true, false]);
    expect(ip.keys[0]).toBe("register:203.0.113.7");
    expect(global.keys).toHaveLength(5);
    expect(await allow("register", req("203.0.113.8"), env)).toBe(true);
  });

  it("applies the global bucket across IPs", async () => {
    const env = { RL_APPROVE_IP: limiter(5).binding, RL_APPROVE_GLOBAL: limiter(2).binding } as unknown as Env;
    expect(await allow("approve", req("198.51.100.1"), env)).toBe(true);
    expect(await allow("approve", req("198.51.100.2"), env)).toBe(true);
    expect(await allow("approve", req("198.51.100.3"), env)).toBe(false);
  });

  it("fails open with one warning when bindings are missing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await allow("authorize", req("192.0.2.1"), {} as Env)).toBe(true);
    expect(await allow("register", req("192.0.2.1"), {} as Env)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("answers 429 with Retry-After", async () => {
    const res = tooManyJson();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(((await res.json()) as { error: string }).error).toBe("too_many_requests");
  });
});
