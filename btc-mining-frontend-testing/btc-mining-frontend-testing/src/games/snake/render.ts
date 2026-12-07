/**
 * Bit Snake drawing. Worklets only: SnakeCanvas records one Skia picture per
 * frame on the UI thread from these functions.
 *
 * IMPORTANT (worklets): a worklet captures the functions it calls when the
 * module loads, and function hoisting does NOT apply on the UI thread. Every
 * function in this file must be defined ABOVE every function that calls it.
 *
 * Per frame nothing is allocated except the picture itself (and short text
 * strings): rects go through one reused scratch struct, colours are created
 * once per theme/skin change, and the static board (screen, pixel grid,
 * walls) is recorded once into its own picture and replayed every frame.
 */
import { ClipOp, Skia, SkCanvas, SkFont, SkPaint, SkPath, SkPicture, SkShader } from '@shopify/react-native-skia';
import { BONUS_MS, COUNTDOWN_MS, STAGE_BANNER_MS, RAINBOW, SKINS, THEMES, DEFAULT_SKIN, DEFAULT_THEME } from './config';
import { Game, ST_COUNT, ST_DEAD, ST_PLAY, ST_READY, dxOf, dyOf, headCell, segAt } from './rules';

export type Res = {
  fill: SkPaint; stroke: SkPaint; text: SkPaint;
  path: SkPath;
  fontS: SkFont; fontM: SkFont; fontL: SkFont; fontXL: SkFont;
  /** BitPlay cyan -> purple over the unit square [-1, 1] (bottom-left to top-right). Created once. */
  brand: SkShader;
};

export type Layout = {
  W: number; H: number;
  /** HUD band: top edge and height. */
  hudY: number; hudH: number;
  /** Board origin and cell size in px. */
  ox: number; oy: number; cell: number;
};

export type Look = Layout & {
  bw: number; bh: number;
  pal: any;
  rainbow: any[];
  /** Cyan -> purple steps for the classic skin on the BitPlay theme. */
  ramp: any[]; isRamp: boolean;
  /** BitPlay theme: gradient food coin with a white B. */
  brand: boolean;
  glow: boolean; isRainbow: boolean;
  pixel: boolean;
  best: number;
  board: SkPicture | null;
  R: { x: number; y: number; width: number; height: number };
  RR: { rect: { x: number; y: number; width: number; height: number }; rx: number; ry: number };
};

// ---------------------------------------------------------------- primitives
function col(p: SkPaint, c: any, a: number) {
  'worklet';
  p.setColor(c);
  p.setAlphaf(a);
}

function rect(L: Look, c: SkCanvas, p: SkPaint, x: number, y: number, w: number, h: number) {
  'worklet';
  const R = L.R;
  R.x = x; R.y = y; R.width = w; R.height = h;
  c.drawRect(R, p);
}

function rrect(L: Look, c: SkCanvas, p: SkPaint, x: number, y: number, w: number, h: number, r: number) {
  'worklet';
  const R = L.RR.rect;
  R.x = x; R.y = y; R.width = w; R.height = h;
  L.RR.rx = r; L.RR.ry = r;
  c.drawRRect(L.RR, p);
}

function oval(L: Look, c: SkCanvas, p: SkPaint, cx: number, cy: number, rx: number, ry: number) {
  'worklet';
  const R = L.R;
  R.x = cx - rx; R.y = cy - ry; R.width = rx * 2; R.height = ry * 2;
  c.drawOval(R, p);
}

function cx(L: Look, cell: number, cols: number) {
  'worklet';
  return L.ox + ((cell % cols) + 0.5) * L.cell;
}

function cy(L: Look, cell: number, cols: number) {
  'worklet';
  return L.oy + (Math.floor(cell / cols) + 0.5) * L.cell;
}

function textCentered(c: SkCanvas, s: string, x: number, y: number, p: SkPaint, f: SkFont) {
  'worklet';
  const w = f.measureText(s).width;
  c.drawText(s, x - w / 2, y, p, f);
}

function hex2(v: number) {
  'worklet';
  const s = Math.round(v).toString(16);
  return s.length < 2 ? '0' + s : s;
}

/** Linear mix of two #RRGGBB colours (only when colours are rebuilt). */
function mixHex(a: string, b: string, t: number) {
  'worklet';
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const r = ((pa >> 16) & 255) + ((((pb >> 16) & 255) - ((pa >> 16) & 255)) * t);
  const g = ((pa >> 8) & 255) + ((((pb >> 8) & 255) - ((pa >> 8) & 255)) * t);
  const bl = (pa & 255) + (((pb & 255) - (pa & 255)) * t);
  return '#' + hex2(r) + hex2(g) + hex2(bl);
}

