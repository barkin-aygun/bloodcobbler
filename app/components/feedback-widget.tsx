import { useEffect, useRef, useState } from "react";

import { MAX_CONSOLE_ENTRIES, type ConsoleEntry } from "~/lib/feedback.ts";

/**
 * The global feedback widget: a fixed "💬 Feedback" button (bottom-right) that
 * opens a panel with a textarea + Send. It keeps a ring buffer of recent console
 * output and uncaught errors and, on Send, POSTs the message + page + URL + UA +
 * the last {@link MAX_CONSOLE_ENTRIES} log lines to `/feedback`.
 *
 * Mounted in the root layout for signed-in users. Client-only behaviour (console
 * patching, fetch) lives in effects/handlers so SSR renders inert markup.
 */

const RING_MAX = 200;
const LEVELS = ["error", "warn", "log", "info"] as const;

function fmt(a: unknown): string {
  try {
    if (a instanceof Error) return a.stack || `${a.name}: ${a.message}`;
    if (a && typeof a === "object") return JSON.stringify(a);
    return String(a);
  } catch {
    return String(a);
  }
}

export function FeedbackWidget() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);
  const logRef = useRef<ConsoleEntry[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Patch console + window error handlers into a ring buffer while mounted.
  useEffect(() => {
    const log = logRef.current;
    const push = (level: string, args: unknown[]) => {
      try {
        log.push({
          t: new Date().toISOString(),
          level,
          msg: args.map(fmt).join(" ").slice(0, 1000),
        });
        if (log.length > RING_MAX) log.shift();
      } catch {
        /* never let logging break the page */
      }
    };

    const originals: Partial<Record<string, (...a: unknown[]) => void>> = {};
    for (const lvl of LEVELS) {
      const orig = console[lvl]?.bind(console);
      originals[lvl] = orig;
      console[lvl] = (...args: unknown[]) => {
        push(lvl, args);
        orig?.(...args);
      };
    }
    const onError = (e: ErrorEvent) =>
      push("error", [`${e.message} @ ${e.filename || "?"}:${e.lineno || 0}`, e.error]);
    const onRejection = (e: PromiseRejectionEvent) =>
      push("error", ["unhandledrejection", e.reason]);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);

    return () => {
      for (const lvl of LEVELS) {
        if (originals[lvl]) console[lvl] = originals[lvl]!;
      }
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  useEffect(() => {
    if (open) textareaRef.current?.focus();
  }, [open]);

  const send = async () => {
    const trimmed = message.trim();
    if (!trimmed) {
      setStatus("Write something first.");
      return;
    }
    setSending(true);
    setStatus("Sending…");
    try {
      const res = await fetch("/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: trimmed,
          url: location.href,
          page: location.pathname,
          userAgent: navigator.userAgent,
          consoleLog: logRef.current.slice(-MAX_CONSOLE_ENTRIES),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStatus("Thanks! Sent ✓");
      setMessage("");
      setTimeout(() => setOpen(false), 1200);
    } catch (e) {
      setStatus(`Couldn't send: ${e instanceof Error ? e.message : "error"}`);
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {open && (
        <div className="fixed bottom-[62px] right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-lg border border-line bg-surface p-4 shadow-xl">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gold">Report a bug / suggestion</h3>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="close"
              className="text-muted hover:text-blood-bright"
            >
              ✕
            </button>
          </div>
          <p className="-mt-1 text-xs text-muted">
            The page and recent console logs are attached automatically.
          </p>
          <textarea
            ref={textareaRef}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={2000}
            placeholder="What happened? What were you trying to do?"
            className="min-h-[80px] w-full resize-y rounded border border-line bg-pitch p-2 text-sm text-parchment"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={send}
              disabled={sending}
              className="flex-1 rounded bg-blood px-3 py-1.5 text-sm font-medium text-parchment hover:bg-blood-bright disabled:opacity-50"
            >
              Send
            </button>
            {status && <span className="text-xs text-muted">{status}</span>}
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Report a bug or suggestion"
        className="fixed bottom-4 right-4 z-50 rounded-full border border-line bg-surface-2 px-4 py-2 text-sm text-parchment shadow-lg hover:border-gold hover:text-gold"
      >
        💬 Feedback
      </button>
    </>
  );
}
