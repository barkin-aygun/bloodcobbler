import type { Route } from "./+types/api.auth";
import { getAuth } from "~/lib/auth/auth.server.ts";

/**
 * Catch-all for better-auth's own endpoints (Discord OAuth start + callback,
 * session, sign-out, …) mounted under /api/auth/*. better-auth handles the whole
 * request; we just hand it the Worker's env-built auth instance.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  return getAuth(context.cloudflare.env, request).handler(request);
}

export async function action({ request, context }: Route.ActionArgs) {
  return getAuth(context.cloudflare.env, request).handler(request);
}
