import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  // Home = the leagues/tournaments listing (public) + the signed-in dashboard.
  index("routes/home.tsx"),

  // Anyone signed in may start a league, up to their personal limit, and
  // commissions whatever they start. Static, so it wins over `league/:slug`
  // (and "new" is a reserved slug, so no league can claim the address).
  route("league/new", "routes/league-new.tsx"),
  // A league's ladder, addressed by its slug. `<slug>.bb-league.com` 301s here.
  // There are no competitions to create, no fixtures to generate and no seasons
  // to roll over — a league is a single, permanent thing.
  route("league/:slug", "routes/league.tsx"),
  // Commissioner-only: the league's name, address and which game it plays.
  route("league/:slug/settings", "routes/league-settings.tsx"),
  // Every league on the site — what the apex domain serves.
  route("leagues", "routes/leagues.tsx"),
  route("games/new", "routes/game-new.tsx"),

  // Fixtures: detail + confirm/commit, and the guided post-game report wizard.
  route("matches/:id", "routes/match-detail.tsx"),
  route("matches/:id/report", "routes/match-report.tsx"),
  route("matches/:id/inducements", "routes/match-inducements.tsx"),
  route("matches/:id/star-players", "routes/match-star-players.tsx"),

  // Teams: public, view-only detail + the roster builder (requires sign-in).
  route("teams/:id", "routes/team-detail.tsx"),
  route("teams/:id/manage", "routes/team-manage.tsx"),
  // Join/leave a league. Action-only: every "Join" button on the site posts
  // here and comes straight back to the page it was pressed on.
  route("teams/:id/league", "routes/team-league.tsx"),
  route("teams/new", "routes/team-new.tsx"),
  // Register an already-developed squad at whatever progression it is at.
  route("teams/register", "routes/team-register.tsx"),

  // Stats (flag: statsViews)
  route("stats", "routes/stats.tsx"),
  route("head-to-head", "routes/head-to-head.tsx"),
  // Coach pages (flag: coachPages)
  route("coaches/:id", "routes/coach.tsx"),
  // Awards (flag: awards)
  route("awards", "routes/awards.tsx"),
  // Feedback: the widget POSTs here (cross-cutting infra, no flag).
  route("feedback", "routes/feedback.tsx"),
  // Admin
  route("admin/flags", "routes/admin-flags.tsx"),
  // Who may create how many leagues (users.league_limit).
  route("admin/users", "routes/admin-users.tsx"),
  route("admin/feedback", "routes/admin-feedback.tsx"),
  // Admin CMS (flags: rosterCms, announcementsCms)
  route("admin/rosters", "routes/admin-rosters.tsx"),
  route("admin/cms", "routes/admin-cms.tsx"),
  route("announcements", "routes/announcements.tsx"),
  route("pages/:slug", "routes/page.tsx"),

  // Auth
  route("login", "routes/login.tsx"),
  route("logout", "routes/logout.tsx"),
  route("dev-login", "routes/dev-login.tsx"),
  // better-auth's OAuth endpoints (Discord callback, sign-in, sign-out, …).
  route("api/auth/*", "routes/api.auth.tsx"),
] satisfies RouteConfig;