const RAMP_STEPS = 16;

/**
 * The B of the BitPlay mark in unit space, centred: outer shape in `bCol`,
 * counters (holes) painted with `holeSh` (or `holeCol`) so they match the
 * disc underneath.
 */
function markB(L: Look, c: SkCanvas, f: SkPaint, a: number, bCol: any, holeCol: any, holeSh: SkShader | null) {
  'worklet';
  const ox = 0.52;
  col(f, bCol, a);
  rrect(L, c, f, ox - 0.97, -0.74, 0.58, 0.8, 0.26);
  rrect(L, c, f, ox - 0.97, -0.06, 0.9, 0.82, 0.36);
  rect(L, c, f, ox - 0.97, -0.74, 0.3, 1.5);
  col(f, holeCol, a);
  if (holeSh) f.setShader(holeSh);
  rrect(L, c, f, ox - 0.67, -0.58, 0.14, 0.46, 0.07);
  rrect(L, c, f, ox - 0.67, 0.08, 0.42, 0.52, 0.2);
  if (holeSh) f.setShader(null);
}

// ---------------------------------------------------------------- look
export function makeLook(lay: Layout, cols: number, rows: number): Look {
  'worklet';
  const R = { x: 0, y: 0, width: 0, height: 0 };
  return {
    ...lay,
    bw: lay.cell * cols, bh: lay.cell * rows,
    pal: null, rainbow: [], ramp: [], isRamp: false, brand: false, glow: false, isRainbow: false, pixel: true, best: 0, board: null,
    R, RR: { rect: { x: 0, y: 0, width: 0, height: 0 }, rx: 0, ry: 0 },
  };
}

/** Colours for a theme + skin. Called only when either changes. */
export function setColors(L: Look, themeId: string, skinId: string) {
  'worklet';
  const T = (THEMES as any)[themeId] || (THEMES as any)[DEFAULT_THEME];
  const S = (SKINS as any)[skinId] || (SKINS as any)[DEFAULT_SKIN];
  L.pal = {
    bg: Skia.Color(T.bg), bgEdge: Skia.Color(T.bgEdge), screen: Skia.Color(T.screen), grid: Skia.Color(T.grid),
    wall: Skia.Color(T.wall), wallHi: Skia.Color(T.wallHi), food: Skia.Color(T.food), foodHi: Skia.Color(T.foodHi),
    bug: Skia.Color(T.bug), bugHi: Skia.Color(T.bugHi), hud: Skia.Color(T.hud), hudDim: Skia.Color(T.hudDim),
    frame: Skia.Color(T.frame),
    body: Skia.Color(S.body || T.ink), alt: Skia.Color(S.bodyAlt || T.inkHi),
    eye: Skia.Color(S.eye), pupil: Skia.Color(S.pupil),
    red: Skia.Color('#EF4444'), white: Skia.Color('#FFFFFF'), black: Skia.Color('#000000'), gold: Skia.Color('#FACC15'),
    coinB: Skia.Color(T.brand ? '#FFFFFF' : T.screen),
  };
  const rb: any[] = [];
  for (let i = 0; i < RAINBOW.length; i++) rb.push(Skia.Color(RAINBOW[i]));
  L.rainbow = rb;
  // classic skin on the BitPlay theme: cyan head fading to purple at the tail
  const rp: any[] = [];
  for (let i = 0; i < RAMP_STEPS; i++) rp.push(Skia.Color(mixHex('#22D3EE', '#A78BFA', i / (RAMP_STEPS - 1))));
  L.ramp = rp;
  L.brand = !!T.brand;
  L.isRamp = !!T.brand && !S.body && !S.rainbow;
  L.glow = !!S.glow;
  L.isRainbow = !!S.rainbow;
  L.pixel = !!T.pixelGrid;
}

/**
 * Record the static board (background, screen, pixel grid, walls) into its
 * own picture. Rebuilt only when the theme, layout or maze changes; the old
 * one is disposed here.
 */
