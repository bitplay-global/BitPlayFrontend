/**
 * Bit Match board rules: pure functions on an 8x8 grid, no React, no drawing.
 * The board component drives them step by step (swap, clear, fall, cascade)
 * and animates between the steps. Everything is seeded so a level is
 * reproducible from the server's seed.
 */
import {
  CELLS, COLS, KIND_COUNT, PRISM_KIND, ROWS, SCORE_GEM, SP_BOMB, SP_COL, SP_NONE, SP_PRISM, SP_ROW,
} from './config';

export type Cell = { id: number; kind: number; sp: number };
export type Grid = (Cell | null)[];
export type Rng = () => number;

/** Small, fast, seedable PRNG (mulberry32). */
export function makeRng(seed: number): Rng {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let nextId = 1;
export function newCell(kind: number, sp: number = SP_NONE): Cell {
  return { id: nextId++, kind, sp };
}

export const idx = (x: number, y: number) => y * COLS + x;
export const colOf = (i: number) => i % COLS;
export const rowOf = (i: number) => Math.floor(i / COLS);
export const matchable = (c: Cell | null): c is Cell => !!c && c.kind >= 0 && c.kind < KIND_COUNT;

export function adjacent(a: number, b: number) {
  const dx = Math.abs(colOf(a) - colOf(b));
  const dy = Math.abs(rowOf(a) - rowOf(b));
  return dx + dy === 1;
}

const pick = (rng: Rng, n: number) => Math.min(n - 1, Math.floor(rng() * n));

/** Would placing `kind` at (x, y) make a run of 3 with the cells left/above it? */
function makesRun(g: Grid, x: number, y: number, kind: number) {
  const k = (cx: number, cy: number) => g[idx(cx, cy)]?.kind;
  if (x >= 2 && k(x - 1, y) === kind && k(x - 2, y) === kind) return true;
  if (y >= 2 && k(x, y - 1) === kind && k(x, y - 2) === kind) return true;
  return false;
}

/** A fresh board with no runs and at least one possible move. */
export function makeBoard(rng: Rng, kinds: number): Grid {
  for (let attempt = 0; attempt < 50; attempt++) {
    const g: Grid = new Array(CELLS).fill(null);
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        let kind = pick(rng, kinds);
        for (let t = 0; t < 10 && makesRun(g, x, y, kind); t++) kind = (kind + 1) % kinds;
        g[idx(x, y)] = newCell(kind);
      }
    }
    if (findRuns(g).length === 0 && hasMove(g)) return g;
  }
  // practically unreachable; shuffle guarantees a playable board
  const g: Grid = new Array(CELLS).fill(null).map(() => newCell(pick(rng, kinds)));
  shuffle(g, rng);
  return g;
}

export type Run = { cells: number[]; dir: 'h' | 'v' };

/** Every horizontal and vertical run of 3+ matchable gems of one kind. */
export function findRuns(g: Grid): Run[] {
  const runs: Run[] = [];
  for (let y = 0; y < ROWS; y++) {
    let x = 0;
    while (x < COLS) {
      const c = g[idx(x, y)];
      let e = x + 1;
      if (matchable(c)) while (e < COLS && g[idx(e, y)]?.kind === c.kind) e++;
      if (matchable(c) && e - x >= 3) runs.push({ dir: 'h', cells: Array.from({ length: e - x }, (_, i) => idx(x + i, y)) });
      x = e;
    }
  }
  for (let x = 0; x < COLS; x++) {
    let y = 0;
    while (y < ROWS) {
      const c = g[idx(x, y)];
      let e = y + 1;
      if (matchable(c)) while (e < ROWS && g[idx(x, e)]?.kind === c.kind) e++;
      if (matchable(c) && e - y >= 3) runs.push({ dir: 'v', cells: Array.from({ length: e - y }, (_, i) => idx(x, y + i)) });
      y = e;
    }
  }
  return runs;
}

export type Plan = {
  clear: Set<number>;
  /** New special gems placed after the clear. */
  create: { at: number; kind: number; sp: number }[];
};

/**
 * Which cells a set of runs clears and which special gems it makes. Runs that
 * share a cell form one group: 5 in a line makes a Prism, an L/T makes a
 * Bomb, 4 in a line makes a Line gem (row for a horizontal run, column for a
 * vertical one). The special lands on a `prefer` cell (the swapped ones) when
 * it is in the group, else in the middle of the longest run.
 */
