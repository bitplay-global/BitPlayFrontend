/**
 * Bit Chase drawing. Worklets only: ChaseCanvas records one Skia picture per
 * frame on the UI thread from these functions.
 *
 * IMPORTANT (worklets): a worklet captures the functions it calls when the
 * module loads, and function hoisting does NOT apply on the UI thread. Every
 * function in this file must be defined ABOVE every function that calls it.
 *
 * Per frame nothing is allocated except the picture itself (and short HUD
 * strings): rects go through one reused scratch struct, colours and shaders
 * are created once per theme/skin change, and the static board (frame,
 * walls, the server-rack pen) is recorded once into its own picture.
 *
 * Art is original: the player is the BitPlay "B" coin (no mouth, a motion
 * trail shows its heading) and the chasers are boxy pixel robots with an
 * antenna and a visor.
 */
import { ClipOp, Skia, SkCanvas, SkFont, SkPaint, SkPath, SkPicture, SkShader, TileMode } from '@shopify/react-native-skia';
import {
  BOT_COLORS, CAUGHT_MS, CLEAR_MS, DEFAULT_SKIN, DEFAULT_THEME, PEN_X0, PEN_X1, PEN_Y0, PEN_Y1, PRISM, SCORE_LEVEL, SKINS,
  THEMES, VULN_WARN_MS,
} from './config';
import {
  ACTORS, B_BIT, B_POWER, Game, K_DOOR, K_WALL, M_ENTER, M_PEN, M_RETURN, ST_CAUGHT, ST_CLEAR, ST_IDLE, ST_OVER, ST_PAUSE,
  ST_PLAY, ST_READY, dxOf, dyOf, posX, posY,
} from './rules';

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
  bots: any[];
  prism: any[];
  /** Player coin face gradient (unit square), rebuilt with the skin. */
  face: SkShader | null;
  brand: boolean; pixel: boolean; rain: boolean; glow: boolean; isPrism: boolean;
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

function textCentered(c: SkCanvas, s: string, x: number, y: number, p: SkPaint, f: SkFont) {
  'worklet';
  const w = f.measureText(s).width;
  c.drawText(s, x - w / 2, y, p, f);
}

/** Cheap deterministic hash -> 0..1 (glitch effects; no allocation). */
function hash01(n: number) {
  'worklet';
  let h = Math.imul(n | 0, 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return ((h >>> 0) % 10000) / 10000;
}

/** Board cell (fractional) to pixels: cell centre. */
function px(L: Look, x: number) {
  'worklet';
  return L.ox + (x + 0.5) * L.cell;
}

function py(L: Look, y: number) {
  'worklet';
  return L.oy + (y + 0.5) * L.cell;
}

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
  return {
    ...lay,
    bw: lay.cell * cols, bh: lay.cell * rows,
    pal: null, bots: [], prism: [], face: null,
    brand: false, pixel: false, rain: false, glow: false, isPrism: false, best: 0, board: null,
    R: { x: 0, y: 0, width: 0, height: 0 },
    RR: { rect: { x: 0, y: 0, width: 0, height: 0 }, rx: 0, ry: 0 },
  };
}

