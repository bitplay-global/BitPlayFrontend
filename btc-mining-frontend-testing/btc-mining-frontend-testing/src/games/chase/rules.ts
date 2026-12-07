/**
 * Bit Chase rules: the whole game simulation, with no drawing and no React.
 *
 * Runs on the UI thread as worklets (ChaseCanvas drives it from a frame
 * callback) and in plain JS under jest (__tests__/chase*.test.ts).
 *
 * IMPORTANT (worklets): a worklet captures the functions it calls when the
 * module loads, and function hoisting does NOT apply on the UI thread. Every
 * function in this file must be defined ABOVE every function that calls it.
 *
 * Memory: a Game is allocated once (makeGame) and reused for every round and
 * every maze. Actors live in fixed parallel arrays (index 0 = the player,
 * 1..4 = the bots Byte, Lag, Bug, Spam). Nothing here allocates per frame.
 *
 * Movement: an actor sits on cell (x, y) heading `dir` with progress `p`
 * (0..1) toward the next cell. Decisions (turns, bot pathing, eating) happen
 * on arrival at a cell centre. The player may reverse at any moment.
 */
import {
  BOT_FACTOR, BOT_FACTOR_MAX, BOT_FACTOR_STEP, BOT_HOMES, BOT_STARTS, BUG_RANGE, CAUGHT_MS, CHASE_MS, CLEAR_MS, COLS,
  CONTINUE_READY_MS, DOOR_X, DOOR_Y, EXIT_X, EXIT_Y, HIT_DIST, LAG_AHEAD, MAZE_LAYOUTS, PEN_FACTOR, PEN_X0, PEN_X1,
  PEN_Y0, PEN_Y1, PLAYER_SPEED, PLAYER_SPEED_MAX, PLAYER_STARTS, READY_MS, RELEASE_MS, RESUME_READY_MS, RETURN_FACTOR,
  ROWS, SCATTER_MS, SCORE_BIT, SCORE_BOT, SCORE_LEVEL, SCORE_POWER, SPAM_RETARGET_MS, SPEED_GROWTH, START_LIVES,
  MAX_START_LIVES, TUNNEL_FACTOR, TURN_BUFFER_MS, VULN_MIN_MS, VULN_MS, VULN_STEP_MS, VULNERABLE_FACTOR,
} from './config';

// ---------------------------------------------------------------- constants
export const ST_IDLE = 0;
export const ST_READY = 1;
export const ST_PLAY = 2;
export const ST_PAUSE = 3;
export const ST_CAUGHT = 4;
export const ST_CLEAR = 5;
export const ST_OVER = 6;

/** Directions. */
export const UP = 0;
export const RIGHT = 1;
export const DOWN = 2;
export const LEFT = 3;

/** Cell kinds. */
export const K_OPEN = 0;
export const K_WALL = 1;
export const K_DOOR = 2;
export const K_PEN = 3;

/** Bit cells. */
export const B_NONE = 0;
export const B_BIT = 1;
export const B_POWER = 2;

/** Bot modes. */
export const M_PEN = 0;
export const M_LEAVE = 1;
export const M_ACTIVE = 2;
export const M_RETURN = 3;
export const M_ENTER = 4;

/** Phases. */
export const PH_SCATTER = 0;
export const PH_CHASE = 1;

/** Event bits returned by advance(). */
export const EV_BIT = 1;
export const EV_POWER = 2;
export const EV_BOT = 4;
export const EV_CAUGHT = 8;
export const EV_CLEAR = 16;
export const EV_OVER = 32;
export const EV_GO = 64;
export const EV_LEVEL = 128;

/** Bot actor indices. */
export const BYTE = 1;
export const LAG = 2;
export const BUG = 3;
export const SPAM = 4;
export const ACTORS = 5;

/** Longest frame step accepted, and the sub-step used so nothing tunnels through anything. */
const MAX_DT = 100;
const SUB_DT = 20;
/** Tie-break order when a bot picks its way: up, left, down, right. */
const DIR_ORDER = [UP, LEFT, DOWN, RIGHT];