export function planMatches(g: Grid, runs: Run[], prefer: number[] = []): Plan {
  const plan: Plan = { clear: new Set(), create: [] };
  const parent = runs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const owner = new Map<number, number>();
  runs.forEach((r, i) => r.cells.forEach(c => {
    const o = owner.get(c);
    if (o == null) owner.set(c, i); else parent[find(i)] = find(o);
  }));
  const groups = new Map<number, Run[]>();
  runs.forEach((r, i) => { const root = find(i); groups.set(root, [...(groups.get(root) || []), r]); });

  for (const group of groups.values()) {
    const cells = new Set<number>();
    group.forEach(r => r.cells.forEach(c => cells.add(c)));
    cells.forEach(c => plan.clear.add(c));
    const longest = group.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));
    const hasH = group.some(r => r.dir === 'h');
    const hasV = group.some(r => r.dir === 'v');
    let sp = SP_NONE;
    if (longest.cells.length >= 5) sp = SP_PRISM;
    else if (hasH && hasV) sp = SP_BOMB;
    else if (longest.cells.length === 4) sp = longest.dir === 'h' ? SP_ROW : SP_COL;
    if (sp === SP_NONE) continue;
    const at = prefer.find(p => cells.has(p)) ?? longest.cells[Math.floor((longest.cells.length - 1) / 2)];
    const kind = sp === SP_PRISM ? PRISM_KIND : g[longest.cells[0]]!.kind;
    plan.create.push({ at, kind, sp });
  }
  return plan;
}

/** The most common matchable kind on the board (what a lone Prism clears). */
function commonKind(g: Grid): number {
  const n = new Array(KIND_COUNT).fill(0);
  g.forEach(c => { if (matchable(c)) n[c.kind]++; });
  let best = 0;
  for (let k = 1; k < KIND_COUNT; k++) if (n[k] > n[best]) best = k;
  return best;
}

/** Cells a special gem at `i` clears when it goes off. */
export function blastOf(g: Grid, i: number): number[] {
  const c = g[i];
  if (!c) return [];
  const x = colOf(i);
  const y = rowOf(i);
  if (c.sp === SP_ROW) return Array.from({ length: COLS }, (_, k) => idx(k, y));
  if (c.sp === SP_COL) return Array.from({ length: ROWS }, (_, k) => idx(x, k));
  if (c.sp === SP_BOMB) {
    const out: number[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx; const ny = y + dy;
      if (nx >= 0 && nx < COLS && ny >= 0 && ny < ROWS) out.push(idx(nx, ny));
    }
    return out;
  }
  if (c.sp === SP_PRISM) {
    const k = commonKind(g);
    const out = [i];
    g.forEach((d, j) => { if (d && d.kind === k) out.push(j); });
    return out;
  }
  return [i];
}

/** Adds everything the specials in `clear` blow up, transitively. Cells in `skip` don't go off (fresh specials). */
export function expand(g: Grid, clear: Set<number>, skip: Set<number> = new Set()): Set<number> {
  const queue = [...clear];
  const fired = new Set<number>();
  while (queue.length) {
    const i = queue.pop()!;
    const c = g[i];
    if (!c || c.sp === SP_NONE || fired.has(i) || skip.has(i)) continue;
    fired.add(i);
    for (const j of blastOf(g, i)) {
      if (!clear.has(j)) { clear.add(j); queue.push(j); }
    }
  }
  return clear;
}

export type SwapKind = 'none' | 'match' | 'prism' | 'combo';

/** Swaps a and b in place. Returns what the swap does; 'none' swaps them back. */
export function trySwap(g: Grid, a: number, b: number): SwapKind {
  if (!adjacent(a, b) || !g[a] || !g[b]) return 'none';
  [g[a], g[b]] = [g[b], g[a]];
  const ca = g[a]!;
  const cb = g[b]!;
  if (ca.sp === SP_PRISM || cb.sp === SP_PRISM) return 'prism';
  if (ca.sp !== SP_NONE && cb.sp !== SP_NONE) return 'combo';
  if (findRuns(g).length > 0) return 'match';
  [g[a], g[b]] = [g[b], g[a]];
  return 'none';
}