export function buildBoard(L: Look, g: Game, res: Res) {
  'worklet';
  const P = L.pal;
  if (!P) return;
  const f = res.fill;
  const st = res.stroke;
  const rec = Skia.PictureRecorder();
  const c = rec.beginRecording(Skia.XYWHRect(0, 0, L.W, L.H));
  col(f, P.bg, 1);
  rect(L, c, f, 0, 0, L.W, L.H);
  // bezel
  const pad = Math.max(4, Math.round(L.cell * 0.35));
  col(f, P.bgEdge, 1);
  rrect(L, c, f, L.ox - pad - 2, L.oy - pad - 2, L.bw + pad * 2 + 4, L.bh + pad * 2 + 4, 14);
  col(f, P.frame, 1);
  rrect(L, c, f, L.ox - pad, L.oy - pad, L.bw + pad * 2, L.bh + pad * 2, 12);
  col(f, P.screen, 1);
  rrect(L, c, f, L.ox - 2, L.oy - 2, L.bw + 4, L.bh + 4, 6);
  // pixel grid (LCD) or a faint checker (other themes)
  if (L.pixel) {
    st.setStrokeWidth(1);
    col(st, P.grid, 1);
    for (let x = 1; x < g.cols; x++) {
      const px = L.ox + x * L.cell;
      c.drawLine(px, L.oy, px, L.oy + L.bh, st);
    }
    for (let y = 1; y < g.rows; y++) {
      const py = L.oy + y * L.cell;
      c.drawLine(L.ox, py, L.ox + L.bw, py, st);
    }
  } else {
    col(f, P.grid, 1);
    for (let y = 0; y < g.rows; y++) {
      for (let x = (y & 1); x < g.cols; x += 2) rect(L, c, f, L.ox + x * L.cell, L.oy + y * L.cell, L.cell, L.cell);
    }
  }
  // walls
  const k = L.cell;
  for (let i = 0; i < g.n; i++) {
    if (g.walls[i] !== 1) continue;
    const x = L.ox + (i % g.cols) * k;
    const y = L.oy + Math.floor(i / g.cols) * k;
    if (L.brand) {
      // BitPlay: solid indigo blocks, cyan edge wherever a wall meets open board
      col(f, P.wall, 1);
      rect(L, c, f, x, y, k, k);
      continue;
    }
    col(f, P.wall, 1);
    rrect(L, c, f, x + 0.5, y + 0.5, k - 1, k - 1, k * 0.18);
    col(f, P.wallHi, 1);
    rrect(L, c, f, x + k * 0.18, y + k * 0.18, k * 0.64, k * 0.22, k * 0.1);
  }
  if (L.brand) {
    st.setStrokeWidth(Math.max(1, k * 0.1));
    col(st, P.wallHi, 0.9);
    for (let i = 0; i < g.n; i++) {
      if (g.walls[i] !== 1) continue;
      const gx = i % g.cols;
      const gy = Math.floor(i / g.cols);
      const x = L.ox + gx * k;
      const y = L.oy + gy * k;
      if (gx > 0 && g.walls[i - 1] !== 1) c.drawLine(x, y, x, y + k, st);
      if (gx < g.cols - 1 && g.walls[i + 1] !== 1) c.drawLine(x + k, y, x + k, y + k, st);
      if (gy > 0 && g.walls[i - g.cols] !== 1) c.drawLine(x, y, x + k, y, st);
      if (gy < g.rows - 1 && g.walls[i + g.cols] !== 1) c.drawLine(x, y + k, x + k, y + k, st);
    }
    // thin cyan rim round the screen
    st.setStrokeWidth(1.5);
    col(st, P.wallHi, 0.45);
    rrect(L, c, st, L.ox - 2, L.oy - 2, L.bw + 4, L.bh + 4, 6);
  }
  const pic = rec.finishRecordingAsPicture();
  const old = L.board;
  L.board = pic;
  if (old) old.dispose();
  (rec as any).dispose?.();
}

export function disposeLook(L: Look | null) {
  'worklet';
  if (L && L.board) {
    L.board.dispose();
    L.board = null;
  }
}

// ---------------------------------------------------------------- pieces
function drawFood(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  if (g.food < 0) return;
  const P = L.pal;
  const f = res.fill;
  const x = cx(L, g.food, g.cols);
  const y = cy(L, g.food, g.cols);
  const pulse = 1 + 0.08 * Math.sin(g.t / 140);
  const r = L.cell * 0.44 * pulse;
  // a BitPlay coin: rim, face (brand gradient on the BitPlay theme, the
  // theme's food colour elsewhere) and a B
  c.save();
  c.translate(x, y);
  c.scale(r, r);
  if (L.brand) {
    col(f, P.food, 0.22);
    c.drawCircle(0, 0, 1.35, f);
  }
  col(f, P.foodHi, 1);
  c.drawCircle(0, 0, 1, f);
  col(f, P.food, 1);
  if (L.brand) f.setShader(res.brand);
  c.drawCircle(0, 0, 0.82, f);
  if (L.brand) f.setShader(null);
  if (r > 3) {
    c.scale(0.66, 0.66);
    markB(L, c, f, 1, P.coinB, P.food, L.brand ? res.brand : null);
  }
  c.restore();
}

