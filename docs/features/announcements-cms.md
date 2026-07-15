# Announcements & content CMS

**Flag:** `announcementsCms` (default off) — env `FLAG_ANNOUNCEMENTS_CMS`, or a `feature_flags` row.

## What it does
Admin-editable announcements (dated posts) and static content pages (rules,
interpretations, house rules, links). Public `/announcements` lists published
posts + page links; `/pages/:slug` renders a published page; `/admin/cms` is the
admin editor (create/publish/delete posts; upsert/delete pages by slug).

## Data model
`app/lib/db/schema/cms.ts` → `announcements(id, title, body, published,
created_at)` and `cms_pages(id, slug UNIQUE, title, body, published, updated_at)`.

## Routes
- `/announcements` — public (flag). `/pages/:slug` — public (flag, published only).
- `/admin/cms` — admin only (requireAdmin) + flag.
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
