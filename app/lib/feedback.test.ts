import { describe, it, expect } from "vitest";

import {
  MAX_CONSOLE_ENTRIES,
  MAX_MESSAGE,
  parseFeedback,
} from "~/lib/feedback.ts";

describe("parseFeedback", () => {
  it("rejects a non-object body", () => {
    expect(parseFeedback(null).ok).toBe(false);
    expect(parseFeedback("nope").ok).toBe(false);
  });

  it("requires a non-empty message", () => {
    expect(parseFeedback({ message: "   " })).toEqual({
      ok: false,
      error: "Write something first.",
    });
  });

  it("normalises a full submission", () => {
    const r = parseFeedback({
      message: "  it broke  ",
      url: "http://x/teams/1/manage?q=1",
      page: "/teams/1/manage",
      userAgent: "UA/1.0",
      consoleLog: [{ t: "2026-01-01T00:00:00Z", level: "error", msg: "boom" }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.message).toBe("it broke"); // trimmed
    expect(r.value.page).toBe("/teams/1/manage");
    expect(r.value.consoleLog).toEqual([
      { t: "2026-01-01T00:00:00Z", level: "error", msg: "boom" },
    ]);
  });

  it("caps the message length", () => {
    const r = parseFeedback({ message: "x".repeat(MAX_MESSAGE + 500) });
    expect(r.ok && r.value.message.length).toBe(MAX_MESSAGE);
  });

  it("keeps only the last MAX_CONSOLE_ENTRIES console entries", () => {
    const many = Array.from({ length: MAX_CONSOLE_ENTRIES + 50 }, (_, i) => ({
      t: "t",
      level: "log",
      msg: `m${i}`,
    }));
    const r = parseFeedback({ message: "hi", consoleLog: many });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.consoleLog.length).toBe(MAX_CONSOLE_ENTRIES);
    // The most recent entries are the ones kept.
    expect(r.value.consoleLog.at(-1)!.msg).toBe(`m${MAX_CONSOLE_ENTRIES + 49}`);
  });

  it("coerces missing / malformed fields to safe defaults", () => {
    const r = parseFeedback({ message: "hi", consoleLog: "not-an-array" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.url).toBe("");
    expect(r.value.page).toBe("");
    expect(r.value.userAgent).toBe("");
    expect(r.value.consoleLog).toEqual([]);
  });

  it("defaults a malformed console entry's level to 'log'", () => {
    const r = parseFeedback({ message: "hi", consoleLog: [{ msg: "x" }] });
    expect(r.ok && r.value.consoleLog[0]).toEqual({ t: "", level: "log", msg: "x" });
  });
});
