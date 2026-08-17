import { describe, expect, it } from "vitest";

import {
  AUTH_MODELS,
  AUTH_SCHEMA,
  authBaseUrl,
  cookieDomain,
  copySetCookies,
  isDiscordConfigured,
  sessionSecret,
  siteOrigin,
  trustedOrigins,
} from "./auth.server.ts";

const env = (over: Partial<Env> = {}) => over as Env;

describe("siteOrigin", () => {
  it("prefers BETTER_AUTH_URL, then APP_BASE_URL, then localhost", () => {
    expect(siteOrigin(env({ BETTER_AUTH_URL: "https://a.test", APP_BASE_URL: "https://b.test" })))
      .toBe("https://a.test");
    expect(siteOrigin(env({ APP_BASE_URL: "https://b.test" }))).toBe("https://b.test");
    expect(siteOrigin(env())).toBe("http://localhost:5173");
  });

  it("follows the host the coach actually arrived on, when we answer on it", () => {
    const e = env({
      APP_BASE_URL: "https://co.bb-league.com",
      APP_ORIGINS: "https://co.bb-league.com, https://co-sevens.bb-league.com",
    });
    const req = (url: string) => new Request(url);
    expect(siteOrigin(e, req("https://co-sevens.bb-league.com/login")))
      .toBe("https://co-sevens.bb-league.com");
    expect(siteOrigin(e, req("https://co.bb-league.com/login")))
      .toBe("https://co.bb-league.com");
  });

  it("ignores an origin we do not answer on", () => {
    // Host is attacker-controlled; an unchecked value would let someone aim a
    // redirect at their own site.
    const e = env({
      APP_BASE_URL: "https://co.bb-league.com",
      APP_ORIGINS: "https://co.bb-league.com",
    });
    expect(siteOrigin(e, new Request("https://evil.example/login")))
      .toBe("https://co.bb-league.com");
  });
});

describe("authBaseUrl", () => {
  it("pins the OAuth handshake to AUTH_ORIGIN whatever host it started on", () => {
    // This is what keeps Discord to a SINGLE registered redirect URI: without
    // it, every new league subdomain would need another one added by hand.
    const e = env({
      AUTH_ORIGIN: "https://bb-league.com",
      APP_BASE_URL: "https://bb-league.com",
      APP_ORIGINS: "https://bb-league.com,https://co.bb-league.com",
    });
    expect(authBaseUrl(e, new Request("https://co.bb-league.com/login")))
      .toBe("https://bb-league.com");
    expect(authBaseUrl(e)).toBe("https://bb-league.com");
  });

  it("falls back to the request's own origin when unpinned (local dev)", () => {
    expect(authBaseUrl(env())).toBe("http://localhost:5173");
    expect(
      authBaseUrl(
        env({ APP_BASE_URL: "http://localhost:5173" }),
        new Request("http://localhost:5173/login"),
      ),
    ).toBe("http://localhost:5173");
  });
});

describe("cookieDomain", () => {
  it("is the parent domain when set, and nothing locally", () => {
    expect(cookieDomain(env({ COOKIE_DOMAIN: ".bb-league.com" }))).toBe(".bb-league.com");
    expect(cookieDomain(env())).toBeUndefined();
    expect(cookieDomain(env({ COOKIE_DOMAIN: "" }))).toBeUndefined();
  });
});

describe("trustedOrigins", () => {
  it("always includes the base URL, and de-duplicates", () => {
    expect(
      trustedOrigins(env({
        APP_BASE_URL: "https://co.bb-league.com",
        APP_ORIGINS: "https://co.bb-league.com,https://co-sevens.bb-league.com",
      })),
    ).toEqual(["https://co.bb-league.com", "https://co-sevens.bb-league.com"]);
    expect(trustedOrigins(env())).toEqual(["http://localhost:5173"]);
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

  it("refuses the fallback when ANY answered origin is public", () => {
    // A localhost APP_BASE_URL must not excuse a public origin in the allowlist.
    expect(() =>
      sessionSecret(env({
        APP_BASE_URL: "http://localhost:5173",
        APP_ORIGINS: "https://co.bb-league.com",
      })),
    ).toThrow(/BETTER_AUTH_SECRET is not set/);
  });

  it("refuses to sign sessions with the public fallback on a real origin", () => {
    // A forgotten `wrangler secret put` must break the deployment loudly rather
    // than issue sessions anyone reading this repo could forge.
    expect(() => sessionSecret(env({ APP_BASE_URL: "https://bloodcobbler.workers.dev" })))
      .toThrow(/BETTER_AUTH_SECRET is not set/);
  });
});

describe("Drizzle adapter schema mapping", () => {
  it("keys the schema by model name, which is how the adapter looks tables up", () => {
    // The adapter resolves a table with `schema[model]`, where `model` is the
    // name after our `modelName` override. If these drift, every auth database
    // touch throws "The model X was not found in the schema object" — and the
    // DEV_AUTH shim will not catch it, because it never goes through
    // better-auth. That is exactly how this shipped broken once.
    for (const model of Object.values(AUTH_MODELS)) {
      expect(AUTH_SCHEMA).toHaveProperty(model);
    }
  });

  it("maps every model better-auth needs for an OAuth handshake", () => {
    expect(Object.keys(AUTH_MODELS).sort()).toEqual([
      "account",
      "session",
      "user",
      "verification",
    ]);
  });
});

describe("copySetCookies", () => {
  it("carries every cookie better-auth asks to set", () => {
    // Dropping these breaks sign-in in the least obvious way possible: the
    // OAuth `state` cookie never reaches the browser, so the coach approves the
    // app on Discord and only THEN gets "state_mismatch" on the way back.
    const from = new Headers();
    from.append("Set-Cookie", "__Secure-better-auth.state=abc; Path=/; HttpOnly");
    from.append("Set-Cookie", "other=1; Path=/");
    const to = copySetCookies(from, new Headers());
    expect(to.getSetCookie()).toEqual([
      "__Secure-better-auth.state=abc; Path=/; HttpOnly",
      "other=1; Path=/",
    ]);
  });

  it("preserves cookies already on the target", () => {
    const to = new Headers();
    to.append("Set-Cookie", "existing=1");
    const from = new Headers();
    from.append("Set-Cookie", "added=2");
    expect(copySetCookies(from, to).getSetCookie()).toEqual(["existing=1", "added=2"]);
  });

  it("is a no-op when there is nothing to copy", () => {
    expect(copySetCookies(undefined, new Headers()).getSetCookie()).toEqual([]);
    expect(copySetCookies(new Headers(), new Headers()).getSetCookie()).toEqual([]);
  });
});
