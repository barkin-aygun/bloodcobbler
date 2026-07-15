import type { Route } from "./+types/feedback";
import { getOptionalUser } from "~/lib/authz/guards.server.ts";
import { getDb } from "~/lib/db/index.ts";
import { feedback } from "~/lib/db/schema/feedback.ts";
import { parseFeedback } from "~/lib/feedback.ts";

/**
 * Feedback endpoint (cross-cutting infra, no product flag). The in-app widget
 * POSTs JSON here; we validate through the pure parser, attach the signed-in
 * user's id (if any), and insert one row. Submissions may be anonymous.
 */
export async function action({ request, context }: Route.ActionArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed." }, { status: 405 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid submission." }, { status: 400 });
  }
  const parsed = parseFeedback(body);
  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  const env = context.cloudflare.env;
  const user = await getOptionalUser(request, env);
  const db = getDb(env);
  await db.insert(feedback).values({
    userId: user?.id ?? null,
    message: parsed.value.message,
    url: parsed.value.url,
    page: parsed.value.page,
    userAgent: parsed.value.userAgent,
    consoleLog: parsed.value.consoleLog,
  });
  return Response.json({ ok: true });
}

// GET is not used (the widget only POSTs); make it explicit rather than 404.
export function loader() {
  return Response.json({ error: "Method not allowed." }, { status: 405 });
}
