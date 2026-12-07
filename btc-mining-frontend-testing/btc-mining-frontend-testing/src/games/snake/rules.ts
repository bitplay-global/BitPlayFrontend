/**
 * Bit Snake rules: the whole game simulation, with no drawing and no React.
 *
 * Runs on the UI thread as worklets (SnakeCanvas drives it from a frame
 * callback) and in plain JS under jest (__tests__/snake*.test.ts).
 *
 * IMPORTANT (worklets): a worklet captures the functions it calls when the
 * module loads, and function hoisting does NOT apply on the UI thread. Every
 * function in this file must be defined ABOVE every function that calls it.
 *
 * Memory: a Game is allocated once (makeGame) and reused for every round.
 * The body is a fixed-capacity ring buffer of cell indices (capacity = number
 * of cells, so it can never overflow), `occ` counts body segments per cell
 * for O(1) self-collision, and the flood-fill scratch arrays are preallocated.
 * Nothing here allocates per tick or per frame.
 */
import {
  BONUS_EVERY, BONUS_MS, BONUS_VALUE, COLS, COUNTDOWN_MS, FOOD_PER_LEVEL, GRACE_MAX_MS, INPUT_QUEUE, STAGE_MS,
  MAX_LEVEL, MAZE_LAYOUTS, MAZE_STARTS, MODE_MAZE, MODE_WRAP, OPEN_START, ROWS, START_LENGTH,
  TICK_FACTOR, TICK_FLOOR_MS, TICK_START_MS,
} from './config';

// ---------------------------------------------------------------- constants
export const ST_READY = 0;
export const ST_COUNT = 1;
export const ST_PLAY = 2;
export const ST_PAUSE = 3;
export const ST_DEAD = 4;

/** Directions. */
export const UP = 0;
export const RIGHT = 1;
export const DOWN = 2;
export const LEFT = 3;

/** Event bits returned by tick() / advance(). */
export const EV_EAT = 1;
export const EV_BONUS = 2;
export const EV_DEAD = 4;
export const EV_LEVEL = 8;
export const EV_GRACE = 16;
export const EV_FULL = 32;
export const EV_BONUS_SPAWN = 64;
export const EV_BONUS_GONE = 128;
export const EV_GO = 256;

/** Longest frame step the simulation accepts (a hitch never skips cells). */
const MAX_DT = 100;
const MAX_TICKS_PER_ADVANCE = 4;

export type Game = {
  cols: number; rows: number; n: number;
  mode: number; maze: string;
  walls: number[];
  occ: number[];
  /** Ring buffer of body cells; ring[head] is the head. */
  ring: number[];
  head: number;
  len: number;
  dir: number;
  q: number[]; qn: number;
  grow: number;
  food: number;
  bonus: number; bonusMs: number;
  eaten: number; bonusEaten: number; score: number; level: number; tickMs: number;
  /** Current stage (1-based), bits and play time inside it, playMs when it began. */
  stage: number; stageFood: number; stageMs: number; stageAt: number;
  /** Play Points per stage cleared (shown in the banner only; the server pays). */
  stagePts: number;
  /** ms accumulated toward the next tick, and the length of that wait. */
  acc: number; waitMs: number;
  /** 1 while holding a wall-grace tick. */
  grace: number;
  seed: number;
  state: number;
  countMs: number; playMs: number; deadMs: number; t: number;
  /** For interpolation: the head's previous cell and the cell the tail left. */
  prevHead: number; lastTail: number; tailMoved: number;
  /** Cell the head tried to enter when it died (-1 if none). */
  deathCell: number;
  won: number;
  continued: number;
  /** Flood-fill scratch. */
  seen: number[]; stamp: number; bfs: number[];
};

// ---------------------------------------------------------------- helpers
export function opposite(d: number) {
  'worklet';
  return (d + 2) & 3;
}

export function dxOf(d: number) {
  'worklet';
  return d === RIGHT ? 1 : d === LEFT ? -1 : 0;
}

export function dyOf(d: number) {
  'worklet';
  return d === DOWN ? 1 : d === UP ? -1 : 0;
}

