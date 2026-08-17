/**
 * Ambient types for the Cloudflare Worker runtime environment (bindings + vars).
 *
 * `Env` is the shape of the second argument to the Worker's `fetch` handler and
 * of `context.cloudflare.env` inside React Router loaders/actions. D1Database and
 * the other Workers globals come from `@cloudflare/workers-types` (see the
 * `types` array in tsconfig.cloudflare.json).
 *
 * NOTE: this is hand-authored (not `wrangler types` output) so it stays small and
 * reviewable. Keep it in sync with wrangler.jsonc bindings and .dev.vars keys.
 */
interface Env {
  /** Cloudflare D1 (SQLite) binding — see wrangler.jsonc `d1_databases`. */
  DB: D1Database;

  // --- Non-secret var (wrangler.jsonc `vars`) ---
  /** Public origin the app is served from, e.g. http://localhost:5173. */
  APP_BASE_URL?: string;
  /**
   * Comma-separated allowlist of every origin this deployment answers on (one
   * Worker serves several league subdomains). APP_BASE_URL is always included.
   */
  APP_ORIGINS?: string;
  /**
   * The single origin the Discord OAuth handshake runs on (the apex). Pinning
   * it means only ONE redirect URI is ever registered with Discord, however
   * many league subdomains exist. Unset locally.
   */
  AUTH_ORIGIN?: string;
  /**
   * Parent domain the session cookie is scoped to, e.g. ".bb-league.com", so
   * one sign-in works across every league. Unset locally.
   */
  COOKIE_DOMAIN?: string;

  // --- Secrets: local via .dev.vars, prod via `wrangler secret put`. ---
  /** Discord OAuth application client id. */
  DISCORD_CLIENT_ID?: string;
  /** Discord OAuth application client secret. */
  DISCORD_CLIENT_SECRET?: string;
  /** Random 32+ char string signing better-auth session cookies. */
  BETTER_AUTH_SECRET?: string;
  /** Overrides APP_BASE_URL for better-auth if the public URL differs. */
  BETTER_AUTH_URL?: string;
  /**
   * Dev-only escape hatch: when "true" (and Discord is unconfigured) the app
   * exposes a local login shim so pages are reachable without Discord. NEVER
   * set this in production.
   */
  DEV_AUTH?: string;
}
