import {
  Form,
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLocation,
  useRouteLoaderData,
} from "react-router";

import { DEV_PERSONAS, DEV_USERS } from "~/lib/auth/dev-users.ts";
import { FeedbackWidget } from "~/components/feedback-widget.tsx";

import type { Route } from "./+types/root";
import "./app.css";
import { getOptionalUser } from "~/lib/authz/guards.server.ts";
import { isDevAuthEnabled } from "~/lib/auth/session.server.ts";
import { isDiscordConfigured } from "~/lib/auth/auth.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { resolveServerFlags } from "~/lib/flags.server.ts";
import { soleLeague } from "~/lib/eternal.server.ts";
import { leaguePath } from "~/lib/league-url.ts";

export const links: Route.LinksFunction = () => [
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  {
    rel: "preconnect",
    href: "https://fonts.gstatic.com",
    crossOrigin: "anonymous",
  },
  // Two faces, one request: Big Shoulders Display for names, headings and the
  // tracked caps; Inter for body and table data. Only the weights the app
  // actually uses — every call site pins one (see app.css).
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@600;700;800&family=Inter:wght@400;500;600&display=swap",
  },
];

// Root loader: resolves the signed-in user + auth availability so the nav and
// /login can render correctly on every page.
export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const user = await getOptionalUser(request, env);
  const db = getDb(env);
  // Resolved feature flags (DB override > env > default), for client gating.
  const flags = await resolveServerFlags(env, db);
  // "Ladder" needs a league to point at. One league means one ladder; several
  // means the nav can only honestly offer the directory.
  const only = await soleLeague(db);
  return {
    user: user
      ? { id: user.id, handle: user.handle, role: user.role, avatar: user.avatar }
      : null,
    leagueHref: only ? leaguePath(only.slug) : "/leagues",
    discordConfigured: isDiscordConfigured(env),
    devAuthEnabled: isDevAuthEnabled(env),
    flags,
  };
}

/**
 * A primary nav item. Caps in the display face, so the bar reads as jersey
 * lettering rather than as body copy, and the current section is marked with
 * ink weight instead of a colour swap.
 */
function NavLink({
  to,
  label,
  hideWhenNarrow = false,
}: {
  to: string;
  label: string;
  hideWhenNarrow?: boolean;
}) {
  const current = useLocation().pathname;
  const active = to === "/" ? current === "/" : current.startsWith(to);
  return (
    <Link
      to={to}
      aria-current={active ? "page" : undefined}
      className={`font-label text-xs uppercase transition-colors hover:text-ink ${
        active ? "text-ink" : "text-ink-soft"
      } ${hideWhenNarrow ? "hidden md:inline" : ""}`}
    >
      {label}
    </Link>
  );
}

function MenuLink({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      className="block rounded px-2 py-1.5 text-sm text-ink hover:bg-sheet"
    >
      {label}
    </Link>
  );
}