function drawBonus(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  if (g.bonus < 0) return;
  const P = L.pal;
  const f = res.fill;
  const st = res.stroke;
  const k = L.cell;
  const x = cx(L, g.bonus, g.cols);
  const y = cy(L, g.bonus, g.cols);
  const frac = g.bonusMs / BONUS_MS;
  // blink during the last second
  if (frac < 0.2 && Math.floor(g.t / 110) % 2 === 0) return;
  const wig = Math.sin(g.t / 70) * k * 0.05;
  st.setStrokeWidth(Math.max(1, k * 0.08));
  col(st, P.bug, 1);
  for (let i = -1; i <= 1; i++) {
    const ly = y + i * k * 0.18;
    c.drawLine(x - k * 0.46, ly + wig * i, x + k * 0.46, ly - wig * i, st);
  }
  c.drawLine(x - k * 0.1, y - k * 0.32, x - k * 0.24, y - k * 0.5, st);
  c.drawLine(x + k * 0.1, y - k * 0.32, x + k * 0.24, y - k * 0.5, st);
  col(f, P.bug, 1);
  oval(L, c, f, x, y + k * 0.06, k * 0.3, k * 0.36);
  c.drawCircle(x, y - k * 0.26, k * 0.17, f);
  col(f, P.bugHi, 1);
  oval(L, c, f, x - k * 0.1, y, k * 0.07, k * 0.12);
  // timer bar along the top of the board
  const bw = L.bw * frac;
  col(f, P.bug, 0.9);
  rrect(L, c, f, L.ox, L.oy - Math.max(5, k * 0.28), bw, Math.max(3, k * 0.18), 2);
}

/** One body joint from cell a to cell b; across a wrap edge it is split. */
function segLine(L: Look, g: Game, c: SkCanvas, st: SkPaint, a: number, b: number) {
  'worklet';
  const ax = cx(L, a, g.cols);
  const ay = cy(L, a, g.cols);
  const bx = cx(L, b, g.cols);
  const by = cy(L, b, g.cols);
  const dx = bx - ax;
  const dy = by - ay;
  if (Math.abs(dx) <= L.cell + 0.5 && Math.abs(dy) <= L.cell + 0.5) {
    c.drawLine(ax, ay, bx, by, st);
    return;
  }
  // wrapped across an edge: half a cell out of each side (clipped)
  const ux = dx === 0 ? 0 : dx > 0 ? -1 : 1;
  const uy = dy === 0 ? 0 : dy > 0 ? -1 : 1;
  c.drawLine(ax, ay, ax + ux * L.cell, ay + uy * L.cell, st);
  c.drawLine(bx - ux * L.cell, by - uy * L.cell, bx, by, st);
}

function bodyColor(L: Look, i: number, t: number, n: number) {
  'worklet';
  const P = L.pal;
  if (L.isRamp) {
    const m = L.ramp.length;
    const k = n > 1 ? Math.round((i / (n - 1)) * (m - 1)) : 0;
    return L.ramp[k < 0 ? 0 : k >= m ? m - 1 : k];
  }
  if (L.isRainbow) {
    const n = L.rainbow.length;
    return L.rainbow[(i + Math.floor(t / 90)) % n];
  }
  return Math.floor(i / 2) % 2 === 0 ? P.body : P.alt;
}