/** Colours and the coin shader for a theme + skin. Called only when either changes. */
export function setColors(L: Look, themeId: string, skinId: string) {
  'worklet';
  const T = (THEMES as any)[themeId] || (THEMES as any)[DEFAULT_THEME];
  const S = (SKINS as any)[skinId] || (SKINS as any)[DEFAULT_SKIN];
  L.pal = {
    bg: Skia.Color(T.bg), board: Skia.Color(T.board), wall: Skia.Color(T.wall), wallEdge: Skia.Color(T.wallEdge),
    wallGlow: Skia.Color(T.wallGlow), bit: Skia.Color(T.bit), power: Skia.Color(T.power), powerHi: Skia.Color(T.powerHi),
    door: Skia.Color(T.door), hud: Skia.Color(T.hud), hudDim: Skia.Color(T.hudDim), frame: Skia.Color(T.frame),
    face: Skia.Color(S.face), faceAlt: Skia.Color(S.faceAlt), mark: Skia.Color(S.mark), rim: Skia.Color(S.rim),
    white: Skia.Color('#FFFFFF'), black: Skia.Color('#000000'), cyan: Skia.Color('#22D3EE'), purple: Skia.Color('#A78BFA'),
    visor: Skia.Color('#0B1020'), vuln: Skia.Color('#1E3A8A'), vulnHi: Skia.Color('#93C5FD'), vulnWarn: Skia.Color('#E0E7FF'),
    gold: Skia.Color('#FACC15'), red: Skia.Color('#F43F5E'),
  };
  const bots: any[] = [];
  for (let i = 0; i < BOT_COLORS.length; i++) bots.push(Skia.Color(BOT_COLORS[i]));
  L.bots = bots;
  const pr: any[] = [];
  for (let i = 0; i < PRISM.length; i++) pr.push(Skia.Color(PRISM[i]));
  L.prism = pr;
  L.face = Skia.Shader.MakeLinearGradient(
    { x: -1, y: 1 }, { x: 1, y: -1 }, [Skia.Color(S.face), Skia.Color(S.faceAlt)], null, TileMode.Clamp,
  );
  L.brand = !!T.brand;
  L.pixel = !!T.pixel;
  L.rain = themeId === 'chase_theme_matrix';
  L.glow = !!S.glow;
  L.isPrism = !!S.prism;
}

/**
 * Record the static board (background, frame, walls, the server-rack pen)
 * into its own picture. Rebuilt only when the theme, layout or maze changes;
 * the old one is disposed here.
 */
