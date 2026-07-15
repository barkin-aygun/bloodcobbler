import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  // Home = the leagues/tournaments listing (public) + the signed-in dashboard.
  index("routes/home.tsx"),

  // Competitions: create (sign-in) + public, view-only detail with commissioner
  // management (add teams, generate fixtures).
  route("competitions/new", "routes/competition-new.tsx"),
  route("competitions/:id", "routes/competition-detail.tsx"),
  route("competitions/:id/divisions", "routes/competition-divisions.tsx"),
  route("competitions/:id/schedule", "routes/competition-schedule.tsx"),
  route("competitions/:id/playoffs", "routes/competition-playoffs.tsx"),
  route("competitions/:id/seasons", "routes/competition-seasons.tsx"),

  // Fixtures: detail + confirm/commit, and the guided post-game report wizard.
  route("matches/:id", "routes/match-detail.tsx"),
  route("matches/:id/report", "routes/match-report.tsx"),
  route("matches/:id/inducements", "routes/match-inducements.tsx"),
  route("matches/:id/star-players", "routes/match-star-players.tsx"),

  // Teams: public, view-only detail + the roster builder (requires sign-in).
  route("teams/:id", "routes/team-detail.tsx"),
  route("teams/:id/manage", "routes/team-manage.tsx"),
  route("teams/new", "routes/team-new.tsx"),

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
