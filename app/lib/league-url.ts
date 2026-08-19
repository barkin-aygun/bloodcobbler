/**
 * How a league is addressed.
 *
 * There is ONE origin. A league is a path on it — `bb-league.com/league/co` —
 * and `co.bb-league.com` is nothing more than a shorthand that 301s onto that
 * path. That is a deliberate reversal: the subdomain used to BE the league, so
 * standing one up meant a `custom_domain` route, an `APP_ORIGINS` entry and a
 * deploy. A slug is a database column, so a commissioner can create a league
 * without anyone touching Wrangler.
 *
 * Everything here is pure string work — no database, no bindings — so the
 * Worker entry can run the redirect before React Router ever sees the request.
 */

/**
 * A slug is exactly what a DNS label may hold: lowercase alphanumerics and
 * inner hyphens, 63 characters at most. The constraint is not decorative — the
 * shorthand only works if every slug can legally be a subdomain.
 */
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Path segments directly under /league that are not league slugs, plus the
 * host labels that are not leagues either. Reserving them now costs nothing and
 * keeps `/league/new` available for the route it obviously wants to be.
 */
export const RESERVED_SLUGS = new Set([
  "new",
  "settings",
  "admin",
  "api",
  "www",
  "assets",
]);

/** True when `s` may be used as a league slug (shape AND not reserved). */
export function isValidSlug(s: string): boolean {
  return SLUG_RE.test(s) && !RESERVED_SLUGS.has(s);
}

/**
 * Best-effort slug from free text, e.g. a league's name at creation.
 *
 * Returns "" when nothing usable survives — callers decide what to do about
 * that rather than being handed a silently-wrong address.
 */
export function slugify(input: string): string {
  const s = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")  // strip combining marks
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");
  return SLUG_RE.test(s) ? s : "";
}

/** The canonical path for a league, optionally a sub-page of it. */
export function leaguePath(slug: string, sub?: string): string {
  const base = `/league/${slug}`;
  return sub ? `${base}/${sub.replace(/^\/+/, "")}` : base;
}

/** The origin this deployment treats as canonical. */
export function apexOrigin(env: {
  APP_BASE_URL?: string;
  BETTER_AUTH_URL?: string;
}): string {
  const raw = env.BETTER_AUTH_URL ?? env.APP_BASE_URL ?? "http://localhost:5173";
  try {
    return new URL(raw).origin;
  } catch {
    return "http://localhost:5173";
  }
}

/**
 * The canonical URL for a request that arrived on a league subdomain, or null
 * when it is already on the apex and nothing needs to move.
 *
 * The host swaps to the apex in every case. What happens to the path depends on
 * whether it was league-scoped: `/` and `/league…` gain the slug, because those
 * pages used to mean "this host's league" and now have to say which. Everything
 * else — `/teams/:id`, `/matches/:id` — is addressed by id and simply follows
 * the host across, so old deep links survive the move.
 */
export function shorthandRedirect(
  url: URL,
  env: { APP_BASE_URL?: string; BETTER_AUTH_URL?: string },
): string | null {
  const apex = apexOrigin(env);
  const apexHost = new URL(apex).host;
  const host = url.host;

  if (!host || host === apexHost) return null;
  if (!host.endsWith(`.${apexHost}`)) return null; // not ours; leave it alone

  const label = host.slice(0, -(apexHost.length + 1));
  // Only a single leading label is a league. `a.b.bb-league.com` is not one.
  if (label.includes(".") || !isValidSlug(label)) return `${apex}/leagues`;

  const path = url.pathname.replace(/\/+$/, "") || "/";
  let next: string;
  if (path === "/" || path === "/league") {
    next = leaguePath(label);
  } else if (path.startsWith("/league/")) {
    next = leaguePath(label, path.slice("/league/".length));
  } else {
    next = url.pathname;
  }
  return `${apex}${next}${url.search}`;
}
