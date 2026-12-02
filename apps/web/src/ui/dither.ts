// The kit's one pixel helper: an ordered 4x4 Bayer dither. Pure functions give fixed output for
// fixed input, so they are tested on their own; `Dither.tsx` paints them on small canvases at an
// integer scale with no smoothing. Never used on text.

export type RGB = readonly [number, number, number];

/** The 4x4 Bayer matrix, values 0..15. */
export const BAYER4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/** Threshold for a pixel, in (0, 1): (bayer + 0.5) / 16. */
export function threshold(x: number, y: number): number {
  return (BAYER4[y & 3]![x & 3]! + 0.5) / 16;
}

/** Is pixel (x, y) drawn when `coverage` (0..1) of the area is covered? */
export function covered(x: number, y: number, coverage: number): boolean {
  return coverage > threshold(x, y);
}

/** A colour along a list of stops, t in 0..1. */
export function along(stops: readonly RGB[], t: number): RGB {
  if (stops.length === 0) return [0, 0, 0];
  if (stops.length === 1) return stops[0]!;
  const x = Math.max(0, Math.min(0.9999, t)) * (stops.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  const a = stops[i]!;
  const b = stops[i + 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** `#rrggbb` (or `rgb(r g b)`) as numbers. Falls back to ink for anything else. */
export function parseColor(text: string): RGB {
  const s = text.trim();
  if (s.startsWith("#") && (s.length === 7 || s.length === 4)) {
    const hex = s.length === 4 ? s.slice(1).replace(/./g, (c) => c + c) : s.slice(1);
    const n = Number.parseInt(hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const nums = s.match(/[\d.]+/g);
  if (nums && nums.length >= 3) return [Number(nums[0]), Number(nums[1]), Number(nums[2])];
  return [22, 20, 31];
}

/**
 * The drifting field behind the empty chat and the brand band: high at the top right, low at the
 * bottom left, with two slow waves. 0..1 at cell (x, y) of a cols x rows grid, time t in seconds.
 */
export function field(x: number, y: number, cols: number, rows: number, t: number, seed = 0): number {
  const u = x / Math.max(1, cols - 1);
  const v = y / Math.max(1, rows - 1);
  const slope = 0.62 * u + 0.38 * (1 - v);
  const wave = 0.18 * Math.sin(u * 6 + t * 0.5 + seed * 6) + 0.14 * Math.sin(v * 5 - t * 0.35 + u * 3);
  return Math.min(1, Math.max(0, slope + wave));
}

/** Which tone a field value dithers to: 0 deep, 1 mid, 2 light, 3 none (paper shows through). */
export function toneOf(value: number, x: number, y: number, levels = 3): number {
  const level = value * levels + threshold(x, y) - 0.5;
  const tone = levels - Math.round(Math.max(0, Math.min(levels, level)));
  return tone;
}

/**
 * The mark: a diamond (|dx| + |dy| <= r) on an n x n grid. Inside, the spectrum runs along the
 * diagonal; the outer band dissolves through the Bayer pattern so the edge reads as printed.
 * Returns, per pixel, a spectrum position 0..1, or -1 where nothing is drawn.
 */
export function diamond(n: number, t = 0): Float32Array {
  const out = new Float32Array(n * n).fill(-1);
  const c = (n - 1) / 2;
  const r = n / 2;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = (Math.abs(x - c) + Math.abs(y - c)) / r; // 0 centre .. 1 edge
      if (d > 1) continue;
      const edge = d > 0.86 ? 1 - (d - 0.86) / 0.14 : 1;
      // Dither the edge by distance from the centre, so the mark stays mirror-symmetric.
      if (!covered(Math.floor(Math.abs(x - c)), Math.floor(Math.abs(y - c)), edge)) continue;
      // The spectrum runs top-left to bottom-right and sways a little while `t` moves.
      const diag = (x + y) / (2 * (n - 1));
      out[y * n + x] = Math.min(1, Math.max(0, diag + 0.08 * Math.sin(t * 1.4 + diag * 6)));
    }
  }
  return out;
}

/** The voice of a progress strip: which of `cells` are lit for `value` (0..1). */
export function litCells(value: number, cells: number): boolean[] {
  const l = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const lit = l * cells;
  const whole = Math.floor(lit);
  return Array.from({ length: cells }, (_, i) => i < whole || (i === whole && covered(i, 0, lit - whole)));
}
