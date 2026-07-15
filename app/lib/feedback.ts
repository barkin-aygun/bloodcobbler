/**
 * Pure validation/normalisation for a feedback submission.
 *
 * The `/feedback` action and the widget both go through this so the rules (a
 * required, length-capped message; a bounded console-log ring buffer; capped
 * context strings) live in one tested place with no DB or DOM dependency.
 */

/** One captured console / error line from the widget's ring buffer. */
export interface ConsoleEntry {
  /** ISO timestamp. */
  t: string;
  /** console level: log | info | warn | error. */
  level: string;
  /** The formatted message (already truncated client-side). */
  msg: string;
}

export interface FeedbackSubmission {
  message: string;
  url: string;
  page: string;
  userAgent: string;
  consoleLog: ConsoleEntry[];
}

export const MAX_MESSAGE = 2000;
export const MAX_CONSOLE_ENTRIES = 100;
const MAX_URL = 1000;
const MAX_PAGE = 500;
const MAX_UA = 500;
const MAX_ENTRY_MSG = 1000;

export type ParseResult =
  | { ok: true; value: FeedbackSubmission }
  | { ok: false; error: string };

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** Coerce one console entry from untrusted input, truncating its message. */
function normalizeEntry(raw: unknown): ConsoleEntry {
  const e = (raw ?? {}) as Record<string, unknown>;
  return {
    t: str(e.t).slice(0, 40),
    level: str(e.level).slice(0, 12) || "log",
    msg: str(e.msg).slice(0, MAX_ENTRY_MSG),
  };
}

/**
 * Validate + normalise a raw JSON body into a FeedbackSubmission. The message is
 * required (non-empty after trim) and capped; the console log keeps only the last
 * {@link MAX_CONSOLE_ENTRIES} entries; context strings are length-bounded.
 */
export function parseFeedback(body: unknown): ParseResult {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Invalid submission." };
  }
  const b = body as Record<string, unknown>;
  const message = str(b.message).trim();
  if (!message) return { ok: false, error: "Write something first." };

  const rawLog = Array.isArray(b.consoleLog) ? b.consoleLog : [];
  const consoleLog = rawLog.slice(-MAX_CONSOLE_ENTRIES).map(normalizeEntry);

  return {
    ok: true,
    value: {
      message: message.slice(0, MAX_MESSAGE),
      url: str(b.url).slice(0, MAX_URL),
      page: str(b.page).slice(0, MAX_PAGE),
      userAgent: str(b.userAgent).slice(0, MAX_UA),
      consoleLog,
    },
  };
}