function drawSnake(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  if (g.len <= 0) return;
  const P = L.pal;
  const f = res.fill;
  const st = res.stroke;
  const k = L.cell;
  const dead = g.state === ST_DEAD;
  // classic blink on death
  if (dead && g.won === 0 && g.deadMs < 900 && Math.floor(g.deadMs / 130) % 2 === 1) return;

  const p = g.state === ST_PLAY && g.grace === 0 ? Math.min(1, Math.max(0, g.acc / g.waitMs)) : 1;
  const h = headCell(g);
  // head: from the previous cell toward the current one
  let hx = cx(L, h, g.cols);
  let hy = cy(L, h, g.cols);
  if (p < 1 && g.prevHead >= 0 && g.prevHead !== h) {
    const px = cx(L, g.prevHead, g.cols);
    const py = cy(L, g.prevHead, g.cols);
    const ddx = hx - px;
    const ddy = hy - py;
    if (Math.abs(ddx) <= k + 0.5 && Math.abs(ddy) <= k + 0.5) {
      hx = px + ddx * p;
      hy = py + ddy * p;
    } else {
      // wrapped: slide out of the old edge, then in from the new one
      const fx = dxOf(g.dir) * k;
      const fy = dyOf(g.dir) * k;
      if (p < 0.5) { hx = px + fx * p; hy = py + fy * p; } else { hx = hx - fx * (1 - p); hy = hy - fy * (1 - p); }
    }
  }

  const width = k * 0.72;
  st.setStrokeWidth(width);
  // tail end: trails behind the tail cell while the tail catches up
  const tail = segAt(g, g.len - 1);
  let tx = cx(L, tail, g.cols);
  let ty = cy(L, tail, g.cols);
  if (p < 1 && g.tailMoved === 1 && g.lastTail >= 0) {
    const lx = cx(L, g.lastTail, g.cols);
    const ly = cy(L, g.lastTail, g.cols);
    if (Math.abs(tx - lx) <= k + 0.5 && Math.abs(ty - ly) <= k + 0.5) {
      tx = lx + (tx - lx) * p;
      ty = ly + (ty - ly) * p;
    }
  }

  // glow pass (neon)
  if (L.glow) {
    st.setStrokeWidth(width * 1.7);
    for (let i = g.len - 1; i >= 1; i--) {
      col(st, i % 2 === 0 ? P.body : P.alt, 0.18);
      segLine(L, g, c, st, segAt(g, i), segAt(g, i - 1));
    }
    st.setStrokeWidth(width);
  }

  // body, tail first so the head sits on top
  if (g.len >= 2) {
    // tail stub
    col(st, bodyColor(L, g.len - 1, g.t, g.len), 1);
    if (tx !== cx(L, tail, g.cols) || ty !== cy(L, tail, g.cols)) {
      c.drawLine(tx, ty, cx(L, tail, g.cols), cy(L, tail, g.cols), st);
    }
    for (let i = g.len - 1; i >= 2; i--) {
      col(st, bodyColor(L, i - 1, g.t, g.len), 1);
      segLine(L, g, c, st, segAt(g, i), segAt(g, i - 1));
    }
    // neck to the interpolated head
    col(st, bodyColor(L, 0, g.t, g.len), 1);
    const n1 = segAt(g, 1);
    const nx = cx(L, n1, g.cols);
    const ny = cy(L, n1, g.cols);
    if (Math.abs(hx - nx) <= k + 0.5 && Math.abs(hy - ny) <= k + 0.5) c.drawLine(nx, ny, hx, hy, st);
    else segLine(L, g, c, st, n1, h);
  }

  // head
  const fx = dxOf(g.dir);
  const fy = dyOf(g.dir);
  const pxp = -fy;
  const pyp = fx;
  col(f, L.isRainbow ? L.rainbow[Math.floor(g.t / 90) % L.rainbow.length] : L.isRamp ? L.ramp[0] : P.body, 1);
  c.drawCircle(hx + fx * k * 0.04, hy + fy * k * 0.04, k * 0.46, f);
  if (L.glow) {
    col(f, P.alt, 0.25);
    c.drawCircle(hx, hy, k * 0.62, f);
  }
  // eyes look where it is heading
  const ex = hx + fx * k * 0.14;
  const ey = hy + fy * k * 0.14;
  const off = k * 0.2;
  const er = k * 0.15;
  for (let s = -1; s <= 1; s += 2) {
    const ox = ex + pxp * off * s;
    const oy = ey + pyp * off * s;
    col(f, P.eye, 1);
    c.drawCircle(ox, oy, er, f);
    if (dead && g.won === 0) {
      st.setStrokeWidth(Math.max(1, k * 0.06));
      col(st, P.pupil, 1);
      const q = er * 0.6;
      c.drawLine(ox - q, oy - q, ox + q, oy + q, st);
      c.drawLine(ox - q, oy + q, ox + q, oy - q, st);
    } else {
      col(f, P.pupil, 1);
      c.drawCircle(ox + fx * er * 0.35, oy + fy * er * 0.35, er * 0.55, f);
    }
  }
}