/** Speed level (1..MAX_LEVEL) after `eaten` food. */
export function levelFor(eaten: number) {
  'worklet';
  const l = 1 + Math.floor(eaten / FOOD_PER_LEVEL);
  return l > MAX_LEVEL ? MAX_LEVEL : l;
}

/** Tick interval for a speed level: -8% per level, never under the floor. */
export function tickFor(level: number) {
  'worklet';
  const ms = Math.round(TICK_START_MS * Math.pow(TICK_FACTOR, level - 1));
  return ms < TICK_FLOOR_MS ? TICK_FLOOR_MS : ms;
}

/** Clear the current stage: next stage, a little faster (up to MAX_LEVEL). */
export function nextStage(g: Game) {
  'worklet';
  g.stage += 1;
  g.stageFood = 0;
  g.stageMs = 0;
  g.stageAt = g.playMs;
  const lv = g.stage > MAX_LEVEL ? MAX_LEVEL : g.stage;
  if (lv !== g.level) {
    g.level = lv;
    g.tickMs = tickFor(lv);
  }
  return EV_LEVEL;
}

function rnd(g: Game) {
  'worklet';
  // mulberry32
  let t = (g.seed = (g.seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** i-th body segment (0 = head). */
export function segAt(g: Game, i: number) {
  'worklet';
  return g.ring[(g.head - i + g.n * 2) % g.n];
}

export function tailCell(g: Game) {
  'worklet';
  return segAt(g, g.len - 1);
}

export function headCell(g: Game) {
  'worklet';
  return g.ring[g.head];
}

/**
 * The cell one step from `c` in direction `d`, or -1 off the board. In Wrap
 * mode the board edges join (exit one side, enter the opposite).
 */
export function nextCell(g: Game, c: number, d: number) {
  'worklet';
  let x = (c % g.cols) + dxOf(d);
  let y = Math.floor(c / g.cols) + dyOf(d);
  if (g.mode === MODE_WRAP) {
    if (x < 0) x = g.cols - 1; else if (x >= g.cols) x = 0;
    if (y < 0) y = g.rows - 1; else if (y >= g.rows) y = 0;
  } else if (x < 0 || y < 0 || x >= g.cols || y >= g.rows) {
    return -1;
  }
  return y * g.cols + x;
}

/**
 * What stops the head entering `c` this tick: 0 nothing, 1 a wall or the
 * edge, 2 its own body. The tail cell is free when the tail moves away this
 * same tick (no growth pending).
 */
export function blockedBy(g: Game, c: number) {
  'worklet';
  if (c < 0 || g.walls[c] === 1) return 1;
  if (g.occ[c] > 0) {
    if (g.len > 1 && g.grow === 0 && c === tailCell(g) && g.occ[c] === 1) return 0;
    return 2;
  }
  return 0;
}

/** A random free cell (no wall, body, food or bonus), or -1 if none. */
export function randomFreeCell(g: Game) {
  'worklet';
  let free = 0;
  for (let c = 0; c < g.n; c++) {
    if (g.walls[c] === 0 && g.occ[c] === 0 && c !== g.food && c !== g.bonus) free++;
  }
  if (free === 0) return -1;
  let k = Math.floor(rnd(g) * free);
  if (k >= free) k = free - 1;
  for (let c = 0; c < g.n; c++) {
    if (g.walls[c] === 0 && g.occ[c] === 0 && c !== g.food && c !== g.bonus) {
      if (k === 0) return c;
      k--;
    }
  }
  return -1;
}

/** Fill `walls` for a mode (and maze layout). */
export function loadWalls(g: Game, mode: number, maze: string) {
  'worklet';
  for (let c = 0; c < g.n; c++) g.walls[c] = 0;
  if (mode !== MODE_MAZE) return;
  const rows = (MAZE_LAYOUTS as any)[maze] as string[] | undefined;
  if (!rows) return;
  for (let y = 0; y < g.rows && y < rows.length; y++) {
    const line = rows[y];
    for (let x = 0; x < g.cols && x < line.length; x++) {
      if (line.charCodeAt(x) === 35 /* # */) g.walls[y * g.cols + x] = 1;
    }
  }
}

export function makeGame(): Game {
  'worklet';
  const n = COLS * ROWS;
  const walls: number[] = [];
  const occ: number[] = [];
  const ring: number[] = [];
  const seen: number[] = [];
  const bfs: number[] = [];
  for (let i = 0; i < n; i++) { walls.push(0); occ.push(0); ring.push(0); seen.push(0); bfs.push(0); }
  return {
    cols: COLS, rows: ROWS, n,
    mode: 0, maze: 'box',
    walls, occ, ring, head: 0, len: 0,
    dir: RIGHT, q: [0, 0], qn: 0, grow: 0,
    food: -1, bonus: -1, bonusMs: 0,
    eaten: 0, bonusEaten: 0, score: 0, level: 1, tickMs: TICK_START_MS,
    stage: 1, stageFood: 0, stageMs: 0, stageAt: 0, stagePts: 0,
    acc: 0, waitMs: TICK_START_MS, grace: 0,
    seed: 1, state: ST_READY,
    countMs: 0, playMs: 0, deadMs: 0, t: 0,
    prevHead: -1, lastTail: -1, tailMoved: 0, deathCell: -1,
    won: 0, continued: 0,
    seen, stamp: 0, bfs,
  };
}

/** Set up a fresh round. The snake faces right (body trailing left) or up (body below). */
export function resetGame(g: Game, mode: number, maze: string, seed: number) {
  'worklet';
  g.mode = mode;
  g.maze = maze;
  loadWalls(g, mode, maze);
  for (let c = 0; c < g.n; c++) g.occ[c] = 0;
  const st = mode === MODE_MAZE ? ((MAZE_STARTS as any)[maze] || OPEN_START) : OPEN_START;
  g.head = START_LENGTH - 1;
  g.len = START_LENGTH;
  const up = !!st.up;
  for (let i = 0; i < START_LENGTH; i++) {
    const back = START_LENGTH - 1 - i;
    const c = up ? (st.y + back) * g.cols + st.x : st.y * g.cols + (st.x - back);
    g.ring[i] = c;
    g.occ[c] += 1;
  }
  g.dir = up ? UP : RIGHT;
  g.qn = 0;
  g.grow = 0;
  g.seed = seed | 0;
  g.food = -1;
  g.bonus = -1;
  g.bonusMs = 0;
  g.food = randomFreeCell(g);
  g.eaten = 0;
  g.bonusEaten = 0;
  g.score = 0;
  g.level = 1;
  g.stage = 1;
  g.stageFood = 0;
  g.stageMs = 0;
  g.stageAt = 0;
  g.tickMs = tickFor(1);
  g.acc = 0;
  g.waitMs = g.tickMs;
  g.grace = 0;
  g.state = ST_READY;
  g.countMs = 0;
  g.playMs = 0;
  g.deadMs = 0;
  g.prevHead = g.ring[g.head];
  g.lastTail = -1;
  g.tailMoved = 0;
  g.deathCell = -1;
  g.won = 0;
  g.continued = 0;
}

/**
 * Buffer a turn. At most INPUT_QUEUE turns wait; a turn equal or opposite to
 * the current direction (or to the last buffered turn) is ignored.
 */
export function enqueue(g: Game, d: number) {
  'worklet';
  if (g.state !== ST_PLAY && g.state !== ST_COUNT) return false;
  if (d < 0 || d > 3) return false;
  if (g.qn >= INPUT_QUEUE) return false;
  const last = g.qn > 0 ? g.q[g.qn - 1] : g.dir;
  if (d === last || d === opposite(last)) return false;
  g.q[g.qn] = d;
  g.qn += 1;
  return true;
}

/** Apply one buffered turn, unless it would fold the head onto its neck. */
function applyTurn(g: Game) {
  'worklet';
  if (g.qn === 0) return;
  const d = g.q[0];
  g.q[0] = g.q[1];
  g.qn -= 1;
  if (g.len > 1 && nextCell(g, headCell(g), d) === segAt(g, 1)) return;
  g.dir = d;
}

/** One simulation step: turn, move, eat, collide. Returns EV_* bits. */
export function tick(g: Game) {
  'worklet';
  if (g.state !== ST_PLAY) return 0;
  applyTurn(g);
  const h = headCell(g);
  const nc = nextCell(g, h, g.dir);
  const b = blockedBy(g, nc);
  if (b !== 0) {
    g.prevHead = h;
    g.tailMoved = 0;
    if (b === 1 && g.grace === 0) {
      // Wall grace: hold one tick so a late swipe still saves the snake.
      g.grace = 1;
      g.waitMs = g.tickMs < GRACE_MAX_MS ? g.tickMs : GRACE_MAX_MS;
      return EV_GRACE;
    }
    g.grace = 0;
    g.state = ST_DEAD;
    g.deadMs = 0;
    g.deathCell = nc;
    return EV_DEAD;
  }
  g.grace = 0;
  let ev = 0;
  g.prevHead = h;
  if (g.grow > 0) {
    g.grow -= 1;
    g.len += 1;
    g.tailMoved = 0;
  } else {
    const t = tailCell(g);
    g.occ[t] -= 1;
    g.lastTail = t;
    g.tailMoved = 1;
  }
  g.head = (g.head + 1) % g.n;
  g.ring[g.head] = nc;
  g.occ[nc] += 1;

  if (nc === g.food) {
    g.score += g.level;
    g.eaten += 1;
    g.grow += 1;
    g.food = -1;
    ev |= EV_EAT;
    g.stageFood += 1;
    if (g.stageFood >= FOOD_PER_LEVEL) ev |= nextStage(g);
    g.food = randomFreeCell(g);
    if (g.eaten % BONUS_EVERY === 0) {
      g.bonus = -1;
      g.bonus = randomFreeCell(g);
      if (g.bonus >= 0) { g.bonusMs = BONUS_MS; ev |= EV_BONUS_SPAWN; }
    }
    if (g.food < 0 && g.bonus < 0) {
      // No room left for food: the board is full. That is a win.
      g.won = 1;
      g.state = ST_DEAD;
      g.deadMs = 0;
      g.deathCell = -1;
      return ev | EV_FULL | EV_DEAD;
    }
  } else if (nc === g.bonus) {
    g.score += BONUS_VALUE * g.level;
    g.bonusEaten += 1;
    g.grow += 1;
    g.bonus = -1;
    g.bonusMs = 0;
    ev |= EV_BONUS;
  }
  g.waitMs = g.tickMs;
  return ev;
}

/** Begin the 3-2-1 countdown (game start, resume, continue). */
export function startCountdown(g: Game) {
  'worklet';
  g.state = ST_COUNT;
  g.countMs = COUNTDOWN_MS;
  g.acc = 0;
  g.waitMs = g.tickMs;
  g.prevHead = headCell(g);
  g.tailMoved = 0;
}

export function pauseGame(g: Game) {
  'worklet';
  if (g.state === ST_PLAY || g.state === ST_COUNT) {
    g.state = ST_PAUSE;
    g.qn = 0;
  }
}

/** Resume from pause: always through a fresh countdown. */
export function resumeGame(g: Game) {
  'worklet';
  if (g.state === ST_PAUSE) startCountdown(g);
}

/**
 * Advance real time by `dtMs`: countdown, bonus timer, ticks. Only time in
 * ST_PLAY counts toward playMs (pauses and countdowns are excluded).
 */
export function advance(g: Game, dtMs: number) {
  'worklet';
  let dt = dtMs > MAX_DT ? MAX_DT : dtMs < 0 ? 0 : dtMs;
  g.t += dt;
  if (g.state === ST_COUNT) {
    g.countMs -= dt;
    if (g.countMs <= 0) {
      g.countMs = 0;
      g.state = ST_PLAY;
      g.acc = 0;
      return EV_GO;
    }
    return 0;
  }
  if (g.state === ST_DEAD) {
    g.deadMs += dt;
    return 0;
  }
  if (g.state !== ST_PLAY) return 0;
  let ev = 0;
  g.playMs += dt;
  g.stageMs += dt;
  if (g.stageMs >= STAGE_MS) ev |= nextStage(g);
  if (g.bonus >= 0) {
    g.bonusMs -= dt;
    if (g.bonusMs <= 0) {
      g.bonus = -1;
      g.bonusMs = 0;
      ev |= EV_BONUS_GONE;
    }
  }
  g.acc += dt;
  let n = 0;
  while (g.state === ST_PLAY && g.acc >= g.waitMs && n < MAX_TICKS_PER_ADVANCE) {
    g.acc -= g.waitMs;
    ev |= tick(g);
    n++;
  }
  if (g.acc > g.waitMs) g.acc = g.waitMs;
  return ev;
}

/** Free cells reachable from `start` (stops counting at `limit`). */
export function floodSize(g: Game, start: number, limit: number) {
  'worklet';
  if (start < 0 || g.walls[start] === 1 || g.occ[start] > 0) return 0;
  g.stamp += 1;
  if (g.stamp > 1e9) {
    g.stamp = 1;
    for (let i = 0; i < g.n; i++) g.seen[i] = 0;
  }
  const s = g.stamp;
  let qh = 0;
  let qt = 0;
  g.bfs[qt++] = start;
  g.seen[start] = s;
  let count = 0;
  while (qh < qt && count < limit) {
    const c = g.bfs[qh++];
    count++;
    for (let d = 0; d < 4; d++) {
      const nb = nextCell(g, c, d);
      if (nb < 0 || g.seen[nb] === s || g.walls[nb] === 1 || g.occ[nb] > 0) continue;
      g.seen[nb] = s;
      g.bfs[qt++] = nb;
    }
  }
  return count;
}

/**
 * Continue after a death (rewarded video): keep the score and body, point the
 * head at the roomiest safe neighbour. If the head is boxed in, it backs up
 * one cell at a time (each lost segment grows back as it moves). Returns false
 * when no continue is possible (a won game).
 */
export function reviveGame(g: Game) {
  'worklet';
  if (g.won === 1) return false;
  for (let guard = 0; guard < g.n; guard++) {
    const h = headCell(g);
    const neck = g.len > 1 ? segAt(g, 1) : -1;
    let best = -1;
    let bestSize = 0;
    for (let k = 0; k < 4; k++) {
      // try the current heading first so ties keep it
      const d = (g.dir + k) & 3;
      const nc = nextCell(g, h, d);
      if (nc < 0 || nc === neck || g.walls[nc] === 1 || g.occ[nc] > 0) continue;
      const size = floodSize(g, nc, g.n);
      if (size > bestSize) { bestSize = size; best = d; }
    }
    if (best >= 0) {
      g.dir = best;
      g.qn = 0;
      g.grace = 0;
      g.deathCell = -1;
      g.continued = 1;
      g.state = ST_PAUSE;
      startCountdown(g);
      return true;
    }
    if (g.len <= 1) return false;
    // back the head up one cell
    g.occ[h] -= 1;
    g.head = (g.head - 1 + g.n) % g.n;
    g.len -= 1;
    g.grow += 1;
    const nh = headCell(g);
    const nn = g.len > 1 ? segAt(g, 1) : -1;
    if (nn >= 0) {
      for (let d = 0; d < 4; d++) {
        if (nextCell(g, nn, d) === nh) { g.dir = d; break; }
      }
    }
  }
  return false;
}

/** Round summary for the server and the game-over sheet. */
export type RoundSummary = {
  score: number; food: number; bonus: number; length: number; speedLevel: number;
  /** Stages cleared. */
  stages: number;
  durationMs: number; continued: boolean; won: boolean;
};

export function summarize(g: Game): RoundSummary {
  'worklet';
  return {
    score: g.score,
    food: g.eaten,
    bonus: g.bonusEaten,
    length: g.len,
    speedLevel: g.level,
    stages: g.stage - 1,
    durationMs: Math.round(g.playMs),
    continued: g.continued === 1,
    won: g.won === 1,
  };
}
