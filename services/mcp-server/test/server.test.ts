import { describe, expect, it } from "vitest";
import { INSTRUCTIONS, WIDGET_MODEL_NOTES, widgetForFile, widgetUris } from "../src/mcp/server";

describe("what the model is told about the widgets", () => {
  it("keeps the display rule inside the first 512 characters of the instructions", () => {
    expect(INSTRUCTIONS.slice(0, 512)).toContain("do not repeat its contents as a list, table or chart");
  });

  it("has a note for each widget that starts from what the user already sees", () => {
    for (const note of Object.values(WIDGET_MODEL_NOTES)) expect(note).toMatch(/^The user already sees/);
    expect(WIDGET_MODEL_NOTES.shortlist).toContain("do not build a table or chart");
    expect(WIDGET_MODEL_NOTES.board).toContain("Do not restate any of it as a list, table, card or chart");
  });
});

describe("widget addresses", () => {
  const html = { shortlist: "<html>carousel</html>", board: "<html>board</html>" };

  it("carry a hash of the HTML, so a host that keeps a copy of a widget by address loads a new build", () => {
    const before = widgetUris(html);
    expect(before.shortlist).toMatch(/^ui:\/\/furniture\/shortlist-[a-z0-9]+\.html$/);
    expect(before.board).toMatch(/^ui:\/\/furniture\/project-board-[a-z0-9]+\.html$/);
    expect(widgetUris({ ...html })).toEqual(before);
    const after = widgetUris({ ...html, shortlist: "<html>carousel, fixed</html>" });
    expect(after.shortlist).not.toBe(before.shortlist);
    expect(after.board).toBe(before.board);
  });

  it("resolve from an earlier build: the same file name with another hash or none", () => {
    expect(widgetForFile("shortlist.html")).toBe("shortlist");
    expect(widgetForFile("shortlist-zzz999.html")).toBe("shortlist");
    expect(widgetForFile("project-board.html")).toBe("board");
    expect(widgetForFile("project-board-1a2b3c.html")).toBe("board");
    expect(widgetForFile("shortlist.htmlx")).toBeUndefined();
    expect(widgetForFile("shortlistx.html")).toBeUndefined();
    expect(widgetForFile("other.html")).toBeUndefined();
  });
});
