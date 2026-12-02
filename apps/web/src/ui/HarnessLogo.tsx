// An agent CLI's own logo (public/logos/harness, from Lobe Icons 1.104.0, MIT). App tiles with
// their own colours are drawn as they are; one-colour glyphs take the text colour through a mask.
// The practice agent gets the app's own dithered mark; an unknown harness gets its initial.

import type { CSSProperties } from "react";
import { DitherMark } from "./Dither.tsx";

type Logo = { file: string; kind: "tile" | "glyph" | "mono" };

const LOGOS: Record<string, Logo> = {
  kiro: { file: "kiro", kind: "tile" },
  "claude-code": { file: "claude-code", kind: "glyph" },
  codex: { file: "codex", kind: "tile" },
  gemini: { file: "gemini", kind: "tile" },
  cursor: { file: "cursor", kind: "mono" },
  opencode: { file: "opencode", kind: "mono" },
  goose: { file: "goose", kind: "mono" },
};

const src = (file: string) => `${import.meta.env.BASE_URL}logos/harness/${file}.svg`;

export function HarnessLogo({ id, name, size = 18 }: { id: string; name: string; size?: number }) {
  if (id === "fake") return <DitherMark size={size} cell={Math.max(1, Math.round(size / 11))} />;
  const logo = LOGOS[id];
  const style = { "--logo-size": `${size}px` } as CSSProperties;
  if (!logo) {
    return (
      <span className="pk-logo is-letter" style={style} aria-hidden>
        {(name.trim()[0] ?? "?").toUpperCase()}
      </span>
    );
  }
  if (logo.kind === "mono") {
    const url = `url("${src(logo.file)}")`;
    return <span className="pk-logo is-mono" style={{ ...style, maskImage: url, WebkitMaskImage: url }} aria-hidden />;
  }
  return <img className={`pk-logo is-${logo.kind}`} style={style} src={src(logo.file)} alt="" aria-hidden draggable={false} />;
}

const NAMES: Record<string, string> = {
  fake: "Practice agent",
  kiro: "Kiro CLI",
  "claude-code": "Claude Code",
  codex: "Codex CLI",
  cursor: "Cursor CLI",
  gemini: "Gemini CLI",
  opencode: "OpenCode",
  goose: "Goose",
};

export const harnessName = (id: string): string => NAMES[id] ?? id;
