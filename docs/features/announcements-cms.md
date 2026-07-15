# Announcements & content CMS

**Flag:** `announcementsCms` (default off) — env `FLAG_ANNOUNCEMENTS_CMS`, or a `feature_flags` row.

## What it does
Announcements (dated posts) and static content pages (rules, interpretations,
house rules, links). Announcements are **event-scoped**: an admin manages global
ones; a **commissioner** manages announcements for competitions they run.
Public `/announcements` lists **global** published posts + page links;
`/pages/:slug` renders a published page; `/admin/cms` is the admin editor for
global announcements + pages; a competition's own announcements show (and are
managed by its commissioner) on the competition page.

## Data model
`app/lib/db/schema/cms.ts` → `announcements(id, title, body, published,
competition_id, created_at)` — `competition_id` null = global (admin-only), set =
that event's commissioner. `cms_pages(id, slug UNIQUE, title, body, published,
updated_at)`.

## Authorization
`canManageAnnouncement(ctx, { competitionId })` (pure, unit-tested) = admin (any,
incl. global) OR commissioner of the announcement's competition. Global
announcements are admin-only. Enforced server-side in the competition-detail
add/delete actions and `/admin/cms` (requireAdmin for global).

## Routes
- `/announcements` — public (flag), global posts only. `/pages/:slug` — public.
- `/admin/cms` — admin only (requireAdmin) + flag (global announcements + pages).
- `/competitions/:id` — shows the competition's announcements; its commissioner
  (or an admin) can post/delete them there.
- A "News" nav link appears when the flag is on.

## How to enable / disable
`FLAG_ANNOUNCEMENTS_CMS=on` in `.dev.vars`, or a `feature_flags` row.

## Rendering
Bodies are **Markdown-lite** (`app/lib/markdown.ts`, pure + tested): `#`/`##`/`###`
headings, `- ` lists, blank-line paragraphs, and inline `**bold**`, `*italic*`,
`` `code` ``, `[text](url)` links. Rendered to React elements (never raw HTML) by
`app/components/markdown.tsx`, so it's XSS-safe.

## Deferred / notes
- No revision history. Full CommonMark (tables, images, nested lists) is out of
  scope — the lite subset covers rules/house-rules/links.
