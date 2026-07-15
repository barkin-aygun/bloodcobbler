# Feedback

**Flag:** none — cross-cutting infra (like `/admin/flags`), not behind a product
flag, so it "just works" once merged. The admin read view is gated by the
**admin** role, not a flag. **No environment variables are required.**

## What it does
A global "💬 Feedback" button (fixed, bottom-right) is shown to signed-in users on
every page (mounted in `app/root.tsx`'s layout). Clicking it opens a small panel
with a textarea + Send. The widget keeps a ring buffer of recent console output
(`console.log/info/warn/error`) and uncaught errors
(`window.error`/`unhandledrejection`) while mounted; on Send it POSTs JSON to
`/feedback`:

```json
{ "message": "...", "url": "https://…/teams/1/manage",
  "page": "/teams/1/manage", "userAgent": "…",
  "console_log/consoleLog": [ { "t": "…", "level": "error", "msg": "…" } ] }
```

Ported from the sibling Blitzle/bloodygit widget (`ui/web/feedback.js`), rebuilt as
a React component in Bloodcobbler's stack. The bloodygit game-id / game-state
attachment is dropped (Bloodcobbler has no live game state).

Validation/normalisation is the pure, unit-tested `app/lib/feedback.ts`
(`parseFeedback`): the message is required and capped at 2000 chars, the console
log keeps only the last 100 entries, and context strings are length-bounded. The
same module is the single source of truth for the widget and the server action.

## Data model
`app/lib/db/schema/feedback.ts` → table `feedback` (migration
`drizzle/0017_feedback.sql`):

| Column        | Type              | Notes                                    |
|---------------|-------------------|------------------------------------------|
| `id`          | text (uuid) PK    |                                          |
| `user_id`     | text, nullable    | submitter, or null if signed out/anon    |
| `message`     | text, not null    | the report (≤ 2000 chars)                |
| `url`         | text, default ''  | `location.href`                          |
| `page`        | text, default ''  | `location.pathname`                      |
| `user_agent`  | text, default ''  | browser UA                               |
| `console_log` | text (json), '[]' | last ~100 `{ t, level, msg }` entries    |
| `created_at`  | integer (ts)      | defaults to `unixepoch()`                |

No new tables beyond `feedback`; nothing else is mutated.

## Routes
- `POST /feedback` (`routes/feedback.tsx`) — validates via `parseFeedback`,
  attaches the current user's id if signed in, inserts one row. Anonymous
  submissions are allowed (the action doesn't require sign-in); the widget itself
  is only shown to signed-in users. GET returns 405.
- `/admin/feedback` (`routes/admin-feedback.tsx`) — **admin only** (`requireAdmin`,
  403 otherwise). Lists submissions newest-first (message, who/anonymous, page,
  time) with the URL, UA, and console log in an expandable `<details>`. Linked
  from the header's admin nav ("Feedback", next to "Flags"). Replaces Blitzle's
  `MP_FEEDBACK_TOKEN`-gated read — no token/env var.

## How to enable / disable
Always on (no flag). The button appears for any signed-in user; the admin view
requires the admin role. To hide the button, remove the `{user && <FeedbackWidget />}`
mount in `app/root.tsx`.

## Deferred / notes
- Console capture starts when the widget mounts (client hydration), so logs from
  before hydration aren't captured — acceptable for triage.
- No R2 / external export (bloodygit shipped to R2 because it ran on an ephemeral
  DB; D1 is durable here).
- No rate-limiting / spam protection yet; add if abused.