export function buildBoard(L: Look, g: Game, res: Res) {
  'worklet';
  const P = L.pal;
  if (!P) return;
  const f = res.fill;
  const st = res.stroke;
  const k = L.cell;
  const rec = Skia.PictureRecorder();
  const c = rec.beginRecording(Skia.XYWHRect(0, 0, L.W, L.H));
  col(f, P.bg, 1);
  rect(L, c, f, 0, 0, L.W, L.H);
  const pad = Math.max(4, Math.round(k * 0.3));
  col(f, P.frame, 1);
  rrect(L, c, f, L.ox - pad, L.oy - pad, L.bw + pad * 2, L.bh + pad * 2, 12);
  col(f, P.board, 1);
  rrect(L, c, f, L.ox - 2, L.oy - 2, L.bw + 4, L.bh + 4, 6);

  // Matrix: faint static code rain behind the maze
  if (L.rain) {
    col(f, P.wallEdge, 0.05);
    for (let x = 0; x < g.cols; x++) {
      const len = 3 + Math.floor(hash01(x * 31 + 7) * 9);
      const y0 = Math.floor(hash01(x * 17 + 3) * g.rows);
      for (let j = 0; j < len; j++) {
        const y = (y0 + j) % g.rows;
        rect(L, c, f, L.ox + x * k + k * 0.35, L.oy + y * k + k * 0.2, k * 0.3, k * 0.5);
      }
    }
  }

  // wall blocks
  for (let i = 0; i < g.n; i++) {
    if (g.kind[i] !== K_WALL) continue;
    const x = L.ox + (i % g.cols) * k;
    const y = L.oy + Math.floor(i / g.cols) * k;
    col(f, P.wall, 1);
    if (L.pixel) {
      rect(L, c, f, x, y, k, k);
      col(f, P.wallGlow, 0.35);
      rect(L, c, f, x + k * 0.2, y + k * 0.2, k * 0.2, k * 0.2);
    } else {
      rect(L, c, f, x - 0.25, y - 0.25, k + 0.5, k + 0.5);
    }
  }
  // neon edge wherever a wall meets anything that is not wall: a soft glow pass, then the crisp line
  for (let pass = 0; pass < 2; pass++) {
    if (pass === 0) {
      st.setStrokeWidth(Math.max(2, k * (L.pixel ? 0.2 : 0.38)));
      col(st, P.wallGlow, L.pixel ? 0.12 : 0.22);
    } else {
      st.setStrokeWidth(Math.max(1, k * (L.pixel ? 0.14 : 0.1)));
      col(st, P.wallEdge, L.pixel ? 0.85 : 0.95);
    }
    for (let i = 0; i < g.n; i++) {
      if (g.kind[i] !== K_WALL) continue;
      const gx = i % g.cols;
      const gy = Math.floor(i / g.cols);
      const x = L.ox + gx * k;
      const y = L.oy + gy * k;
      if (gx > 0 && g.kind[i - 1] !== K_WALL) c.drawLine(x, y, x, y + k, st);
      if (gx < g.cols - 1 && g.kind[i + 1] !== K_WALL) c.drawLine(x + k, y, x + k, y + k, st);
      if (gy > 0 && g.kind[i - g.cols] !== K_WALL) c.drawLine(x, y, x + k, y, st);
      if (gy < g.rows - 1 && g.kind[i + g.cols] !== K_WALL) c.drawLine(x, y + k, x + k, y + k, st);
    }
  }
  // the server rack: slots with little status LEDs
  const rx = L.ox + PEN_X0 * k;
  const ry = L.oy + PEN_Y0 * k;
  const rw = (PEN_X1 - PEN_X0 + 1) * k;
  const rh = (PEN_Y1 - PEN_Y0 + 1) * k;
  col(f, P.wall, 0.35);
  rect(L, c, f, rx, ry, rw, rh);
  st.setStrokeWidth(1);
  col(st, P.wallEdge, 0.18);
  for (let j = 1; j < 3; j++) c.drawLine(rx + 2, ry + (rh * j) / 3, rx + rw - 2, ry + (rh * j) / 3, st);
  for (let j = 0; j < 3; j++) {
    col(f, j === 1 ? P.purple : P.cyan, 0.55);
    c.drawCircle(rx + rw - k * 0.3, ry + (rh * (j + 0.5)) / 3, Math.max(1, k * 0.06), f);
  }
  // door
  for (let i = 0; i < g.n; i++) {
    if (g.kind[i] !== K_DOOR) continue;
    const x = L.ox + (i % g.cols) * k;
    const y = L.oy + Math.floor(i / g.cols) * k;
    col(f, P.door, 0.9);
    rect(L, c, f, x, y + k * 0.42, k, k * 0.16);
  }
  if (L.brand) {
    st.setStrokeWidth(1.5);
    col(st, P.wallEdge, 0.4);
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
  if (!L) return;
  if (L.board) {
    L.board.dispose();
    L.board = null;
  }
  if (L.face) {
    (L.face as any).dispose?.();
    L.face = null;
  }
}

// ---------------------------------------------------------------- bits
function drawBits(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  const P = L.pal;
  const f = res.fill;
  const k = L.cell;
  const r = Math.max(1.2, k * 0.11);
  col(f, P.bit, 0.95);
  for (let i = 0; i < g.n; i++) {
    if (g.bit[i] !== B_BIT) continue;
    const x = L.ox + ((i % g.cols) + 0.5) * k;
    const y = L.oy + (Math.floor(i / g.cols) + 0.5) * k;
    if (L.pixel) rect(L, c, f, x - r, y - r, r * 2, r * 2);
    else c.drawCircle(x, y, r, f);
  }
  // power cores: big pulsing gradient orbs
  const pulse = 0.5 + 0.5 * Math.sin(g.t / 160);
  for (let i = 0; i < g.n; i++) {
    if (g.bit[i] !== B_POWER) continue;
    const x = L.ox + ((i % g.cols) + 0.5) * k;
    const y = L.oy + (Math.floor(i / g.cols) + 0.5) * k;
    const R = k * (0.3 + 0.07 * pulse);
    if (L.pixel) {
      col(f, P.power, 0.25 + 0.2 * pulse);
      rect(L, c, f, x - R * 1.4, y - R * 1.4, R * 2.8, R * 2.8);
      col(f, P.power, 1);
      rect(L, c, f, x - R, y - R, R * 2, R * 2);
      col(f, P.powerHi, 1);
      rect(L, c, f, x - R * 0.4, y - R * 0.4, R * 0.8, R * 0.8);
      continue;
    }
    col(f, P.powerHi, 0.16 + 0.14 * pulse);
    c.drawCircle(x, y, R * 1.75, f);
    c.save();
    c.translate(x, y);
    c.scale(R, R);
    col(f, P.power, 1);
    f.setShader(res.brand);
    c.drawCircle(0, 0, 1, f);
    f.setShader(null);
    col(f, P.white, 0.85);
    c.drawCircle(-0.3, -0.3, 0.28, f);
    c.restore();
  }
}

// ---------------------------------------------------------------- bots
/** A returning bot: a small cluster of pixels flying home. */
function drawSpark(L: Look, g: Game, c: SkCanvas, res: Res, i: number, x: number, y: number) {
  'worklet';
  const f = res.fill;
  const k = L.cell;
  const s = k * 0.14;
  const a = g.t / 90 + i;
  col(f, L.bots[i - 1], 1);
  for (let j = 0; j < 4; j++) {
    const ang = a + (j * Math.PI) / 2;
    rect(L, c, f, x + Math.cos(ang) * k * 0.26 - s / 2, y + Math.sin(ang) * k * 0.26 - s / 2, s, s);
  }
  col(f, L.pal.white, 0.95);
  rect(L, c, f, x - s / 2, y - s / 2, s, s);
}

/** A Glitch bot: boxy body, visor with two pixel eyes, antenna, stepping feet. */
function drawBot(L: Look, g: Game, c: SkCanvas, res: Res, i: number) {
  'worklet';
  const P = L.pal;
  const f = res.fill;
  const st = res.stroke;
  const k = L.cell;
  const m = g.mode[i];
  const fx = posX(g, i);
  let fy = posY(g, i);
  if (m === M_PEN) fy += Math.sin(g.t / 220 + i * 1.7) * 0.18;
  let x = px(L, fx);
  const y = py(L, fy);
  if (m === M_RETURN || m === M_ENTER) {
    drawSpark(L, g, c, res, i, x, y);
    return;
  }
  const vuln = g.fright[i] === 1;
  let body = L.bots[i - 1];
  if (vuln) body = g.frightMs < VULN_WARN_MS && Math.floor(g.t / 170) % 2 === 0 ? P.vulnWarn : P.vuln;
  // glitch: now and then the bot jitters sideways with a colour ghost
  const hb = hash01(Math.floor(g.t / 70) * 7 + i * 131);
  const glitch = hb < (vuln ? 0.16 : 0.07);
  if (glitch) x += (hb < 0.035 ? -1 : 1) * k * 0.07;
  const w = k * 0.78;
  const h = k * 0.6;
  const top = y - h * 0.55;
  // antenna
  st.setStrokeWidth(Math.max(1, k * 0.07));
  col(st, body, 1);
  c.drawLine(x, top, x, top - k * 0.16, st);
  const blink = Math.floor(g.t / 400 + i) % 3 === 0;
  col(f, vuln ? P.vulnHi : blink ? P.white : body, 1);
  c.drawCircle(x, top - k * 0.19, Math.max(1, k * 0.07), f);
  // feet
  const stepUp = Math.floor(g.t / 110 + i) % 2;
  col(f, body, 1);
  rect(L, c, f, x - w * 0.36, top + h - (stepUp ? k * 0.04 : 0), w * 0.22, k * 0.14);
  rect(L, c, f, x + w * 0.14, top + h - (stepUp ? 0 : k * 0.04), w * 0.22, k * 0.14);
  // body
  if (glitch) {
    col(f, P.cyan, 0.45);
    rrect(L, c, f, x - w / 2 - k * 0.08, top, w, h, k * 0.12);
  }
  col(f, body, 1);
  rrect(L, c, f, x - w / 2, top, w, h, k * 0.12);
  // visor and eyes (looking where it heads)
  col(f, P.visor, vuln ? 0.55 : 0.92);
  rrect(L, c, f, x - w * 0.38, top + h * 0.18, w * 0.76, h * 0.38, k * 0.06);
  const d = g.dir[i];
  const ex = dxOf(d) * k * 0.06;
  const ey = dyOf(d) * k * 0.04;
  const es = Math.max(1.5, k * 0.12);
  col(f, vuln ? P.vulnHi : P.white, 1);
  rect(L, c, f, x - w * 0.22 + ex - es / 2, top + h * 0.37 + ey - es / 2, es, es);
  rect(L, c, f, x + w * 0.22 + ex - es / 2, top + h * 0.37 + ey - es / 2, es, es);
  // vulnerable: a jagged "error" line under the visor
  if (vuln) {
    st.setStrokeWidth(Math.max(1, k * 0.05));
    col(st, P.vulnHi, 1);
    const ly = top + h * 0.75;
    const seg = w * 0.12;
    for (let j = -3; j < 3; j++) {
      c.drawLine(x + j * seg, ly + (j % 2 === 0 ? -1 : 1) * k * 0.03, x + (j + 1) * seg, ly + (j % 2 === 0 ? 1 : -1) * k * 0.03, st);
    }
  }
}

// ---------------------------------------------------------------- player
function coin(L: Look, g: Game, c: SkCanvas, res: Res, x: number, y: number, r: number, a: number) {
  'worklet';
  const P = L.pal;
  const f = res.fill;
  c.save();
  c.translate(x, y);
  c.scale(r, r);
  if (L.glow) {
    col(f, L.isPrism ? L.prism[Math.floor(g.t / 120) % L.prism.length] : P.rim, 0.22 * a);
    c.drawCircle(0, 0, 1.4, f);
  }
  col(f, L.isPrism ? L.prism[Math.floor(g.t / 120) % L.prism.length] : P.rim, a);
  c.drawCircle(0, 0, 1, f);
  col(f, P.face, a);
  if (L.isPrism) col(f, L.prism[(Math.floor(g.t / 120) + 3) % L.prism.length], a);
  else if (L.face) f.setShader(L.face);
  c.drawCircle(0, 0, 0.84, f);
  f.setShader(null);
  c.scale(0.62, 0.62);
  markB(L, c, f, a, P.mark, L.isPrism ? L.prism[(Math.floor(g.t / 120) + 3) % L.prism.length] : P.face, L.isPrism ? null : L.face);
  c.restore();
}

function drawPlayer(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  const P = L.pal;
  const f = res.fill;
  const k = L.cell;
  const x = px(L, posX(g, 0));
  const y = py(L, posY(g, 0));
  const glow = g.glowMs > 0 ? Math.min(1, g.glowMs / 260) : 0;
  const r = k * 0.44 * (1 + 0.12 * glow);
  if (g.state === ST_CAUGHT) {
    // glitch-out: torn slices, then a burst of pixels
    const t = g.caughtMs / CAUGHT_MS;
    if (t < 0.55) {
      const a = 1 - t * 0.8;
      for (let s = 0; s < 4; s++) {
        const off = (hash01(Math.floor(g.caughtMs / 50) * 13 + s) - 0.5) * k * 0.6 * t * 2;
        c.save();
        const R = L.R;
        R.x = x - r * 1.5; R.y = y - r + (s * r) / 2; R.width = r * 3; R.height = r / 2;
        c.clipRect(R, ClipOp.Intersect, true);
        coin(L, g, c, res, x + off, y, r, a);
        c.restore();
      }
    } else {
      const u = (t - 0.55) / 0.45;
      const s = Math.max(1, k * 0.14 * (1 - u));
      for (let j = 0; j < 10; j++) {
        const ang = (j / 10) * Math.PI * 2 + hash01(j) * 0.6;
        const dist = k * (0.2 + u * 1.6);
        col(f, j % 2 === 0 ? P.cyan : P.purple, 1 - u);
        rect(L, c, f, x + Math.cos(ang) * dist - s / 2, y + Math.sin(ang) * dist - s / 2, s, s);
      }
    }
    return;
  }
  // motion trail (shows the heading; no mouth)
  if (g.moving === 1 && (g.state === ST_PLAY || g.state === ST_PAUSE)) {
    const dx = dxOf(g.dir[0]);
    const dy = dyOf(g.dir[0]);
    for (let j = 3; j >= 1; j--) {
      col(f, j === 2 ? P.purple : P.cyan, 0.32 - j * 0.08);
      c.drawCircle(x - dx * k * 0.24 * j, y - dy * k * 0.24 * j, r * (1 - j * 0.18), f);
    }
  }
  if (glow > 0) {
    col(f, P.cyan, 0.3 * glow);
    c.drawCircle(x, y, r * 1.6, f);
  }
  coin(L, g, c, res, x, y, r, 1);
}

// ---------------------------------------------------------------- HUD and overlays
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
  hudCell(L, c, res, x0 + step, 'LEVEL', String(g.level));
  const best = g.score > L.best ? g.score : L.best;
  hudCell(L, c, res, x0 + step * 2, 'BEST', String(best));
  // lives as little coins
  col(res.text, L.pal.hudDim, 1);
  c.drawText('LIVES', x0 + step * 3, L.hudY + 17, res.text, res.fontS);
  const lr = 7;
  for (let j = 0; j < g.lives && j < 5; j++) {
    coin(L, g, c, res, x0 + step * 3 + lr + j * (lr * 2 + 4), L.hudY + 33, lr, 1);
  }
}

