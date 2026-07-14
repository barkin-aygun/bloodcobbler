import { Form, redirect } from "react-router";

import type { Route } from "./+types/login";
import { getAuth, isDiscordConfigured } from "~/lib/auth/auth.server.ts";
import { isDevAuthEnabled } from "~/lib/auth/session.server.ts";
import { getOptionalUser } from "~/lib/authz/guards.server.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Sign in — Bloodcobbler" }];
}

function safeRedirectTo(raw: string | null): string {
  // Only allow same-site relative paths, never an open redirect.
  if (raw && raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return "/";
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const user = await getOptionalUser(request, env);
  const url = new URL(request.url);
  const redirectTo = safeRedirectTo(url.searchParams.get("redirectTo"));
  if (user) throw redirect(redirectTo);
  return {
    discordConfigured: isDiscordConfigured(env),
    devAuthEnabled: isDevAuthEnabled(env),
    redirectTo,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const form = await request.formData();
  const redirectTo = safeRedirectTo(String(form.get("redirectTo") ?? "/"));

  if (!isDiscordConfigured(env)) {
    return { error: "Discord sign-in is not configured on this server." };
  }

  // Ask better-auth for the Discord authorization URL, then redirect the browser.
  try {
    const auth = getAuth(env);
    const result = (await auth.api.signInSocial({
      body: { provider: "discord", callbackURL: redirectTo },
      headers: request.headers,
    })) as { url?: string };
    if (result?.url) throw redirect(result.url);
    return { error: "Could not start Discord sign-in." };
  } catch (e) {
    // `redirect(...)` is a thrown Response — let it propagate.
    if (e instanceof Response) throw e;
    return { error: "Could not start Discord sign-in. Check server config." };
  }
}

export default function Login({ loaderData, actionData }: Route.ComponentProps) {
  const { discordConfigured, devAuthEnabled, redirectTo } = loaderData;
  return (
    <div className="mx-auto max-w-md space-y-6">
      <h1 className="text-2xl font-bold text-blood-bright">Sign in</h1>

      {discordConfigured ? (
        <Form method="post" className="space-y-3">
          <input type="hidden" name="redirectTo" value={redirectTo} />
          <button className="w-full rounded bg-[#5865F2] px-4 py-2 font-medium text-white hover:opacity-90">
            Continue with Discord
          </button>
          {actionData?.error && (
            <p className="text-sm text-blood-bright">{actionData.error}</p>
          )}
        </Form>
      ) : (
        <div className="rounded-lg border border-gold/40 bg-surface p-4 text-sm">
          <p className="font-semibold text-gold">Discord not configured</p>
          <p className="mt-1 text-muted">
            Set <code>DISCORD_CLIENT_ID</code> and{" "}
            <code>DISCORD_CLIENT_SECRET</code> in <code>.dev.vars</code> (and{" "}
            <code>BETTER_AUTH_SECRET</code>) to enable Discord sign-in. See the
            README for the exact Discord Developer Portal steps.
          </p>
        </div>
      )}

      {devAuthEnabled && (
        <div className="rounded-lg border border-line bg-surface p-4">
          <p className="text-sm font-semibold text-parchment">
            Developer login
          </p>
          <p className="mt-1 text-xs text-muted">
            Local-only shim (DEV_AUTH=true). Signs you in without Discord so you
            can exercise the app and the authorization model.
          </p>
          <div className="mt-3 flex gap-2">
            <Form method="post" action="/dev-login">
              <input type="hidden" name="redirectTo" value={redirectTo} />
              <input type="hidden" name="role" value="admin" />
              <button className="rounded bg-blood px-3 py-1 text-sm text-parchment hover:bg-blood-bright">
                Sign in as admin
              </button>
            </Form>
            <Form method="post" action="/dev-login">
              <input type="hidden" name="redirectTo" value={redirectTo} />
              <input type="hidden" name="role" value="player" />
              <button className="rounded border border-line px-3 py-1 text-sm hover:border-gold hover:text-gold">
                Sign in as player
              </button>
            </Form>
          </div>
        </div>
      )}
    </div>
  );
}
