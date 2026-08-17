import { Form, redirect } from "react-router";

import type { Route } from "./+types/login";
import {
  authBaseUrl,
  copySetCookies,
  getAuth,
  isDiscordConfigured,
  siteOrigin,
  trustedOrigins,
} from "~/lib/auth/auth.server.ts";
import { isDevAuthEnabled } from "~/lib/auth/session.server.ts";
import { DEV_PERSONAS } from "~/lib/auth/dev-users.ts";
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
  //
  // The callback URL is ABSOLUTE and points back at the league the coach signed
  // in from. It has to be: the handshake finishes on the apex (AUTH_ORIGIN), so
  // a relative path would land them there instead of back at their own league.
  // `siteOrigin` only ever returns an origin from the allowlist, and redirectTo
  // is already restricted to a relative path, so this cannot become an open
  // redirect.
  const callbackURL = new URL(redirectTo, siteOrigin(env, request)).toString();

  try {
    const auth = getAuth(env, request);
    // `returnHeaders` matters: better-auth stores a SIGNED `state` cookie here
    // and the callback rejects the login without it, so redirecting to Discord
    // without forwarding its cookies fails later with "state_mismatch" — after
    // the coach has already approved the app, which makes it look like Discord's
    // fault rather than ours.
    const { headers, response } = (await auth.api.signInSocial({
      body: { provider: "discord", callbackURL },
      headers: request.headers,
      returnHeaders: true,
    })) as { headers?: Headers; response?: { url?: string } };

    if (response?.url) {
      throw redirect(response.url, {
        headers: copySetCookies(headers, new Headers()),
      });
    }
    return { error: "Could not start Discord sign-in." };
  } catch (e) {
    // `redirect(...)` is a thrown Response — let it propagate.
    if (e instanceof Response) throw e;
    // The coach gets a generic message (the detail is server config, not their
    // problem), but swallowing it entirely leaves nothing to debug from — this
    // is the one place a misconfigured OAuth setup surfaces. Visible in
    // `npm run cf:tail`.
    console.error("[login] Discord sign-in failed to start", {
      message: e instanceof Error ? e.message : String(e),
      name: e instanceof Error ? e.name : undefined,
      body: (e as { body?: unknown })?.body,
      status: (e as { status?: unknown })?.status,
      callbackURL,
      authOrigin: authBaseUrl(env, request),
      trusted: trustedOrigins(env),
    });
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
            Developer login — pick a persona
          </p>
          <p className="mt-1 text-xs text-muted">
            Local-only shim (DEV_AUTH=true). Sign in without Discord to demo the
            league loop by switching between these four fixed accounts.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {DEV_PERSONAS.map((p) => (
              <Form key={p.key} method="post" action="/dev-login">
                <input type="hidden" name="redirectTo" value={redirectTo} />
                <input type="hidden" name="persona" value={p.key} />
                <button className="w-full rounded border border-line bg-pitch px-3 py-2 text-left hover:border-gold">
                  <span className="block text-sm font-medium text-parchment">
                    {p.handle}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted">
                    {p.blurb}
                  </span>
                </button>
              </Form>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
