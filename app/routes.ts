import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),

  // Roster browser (public) — proves the reference-data pipeline end to end.
  route("rosters", "routes/rosters.tsx"),
  route("rosters/:teamName", "routes/roster-detail.tsx"),

  // Team creation / roster builder (requires sign-in).
  route("teams/new", "routes/team-new.tsx"),

  // Auth
  route("login", "routes/login.tsx"),
  route("logout", "routes/logout.tsx"),
  route("dev-login", "routes/dev-login.tsx"),
  // better-auth's OAuth endpoints (Discord callback, sign-in, sign-out, …).
  route("api/auth/*", "routes/api.auth.tsx"),
] satisfies RouteConfig;
