import type { Inline } from "~/lib/markdown.ts";
import { parseBlocks } from "~/lib/markdown.ts";

function Inlines({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.type) {
          case "bold":
            return <strong key={i}>{n.text}</strong>;
          case "italic":
            return <em key={i}>{n.text}</em>;
          case "code":
            return <code key={i} className="rounded bg-surface-2 px-1">{n.text}</code>;
          case "link":
            return (
              <a key={i} href={n.href} className="text-gold hover:underline" rel="noreferrer noopener" target="_blank">
                {n.text}
              </a>
            );
          default:
            return <span key={i}>{n.text}</span>;
        }
      })}
    </>
  );
}

/** Render Markdown-lite content as React elements (never raw HTML). */
export function Markdown({ source }: { source: string }) {
  const blocks = parseBlocks(source);
  return (
    <div className="space-y-3 text-sm text-parchment">
      {blocks.map((b, i) => {
        if (b.type === "heading") {
          const cls = b.level === 1 ? "text-xl font-bold" : b.level === 2 ? "text-lg font-semibold" : "font-semibold";
          return <p key={i} className={`${cls} text-parchment`}><Inlines nodes={b.content} /></p>;
        }
        if (b.type === "list") {
          return (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {b.items.map((it, j) => <li key={j}><Inlines nodes={it} /></li>)}
            </ul>
          );
        }
        return <p key={i}><Inlines nodes={b.content} /></p>;
      })}
    </div>
  );
}
