// The kit's printed-dot look, on small canvases drawn at an integer scale with no smoothing:
//   <DitherMark>  the app's mark, a dithered diamond in the spectrum (it sways while the agent works)
//   <DitherField> a drifting field of accent tones behind the empty chat and the sidebar brand
//   <DitherScan>  a comet that runs along an edge while the agent works
// Colours come from tokens.css (--pk-spectrum-*, --pk-tone-*). With prefers-reduced-motion, or
// when nothing moves, each draws one frame and runs no loop.

import { useEffect, useRef } from "react";
import { along, diamond, field, parseColor, type RGB, threshold, toneOf } from "./dither.ts";

const reducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function tokens(names: string[]): RGB[] {
  const css = getComputedStyle(document.documentElement);
  return names.map((n) => parseColor(css.getPropertyValue(n) || "#16141f"));
}
const spectrum = (): RGB[] => tokens(["--pk-spectrum-1", "--pk-spectrum-2", "--pk-spectrum-3", "--pk-spectrum-4", "--pk-spectrum-5"]);

/** Runs `draw(t)` on a frame loop at most `fps` times a second while `live`, else once. */
function useFrames(draw: (t: number) => void, live: boolean, fps: number, deps: unknown[]) {
  useEffect(() => {
    const still = !live || reducedMotion();
    draw(0);
    if (still) return;
    let raf = 0;
    let last = 0;
    const start = performance.now();
    const tick = (now: number) => {
      if (now - last >= 1000 / fps) {
        last = now;
        draw((now - start) / 1000);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, fps, ...deps]);
}

export function DitherMark({ size = 22, cell = 2, live = false, className }: { size?: number; cell?: number; live?: boolean; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const n = Math.max(5, Math.round(size / cell));
  useFrames(
    (t) => {
      const el = ref.current;
      if (!el) return;
      el.width = n;
      el.height = n;
      const ctx = el.getContext("2d");
      if (!ctx) return;
      const stops = spectrum();
      const px = diamond(n, t);
      const img = ctx.createImageData(n, n);
      for (let i = 0; i < px.length; i++) {
        const p = px[i]!;
        if (p < 0) continue;
        const [r, g, b] = along(stops, p);
        img.data.set([r, g, b, 255], i * 4);
      }
      ctx.putImageData(img, 0, 0);
    },
    live,
    14,
    [n],
  );
  return <canvas ref={ref} className={className ? `pk-pixels ${className}` : "pk-pixels"} style={{ width: size, height: size }} aria-hidden />;
}

/** Fills its positioned parent. `live` lets it drift (about 12 frames a second). */
export function DitherField({ cell = 4, live = false, seed = 0.3, className }: { cell?: number; live?: boolean; seed?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useRef({ cols: 0, rows: 0 });
  const redraw = useRef<(t: number) => void>(() => {});

  const draw = (t: number) => {
    const el = ref.current;
    const { cols, rows } = size.current;
    if (!el || cols === 0 || rows === 0) return;
    if (el.width !== cols || el.height !== rows) {
      el.width = cols;
      el.height = rows;
    }
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const tones = tokens(["--pk-tone-deep", "--pk-tone-mid", "--pk-tone-light"]);
    const img = ctx.createImageData(cols, rows);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const tone = toneOf(field(x, y, cols, rows, t, seed), x, y);
        if (tone >= 3) continue;
        const [r, g, b] = tones[tone]!;
        img.data.set([r, g, b, 255], (y * cols + x) * 4);
      }
    }
    ctx.putImageData(img, 0, 0);
  };
  redraw.current = draw;

  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry!.contentRect;
      size.current = { cols: Math.max(1, Math.ceil(r.width / cell)), rows: Math.max(1, Math.ceil(r.height / cell)) };
      redraw.current(0);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [cell]);

  useFrames((t) => redraw.current(t), live, 12, [seed]);
  return <canvas ref={ref} className={className ? `pk-pixels pk-dither-field ${className}` : "pk-pixels pk-dither-field"} aria-hidden />;
}

/** A dithered comet that runs along its parent's top edge while `active`. */
export function DitherScan({ active, cell = 2, rows = 2 }: { active: boolean; cell?: number; rows?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useFrames(
    (t) => {
      const el = ref.current;
      if (!el) return;
      const cols = Math.max(8, Math.round(el.clientWidth / cell));
      el.width = cols;
      el.height = rows;
      const ctx = el.getContext("2d");
      if (!ctx) return;
      const stops = spectrum();
      const img = ctx.createImageData(cols, rows);
      const head = reducedMotion() ? 0.5 : ((t * 0.55) % 1.4) - 0.2; // runs past both ends
      for (let x = 0; x < cols; x++) {
        const u = x / (cols - 1);
        const behind = head - u;
        const cover = behind >= 0 && behind < 0.32 ? 1 - behind / 0.32 : 0;
        for (let y = 0; y < rows; y++) {
          if (cover <= threshold(x, y)) continue;
          const [r, g, b] = along(stops, 1 - behind / 0.32);
          img.data.set([r, g, b, 255], (y * cols + x) * 4);
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    active,
    30,
    [cell, rows],
  );
  if (!active) return null;
  return <canvas ref={ref} className="pk-pixels pk-scan" aria-hidden />;
}