function drawPopup(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  if (g.popMs <= 0) return;
  const a = Math.min(1, g.popMs / 400);
  col(res.text, L.pal.gold, a);
  textCentered(c, String(g.popScore), px(L, g.popX), py(L, g.popY) - (1 - g.popMs / 900) * L.cell * 0.8, res.text, res.fontM);
}

function drawOverlay(L: Look, g: Game, c: SkCanvas, res: Res) {
  'worklet';
  const P = L.pal;
  const f = res.text;
  const mx = L.ox + L.bw / 2;
  // just below the rack, where no actor stands at the start
  const my = L.oy + (PEN_Y1 + 2.35) * L.cell;
  if (g.state === ST_READY) {
    const frac = g.readyTotal > 0 ? g.readyMs / g.readyTotal : 0;
    col(res.fill, P.black, 0.18);
    rect(L, c, res.fill, L.ox, L.oy, L.bw, L.bh);
    col(f, P.white, 1);
    f.setShader(null);
    textCentered(c, 'READY', mx, my, f, res.fontL);
    const bw = L.cell * 6;
    col(res.fill, P.white, 0.25);
    rrect(L, c, res.fill, mx - bw / 2, my + 10, bw, 4, 2);
    col(res.fill, P.cyan, 1);
    rrect(L, c, res.fill, mx - bw / 2, my + 10, bw * frac, 4, 2);
    if (g.level === 1 && g.livesLost === 0 && g.playMs < 1) {
      col(f, P.hudDim, 0.95);
      textCentered(c, 'Swipe to steer', mx, my + 38, f, res.fontS);
    }
  } else if (g.state === ST_CLEAR) {
    const t = g.clearMs / CLEAR_MS;
    // the maze edges flash
    col(res.fill, P.wallEdge, 0.12 * (0.5 + 0.5 * Math.sin(g.clearMs / 70)));
    rect(L, c, res.fill, L.ox, L.oy, L.bw, L.bh);
    const s = 0.8 + Math.min(1, t * 4) * 0.2;
    c.save();
    c.translate(mx, my);
    c.scale(s, s);
    col(f, P.white, 1);
    textCentered(c, 'LEVEL CLEAR', 0, 0, f, res.fontL);
    col(f, P.gold, 1);
    textCentered(c, '+' + SCORE_LEVEL * (g.level), 0, 30, f, res.fontM);
    c.restore();
  } else if (g.state === ST_PLAY && g.playMs > 0 && g.lifeMs < 450 && g.lifeMs > 0) {
    col(f, P.white, 1 - g.lifeMs / 450);
    textCentered(c, 'GO!', mx, my, f, res.fontL);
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
  if (g.state !== ST_IDLE) drawHud(L, g, c, res);
  c.save();
  const R = L.R;
  R.x = L.ox - 1; R.y = L.oy - 1; R.width = L.bw + 2; R.height = L.bh + 2;
  c.clipRect(R, ClipOp.Intersect, true);
  drawBits(L, g, c, res);
  const hideBots = g.state === ST_CAUGHT && g.caughtMs > CAUGHT_MS * 0.45;
  if (!hideBots && g.state !== ST_OVER) {
    for (let i = 1; i < ACTORS; i++) drawBot(L, g, c, res, i);
  }
  if (g.state !== ST_OVER) drawPlayer(L, g, c, res);
  drawPopup(L, g, c, res);
  c.restore();
  drawOverlay(L, g, c, res);
}
