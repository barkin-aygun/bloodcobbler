import { describe, it, expect } from "vitest";

import { parseBlocks, parseInline } from "~/lib/markdown.ts";

describe("parseInline", () => {
  it("parses bold/italic/code/link segments", () => {
    expect(parseInline("a **b** c")).toEqual([
      { type: "text", text: "a " },
      { type: "bold", text: "b" },
      { type: "text", text: " c" },
    ]);
    expect(parseInline("see [docs](https://x.io)")).toEqual([
      { type: "text", text: "see " },
      { type: "link", text: "docs", href: "https://x.io" },
    ]);
  });
});

describe("parseBlocks", () => {
  it("parses headings, lists, and paragraphs", () => {
    const blocks = parseBlocks("# Rules\n\n- one\n- two\n\nA paragraph.");
    expect(blocks[0]).toMatchObject({ type: "heading", level: 1 });
    expect(blocks[1]).toMatchObject({ type: "list" });
    expect((blocks[1] as { items: unknown[] }).items).toHaveLength(2);
    expect(blocks[2]).toMatchObject({ type: "paragraph" });
  });
});
