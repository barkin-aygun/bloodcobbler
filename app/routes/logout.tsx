import { redirect } from "react-router";

import type { Route } from "./+types/logout";
import { getAuth } from "~/lib/auth/auth.server.ts";
import { clearDevSessionCookie } from "~/lib/auth/session.server.ts";

// GET /logout just bounces home; sign-out is a POST (see the nav's <Form>).
export function loader() {
  return redirect("/");
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const headers = new Headers();

  // Best-effort invalidate the better-auth session and copy its clearing cookie.
  try {
    const auth = getAuth(env, request);
    const res = await auth.api.signOut({
      headers: request.headers,
      asResponse: true,
    });
    for (const cookie of res.headers.getSetCookie?.() ?? []) {
      headers.append("Set-Cookie", cookie);
    }
  } catch {
    // No active session / not configured — fine.
  }

  // Always clear the dev shim cookie too.
  headers.append("Set-Cookie", clearDevSessionCookie());
  return redirect("/", { headers });
}
