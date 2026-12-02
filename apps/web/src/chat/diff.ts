// A unified line diff of an edit's two sides, in hunks with a few lines of context. Pure.

export type DiffLine = { kind: "same" | "add" | "del"; text: string; oldNo: number | null; newNo: number | null };
export type Hunk = { lines: DiffLine[] };
export type Diff = { hunks: Hunk[]; added: number; removed: number; /** Too big to compare line by line: shown as all new. */ whole: boolean };

const CONTEXT = 3;
// Past this many cells (old lines times new lines) the edit is shown as its new side only.
const MAX_CELLS = 4_000_000;

const splitLines = (text: string): string[] => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));

/** The lines of `before` and `after` as kept, removed and added (`before` null: a new file). */
export function lineDiff(before: string | null, after: string): DiffLine[] {
  const a = before === null ? [] : splitLines(before);
  const b = splitLines(after);
  if (a.length * b.length > MAX_CELLS) return b.map((text, i) => ({ kind: "add", text, oldNo: null, newNo: i + 1 }));
  // Trim the common start and end, then a longest common subsequence over the middle.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  const table = new Uint32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) table[at(i, j)] = a[start + i] === b[start + j] ? table[at(i + 1, j + 1)]! + 1 : Math.max(table[at(i + 1, j)]!, table[at(i, j + 1)]!);
  const out: DiffLine[] = [];
  for (let k = 0; k < start; k++) out.push({ kind: "same", text: a[k]!, oldNo: k + 1, newNo: k + 1 });
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      out.push({ kind: "same", text: a[start + i]!, oldNo: start + i + 1, newNo: start + j + 1 });
      i++;
      j++;
    } else if (i < n && (j === m || table[at(i + 1, j)]! >= table[at(i, j + 1)]!)) {
      // Removed lines before added ones, as diffs read.
      out.push({ kind: "del", text: a[start + i]!, oldNo: start + i + 1, newNo: null });
      i++;
    } else {
      out.push({ kind: "add", text: b[start + j]!, oldNo: null, newNo: start + j + 1 });
      j++;
    }
  }
  for (let k = 0; k < a.length - endA; k++) out.push({ kind: "same", text: a[endA + k]!, oldNo: endA + k + 1, newNo: endB + k + 1 });
  return out;
}

/** The diff in hunks: changed lines with `CONTEXT` lines around them, the rest left out. */
export function diffOf(before: string | null, after: string): Diff {
  const a = before === null ? 0 : splitLines(before).length;
  const lines = lineDiff(before, after);
  const whole = before !== null && lines.length > 0 && lines.every((l) => l.kind === "add") && a > 0;
  const added = lines.filter((l) => l.kind === "add").length;
  const removed = whole ? a : lines.filter((l) => l.kind === "del").length;
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((l, k) => {
    if (l.kind === "same") return;
    for (let d = Math.max(0, k - CONTEXT); d <= Math.min(lines.length - 1, k + CONTEXT); d++) keep[d] = true;
  });
  const hunks: Hunk[] = [];
  let current: DiffLine[] | null = null;
  lines.forEach((l, k) => {
    if (!keep[k]) {
      current = null;
      return;
    }
    if (!current) {
      current = [];
      hunks.push({ lines: current });
    }
    current.push(l);
  });
  return { hunks, added, removed, whole };
}
