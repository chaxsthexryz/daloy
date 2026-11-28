import "./rare-ui.css";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLanguage } from "./Language";

export type StreamingResponseStatus = "streaming" | "done";
export type StreamingFeedback = "up" | "down" | null;

type Block =
  | { type: "p"; text: string }
  | { type: "quote"; text: string }
  | { type: "h"; level: number; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; start: number; items: string[] }
  | { type: "code"; lang: string; text: string };

type Inline =
  | { type: "text"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; href?: string; children: Inline[] };

const FENCE = /^\s*```(.*)$/;
const HEADING = /^(#{1,3})\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const ORDERED = /^\s*(\d+)[.)]\s+(.*)$/;
const SAFE_HREF = /^(https?:|mailto:|\/|#)/i;

const startsBlock = (line: string) =>
  FENCE.test(line) || HEADING.test(line) || QUOTE.test(line) || BULLET.test(line) || ORDERED.test(line);

function parseBlocks(src: string): Block[] {
  const lines = src.split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const fence = line.match(FENCE);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i] ?? "")) {
        body.push(lines[i] ?? "");
        i += 1;
      }
      i += 1;
      blocks.push({ type: "code", lang: (fence[1] ?? "").trim(), text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      blocks.push({ type: "h", level: heading[1]!.length, text: heading[2]! });
      i += 1;
      continue;
    }
    const listRx = BULLET.test(line) ? BULLET : ORDERED.test(line) ? ORDERED : QUOTE.test(line) ? QUOTE : null;
    if (listRx) {
      const items: string[] = [];
      const start = Number.parseInt(line.match(ORDERED)?.[1] ?? "1", 10);
      while (i < lines.length && listRx.test(lines[i] ?? "")) {
        const match = (lines[i] ?? "").match(listRx)!;
        items.push(match[match.length - 1] ?? "");
        i += 1;
      }
      if (listRx === QUOTE) blocks.push({ type: "quote", text: items.join("\n") });
      else if (listRx === BULLET) blocks.push({ type: "ul", items });
      else blocks.push({ type: "ol", start, items });
      continue;
    }
    const body = [line];
    i += 1;
    while (i < lines.length && (lines[i] ?? "").trim() && !startsBlock(lines[i] ?? "")) {
      body.push(lines[i] ?? "");
      i += 1;
    }
    blocks.push({ type: "p", text: body.join("\n") });
  }
  return blocks;
}

function closingParen(src: string, from: number): number {
  let depth = 0;
  for (let i = from; i < src.length; i += 1) {
    if (src[i] === "(") depth += 1;
    else if (src[i] === ")") {
      if (!depth) return i;
      depth -= 1;
    }
  }
  return -1;
}

function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  let i = 0;
  const flush = () => {
    if (text) {
      out.push({ type: "text", text });
      text = "";
    }
  };
  while (i < src.length) {
    const c = src[i]!;
    const next = src[i + 1] ?? "";
    if (c === "`") {
      const end = src.indexOf("`", i + 1);
      if (end >= 0) {
        flush();
        out.push({ type: "code", text: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    } else if (c === "*" && next === "*" && src[i + 2] && !/\s/.test(src[i + 2]!)) {
      const end = src.indexOf("**", i + 2);
      if (end >= 0) {
        flush();
        out.push({ type: "strong", children: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    } else if (c === "*" && next && !/\s/.test(next)) {
      const end = src.indexOf("*", i + 1);
      if (end >= 0) {
        flush();
        out.push({ type: "em", children: parseInline(src.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    } else if (c === "[") {
      const bracket = src.indexOf("]", i + 1);
      if (bracket > i && src[bracket + 1] === "(") {
        const paren = closingParen(src, bracket + 2);
        if (paren >= 0) {
          const href = src.slice(bracket + 2, paren);
          flush();
          out.push({
            type: "link",
            href: SAFE_HREF.test(href) ? href : undefined,
            children: parseInline(src.slice(i + 1, bracket)),
          });
          i = paren + 1;
          continue;
        }
      }
    }
    text += c;
    i += 1;
  }
  flush();
  return out;
}

function wordEnds(text: string): number[] {
  const ends: number[] = [];
  for (const m of text.matchAll(/\S+/g)) {
    ends.push(m.index + m[0].length);
  }
  return ends;
}

function RevealWord({ animate, children }: { animate: boolean; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !animate || typeof el.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    el.animate(
      [
        { opacity: 0, filter: "blur(4px)" },
        { opacity: 1, filter: "blur(0px)" },
      ],
      { duration: 280, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards" },
    );
  }, [animate]);
  return <span ref={ref}>{children}</span>;
}

type RenderCtx = { i: number; from: number };

function renderInline(nodes: Inline[], ctx: RenderCtx): ReactNode[] {
  return nodes.flatMap((node): ReactNode[] => {
    const key = ctx.i;
    if (node.type === "text") {
      return node.text.split(/(\s+)/).map((tok, t) => {
        if (!tok) return null;
        if (/^\s+$/.test(tok)) return tok.includes("\n") ? <br key={`b${key}-${t}`} /> : tok;
        ctx.i += 1;
        return (
          <RevealWord key={`w${ctx.i}`} animate={ctx.i > ctx.from}>
            {tok}
          </RevealWord>
        );
      });
    }
    if (node.type === "code") {
      ctx.i += 1;
      return [
        <RevealWord key={`w${ctx.i}`} animate={ctx.i > ctx.from}>
          <code className="rare-stream-inline-code">{node.text}</code>
        </RevealWord>,
      ];
    }
    const children = renderInline(node.children, ctx);
    if (node.type === "strong") return [<strong key={`s${key}`}>{children}</strong>];
    if (node.type === "em") return [<em key={`e${key}`}>{children}</em>];
    return [
      node.href ? (
        <a key={`a${key}`} href={node.href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      ) : (
        <span key={`a${key}`}>{children}</span>
      ),
    ];
  });
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="rare-stream-code">
      <div className="rare-stream-code-head">
        <span>{lang || "code"}</span>
        <button type="button" className="rare-stream-act" aria-label={t(copied ? "Copied" : "Copy code")} onClick={copy}>
          {copied ? "✓" : "⧉"}
        </button>
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  );
}

export type StreamingResponseProps = {
  text: string;
  animateOnMount?: boolean;
  actions?: boolean;
  onRetry?: () => void;
};

/**
 * RareUI Streaming Response: word-by-word blur-to-sharp progression with gliding caret,
 * inline markdown blocks, and Copy / Retry / feedback actions.
 */
export function StreamingResponse({
  text,
  animateOnMount = false,
  actions = true,
  onRetry,
}: StreamingResponseProps) {
  const { t } = useLanguage();
  const [shownLen, setShownLen] = useState(() => (animateOnMount ? 0 : text.length));
  const [status, setStatus] = useState<StreamingResponseStatus>(() => (animateOnMount ? "streaming" : "done"));
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<StreamingFeedback>(null);
  const animatedFromRef = useRef(animateOnMount ? 0 : Number.MAX_SAFE_INTEGER);

  useEffect(() => {
    if (!animateOnMount) {
      setShownLen(text.length);
      setStatus("done");
      return;
    }
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setShownLen(text.length);
      setStatus("done");
      return;
    }

    const ends = wordEnds(text);
    if (ends.length === 0) {
      setShownLen(text.length);
      setStatus("done");
      return;
    }

    let wordIdx = 0;
    let timer = 0;
    setStatus("streaming");

    const step = () => {
      wordIdx = Math.min(ends.length, wordIdx + 2);
      const nextLen = ends[wordIdx - 1] ?? text.length;
      setShownLen(nextLen);
      if (wordIdx >= ends.length) {
        setShownLen(text.length);
        setStatus("done");
        return;
      }
      timer = window.setTimeout(step, 46);
    };

    timer = window.setTimeout(step, 20);
    return () => window.clearTimeout(timer);
  }, [text, animateOnMount]);

  const visibleText = status === "streaming" ? text.slice(0, shownLen) : text;
  const blocks = parseBlocks(visibleText);
  const ctx: RenderCtx = { i: 0, from: animatedFromRef.current };

  const copyAll = () => {
    navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="rare-stream" data-slot="streaming-response" data-status={status}>
      <div className="rare-stream-body">
        {blocks.map((block, bIdx) => {
          const isLast = bIdx === blocks.length - 1;
          const caret = status === "streaming" && isLast ? <span className="rare-stream-caret" aria-hidden="true" /> : null;
          if (block.type === "code") {
            return <CodeBlock key={bIdx} lang={block.lang} text={block.text} />;
          }
          if (block.type === "h") {
            const content = renderInline(parseInline(block.text), ctx);
            if (block.level === 1) return <h3 key={bIdx}>{content}{caret}</h3>;
            if (block.level === 2) return <h4 key={bIdx}>{content}{caret}</h4>;
            return <h5 key={bIdx}>{content}{caret}</h5>;
          }
          if (block.type === "quote") {
            return <blockquote key={bIdx}>{renderInline(parseInline(block.text), ctx)}{caret}</blockquote>;
          }
          if (block.type === "ul") {
            return (
              <ul key={bIdx}>
                {block.items.map((item, idx) => (
                  <li key={idx}>
                    {renderInline(parseInline(item), ctx)}
                    {isLast && idx === block.items.length - 1 ? caret : null}
                  </li>
                ))}
              </ul>
            );
          }
          if (block.type === "ol") {
            return (
              <ol key={bIdx} start={block.start}>
                {block.items.map((item, idx) => (
                  <li key={idx}>
                    {renderInline(parseInline(item), ctx)}
                    {isLast && idx === block.items.length - 1 ? caret : null}
                  </li>
                ))}
              </ol>
            );
          }
          return (
            <p key={bIdx}>
              {renderInline(parseInline(block.text), ctx)}
              {caret}
            </p>
          );
        })}
      </div>

      {actions && status === "done" && (
        <div className="rare-stream-actions">
          <button
            type="button"
            className="rare-stream-act"
            aria-label={t(copied ? "Copied" : "Copy response")}
            title={t(copied ? "Copied" : "Copy response")}
            onClick={copyAll}
          >
            {copied ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 13l4 4L19 7" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="9" width="11" height="11" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            )}
          </button>
          {onRetry && (
            <button
              type="button"
              className="rare-stream-act"
              aria-label={t("Retry")}
              title={t("Retry")}
              onClick={onRetry}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="rare-stream-act"
            aria-label={t("Helpful")}
            aria-pressed={feedback === "up"}
            title={t("Helpful")}
            onClick={() => setFeedback((f) => (f === "up" ? null : "up"))}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M7 10v12M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
            </svg>
          </button>
          <button
            type="button"
            className="rare-stream-act"
            aria-label={t("Not helpful")}
            aria-pressed={feedback === "down"}
            title={t("Not helpful")}
            onClick={() => setFeedback((f) => (f === "down" ? null : "down"))}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M17 14V2M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