function drawDeathMark(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  if (g.state !== ST_DEAD || g.won === 1) return;
  const P = L.pal;
  const st = res.stroke;
  const a = Math.max(0, 1 - g.deadMs / 700);
  if (a <= 0) return;
  const h = headCell(g);
  const x = cx(L, h, g.cols) + dxOf(g.dir) * L.cell * 0.5;
  const y = cy(L, h, g.cols) + dyOf(g.dir) * L.cell * 0.5;
  st.setStrokeWidth(Math.max(2, L.cell * 0.12));
  col(st, P.red, a);
  c.drawCircle(x, y, L.cell * (0.4 + (1 - a) * 1.4), st);
}

function hudCell(L: Look, c: SkCanvas, res: Res, x: number, label: string, value: string) {
  'worklet';
  const P = L.pal;
  const f = res.text;
  col(f, P.hudDim, 1);
  c.drawText(label, x, L.hudY + 17, f, res.fontS);
  col(f, P.hud, 1);
  c.drawText(value, x, L.hudY + 40, f, res.fontM);
}

function drawHud(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  // the right 56px hold the pause button (a React Native view)
  const usable = L.W - 16 - 56;
  const step = usable / 4;
  const x0 = 16;
  hudCell(L, c, res, x0, 'SCORE', String(g.score));
  hudCell(L, c, res, x0 + step, 'LENGTH', String(g.len));
  hudCell(L, c, res, x0 + step * 2, 'STAGE', String(g.stage));
  const best = g.score > L.best ? g.score : L.best;
  hudCell(L, c, res, x0 + step * 3, 'BEST', String(best));
}

function drawOverlay(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  const P = L.pal;
  const f = res.text;
  const mx = L.ox + L.bw / 2;
  const my = L.oy + L.bh * 0.45;
  if (g.state === ST_COUNT) {
    col(res.fill, P.black, 0.28);
    rect(L, c, res.fill, L.ox, L.oy, L.bw, L.bh);
    const n = Math.ceil(g.countMs / 1000);
    const frac = (g.countMs % 1000) / 1000;
    const s = String(n < 1 ? 1 : n > 3 ? 3 : n);
    c.save();
    c.translate(mx, my);
    const sc = 0.75 + frac * 0.5;
    c.scale(sc, sc);
    col(f, P.white, 0.35 + frac * 0.65);
    textCentered(c, s, 0, 26, f, res.fontXL);
    c.restore();
    if (g.countMs > COUNTDOWN_MS - 1200) {
      col(f, P.white, 0.9);
      textCentered(c, 'Swipe to steer', mx, my + 70, f, res.fontM);
    }
  } else if (g.state === ST_PLAY && g.playMs < 450 && g.continued === 0) {
    const a = 1 - g.playMs / 450;
    col(f, P.white, a);
    textCentered(c, 'GO!', mx, my + 20, f, res.fontL);
  } else if (g.state === ST_PLAY && g.stage > 1 && g.playMs - g.stageAt < STAGE_BANNER_MS) {
    // "Stage N" banner: pops in, holds, fades over the last third.
    const t = (g.playMs - g.stageAt) / STAGE_BANNER_MS;
    const a = t < 0.66 ? 1 : (1 - t) / 0.34;
    const sc = t < 0.12 ? 0.7 + (t / 0.12) * 0.3 : 1;
    c.save();
    c.translate(mx, my);
    c.scale(sc, sc);
    col(f, P.white, a);
    textCentered(c, 'STAGE ' + g.stage, 0, 10, f, res.fontL);
    col(f, P.hud, a * 0.9);
    const sub = g.stagePts > 0 ? 'Faster!  +' + g.stagePts + ' points' : 'Faster!';
    textCentered(c, sub, 0, 40, f, res.fontM);
    c.restore();
  }
}

// ---------------------------------------------------------------- frame
export function render(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  if (!L.pal) return;
  if (L.board) c.drawPicture(L.board);
  else {
    col(res.fill, L.pal.bg, 1);
    rect(L, c, res.fill, 0, 0, L.W, L.H);
  }
  // no HUD on the menu preview (it sat behind the back button)
  if (g.state !== ST_READY) drawHud(L, g, c, res);
  c.save();
  const R = L.R;
  R.x = L.ox - 1; R.y = L.oy - 1; R.width = L.bw + 2; R.height = L.bh + 2;
  c.clipRect(R, ClipOp.Intersect, true);
  drawFood(L, g, c, res);
  drawSnake(L, g, c, res);
  drawDeathMark(L, g, c, res);
  c.restore();
  // the bonus timer bar sits just above the board, outside the clip
  drawBonus(L, g, c, res);
  drawOverlay(L, g, c, res);
}
