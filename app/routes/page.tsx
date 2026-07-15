import { Link, data } from "react-router";
import { and, eq } from "drizzle-orm";

import type { Route } from "./+types/page";
import { getDb } from "~/lib/db/index.ts";
import { cmsPages } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { Markdown } from "~/components/markdown.tsx";

export function meta({ data }: Route.MetaArgs) {
  return [{ title: data ? `${data.title} — Bloodcobbler` : "Page — Bloodcobbler" }];
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("announcementsCms", env, db);
  const page = await db.query.cmsPages.findFirst({
    where: and(eq(cmsPages.slug, params.slug), eq(cmsPages.published, true)),
  });
  if (!page) throw data("Page not found.", { status: 404 });
  return { title: page.title, body: page.body };
}

export default function Page({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link to="/announcements" className="text-sm text-muted hover:text-gold">← News</Link>
      <h1 className="text-2xl font-bold text-blood-bright">{d.title}</h1>
      <Markdown source={d.body} />
    </div>
  );
}
