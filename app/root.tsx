import {
  Form,
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteLoaderData,
} from "react-router";

import type { Route } from "./+types/root";
import "./app.css";
import { getOptionalUser } from "~/lib/authz/guards.server.ts";
import { isDevAuthEnabled } from "~/lib/auth/session.server.ts";
import { isDiscordConfigured } from "~/lib/auth/auth.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { resolveServerFlags } from "~/lib/flags.server.ts";

export const links: Route.LinksFunction = () => [
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  {
    rel: "preconnect",
    href: "https://fonts.gstatic.com",
    crossOrigin: "anonymous",
  },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Inter:ital,opsz,wght@0,14..32,100..900;1,14..32,100..900&display=swap",
  },
];

// Root loader: resolves the signed-in user + auth availability so the nav and
// /login can render correctly on every page.
export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const user = await getOptionalUser(request, env);
  // Resolved feature flags (DB override > env > default), for client gating.
  const flags = await resolveServerFlags(env, getDb(env));
  return {
    user: user
      ? { id: user.id, handle: user.handle, role: user.role, avatar: user.avatar }
      : null,
    discordConfigured: isDiscordConfigured(env),
    devAuthEnabled: isDevAuthEnabled(env),
    flags,
  };
}

export function Layout({ children }: { children: React.ReactNode }) {
  const data = useRouteLoaderData<typeof loader>("root");
  const user = data?.user ?? null;
  const flags = data?.flags ?? ({} as Partial<Record<string, boolean>>);
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body className="min-h-screen flex flex-col">
        <header className="border-b border-line bg-surface">
          <nav className="mx-auto max-w-5xl px-4 py-3 flex items-center gap-4">
            <Link
              to="/"
              className="font-bold text-lg text-blood-bright tracking-tight"
            >
              Bloodcobbler
            </Link>
            {flags.statsViews && (
              <Link to="/stats" className="text-sm hover:text-gold">
                Stats
              </Link>
            )}
            {flags.awards && (
              <Link to="/awards" className="text-sm hover:text-gold">
                Awards
              </Link>
            )}
            {flags.announcementsCms && (
              <Link to="/announcements" className="text-sm hover:text-gold">
                News
              </Link>
            )}
            <div className="ml-auto flex items-center gap-3 text-sm">
              {user ? (
                <>
                  <Link to="/competitions/new" className="hover:text-gold">
                    New competition
                  </Link>
                  <Link to="/teams/new" className="hover:text-gold">
                    New team
                  </Link>
                  {user.role === "admin" && (
                    <Link to="/admin/flags" className="text-muted hover:text-gold">
                      Flags
                    </Link>
                  )}
                  <span className="text-muted">
                    {user.handle}
                    {user.role === "admin" ? " (admin)" : ""}
                  </span>
                  <Form method="post" action="/logout">
                    <button className="text-muted hover:text-blood-bright">
                      Sign out
                    </button>
                  </Form>
                </>
              ) : (
                <Link
                  to="/login"
                  className="rounded bg-blood px-3 py-1 text-parchment hover:bg-blood-bright"
                >
                  Sign in
                </Link>
              )}
            </div>
          </nav>
        </header>
        <main className="flex-1 mx-auto w-full max-w-5xl px-4 py-6">
          {children}
        </main>
        <footer className="border-t border-line py-4 text-center text-xs text-muted">
          Bloodcobbler · Blood Bowl 2025 league & tournament manager
        </footer>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "Oops!";
  let details = "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    details =
      error.status === 404
        ? "The requested page could not be found."
        : error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-2xl font-bold text-blood-bright">{message}</h1>
      <p className="mt-2 text-muted">{details}</p>
      {stack && (
        <pre className="mt-4 w-full overflow-x-auto rounded bg-surface p-4 text-xs">
          <code>{stack}</code>
        </pre>
      )}
    </div>
  );
}
