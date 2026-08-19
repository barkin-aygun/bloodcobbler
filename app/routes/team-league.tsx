/**
 * Join a league (or leave one) — the endpoint behind every "Join" button.
 *
 * The league page, the team page and the manage page all post here rather than
 * each carrying their own copy of the move: one guard, one rule set (see
 * joinCheck in app/lib/leagues.ts), one place to fix. It renders nothing — the
 * caller says where to go back to, so joining from the ladder returns to the
 * ladder and joining from the team page stays on the team.
 */
import { redirect } from "react-router";

import type { Route } from "./+types/team-league";
import { requireMovableTeam, setTeamLeague } from "~/lib/eternal.server.ts";

/** Only ever a POST target; a stray GET belongs on the team page. */
export function loader({ params }: Route.LoaderArgs) {
  return redirect(`/teams/${params.id}`);
}

/** Keep a redirect on this site, and away from the protocol-relative trick. */
function safeRedirectTo(raw: unknown, fallback: string): string {
  const s = typeof raw === "string" ? raw : "";
  return s.startsWith("/") && !s.startsWith("//") ? s : fallback;
}

export async function action({ params, request, context }: Route.ActionArgs) {
  const { db, team } = await requireMovableTeam(
    request,
    context.cloudflare.env,
    params.id,
  );

  const form = await request.formData();
  const back = safeRedirectTo(form.get("redirectTo"), `/teams/${team.id}`);
  const { ok, reason } = await setTeamLeague(
    db,
    team,
    String(form.get("leagueId") ?? "") || null,
  );

  // A refusal has to survive the redirect, so it travels as a query parameter
  // on the page the coach was already looking at.
  if (!ok) {
    const url = new URL(back, "https://x.invalid");
    url.searchParams.set("joinError", reason ?? "That move is not allowed.");
    return redirect(`${url.pathname}${url.search}`);
  }
  return redirect(back);
}
