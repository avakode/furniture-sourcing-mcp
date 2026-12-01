import { describe, expect, it } from "vitest";
import { env as rawEnv, runInDurableObject } from "cloudflare:test";
import type { Env } from "../src/env";
import { DAILY_SIGNUP_CAP, SIGNUP_COUNTER_NAME, utcDay, type SignupCounter } from "../src/signups";
import { getJson, newUser, send, KEY } from "./helpers";

const env = rawEnv as unknown as Env;
const counter = () => env.SIGNUPS.get(env.SIGNUPS.idFromName(SIGNUP_COUNTER_NAME));

describe("daily sign-up cap", () => {
  it("refuses new accounts once today's cap is reached, keeps existing ones working", async () => {
    const { headers } = await newUser("designer", "Before cap");
    await runInDurableObject(counter(), (instance: SignupCounter, state) => {
      state.storage.kv.put("tally", { day: utcDay(), count: DAILY_SIGNUP_CAP - 1 });
      expect(instance.reserve().allowed).toBe(true);
    });
    const refused = await send("POST", "/v1/users", { template: "designer", name: "After cap" }, KEY);
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe("limit_exceeded");
    expect(refused.body.hint).toContain("today's limit of new sandbox accounts");
    expect(Number(refused.res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await getJson("/v1/me", headers)).status).toBe(200);
  });

  it("starts a new count on the next UTC day", async () => {
    await runInDurableObject(counter(), (instance: SignupCounter, state) => {
      state.storage.kv.put("tally", { day: "2000-01-01", count: DAILY_SIGNUP_CAP });
      expect(instance.reserve(DAILY_SIGNUP_CAP, Date.UTC(2000, 0, 1, 23)).allowed).toBe(false);
      expect(instance.reserve(DAILY_SIGNUP_CAP, Date.UTC(2000, 0, 2, 0))).toEqual({ allowed: true, count: 1 });
    });
  });
});
