// Agent-written HTML only ever renders here: a sandboxed iframe with an opaque origin (no
// allow-same-origin) and a content policy that blocks every network request.

const POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:";

/** The document the frame loads: the policy first, then the agent's markup. */
export function htmlDocument(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"></head><body>${html}</body></html>`;
}

export function AgentHtml({ html, title = "Preview", height = 280 }: { html: string; title?: string; height?: number }) {
  return <iframe className="pk-frame" title={title} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={htmlDocument(html)} style={{ height }} />;
}
