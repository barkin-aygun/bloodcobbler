import { describe, it, expect } from "vitest";

import { defaultFieldName, resolveField } from "~/lib/forms.ts";

function form(entries: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

describe("resolveField (sticky placeholder)", () => {
  it("accepts the shown default when the field is left blank", () => {
    const fd = form({ displayName: "", displayName__default: "Da Skull Krunchers" });
    expect(resolveField(fd, "displayName")).toBe("Da Skull Krunchers");
  });

  it("accepts the shown default when the field is missing entirely", () => {
    const fd = form({ displayName__default: "Reikland Reavers" });
    expect(resolveField(fd, "displayName")).toBe("Reikland Reavers");
  });

  it("uses the typed value (trimmed) when the user typed something", () => {
    const fd = form({ displayName: "  My Team  ", displayName__default: "Fallback" });
    expect(resolveField(fd, "displayName")).toBe("My Team");
  });

  it("falls back to empty when neither input nor default is present", () => {
    expect(resolveField(form({}), "displayName")).toBe("");
  });

  it("derives the hidden default field name by convention", () => {
    expect(defaultFieldName("displayName")).toBe("displayName__default");
  });
});