export type Game = {
  cols: number; rows: number; n: number;
  maze: string;
  kind: number[];
  tunnel: number[];
  /** Bit layout of the maze (refilled every level) and the live bits. */
  base: number[];
  bit: number[];
  bitsLeft: number; bitsTotal: number;
  startX: number; startY: number;
  // actors (0 = player, 1..4 = bots)
  ax: number[]; ay: number[]; dir: number[]; p: number[];
  /** Player: 1 while moving (0 = stopped against a wall). */
  moving: number;
  /** Bots. */
  mode: number[]; fright: number[];
  /** Buffered turn and how long it stays wanted. */
  want: number; wantMs: number;
  /** Bot targets (scratch, also handy for tests). */
  tx: number[]; ty: number[];
  spamX: number; spamY: number; spamMs: number;
  // timers
  phase: number; phaseMs: number;
  frightMs: number; frightTotal: number; chain: number;
  state: number; prevState: number;
  readyMs: number; readyTotal: number; caughtMs: number; clearMs: number;
  caughtBy: number;
  t: number; playMs: number; lifeMs: number;
  /** Eat pulse and the last bot-catch popup. */
  glowMs: number; popMs: number; popScore: number; popX: number; popY: number;
  // score and stats
  level: number; score: number; lives: number;
  bitsEaten: number; powers: number; bots: number; levelsCleared: number; livesLost: number;
  /** 1 once the free "watch ad" extra life was used. */
  continued: number;
  /** Extra lives paid for with Play Points this game. */
  bought: number;
  /** Lives this game started with (base + upgrades). */
  startLives: number;
  seed: number;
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

/** Player speed in cells/s for a level. */
export function playerSpeed(level: number) {
  'worklet';
  const v = PLAYER_SPEED * Math.pow(SPEED_GROWTH, level - 1);
  return v > PLAYER_SPEED_MAX ? PLAYER_SPEED_MAX : v;
}

/** Bot speed as a share of the player's speed. */
export function botFactor(level: number) {
  'worklet';
  const f = BOT_FACTOR + BOT_FACTOR_STEP * (level - 1);
  return f > BOT_FACTOR_MAX ? BOT_FACTOR_MAX : f;
}

/** Length of the vulnerable window after a power core. */
export function vulnMs(level: number) {
  'worklet';
  const ms = VULN_MS - VULN_STEP_MS * (level - 1);
  return ms < VULN_MIN_MS ? VULN_MIN_MS : ms;
}

/** Score for the k-th bot (0-based) caught in one power window: 200, 400, 800, 1600. */
export function botScore(k: number) {
  'worklet';
  const c = k > 3 ? 3 : k < 0 ? 0 : k;
  return SCORE_BOT * Math.pow(2, c);
}

function rnd(g: Game) {
  'worklet';
  // mulberry32
  let t = (g.seed = (g.seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Whether row y wraps (its first and last cells are open). */
export function wrapsRow(g: Game, y: number) {
  'worklet';
  if (y < 0 || y >= g.rows) return false;
  return g.kind[y * g.cols] !== K_WALL && g.kind[y * g.cols + g.cols - 1] !== K_WALL;
}

/** x after stepping off an edge (tunnel rows wrap). */
export function wrapX(g: Game, x: number) {
  'worklet';
  if (x < 0) return x + g.cols;
  if (x >= g.cols) return x - g.cols;
  return x;
}

/** Kind of cell (x, y); off the board is a wall except across a tunnel row. */
export function kindAt(g: Game, x: number, y: number) {
  'worklet';
  if (y < 0 || y >= g.rows) return K_WALL;
  if (x < 0 || x >= g.cols) {
    if (!wrapsRow(g, y)) return K_WALL;
    x = wrapX(g, x);
  }
  return g.kind[y * g.cols + x];
}

/** Player and roaming bots: corridor cells only (never the door or the pen). */
export function openAt(g: Game, x: number, y: number) {
  'worklet';
  return kindAt(g, x, y) === K_OPEN;
}

/** Actor i's position in cells (fractional, centre of the cell = integer). */
export function posX(g: Game, i: number) {
  'worklet';
  let x = g.ax[i] + dxOf(g.dir[i]) * g.p[i];
  if (x > g.cols - 0.5) x -= g.cols;
  else if (x < -0.5) x += g.cols;
  return x;
}

export function posY(g: Game, i: number) {
  'worklet';
  return g.ay[i] + dyOf(g.dir[i]) * g.p[i];
}

// ---------------------------------------------------------------- setup
/** Parse a maze layout into kind / tunnel / base bits. */
export function loadMaze(g: Game, maze: string) {
  'worklet';
  const rows = (MAZE_LAYOUTS as any)[maze] as string[] | undefined;
  const id = rows ? maze : 'grid';
  const lay = (MAZE_LAYOUTS as any)[id] as string[];
  g.maze = id;
  let total = 0;
  for (let y = 0; y < g.rows; y++) {
    const line = lay[y];
    for (let x = 0; x < g.cols; x++) {
      const c = y * g.cols + x;
      const ch = line.charCodeAt(x);
      g.tunnel[c] = 0;
      g.base[c] = B_NONE;
      if (x >= PEN_X0 && x <= PEN_X1 && y >= PEN_Y0 && y <= PEN_Y1) g.kind[c] = K_PEN;
      else if (x === DOOR_X && y === DOOR_Y) g.kind[c] = K_DOOR;
      else if (ch === 35 /* # */) g.kind[c] = K_WALL;
      else if (ch === 45 /* - */) g.kind[c] = K_DOOR;
      else {
        g.kind[c] = K_OPEN;
        if (ch === 46 /* . */) { g.base[c] = B_BIT; total++; } else if (ch === 111 /* o */) { g.base[c] = B_POWER; total++; }
      }
    }
  }
  // tunnel cells: the bit-less run from each edge of a wrapping row
  for (let y = 0; y < g.rows; y++) {
    if (!wrapsRow(g, y)) continue;
    const line = lay[y];
    for (let x = 0; x < g.cols && line.charCodeAt(x) === 32; x++) g.tunnel[y * g.cols + x] = 1;
    for (let x = g.cols - 1; x >= 0 && line.charCodeAt(x) === 32; x--) g.tunnel[y * g.cols + x] = 1;
  }
  const st = (PLAYER_STARTS as any)[id];
  g.startX = st.x;
  g.startY = st.y;
  const sc = st.y * g.cols + st.x;
  if (g.base[sc] !== B_NONE) { g.base[sc] = B_NONE; total--; }
  g.bitsTotal = total;
}

/** Fresh bits for a level. */
export function fillBits(g: Game) {
  'worklet';
  let left = 0;
  for (let c = 0; c < g.n; c++) {
    g.bit[c] = g.base[c];
    if (g.base[c] !== B_NONE) left++;
  }
  g.bitsLeft = left;
}

/** Everyone back to their start cells (new life, new level, extra life). */
export function resetActors(g: Game) {
  'worklet';
  g.ax[0] = g.startX;
  g.ay[0] = g.startY;
  g.dir[0] = LEFT;
  g.p[0] = 0;
  g.moving = openAt(g, g.startX - 1, g.startY) ? 1 : 0;
  g.want = -1;
  g.wantMs = 0;
  for (let i = 1; i < ACTORS; i++) {
    const s = BOT_STARTS[i - 1];
    g.ax[i] = s.x;
    g.ay[i] = s.y;
    g.p[i] = 0;
    g.fright[i] = 0;
    if (i === BYTE) {
      g.mode[i] = M_ACTIVE;
      g.dir[i] = LEFT;
    } else {
      g.mode[i] = M_PEN;
      g.dir[i] = i === BUG ? DOWN : UP;
    }
  }
  g.phase = PH_SCATTER;
  g.phaseMs = SCATTER_MS;
  g.frightMs = 0;
  g.chain = 0;
  g.lifeMs = 0;
  g.spamMs = 0;
  g.glowMs = 0;
  g.popMs = 0;
  g.caughtBy = -1;
}

export function makeGame(): Game {
  'worklet';
  const n = COLS * ROWS;
  const kind: number[] = [];
  const tunnel: number[] = [];
  const base: number[] = [];
  const bit: number[] = [];
  for (let i = 0; i < n; i++) { kind.push(0); tunnel.push(0); base.push(0); bit.push(0); }
  const z = () => [0, 0, 0, 0, 0];
  const g: Game = {
    cols: COLS, rows: ROWS, n, maze: 'grid',
    kind, tunnel, base, bit, bitsLeft: 0, bitsTotal: 0, startX: 0, startY: 0,
    ax: z(), ay: z(), dir: z(), p: z(), moving: 0, mode: z(), fright: z(),
    want: -1, wantMs: 0, tx: z(), ty: z(), spamX: 0, spamY: 0, spamMs: 0,
    phase: PH_SCATTER, phaseMs: SCATTER_MS, frightMs: 0, frightTotal: 0, chain: 0,
    state: ST_IDLE, prevState: ST_IDLE, readyMs: 0, readyTotal: 0, caughtMs: 0, clearMs: 0, caughtBy: -1,
    t: 0, playMs: 0, lifeMs: 0, glowMs: 0, popMs: 0, popScore: 0, popX: 0, popY: 0,
    level: 1, score: 0, lives: START_LIVES,
    bitsEaten: 0, powers: 0, bots: 0, levelsCleared: 0, livesLost: 0, continued: 0,
    bought: 0, startLives: START_LIVES,
    seed: 1,
  };
  return g;
}

/** Set up a fresh game on a maze (also used for the menu preview). */
export function resetGame(g: Game, maze: string, seed: number, lives?: number) {
  'worklet';
  // (no default parameter: worklets don't capture constants used only in a default)
  const startLives = lives == null ? START_LIVES : lives;
  loadMaze(g, maze);
  fillBits(g);
  g.seed = seed | 0;
  g.level = 1;
  g.score = 0;
  g.startLives = Math.max(1, Math.min(MAX_START_LIVES, Math.round(startLives) || START_LIVES));
  g.lives = g.startLives;
  g.bought = 0;
  g.bitsEaten = 0;
  g.powers = 0;
  g.bots = 0;
  g.levelsCleared = 0;
  g.livesLost = 0;
  g.continued = 0;
  g.playMs = 0;
  g.t = 0;
  resetActors(g);
  g.state = ST_IDLE;
  g.prevState = ST_IDLE;
  g.readyMs = 0;
  g.caughtMs = 0;
  g.clearMs = 0;
}

/** The "Ready" pause, then play. */
export function startReady(g: Game, ms: number) {
  'worklet';
  g.state = ST_READY;
  g.readyMs = ms;
  g.readyTotal = ms;
}

export function startGame(g: Game) {
  'worklet';
  startReady(g, READY_MS);
}

// ---------------------------------------------------------------- input
/**
 * A swipe / D-pad press. Reversing is instant; any other turn is buffered
 * for TURN_BUFFER_MS and taken at the first cell where it is open.
 */
export function input(g: Game, d: number) {
  'worklet';
  if (d < 0 || d > 3) return;
  if (g.state !== ST_PLAY && g.state !== ST_READY) return;
  if (g.state === ST_PLAY && g.moving === 1 && g.p[0] > 0 && d === opposite(g.dir[0])) {
    // turn round mid-cell: now heading back from the next cell
    g.ax[0] = wrapX(g, g.ax[0] + dxOf(g.dir[0]));
    g.ay[0] = g.ay[0] + dyOf(g.dir[0]);
    g.p[0] = 1 - g.p[0];
    g.dir[0] = d;
    g.want = -1;
    g.wantMs = 0;
    return;
  }
  g.want = d;
  g.wantMs = TURN_BUFFER_MS;
}

// ---------------------------------------------------------------- bots
/** Where bot i is heading right now (written to g.tx[i], g.ty[i]). */
export function botTarget(g: Game, i: number) {
  'worklet';
  const px = g.ax[0];
  const py = g.ay[0];
  const home = BOT_HOMES[i - 1];
  if (g.mode[i] === M_RETURN) {
    g.tx[i] = EXIT_X;
    g.ty[i] = EXIT_Y;
    return;
  }
  if (g.phase === PH_SCATTER) {
    g.tx[i] = home.x;
    g.ty[i] = home.y;
    return;
  }
  if (i === BYTE) {
    g.tx[i] = px;
    g.ty[i] = py;
  } else if (i === LAG) {
    g.tx[i] = px + dxOf(g.dir[0]) * LAG_AHEAD;
    g.ty[i] = py + dyOf(g.dir[0]) * LAG_AHEAD;
  } else if (i === BUG) {
    const dx = g.ax[i] - px;
    const dy = g.ay[i] - py;
    if (dx * dx + dy * dy <= BUG_RANGE * BUG_RANGE) {
      g.tx[i] = px;
      g.ty[i] = py;
    } else {
      g.tx[i] = home.x;
      g.ty[i] = home.y;
    }
  } else {
    g.tx[i] = g.spamX;
    g.ty[i] = g.spamY;
  }
}

/** Spam's next random target. */
export function retargetSpam(g: Game) {
  'worklet';
  g.spamX = Math.floor(rnd(g) * g.cols);
  g.spamY = Math.floor(rnd(g) * g.rows);
  g.spamMs = SPAM_RETARGET_MS;
}

/**
 * Pick bot i's way at its current cell: never back the way it came; the open
 * neighbour closest to the target (vulnerable bots: farthest from the
 * player), ties broken up > left > down > right.
 */
export function chooseDir(g: Game, i: number) {
  'worklet';
  botTarget(g, i);
  const x = g.ax[i];
  const y = g.ay[i];
  const back = opposite(g.dir[i]);
  const flee = g.fright[i] === 1 && g.mode[i] === M_ACTIVE;
  let best = -1;
  let bestD = 0;
  for (let k = 0; k < 4; k++) {
    const d = DIR_ORDER[k];
    if (d === back) continue;
    const nx = x + dxOf(d);
    const ny = y + dyOf(d);
    if (!openAt(g, nx, ny)) continue;
    let score;
    if (flee) {
      const ex = nx - g.ax[0];
      const ey = ny - g.ay[0];
      score = -(ex * ex + ey * ey);
    } else {
      const ex = nx - g.tx[i];
      const ey = ny - g.ty[i];
      score = ex * ex + ey * ey;
    }
    if (best < 0 || score < bestD) {
      best = d;
      bestD = score;
    }
  }
  g.dir[i] = best < 0 ? back : best;
}

/** Turn bot i round on the spot (phase change, power core). */
export function reverseBot(g: Game, i: number) {
  'worklet';
  if (g.mode[i] !== M_ACTIVE) return;
  if (g.p[i] > 0) {
    g.ax[i] = wrapX(g, g.ax[i] + dxOf(g.dir[i]));
    g.ay[i] = g.ay[i] + dyOf(g.dir[i]);
    g.p[i] = 1 - g.p[i];
  }
  g.dir[i] = opposite(g.dir[i]);
  if (g.p[i] === 0 && !openAt(g, g.ax[i] + dxOf(g.dir[i]), g.ay[i] + dyOf(g.dir[i]))) chooseDir(g, i);
}

/** Bot i's speed in cells/s right now. */
export function botSpeed(g: Game, i: number) {
  'worklet';
  let v = playerSpeed(g.level) * botFactor(g.level);
  const m = g.mode[i];
  if (m === M_RETURN || m === M_ENTER) return v * RETURN_FACTOR;
  if (m === M_PEN) return 0;
  if (m === M_LEAVE) return v * PEN_FACTOR;
  if (g.fright[i] === 1) v *= VULNERABLE_FACTOR;
  const x = g.ax[i];
  const y = g.ay[i];
  if (x >= 0 && x < g.cols && g.tunnel[y * g.cols + x] === 1) v *= TUNNEL_FACTOR;
  return v;
}

/** Bot i reached a cell centre. */
function arriveBot(g: Game, i: number) {
  'worklet';
  const m = g.mode[i];
  if (m === M_LEAVE) {
    if (g.ax[i] === EXIT_X && g.ay[i] === EXIT_Y) {
      g.mode[i] = M_ACTIVE;
      g.dir[i] = i % 2 === 0 ? RIGHT : LEFT;
      return;
    }
    g.dir[i] = g.ax[i] < DOOR_X ? RIGHT : g.ax[i] > DOOR_X ? LEFT : UP;
    return;
  }
  if (m === M_RETURN && g.ax[i] === EXIT_X && g.ay[i] === EXIT_Y) {
    g.mode[i] = M_ENTER;
    g.dir[i] = DOWN;
    return;
  }
  if (m === M_ENTER) {
    if (g.ay[i] >= PEN_Y0 + 1) {
      // back in the rack: out again straight away, no longer vulnerable
      g.mode[i] = M_LEAVE;
      g.fright[i] = 0;
      g.dir[i] = UP;
    }
    return;
  }
  chooseDir(g, i);
}

/** Start bot i leaving the pen. */
function releaseBot(g: Game, i: number) {
  'worklet';
  g.mode[i] = M_LEAVE;
  g.p[i] = 0;
  g.dir[i] = g.ax[i] < DOOR_X ? RIGHT : g.ax[i] > DOOR_X ? LEFT : UP;
}

/** Move bot i `dist` cells along its way. */
function moveBot(g: Game, i: number, dist: number) {
  'worklet';
  let rem = dist;
  for (let guard = 0; guard < 6 && rem > 0; guard++) {
    const need = 1 - g.p[i];
    if (rem < need) {
      g.p[i] += rem;
      return;
    }
    rem -= need;
    g.p[i] = 0;
    g.ax[i] = wrapX(g, g.ax[i] + dxOf(g.dir[i]));
    g.ay[i] = g.ay[i] + dyOf(g.dir[i]);
    arriveBot(g, i);
  }
}

// ---------------------------------------------------------------- player
/** Eat what lies on the player's cell. Returns EV_* bits. */
function eat(g: Game) {
  'worklet';
  const c = g.ay[0] * g.cols + g.ax[0];
  const b = g.bit[c];
  if (b === B_NONE) return 0;
  g.bit[c] = B_NONE;
  g.bitsLeft -= 1;
  g.glowMs = 260;
  if (b === B_BIT) {
    g.score += SCORE_BIT;
    g.bitsEaten += 1;
    return EV_BIT;
  }
  g.score += SCORE_POWER;
  g.powers += 1;
  g.glowMs = 600;
  g.frightMs = vulnMs(g.level);
  g.frightTotal = g.frightMs;
  g.chain = 0;
  for (let i = 1; i < ACTORS; i++) {
    const m = g.mode[i];
    if (m === M_RETURN || m === M_ENTER) continue;
    g.fright[i] = 1;
    if (m === M_ACTIVE) reverseBot(g, i);
  }
  return EV_POWER;
}

/** Player reached a cell centre: eat, then take the buffered turn or carry on. */
function arrivePlayer(g: Game) {
  'worklet';
  const ev = eat(g);
  const x = g.ax[0];
  const y = g.ay[0];
  if (g.want >= 0 && openAt(g, x + dxOf(g.want), y + dyOf(g.want))) {
    g.dir[0] = g.want;
    g.want = -1;
    g.wantMs = 0;
  }
  g.moving = openAt(g, x + dxOf(g.dir[0]), y + dyOf(g.dir[0])) ? 1 : 0;
  return ev;
}

/** Move the player `dist` cells. Returns EV_* bits. */
function movePlayer(g: Game, dist: number) {
  'worklet';
  let ev = 0;
  let rem = dist;
  for (let guard = 0; guard < 6 && rem > 0; guard++) {
    if (g.moving === 0 || g.p[0] === 0) {
      // at a cell centre: a buffered turn can start right here
      const x = g.ax[0];
      const y = g.ay[0];
      if (g.want >= 0 && openAt(g, x + dxOf(g.want), y + dyOf(g.want))) {
        g.dir[0] = g.want;
        g.want = -1;
        g.wantMs = 0;
        g.moving = 1;
      } else if (g.moving === 0) {
        return ev;
      }
    }
    const need = 1 - g.p[0];
    if (rem < need) {
      g.p[0] += rem;
      return ev;
    }
    rem -= need;
    g.p[0] = 0;
    g.ax[0] = wrapX(g, g.ax[0] + dxOf(g.dir[0]));
    g.ay[0] = g.ay[0] + dyOf(g.dir[0]);
    ev |= arrivePlayer(g);
    if (g.bitsLeft <= 0) return ev;
  }
  return ev;
}

// ---------------------------------------------------------------- collisions
/** Distance in cells between actors a and b (across a tunnel too). */
export function actorDist(g: Game, a: number, b: number) {
  'worklet';
  let dx = Math.abs(posX(g, a) - posX(g, b));
  if (dx > g.cols / 2) dx = g.cols - dx;
  const dy = posY(g, a) - posY(g, b);
  return Math.sqrt(dx * dx + dy * dy);
}

/** Player touched by bot i: catch it (vulnerable) or be caught. */
export function collide(g: Game, i: number) {
  'worklet';
  if (g.fright[i] === 1) {
    const pts = botScore(g.chain);
    g.score += pts;
    g.chain += 1;
    g.bots += 1;
    g.popScore = pts;
    g.popX = posX(g, i);
    g.popY = posY(g, i);
    g.popMs = 900;
    g.fright[i] = 0;
    g.mode[i] = M_RETURN;
    // returning sparks path from the next cell centre
    if (g.p[i] > 0.5) {
      g.ax[i] = wrapX(g, g.ax[i] + dxOf(g.dir[i]));
      g.ay[i] = g.ay[i] + dyOf(g.dir[i]);
    }
    g.p[i] = 0;
    if (g.ax[i] === EXIT_X && g.ay[i] === EXIT_Y) {
      g.mode[i] = M_ENTER;
      g.dir[i] = DOWN;
    } else {
      chooseDir(g, i);
    }
    return EV_BOT;
  }
  g.state = ST_CAUGHT;
  g.caughtMs = 0;
  g.caughtBy = i;
  g.lives -= 1;
  g.livesLost += 1;
  return EV_CAUGHT;
}

function checkHits(g: Game) {
  'worklet';
  let ev = 0;
  for (let i = 1; i < ACTORS && g.state === ST_PLAY; i++) {
    if (g.mode[i] !== M_ACTIVE) continue;
    if (actorDist(g, 0, i) < HIT_DIST) ev |= collide(g, i);
  }
  return ev;
}

// ---------------------------------------------------------------- step
/** One short slice of play (dt <= SUB_DT). */
export function step(g: Game, dt: number) {
  'worklet';
  let ev = 0;
  g.playMs += dt;
  g.lifeMs += dt;
  if (g.wantMs > 0) {
    g.wantMs -= dt;
    if (g.wantMs <= 0) { g.wantMs = 0; g.want = -1; }
  }
  // vulnerable window, else scatter / chase phases
  if (g.frightMs > 0) {
    g.frightMs -= dt;
    if (g.frightMs <= 0) {
      g.frightMs = 0;
      for (let i = 1; i < ACTORS; i++) g.fright[i] = 0;
    }
  } else {
    g.phaseMs -= dt;
    if (g.phaseMs <= 0) {
      g.phase = g.phase === PH_SCATTER ? PH_CHASE : PH_SCATTER;
      g.phaseMs += g.phase === PH_SCATTER ? SCATTER_MS : CHASE_MS;
      for (let i = 1; i < ACTORS; i++) reverseBot(g, i);
    }
  }
  g.spamMs -= dt;
  if (g.spamMs <= 0) retargetSpam(g);
  // release from the rack one by one
  for (let i = 1; i < ACTORS; i++) {
    if (g.mode[i] === M_PEN && g.lifeMs >= RELEASE_MS[i - 1]) releaseBot(g, i);
  }
  ev |= movePlayer(g, (playerSpeed(g.level) * dt) / 1000);
  if (g.bitsLeft <= 0) {
    g.state = ST_CLEAR;
    g.clearMs = 0;
    g.score += SCORE_LEVEL * g.level;
    g.levelsCleared += 1;
    return ev | EV_CLEAR;
  }
  ev |= checkHits(g);
  if (g.state !== ST_PLAY) return ev;
  for (let i = 1; i < ACTORS; i++) moveBot(g, i, (botSpeed(g, i) * dt) / 1000);
  ev |= checkHits(g);
  return ev;
}

/** Next level on the same maze: fresh bits, everyone home, faster. */
export function nextLevel(g: Game) {
  'worklet';
  g.level += 1;
  fillBits(g);
  resetActors(g);
  startReady(g, READY_MS);
}

/**
 * Advance real time by `dtMs`. Only time in ST_PLAY counts toward playMs
 * (Ready pauses, animations and pauses are excluded).
 */
export function advance(g: Game, dtMs: number) {
  'worklet';
  let dt = dtMs > MAX_DT ? MAX_DT : dtMs < 0 ? 0 : dtMs;
  g.t += dt;
  if (g.glowMs > 0) g.glowMs -= dt;
  if (g.popMs > 0) g.popMs -= dt;
  const s = g.state;
  if (s === ST_READY) {
    g.readyMs -= dt;
    if (g.readyMs <= 0) {
      g.readyMs = 0;
      g.state = ST_PLAY;
      return EV_GO;
    }
    return 0;
  }
  if (s === ST_CAUGHT) {
    g.caughtMs += dt;
    if (g.caughtMs >= CAUGHT_MS) {
      if (g.lives <= 0) {
        g.state = ST_OVER;
        return EV_OVER;
      }
      resetActors(g);
      startReady(g, READY_MS);
    }
    return 0;
  }
  if (s === ST_CLEAR) {
    g.clearMs += dt;
    if (g.clearMs >= CLEAR_MS) {
      nextLevel(g);
      return EV_LEVEL;
    }
    return 0;
  }
  if (s !== ST_PLAY) return 0;
  let ev = 0;
  while (dt > 0 && g.state === ST_PLAY) {
    const d = dt > SUB_DT ? SUB_DT : dt;
    dt -= d;
    ev |= step(g, d);
  }
  return ev;
}

// ---------------------------------------------------------------- flow
export function pauseGame(g: Game) {
  'worklet';
  const s = g.state;
  if (s === ST_PLAY || s === ST_READY || s === ST_CAUGHT || s === ST_CLEAR) {
    g.prevState = s;
    g.state = ST_PAUSE;
    g.want = -1;
    g.wantMs = 0;
  }
}

/** Resume: play (or a Ready pause) restarts through a short Ready; animations carry on. */
export function resumeGame(g: Game) {
  'worklet';
  if (g.state !== ST_PAUSE) return;
  const s = g.prevState;
  if (s === ST_PLAY || s === ST_READY) {
    startReady(g, g.readyMs > RESUME_READY_MS && s === ST_READY ? g.readyMs : RESUME_READY_MS);
  } else {
    g.state = s;
  }
}

/**
 * Extra life: same level and bits, 1 life, Ready countdown. `paid` is a life
 * bought with Play Points (the screen enforces the per-game limit); otherwise
 * it is the free rewarded-video life, once per game.
 */
export function reviveGame(g: Game, paid?: boolean) {
  'worklet';
  if (g.state !== ST_OVER) return false;
  if (paid) g.bought += 1;
  else if (g.continued === 1) return false;
  else g.continued = 1;
  g.lives = 1;
  resetActors(g);
  startReady(g, CONTINUE_READY_MS);
  return true;
}

/** End the game now (from the pause sheet). */
export function forfeitGame(g: Game) {
  'worklet';
  if (g.state === ST_OVER) return false;
  g.state = ST_OVER;
  return true;
}

/** Game summary for the server and the game-over sheet. */
export type ChaseSummary = {
  score: number; bits: number; powers: number; bots: number; levelsCleared: number; level: number;
  durationMs: number; livesUsed: number; extraLife: boolean;
  /** Extra lives paid with Play Points, and the lives the game started with. */
  livesBought: number; startLives: number;
};

export function summarize(g: Game): ChaseSummary {
  'worklet';
  return {
    score: g.score,
    bits: g.bitsEaten,
    powers: g.powers,
    bots: g.bots,
    levelsCleared: g.levelsCleared,
    level: g.level,
    durationMs: Math.round(g.playMs),
    livesUsed: g.livesLost,
    extraLife: g.continued === 1,
    livesBought: g.bought,
    startLives: g.startLives,
  };
}
