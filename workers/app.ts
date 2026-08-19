import { createRequestHandler } from "react-router";

import { shorthandRedirect } from "../app/lib/league-url.ts";

declare module "react-router" {
  export interface AppLoadContext {
    cloudflare: {
      env: Env;
      ctx: ExecutionContext;
    };
  }
}

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  fetch(request, env, ctx) {
    // `<slug>.bb-league.com` is shorthand for `bb-league.com/league/<slug>`.
    // Resolving it here — ahead of React Router — keeps every league on one
    // canonical origin, so sessions, OAuth and shared links only ever have one
    // address to reason about. Permanent, because the path form IS the address
    // now; the subdomain is a convenience that should not accumulate traffic.
    const canonical = shorthandRedirect(new URL(request.url), env);
    if (canonical) return Response.redirect(canonical, 301);

    return requestHandler(request, {
      cloudflare: { env, ctx },
    });
  },
} satisfies ExportedHandler<Env>;
