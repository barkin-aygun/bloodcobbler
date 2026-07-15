/**
 * Tiny, dependency-free Markdown-lite parser (pure) for admin CMS content.
 *
 * Block level: `# `/`## `/`### ` headings, `- ` unordered list items, blank-line
 * separated paragraphs. Inline: **bold**, *italic*, `code`, and [text](url) links.
 * Rendered to React elements (never raw HTML) by the Markdown component, so it's
 * XSS-safe even though only admins author content.
 */
export type Inline =
  | { type: "text"; text: string }
  | { type: "bold"; text: string }
  | { type: "italic"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; text: string; href: string };

const INLINE_RE = /(\[([^\]]+)\]\(([^)]+)\))|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(`([^`]+)`)/g;

/** Split a line into inline segments (bold/italic/code/link/text). */
export function parseInline(line: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  INLINE_RE.lastIndex = 0;
  while ((m = INLINE_RE.exec(line)) !== null) {
    if (m.index > last) out.push({ type: "text", text: line.slice(last, m.index) });
    if (m[1]) out.push({ type: "link", text: m[2]!, href: m[3]! });
    else if (m[4]) out.push({ type: "bold", text: m[5]! });
    else if (m[6]) out.push({ type: "italic", text: m[7]! });
    else if (m[8]) out.push({ type: "code", text: m[9]! });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ type: "text", text: line.slice(last) });
  return out;
}

export type Block =
  | { type: "heading"; level: number; content: Inline[] }
  | { type: "list"; items: Inline[][] }
  | { type: "paragraph"; content: Inline[] };

/** Parse a whole document into block-level nodes. */
export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: Inline[][] | null = null;

  const flushPara = () => {
    if (para.length) {
      blocks.push({ type: "paragraph", content: parseInline(para.join(" ")) });
      para = [];
    }
  };
  const flushList = () => {
    if (list) {
      blocks.push({ type: "list", items: list });
      list = null;
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const item = /^-\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      flushList();
      blocks.push({ type: "heading", level: heading[1]!.length, content: parseInline(heading[2]!) });
    } else if (item) {
      flushPara();
      (list ??= []).push(parseInline(item[1]!));
    } else if (line.trim() === "") {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return blocks;
}