function MenuDivider({ label }: { label?: string }) {
  return label ? (
    <div className="mt-2 border-t border-rule px-2 pb-1 pt-2 font-label text-[10px] uppercase text-ink-soft">
      {label}
    </div>
  ) : (
    <div className="my-1 border-t border-rule" />
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  const data = useRouteLoaderData<typeof loader>("root");
  const user = data?.user ?? null;
  const flags = data?.flags ?? ({} as Partial<Record<string, boolean>>);
  const devAuth = data?.devAuthEnabled ?? false;
  const leagueHref = data?.leagueHref ?? "/leagues";
  const currentPath = useLocation().pathname;
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      {/*
        The template every page inherits: an app shell that IS the window.

        The body is exactly one viewport tall (h-dvh, so a phone's collapsing
        URL bar doesn't cut it off) and never scrolls itself. Three rows:

        header  auto  — locked to the top by structure, not by `sticky`
        main    1fr   — takes whatever is left and scrolls INSIDE itself
        footer  auto  — always on screen at the bottom, never below the fold

        Resize the window and all three re-measure: the shell extends and
        contracts to fit rather than growing a page taller than the viewport.
        Full width throughout — nothing is centred in a fixed column; pages get
        the whole window minus a consistent margin.
      */}
      <body className="grid h-dvh grid-rows-[auto_1fr_auto] overflow-hidden bg-bone text-ink">
        <header className="relative z-30 border-b border-rule bg-paper">
          {/*
            One bar. Brand and a short primary nav on the left, everything
            personal or administrative collapsed into the account menu on the
            right — so the bar holds its shape at any width instead of wrapping
            or pushing the page wider than the window.
          */}
          <nav className="flex items-center gap-5 px-4 py-2.5 sm:px-6">
            <Link
              to="/"
              className="font-display text-xl uppercase leading-none text-ink hover:text-blood"
            >
              BB Leagues
            </Link>

            <div className="flex min-w-0 items-center gap-4">
              {/* "Ladder" only means something when there IS one ladder to
                  point at; with several leagues it would just be /leagues
                  under a second name. */}
              {leagueHref !== "/leagues" && (
                <NavLink to={leagueHref} label="Ladder" />
              )}
              <NavLink to="/leagues" label="Leagues" />
              {flags.statsViews && <NavLink to="/stats" label="Stats" />}
              {/* Secondary sections earn a slot only once there's room. */}
              {flags.awards && <NavLink to="/awards" label="Awards" hideWhenNarrow />}
              {flags.announcementsCms && (
                <NavLink to="/announcements" label="News" hideWhenNarrow />
              )}
            </div>

            <div className="ml-auto flex shrink-0 items-center gap-3">
              {user ? (
                <details className="group relative">
                  <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded px-2 py-1 font-label text-xs uppercase text-ink-soft hover:bg-sheet hover:text-ink [&::-webkit-details-marker]:hidden">
                    <span className="max-w-[12ch] truncate sm:max-w-none">
                      {user.handle}
                    </span>
                    <span aria-hidden="true" className="text-[0.7em]">
                      ▾
                    </span>
                  </summary>
                  {/* The shell doesn't scroll, so a tall menu on a short
                      window has to scroll itself rather than be clipped. */}
                  <div className="absolute right-0 z-10 mt-1 max-h-[calc(100dvh-4rem)] w-60 overflow-y-auto rounded border border-rule bg-paper p-1 shadow-lg">
                    <MenuLink to="/teams/new" label="New team" />
                    <MenuLink to="/games/new" label="Challenge" />
                    {user.role === "admin" && (
                      <>
                        <MenuDivider label="Admin" />
                        <MenuLink to="/admin/flags" label="Flags" />
                        <MenuLink to="/admin/users" label="Coaches" />
                        <MenuLink to="/admin/feedback" label="Feedback" />
                      </>
                    )}
                    {devAuth && (
                      // Dev-only persona switcher (gated on DEV_AUTH).
                      <>
                        <MenuDivider label="Switch persona (dev)" />
                        {DEV_PERSONAS.map((p) => {
                          const active = DEV_USERS[p.key].id === user.id;
                          return (
                            <Form key={p.key} method="post" action="/dev-login">
                              <input type="hidden" name="persona" value={p.key} />
                              <input
                                type="hidden"
                                name="redirectTo"
                                value={currentPath}
                              />
                              <button
                                type="submit"
                                aria-current={active ? "true" : undefined}
                                className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm hover:bg-sheet"
                              >
                                <span>
                                  {p.handle}{" "}
                                  <span className="text-xs text-ink-soft">
                                    ({p.role})
                                  </span>
                                </span>
                                {active && <span className="text-blood">✓</span>}
                              </button>
                            </Form>
                          );
                        })}
                      </>
                    )}
                    <MenuDivider />
                    <Form method="post" action="/logout">
                      <button className="w-full rounded px-2 py-1.5 text-left text-sm text-ink-soft hover:bg-sheet hover:text-blood">
                        Sign out
                      </button>
                    </Form>
                  </div>
                </details>
              ) : (
                <Link
                  to="/login"
                  className="rounded bg-blood px-3 py-1.5 font-label text-xs uppercase text-paper hover:bg-blood-bright"
                >
                  Sign in
                </Link>
              )}
            </div>
          </nav>
        </header>

        {/* The only scrolling region in the app. min-w-0/min-h-0 let this grid
            cell actually shrink, so a wide table or a long roster scrolls in
            here instead of stretching the shell past the window. */}
        <main className="min-h-0 min-w-0 overflow-y-auto px-4 py-8 sm:px-6">
          {children}
        </main>

        <footer className="border-t border-rule bg-bone px-4 py-4 text-xs text-ink-soft sm:px-6">
          BB Leagues · Blood Bowl 2025 league &amp; tournament manager
        </footer>
        {/* Global feedback widget for signed-in users (cross-cutting infra). */}
        {user && <FeedbackWidget />}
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