/** Cells cleared by a 'prism' or 'combo' swap (after trySwap; a and b are the swapped cells). */
export function swapClear(g: Grid, a: number, b: number): Set<number> {
  const ca = g[a]!;
  const cb = g[b]!;
  const clear = new Set<number>([a, b]);
  if (ca.sp === SP_PRISM && cb.sp === SP_PRISM) {
    g.forEach((c, i) => { if (c) clear.add(i); });
    return clear;
  }
  if (ca.sp === SP_PRISM || cb.sp === SP_PRISM) {
    const [p, other] = ca.sp === SP_PRISM ? [ca, cb] : [cb, ca];
    // the prism is spent by this swap, not set off again on its own
    p.sp = SP_NONE;
    g.forEach((c, i) => { if (c && c.kind === other.kind) clear.add(i); });
    return clear;
  }
  return clear; // combo: both specials go off through expand()
}

export type ClearResult = { cleared: Cell[]; gained: number; collected: number[] };

/** Removes the planned cells, places new specials, and scores the clear. */
export function applyClear(g: Grid, plan: Plan, combo: number): ClearResult {
  const skip = new Set(plan.create.map(c => c.at));
  expand(g, plan.clear, skip);
  const cleared: Cell[] = [];
  const collected = new Array(KIND_COUNT).fill(0);
  plan.clear.forEach(i => {
    const c = g[i];
    if (!c) return;
    cleared.push(c);
    if (matchable(c)) collected[c.kind]++;
    g[i] = null;
  });
  for (const s of plan.create) g[s.at] = newCell(s.kind, s.sp);
  return { cleared, gained: cleared.length * SCORE_GEM * Math.max(1, combo), collected };
}

export type Fall = { id: number; x: number; fromY: number; toY: number };

/** Drops gems into the gaps and fills each column from above. */
export function gravity(g: Grid, rng: Rng, kinds: number): Fall[] {
  const falls: Fall[] = [];
  for (let x = 0; x < COLS; x++) {
    let write = ROWS - 1;
    for (let y = ROWS - 1; y >= 0; y--) {
      const c = g[idx(x, y)];
      if (!c) continue;
      if (write !== y) {
        g[idx(x, write)] = c;
        g[idx(x, y)] = null;
        falls.push({ id: c.id, x, fromY: y, toY: write });
      }
      write--;
    }
    const missing = write + 1;
    for (let k = 0; k < missing; k++) {
      const y = write - k;
      const c = newCell(pick(rng, kinds));
      g[idx(x, y)] = c;
      falls.push({ id: c.id, x, fromY: y - missing, toY: y });
    }
  }
  return falls;
}

/** Is there any swap that does something? */
export function hasMove(g: Grid): boolean {
  for (let i = 0; i < CELLS; i++) {
    const c = g[i];
    if (!c) continue;
    if (c.sp === SP_PRISM) return true;
    for (const j of [i + 1, i + COLS]) {
      if (j >= CELLS || !adjacent(i, j) || !g[j]) continue;
      if (c.sp !== SP_NONE && g[j]!.sp !== SP_NONE) return true;
      [g[i], g[j]] = [g[j], g[i]];
      const ok = findRuns(g).length > 0;
      [g[i], g[j]] = [g[j], g[i]];
      if (ok) return true;
    }
  }
  return false;
}

/** A swap that makes a match (for the idle hint), or null. */
export function findHint(g: Grid): [number, number] | null {
  for (let i = 0; i < CELLS; i++) {
    for (const j of [i + 1, i + COLS]) {
      if (j >= CELLS || !adjacent(i, j) || !g[i] || !g[j]) continue;
      if (g[i]!.sp === SP_PRISM || g[j]!.sp === SP_PRISM) return [i, j];
      [g[i], g[j]] = [g[j], g[i]];
      const ok = findRuns(g).length > 0;
      [g[i], g[j]] = [g[j], g[i]];
      if (ok) return [i, j];
    }
  }
  return null;
}

/** Re-deals the gems' positions (specials included) until there is no run and a move exists. */
export function shuffle(g: Grid, rng: Rng) {
  const cells = g.filter((c): c is Cell => !!c);
  for (let attempt = 0; attempt < 200; attempt++) {
    for (let i = cells.length - 1; i > 0; i--) {
      const j = pick(rng, i + 1);
      [cells[i], cells[j]] = [cells[j], cells[i]];
    }
    cells.forEach((c, i) => { g[i] = c; });
    if (findRuns(g).length === 0 && hasMove(g)) return;
  }
  // give up on "no runs": any cascade it causes is resolved normally
}
