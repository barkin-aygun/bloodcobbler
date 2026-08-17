import { describe, expect, it } from "vitest";

import { authBaseUrl, isDiscordConfigured, sessionSecret } from "./auth.server.ts";

const env = (over: Partial<Env> = {}) => over as Env;

describe("authBaseUrl", () => {
  it("prefers BETTER_AUTH_URL, then APP_BASE_URL, then localhost", () => {
    expect(authBaseUrl(env({ BETTER_AUTH_URL: "https://a.test", APP_BASE_URL: "https://b.test" })))
      .toBe("https://a.test");
    expect(authBaseUrl(env({ APP_BASE_URL: "https://b.test" }))).toBe("https://b.test");
    expect(authBaseUrl(env())).toBe("http://localhost:5173");
  });
});

describe("isDiscordConfigured", () => {
  it("needs both halves of the credential", () => {
    expect(isDiscordConfigured(env({ DISCORD_CLIENT_ID: "id" }))).toBe(false);
    expect(isDiscordConfigured(env({ DISCORD_CLIENT_SECRET: "s" }))).toBe(false);
    expect(isDiscordConfigured(env({ DISCORD_CLIENT_ID: "id", DISCORD_CLIENT_SECRET: "s" })))
      .toBe(true);
  });
});

describe("sessionSecret", () => {
  it("uses the configured secret wherever it is set", () => {
    expect(sessionSecret(env({ BETTER_AUTH_SECRET: "real", APP_BASE_URL: "https://x.test" })))
      .toBe("real");
  });

  it("falls back only on localhost, so dev still boots", () => {
    expect(sessionSecret(env())).toContain("dev-only");
    expect(sessionSecret(env({ APP_BASE_URL: "http://localhost:5173" }))).toContain("dev-only");
    expect(sessionSecret(env({ APP_BASE_URL: "http://127.0.0.1:8787" }))).toContain("dev-only");
  });

  it("refuses to sign sessions with the public fallback on a real origin", () => {
    // A forgotten `wrangler secret put` must break the deployment loudly rather
    // than issue sessions anyone reading this repo could forge.
    expect(() => sessionSecret(env({ APP_BASE_URL: "https://bloodcobbler.workers.dev" })))
      .toThrow(/BETTER_AUTH_SECRET is not set/);
  });
});
