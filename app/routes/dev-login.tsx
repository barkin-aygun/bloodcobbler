import { eq } from "drizzle-orm";
import { redirect } from "react-router";

import type { Route } from "./+types/dev-login";
import {
  createDevSessionCookie,
  isDevAuthEnabled,
} from "~/lib/auth/session.server.ts";
import { DEV_USERS, isDevPersonaKey } from "~/lib/auth/dev-users.ts";
import { getDb } from "~/lib/db/index.ts";
import { users } from "~/lib/db/schema.ts";

/**
 * DEV-ONLY login shim. Signs in as one of the four fixed personas without
 * Discord, so the whole league loop is demoable by switching accounts. Gated
 * behind `DEV_AUTH=true`; a 404 otherwise. Inert in production.
 */
function safeRedirectTo(raw: unknown): string {
  const s = typeof raw === "string" ? raw : "";
  return s.startsWith("/") && !s.startsWith("//") ? s : "/";
}

export function loader() {
  // Nothing to render — always come here via the POST form on /login.
  return redirect("/login");
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  if (!isDevAuthEnabled(env)) {
    throw new Response("Not found", { status: 404 });
  }

  const form = await request.formData();
  const rawPersona = String(form.get("persona") ?? "");
  const key = isDevPersonaKey(rawPersona) ? rawPersona : "admin";
  const redirectTo = safeRedirectTo(form.get("redirectTo"));

  // Stable identity so the demo seed can attach teams/competitions to it.
  const dev = DEV_USERS[key];
  const db = getDb(env);

  let user = await db.query.users.findFirst({ where: eq(users.id, dev.id) });
  if (!user) {
    const inserted = await db
      .insert(users)
      .values({
        id: dev.id,
        handle: dev.handle,
        email: dev.email,
        emailVerified: true,
        role: dev.role,
        discordId: `dev-${key}`,
      })
      .returning();
    user = inserted[0];
  }
  if (!user) {
    throw new Response("Failed to create dev user", { status: 500 });
  }

  const cookie = await createDevSessionCookie(user.id, env);
  return redirect(redirectTo, { headers: { "Set-Cookie": cookie } });
}
