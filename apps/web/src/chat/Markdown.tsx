// A small Markdown reader for replies: paragraphs, lists, headings, quotes, tables, fenced code,
// inline code, bold, italics and links. It builds React elements, so agent text never becomes markup; an
// ```html fence can be previewed only inside the sandboxed frame.

import { type ReactNode, useState } from "react";
import { AgentHtml } from "./AgentHtml.tsx";

export type MdBlock =
  | { kind: "p"; text: string }
  | { kind: "h"; level: number; text: string }
  | { kind: "ul" | "ol"; items: string[] }
  | { kind: "code"; lang: string; text: string }
  | { kind: "quote"; text: string }
  | { kind: "table"; head: string[]; rows: string[][] };

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
const isRule = (line: string | undefined): boolean => !!line && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

/** Splits text into blocks. Pure. */
export function parseMarkdown(src: string): MdBlock[] {
  const out: MdBlock[] = [];
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "p", text: para.join("\n") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = /^```\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !/^```\s*$/.test(lines[i]!); i++) body.push(lines[i]!);
      out.push({ kind: "code", lang: fence[1] ?? "", text: body.join("\n") });
      continue;
    }
    if (line.trim().startsWith("|") && isRule(lines[i + 1])) {
      flush();
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.trim().startsWith("|"); i++) rows.push(cells(lines[i]!));
      i--;
      out.push({ kind: "table", head, rows });
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      flush();
      const last = out[out.length - 1];
      if (last && last.kind === "quote") last.text += `\n${quote[1]}`;
      else out.push({ kind: "quote", text: quote[1] ?? "" });
      continue;
    }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.+)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (heading) {
      flush();
      out.push({ kind: "h", level: heading[1]!.length, text: heading[2]! });
    } else if (bullet || numbered) {
      flush();
      const kind = bullet ? "ul" : "ol";
      const last = out[out.length - 1];
      const text = (bullet ?? numbered)![1]!;
      if (last && last.kind === kind) last.items.push(text);
      else out.push({ kind, items: [text] });
    } else if (!line.trim()) flush();
    else para.push(line);
  }
  flush();
  return out;
}

const INLINE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const [whole] = m;
    const key = `${m.index}`;
    if (m[1]) out.push(<code key={key}>{whole.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={key}>{whole.slice(2, -2)}</strong>);
    else if (m[3]) out.push(<em key={key}>{whole.slice(1, -1)}</em>);
    else if (m[4] && m[5])
      out.push(
        <a key={key} href={m[5]} target="_blank" rel="noreferrer noopener">
          {whole.slice(1, whole.indexOf("]"))}
        </a>,
      );
    at = m.index + whole.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [preview, setPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const html = lang === "html";
  const copy = () =>
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  return (
    <figure className="pk-code">
      <figcaption>
        <span>{lang || "text"}</span>
        <span className="pk-code-actions">
          {html && (
            <button type="button" className="pk-link" onClick={() => setPreview(!preview)}>
              {preview ? "Show code" : "Preview"}
            </button>
          )}
          <button type="button" className="pk-link" onClick={copy}>
            {copied ? "Copied" : "Copy"}
          </button>
        </span>
      </figcaption>
      {preview ? <AgentHtml html={text} /> : <pre>{text}</pre>}
    </figure>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="pk-md">
      {parseMarkdown(text).map((b, i) => {
        switch (b.kind) {
          case "p":
            return <p key={i}>{inline(b.text)}</p>;
          case "h":
            return <h4 key={i}>{inline(b.text)}</h4>;
          case "ul":
            return (
              <ul key={i}>
                {b.items.map((t, k) => (
                  <li key={k}>{inline(t)}</li>
                ))}
              </ul>
            );
          case "ol":
            return (
              <ol key={i}>
                {b.items.map((t, k) => (
                  <li key={k}>{inline(t)}</li>
                ))}
              </ol>
            );
          case "code":
            return <CodeBlock key={i} lang={b.lang} text={b.text} />;
          case "quote":
            return <blockquote key={i}>{inline(b.text)}</blockquote>;
          case "table":
            return (
              <div key={i} className="pk-table-wrap">
                <table>
                  <thead>
                    <tr>
                      {b.head.map((h, k) => (
                        <th key={k}>{inline(h)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, k) => (
                      <tr key={k}>
                        {b.head.map((_, c) => (
                          <td key={c}>{inline(r[c] ?? "")}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
        }
      })}
    </div>
  );
}
