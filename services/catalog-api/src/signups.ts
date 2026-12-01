import { DurableObject } from "cloudflare:workers";

/** Hard cap on new sandbox accounts per UTC day, so a scripted sign-up loop cannot grow storage without bound. */
export const DAILY_SIGNUP_CAP = 400;

export const SIGNUP_COUNTER_NAME = "global";

export const utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

type Tally = { day: string; count: number };

/** Singleton counter. Synchronous KV storage makes read-check-write atomic inside the object. */
export class SignupCounter extends DurableObject {
  /** Counts one sign-up for today if the cap allows it. */
  reserve(cap = DAILY_SIGNUP_CAP, now = Date.now()): { allowed: boolean; count: number } {
    const day = utcDay(now);
    const stored = this.ctx.storage.kv.get<Tally>("tally");
    const count = stored?.day === day ? stored.count : 0;
    if (count >= cap) return { allowed: false, count };
    this.ctx.storage.kv.put("tally", { day, count: count + 1 });
    return { allowed: true, count: count + 1 };
  }
}
