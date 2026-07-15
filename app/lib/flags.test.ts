import { describe, it, expect } from "vitest";

import {
  FLAGS,
  flagEnvVar,
  isEnabled,
  resolveFlags,
} from "~/lib/flags.ts";

describe("feature flags", () => {
  it("derives the env var name from the flag name", () => {
    expect(flagEnvVar("inducements")).toBe("FLAG_INDUCEMENTS");
    expect(flagEnvVar("starPlayers")).toBe("FLAG_STAR_PLAYERS");
    expect(flagEnvVar("announcementsCms")).toBe("FLAG_ANNOUNCEMENTS_CMS");
  });

  it("falls back to the built-in default", () => {
    expect(isEnabled("inducements")).toBe(FLAGS.inducements.default);
  });

  it("an env var overrides the default", () => {
    expect(isEnabled("inducements", { FLAG_INDUCEMENTS: "on" })).toBe(true);
    expect(isEnabled("inducements", { FLAG_INDUCEMENTS: "0" })).toBe(false);
  });

  it("a DB override beats env and default", () => {
    expect(
      isEnabled("inducements", { FLAG_INDUCEMENTS: "off" }, { inducements: true }),
    ).toBe(true);
  });

  it("resolveFlags returns every flag as a boolean", () => {
    const map = resolveFlags({});
    expect(Object.keys(map).sort()).toEqual(Object.keys(FLAGS).sort());
    expect(Object.values(map).every((v) => typeof v === "boolean")).toBe(true);
  });
});
