import { Link } from "react-router";
import { and, desc, eq, isNull } from "drizzle-orm";

import type { Route } from "./+types/announcements";
import { getDb } from "~/lib/db/index.ts";
import { announcements, cmsPages } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";
import { Markdown } from "~/components/markdown.tsx";

export function meta(_: Route.MetaArgs) {
  return [{ title: "News — Bloodcobbler" }];
}

export async function loader({ context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("announcementsCms", env, db);
  // Global announcements only here; event-scoped ones show on their competition.
  const news = await db.select().from(announcements).where(and(eq(announcements.published, true), isNull(announcements.competitionId))).orderBy(desc(announcements.createdAt));
  const pages = await db.select({ slug: cmsPages.slug, title: cmsPages.title }).from(cmsPages).where(eq(cmsPages.published, true));
  return {
    news: news.map((n) => ({ id: n.id, title: n.title, body: n.body, date: n.createdAt.toISOString().slice(0, 10) })),
    pages,
  };
}

export default function Announcements({ loaderData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <Link to="/" className="text-sm text-muted hover:text-gold">← Home</Link>
      <h1 className="text-2xl font-bold text-blood-bright">News</h1>

      {d.pages.length > 0 && (
        <div className="flex flex-wrap gap-2 text-sm">
          {d.pages.map((p) => (
            <Link key={p.slug} to={`/pages/${p.slug}`} className="rounded border border-line px-2 py-0.5 hover:border-gold hover:text-gold">{p.title}</Link>
          ))}
        </div>
      )}

      {d.news.length === 0 ? (
        <p className="text-sm text-muted">No announcements.</p>
      ) : (
        d.news.map((n) => (
          <article key={n.id} className="rounded-lg border border-line bg-surface p-4">
            <h2 className="font-semibold text-parchment">{n.title}</h2>
            <div className="text-xs text-muted">{n.date}</div>
            <div className="mt-2"><Markdown source={n.body} /></div>
          </article>
        ))
      )}
    </div>
  );
}
