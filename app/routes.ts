import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  // Home = the leagues/tournaments listing (public) + the signed-in dashboard.
  index("routes/home.tsx"),

  // Public, view-only detail pages.
  route("competitions/:id", "routes/competition-detail.tsx"),
  route("teams/:id", "routes/team-detail.tsx"),

  // Team creation / roster builder (requires sign-in).
  route("teams/new", "routes/team-new.tsx"),

  // Auth
  route("login", "routes/login.tsx"),
  route("logout", "routes/logout.tsx"),
  route("dev-login", "routes/dev-login.tsx"),
  // better-auth's OAuth endpoints (Discord callback, sign-in, sign-out, …).
  route("api/auth/*", "routes/api.auth.tsx"),
] satisfies RouteConfig;
