import { Link } from "react-router";
import { desc, eq } from "drizzle-orm";

import type { Route } from "./+types/admin-feedback";
import { requireAdmin } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { users } from "~/lib/db/schema.ts";
import { feedback } from "~/lib/db/schema/feedback.ts";

export function meta(_: Route.MetaArgs) {
  return [{ title: "Feedback — Bloodcobbler" }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const env = context.cloudflare.env;
  await requireAdmin(request, env);
  const db = getDb(env);
  const rows = await db
    .select({
      id: feedback.id,
      message: feedback.message,
      url: feedback.url,
      page: feedback.page,
      userAgent: feedback.userAgent,
      consoleLog: feedback.consoleLog,
      createdAt: feedback.createdAt,
      handle: users.handle,
    })
    .from(feedback)
    .leftJoin(users, eq(users.id, feedback.userId))
    .orderBy(desc(feedback.createdAt))
    .limit(200);

  return {
    items: rows.map((r) => ({
      id: r.id,
      message: r.message,
      url: r.url,
      page: r.page,
      userAgent: r.userAgent,
      consoleLog: r.consoleLog ?? [],
      who: r.handle ?? "anonymous",
      when: r.createdAt.toISOString(),
    })),
  };
}

export default function AdminFeedback({ loaderData }: Route.ComponentProps) {
  const { items } = loaderData;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to="/" className="text-sm text-muted hover:text-gold">← Home</Link>
      <h1 className="text-2xl font-bold text-blood-bright">Feedback (admin)</h1>
      <p className="text-sm text-muted">
        Submitted from the in-app 💬 Feedback widget. Newest first. Each report
        carries the page it came from and a recent console log for triage.
      </p>

      {items.length === 0 && <p className="text-sm text-muted">No feedback yet.</p>}

      <ul className="space-y-3">
        {items.map((f) => (
          <li key={f.id} className="rounded-lg border border-line bg-surface p-4">
            <div className="whitespace-pre-wrap text-sm text-parchment">{f.message}</div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
              <span>
                by <span className="text-gold">{f.who}</span>
              </span>
              {f.page && <span>· {f.page}</span>}
              <span>· {new Date(f.when).toLocaleString()}</span>
            </div>
            {(f.url || f.userAgent || f.consoleLog.length > 0) && (
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer text-muted hover:text-gold">
                  Details{f.consoleLog.length > 0 ? ` · ${f.consoleLog.length} console line(s)` : ""}
                </summary>
                <div className="mt-2 space-y-2 text-muted">
                  {f.url && (
                    <div className="break-all">
                      <span className="uppercase tracking-wide">URL:</span> {f.url}
                    </div>
                  )}
                  {f.userAgent && (
                    <div className="break-all">
                      <span className="uppercase tracking-wide">UA:</span> {f.userAgent}
                    </div>
                  )}
                  {f.consoleLog.length > 0 && (
                    <pre className="max-h-64 overflow-auto rounded bg-pitch p-2 text-[11px] leading-snug">
                      {f.consoleLog
                        .map((c) => `[${c.level}] ${c.t} ${c.msg}`)
                        .join("\n")}
                    </pre>
                  )}
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
