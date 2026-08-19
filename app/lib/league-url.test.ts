import { describe, expect, it } from "vitest";

import {
  isValidSlug,
  leaguePath,
  shorthandRedirect,
  slugify,
} from "./league-url.ts";

const prod = { APP_BASE_URL: "https://bb-league.com" };
const dev = { APP_BASE_URL: "http://localhost:5173" };

const go = (url: string, env = prod) => shorthandRedirect(new URL(url), env);

describe("isValidSlug", () => {
  it("accepts what a DNS label accepts", () => {
    expect(isValidSlug("co")).toBe(true);
    expect(isValidSlug("co-sevens")).toBe(true);
    expect(isValidSlug("league7")).toBe(true);
  });

  it("rejects shapes a subdomain could not carry", () => {
    expect(isValidSlug("-co")).toBe(false);
    expect(isValidSlug("co-")).toBe(false);
    expect(isValidSlug("Co")).toBe(false);
    expect(isValidSlug("co.sevens")).toBe(false);
    expect(isValidSlug("co sevens")).toBe(false);
    expect(isValidSlug("")).toBe(false);
    expect(isValidSlug("a".repeat(64))).toBe(false);
  });

  it("rejects the reserved segments", () => {
    // /league/new has to stay available for the route it wants to be.
    expect(isValidSlug("new")).toBe(false);
    expect(isValidSlug("settings")).toBe(false);
    expect(isValidSlug("www")).toBe(false);
  });
});

describe("slugify", () => {
  it("makes an address out of a league name", () => {
    expect(slugify("The Eternal League")).toBe("the-eternal-league");
    expect(slugify("  Cambridge  Ogres!  ")).toBe("cambridge-ogres");
    expect(slugify("Sevens (2026)")).toBe("sevens-2026");
  });

  it("folds accents rather than dropping the word", () => {
    expect(slugify("Bräuhaus Bowl")).toBe("brauhaus-bowl");
  });

  it("returns empty when nothing usable survives", () => {
    expect(slugify("!!!")).toBe("");
    expect(slugify("")).toBe("");
  });
});

describe("leaguePath", () => {
  it("builds the canonical path", () => {
    expect(leaguePath("co")).toBe("/league/co");
    expect(leaguePath("co", "settings")).toBe("/league/co/settings");
    expect(leaguePath("co", "/settings")).toBe("/league/co/settings");
  });
});

describe("shorthandRedirect", () => {
  it("leaves the apex alone", () => {
    expect(go("https://bb-league.com/league/co")).toBeNull();
    expect(go("https://bb-league.com/teams/abc")).toBeNull();
  });

  it("maps a league subdomain onto its path", () => {
    expect(go("https://co.bb-league.com/")).toBe("https://bb-league.com/league/co");
    expect(go("https://co.bb-league.com/league")).toBe(
      "https://bb-league.com/league/co",
    );
    expect(go("https://co-sevens.bb-league.com/")).toBe(
      "https://bb-league.com/league/co-sevens",
    );
  });

  it("splices the slug into league sub-pages", () => {
    expect(go("https://co.bb-league.com/league/settings")).toBe(
      "https://bb-league.com/league/co/settings",
    );
  });

  it("carries id-addressed pages across unchanged, so deep links survive", () => {
    expect(go("https://co.bb-league.com/teams/abc")).toBe(
      "https://bb-league.com/teams/abc",
    );
    expect(go("https://co.bb-league.com/matches/xyz/report")).toBe(
      "https://bb-league.com/matches/xyz/report",
    );
  });

  it("keeps the query string", () => {
    expect(go("https://co.bb-league.com/games/new?style=sevens")).toBe(
      "https://bb-league.com/games/new?style=sevens",
    );
  });

  it("sends unusable and reserved labels to the directory", () => {
    expect(go("https://www.bb-league.com/")).toBe("https://bb-league.com/leagues");
    expect(go("https://a.b.bb-league.com/")).toBe("https://bb-league.com/leagues");
  });

  it("ignores hosts that are not ours", () => {
    expect(go("https://example.com/league")).toBeNull();
    // A host merely ENDING in the apex string is not a subdomain of it.
    expect(go("https://notbb-league.com/league")).toBeNull();
  });

  it("works in development, where the apex carries a port", () => {
    expect(go("http://sevens.localhost:5173/", dev)).toBe(
      "http://localhost:5173/league/sevens",
    );
    expect(go("http://localhost:5173/league/sevens", dev)).toBeNull();
  });
});
