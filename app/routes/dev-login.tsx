import { eq } from "drizzle-orm";
import { redirect } from "react-router";

import type { Route } from "./+types/dev-login";
import {
  createDevSessionCookie,
  isDevAuthEnabled,
} from "~/lib/auth/session.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { users } from "~/lib/db/schema.ts";

/**
 * DEV-ONLY login shim. Signs in as a seeded admin or player without Discord, so
 * the app and the authorization model are reachable before OAuth credentials
 * exist. Gated behind `DEV_AUTH=true`; a 404 otherwise. Inert in production.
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
  const role = form.get("role") === "admin" ? "admin" : "player";
  const redirectTo = safeRedirectTo(form.get("redirectTo"));

  const db = getDb(env);
  const email =
    role === "admin"
      ? "dev-admin@bloodcobbler.local"
      : "dev-player@bloodcobbler.local";

  let user = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (!user) {
    const inserted = await db
      .insert(users)
      .values({
        handle: role === "admin" ? "Dev Admin" : "Dev Player",
        email,
        emailVerified: true,
        role,
        discordId: `dev-${role}`,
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
