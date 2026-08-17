import { Form, Link, redirect } from "react-router";
import { desc, eq } from "drizzle-orm";

import type { Route } from "./+types/admin-cms";
import { requireAdmin } from "~/lib/authz/guards.server.ts";
import { ConfirmButton } from "~/components/confirm-button.tsx";
import { getDb } from "~/lib/db/index.ts";
import { announcements, cmsPages } from "~/lib/db/schema/features.ts";
import { requireFlag } from "~/lib/flags.server.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "CMS — Bloodcobbler" }];
}

function slugify(s: string): string {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("announcementsCms", env, db);
  await requireAdmin(request, env);
  const news = await db.select().from(announcements).orderBy(desc(announcements.createdAt));
  const pages = await db.select().from(cmsPages);
  return { news, pages };
}

export async function action({ request, context }: Route.ActionArgs) {
  const env = context.cloudflare.env;
  const db = getDb(env);
  await requireFlag("announcementsCms", env, db);
  await requireAdmin(request, env);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const back = redirect("/admin/cms");

  if (intent === "add-news") {
    const title = String(form.get("title") ?? "").trim();
    if (!title) return { error: "Title required." };
    await db.insert(announcements).values({ title, body: String(form.get("body") ?? ""), published: form.get("published") === "on" });
    return back;
  }
  if (intent === "del-news") {
    await db.delete(announcements).where(eq(announcements.id, String(form.get("id") ?? "")));
    return back;
  }
  if (intent === "save-page") {
    const title = String(form.get("title") ?? "").trim();
    const slug = slugify(String(form.get("slug") ?? title));
    if (!title || !slug) return { error: "Title + slug required." };
    const body = String(form.get("body") ?? "");
    const published = form.get("published") === "on";
    const existing = await db.query.cmsPages.findFirst({ where: eq(cmsPages.slug, slug) });
    if (existing) {
      await db.update(cmsPages).set({ title, body, published, updatedAt: new Date() }).where(eq(cmsPages.slug, slug));
    } else {
      await db.insert(cmsPages).values({ slug, title, body, published });
    }
    return back;
  }
  if (intent === "del-page") {
    await db.delete(cmsPages).where(eq(cmsPages.id, String(form.get("id") ?? "")));
    return back;
  }
  return { error: "Unknown action." };
}

export default function AdminCms({ loaderData, actionData }: Route.ComponentProps) {
  const d = loaderData;
  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <Link to="/" className="text-sm text-muted hover:text-gold">← Home</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Content CMS (admin)</h1>
      {actionData?.error && <p className="text-sm text-blood-bright">{actionData.error}</p>}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Announcements</h2>
        {d.news.map((n) => (
          <div key={n.id} className="flex items-center justify-between rounded border border-line bg-surface px-3 py-2 text-sm">
            <span>{n.title} {n.published ? "" : <span className="text-muted">(draft)</span>}</span>
            <Form method="post"><input type="hidden" name="intent" value="del-news" /><input type="hidden" name="id" value={n.id} /><ConfirmButton label="delete" tone="danger" className="text-xs text-muted hover:text-blood-bright" title="Delete this announcement?" body="It disappears from the news list for everyone. This cannot be undone." confirmLabel="Delete" /></Form>
          </div>
        ))}
        <Form method="post" className="space-y-2 rounded border border-line bg-surface p-3 text-sm">
          <input type="hidden" name="intent" value="add-news" />
          <input name="title" placeholder="Announcement title" className="w-full rounded border border-line bg-pitch px-2 py-1" />
          <textarea name="body" placeholder="Body" rows={3} className="w-full rounded border border-line bg-pitch px-2 py-1" />
          <label className="text-muted"><input type="checkbox" name="published" defaultChecked /> published</label>
          <button className="ml-2 rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Post</button>
        </Form>
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Pages (rules / house rules / links)</h2>
        {d.pages.map((p) => (
          <div key={p.id} className="flex items-center justify-between rounded border border-line bg-surface px-3 py-2 text-sm">
            <Link to={`/pages/${p.slug}`} className="hover:text-gold">{p.title} <span className="text-muted">/{p.slug}</span></Link>
            <Form method="post"><input type="hidden" name="intent" value="del-page" /><input type="hidden" name="id" value={p.id} /><ConfirmButton label="delete" tone="danger" className="text-xs text-muted hover:text-blood-bright" title="Delete this page?" body="Any link pointing at it will start returning a 404. This cannot be undone." confirmLabel="Delete" /></Form>
          </div>
        ))}
        <Form method="post" className="space-y-2 rounded border border-line bg-surface p-3 text-sm">
          <input type="hidden" name="intent" value="save-page" />
          <div className="flex gap-2">
            <input name="title" placeholder="Page title" className="flex-1 rounded border border-line bg-pitch px-2 py-1" />
            <input name="slug" placeholder="slug (optional)" className="w-40 rounded border border-line bg-pitch px-2 py-1" />
          </div>
          <textarea name="body" placeholder="Body (plain text / links)" rows={4} className="w-full rounded border border-line bg-pitch px-2 py-1" />
          <label className="text-muted"><input type="checkbox" name="published" defaultChecked /> published</label>
          <button className="ml-2 rounded border border-line px-3 py-1 hover:border-gold hover:text-gold">Save page (upsert by slug)</button>
        </Form>
      </section>
    </div>
  );
}
