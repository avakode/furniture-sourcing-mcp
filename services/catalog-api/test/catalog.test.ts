import { describe, expect, it } from "vitest";
import { getJson } from "./helpers";

describe("search", () => {
  it("serves meta", async () => {
    const { status, body } = await getJson("/v1/meta");
    expect(status).toBe(200);
    expect(body.total_pieces).toBeGreaterThan(450);
  });
});
