/**
 * Bit Runner engine. Everything here runs on the UI thread as worklets:
 * simulation, collision and drawing happen inside one frame callback that
 * records a single Skia picture per frame. The JS thread is only told about
 * rare events (stage cleared, crash), so a busy JS thread can never stutter
 * the run.
 *
 * Long-session safety: every game object lives in a fixed-size pool that is
 * allocated once. A frame allocates nothing but the picture it records (and
 * the previous one is disposed explicitly), so memory stays flat no matter
 * how many stages are played.
 */
import { Skia, SkCanvas, SkFont, SkImage, SkPaint, SkPath, SkShader, TileMode, ClipOp } from '@shopify/react-native-skia';
import { STAGES, THEMES, SKINS, TRAILS, HEADSTART_SEC, MAGNET_SEC } from './config';

// ---------------------------------------------------------------- constants
export const ST_IDLE = 0;
export const ST_RUN = 1;
export const ST_PAUSE = 2;
export const ST_CRASH = 3;
export const ST_CLEAR = 4;
export const ST_COUNTDOWN = 5;

const K_HURDLE = 0;
const K_GATE = 1;
const K_CRATE = 2;
const K_LASER = 3;
const K_SWEEPER = 4;
const KIND_IDS: Record<string, number> = { hurdle: K_HURDLE, gate: K_GATE, crate: K_CRATE, laser: K_LASER, sweeper: K_SWEEPER };

const N_OBS = 40;
const N_COIN = 70;
const N_BOX = 4;
const N_PROP = 26;
const N_BB = 4;
const N_PART = 40;
const N_DRAW = N_OBS + N_COIN + N_BOX + N_PROP + N_BB + 2;

const CAM_D = 5.2; // camera distance behind the runner, metres
const SPAWN_AHEAD = 100; // metres of track kept populated
const DRAW_FAR = 105;
const JUMP_V = 8.6;
const GRAVITY = 26;
const SLIDE_SEC = 0.62;
const LANE_SPEED = 9.5; // lanes per second
const RUNNER_H = 1.62;
const SLIDE_H = 0.72;
const PLAYER_HALF_DEPTH = 0.36;
const LANE_HIT = 0.6;

// ---------------------------------------------------------------- types
type Obs = { on: boolean; kind: number; x: number; pos: number; len: number; base: number; amp: number; ph: number; dead: boolean; taught: boolean };
type Coin = { on: boolean; x: number; pos: number; y: number; fly: boolean; fx: number; fy: number; fz: number };
type Box = { on: boolean; x: number; pos: number };
type Prop = { on: boolean; side: number; off: number; pos: number; w: number; h: number; d: number; seed: number };
type BB = { on: boolean; side: number; pos: number; seen: boolean };
type Part = { on: boolean; x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; c: number; size: number };
type DrawItem = { z: number; t: number; i: number };

export type World = {
  W: number; H: number; top: number;
  HZ: number; FY: number; CX: number; LANE: number; M2PX: number;
  state: number;
  stage: number; // 0-based
  stageT: number; dur: number; prog: number;
  dist: number; speed: number;
  t: number; // animation clock
  seed: number;
  nextRow: number; laneBusy: number[]; corridorLane: number; corridorUntil: number;
  arch: number; // finish line position, -1 until placed
  nextProp: number; nextBB: number; bbSide: number;
  // player
  px: number; lane: number; py: number; vy: number; slideT: number; phase: number;
  invuln: number; shield: boolean; magnetT: number; boostT: number; usedMagnet: boolean;
  shake: number; flash: number; crashT: number; clearT: number; countdown: number; banner: number;
  bump: number;
  // counters
  coins: number; boxes: number; coinsRun: number; boxPlan: number[]; boxIdx: number;
  impressions: number;
  taught: number; // bitmask of kinds explained
  hint: number; hintT: number;
  // pools
  obs: Obs[]; coin: Coin[]; box: Box[]; prop: Prop[]; bb: BB[]; part: Part[]; draw: DrawItem[]; nDraw: number;
  // per-theme caches (UI-thread Skia objects)
  pal: any; sky: any; themeIdx: number;
  skin: string; trail: string; hasBillboard: boolean; brand: string;
  sk: any; trailCols: any[];
  lastFree: number;
  qa: boolean;
  R: { x: number; y: number; width: number; height: number };
  RR: { rect: any; rx: number; ry: number };
};

export type Res = {
  fill: SkPaint; stroke: SkPaint; glow: SkPaint; text: SkPaint;
  path: SkPath; path2: SkPath;
  fontS: SkFont; fontM: SkFont; fontL: SkFont; fontXL: SkFont;
  /** BitPlay cyan -> purple, bottom-left to top-right over the unit square [-1, 1]. Created once. */
  brand: SkShader;
};

// ---------------------------------------------------------------- helpers

// NOTE: worklet functions capture each other when the module loads, so a
// function must be defined ABOVE every function that calls it. Function
// hoisting does not apply on the UI thread.

function rnd(w: World) {
  'worklet';
  // mulberry32
  let t = (w.seed += 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function lerp(a: number, b: number, t: number) {
  'worklet';
  return a + (b - a) * t;
}

function clamp(v: number, a: number, b: number) {
  'worklet';
  return v < a ? a : v > b ? b : v;
}

function kz(w: World, z: number) {
  'worklet';
  const d = CAM_D + z;
  return CAM_D / (d < 0.6 ? 0.6 : d);
}

function sx(w: World, x: number, z: number) {
  'worklet';
  return w.CX + x * w.LANE * kz(w, z);
}

function sy(w: World, y: number, z: number) {
  'worklet';
  const k = kz(w, z);
  return w.HZ + (w.FY - w.HZ) * k - y * w.M2PX * k;
}

function rect(w: World, c: SkCanvas, p: SkPaint, x: number, y: number, ww: number, hh: number) {
  'worklet';
  const R = w.R;
  R.x = x; R.y = y; R.width = ww; R.height = hh;
  c.drawRect(R, p);
}

function rrect(w: World, c: SkCanvas, p: SkPaint, x: number, y: number, ww: number, hh: number, r: number) {
  'worklet';
  const R = w.R;
  R.x = x; R.y = y; R.width = ww; R.height = hh;
  w.RR.rect = R; w.RR.rx = r; w.RR.ry = r;
  c.drawRRect(w.RR, p);
}

function oval(w: World, c: SkCanvas, p: SkPaint, cx: number, cy: number, rx: number, ry: number) {
  'worklet';
  const R = w.R;
  R.x = cx - rx; R.y = cy - ry; R.width = rx * 2; R.height = ry * 2;
  c.drawOval(R, p);
}

function quad(c: SkCanvas, path: SkPath, p: SkPaint, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, x4: number, y4: number) {
  'worklet';
  path.reset();
  path.moveTo(x1, y1); path.lineTo(x2, y2); path.lineTo(x3, y3); path.lineTo(x4, y4); path.close();
  c.drawPath(path, p);
}

function col(p: SkPaint, c: any, a: number) {
  'worklet';
  p.setColor(c);
  p.setAlphaf(a);
}

// ---------------------------------------------------------------- BitPlay mark
// The logo is drawn in a unit space [-1, 1] (caller translates + scales), so a
// single gradient shader created once in Res lines up with every instance.

/**
 * The serif-ish "B" of the BitPlay mark. `ox` shifts it horizontally (the logo
 * B sits on the triangle's left edge; a coin centres it). Outer shape in
 * `bCol`, counters (holes) in `holeCol` or `holeSh` so they show what is behind.
 */
function markB(scr: any, c: SkCanvas, f: SkPaint, ox: number, a: number, bCol: any, holeCol: any, holeSh: SkShader | null) {
  'worklet';
  col(f, bCol, a);
  rrect(scr, c, f, ox - 0.97, -0.74, 0.58, 0.8, 0.26);
  rrect(scr, c, f, ox - 0.97, -0.06, 0.9, 0.82, 0.36);
  rect(scr, c, f, ox - 0.97, -0.74, 0.3, 1.5);
  col(f, holeCol, a);
  if (holeSh) f.setShader(holeSh);
  rrect(scr, c, f, ox - 0.67, -0.58, 0.14, 0.46, 0.07);
  rrect(scr, c, f, ox - 0.67, 0.08, 0.42, 0.52, 0.2);
  if (holeSh) f.setShader(null);
}

/** Rounded play-triangle + B (the BitPlay logo) in unit space. */
function drawMark(scr: any, c: SkCanvas, path: SkPath, f: SkPaint, a: number, triCol: any, triSh: SkShader | null, bCol: any) {
  'worklet';
  // vertices: top-left, right tip, bottom-left; corners rounded with quads
  const ax = -0.84, ay = -1, bx = 0.92, by = 0, cx = -0.84, cy = 1, t = 0.2;
  path.reset();
  path.moveTo(ax + (bx - ax) * t, ay + (by - ay) * t);
  path.lineTo(bx + (ax - bx) * t, by + (ay - by) * t);
  path.quadTo(bx, by, bx + (cx - bx) * t, by + (cy - by) * t);
  path.lineTo(cx + (bx - cx) * t, cy + (by - cy) * t);
  path.quadTo(cx, cy, cx, cy + (ay - cy) * t);
  path.lineTo(ax, ay + (cy - ay) * t);
  path.quadTo(ax, ay, ax + (bx - ax) * t, ay + (by - ay) * t);
  path.close();
  col(f, triCol, a);
  if (triSh) f.setShader(triSh);
  c.drawPath(path, f);
  if (triSh) f.setShader(null);
  markB(scr, c, f, 0, a, bCol, triCol, triSh);
}

/** Fills the rect with the BitPlay gradient (shader mapped onto it). */
function brandRect(w: World, c: SkCanvas, res: Res, x: number, y: number, ww: number, hh: number, a: number) {
  'worklet';
  const f = res.fill;
  c.save();
  c.translate(x + ww / 2, y + hh / 2);
  c.scale(ww / 2, hh / 2);
  col(f, w.pal.white, a);
  f.setShader(res.brand);
  rect(w, c, f, -1, -1, 2, 2);
  f.setShader(null);
  c.restore();
}

function makePalette(i: number) {
  'worklet';
  const th = THEMES[i];
  return {
    skyTop: Skia.Color(th.skyTop), skyBottom: Skia.Color(th.skyBottom), road: Skia.Color(th.road), roadEdge: Skia.Color(th.roadEdge),
    lane: Skia.Color(th.lane), accent: Skia.Color(th.accent), prop: Skia.Color(th.prop), propLit: Skia.Color(th.propLit),
    crate: Skia.Color(th.crate), crateTop: Skia.Color(th.crateTop),
    white: Skia.Color('#FFFFFF'), black: Skia.Color('#000000'), gold: Skia.Color('#FACC15'), goldDark: Skia.Color('#B45309'),
    red: Skia.Color('#EF4444'), redGlow: Skia.Color('#F87171'), cyan: Skia.Color('#22D3EE'), pink: Skia.Color('#F472B6'),
    green: Skia.Color('#4ADE80'), hurdle: Skia.Color('#F8FAFC'), stripe: Skia.Color('#F97316'), dark: Skia.Color('#0B1020'),
    box: Skia.Color('#A855F7'), boxTop: Skia.Color('#C084FC'), ribbon: Skia.Color('#FACC15'), shadow: Skia.Color('#000000'),
    shield: Skia.Color('#38BDF8'), stars: th.stars,
    // BitPlay brand
    brandC: Skia.Color('#22D3EE'), brandP: Skia.Color('#A78BFA'), brandDeep: Skia.Color('#4C1D95'), navy: Skia.Color('#0A0A1A'),
  };
}


// ---------------------------------------------------------------- world

function applyTheme(w: World, i: number) {
  'worklet';
  if (w.themeIdx === i) return;
  w.themeIdx = i;
  w.pal = makePalette(i);
  w.sky = Skia.Shader.MakeLinearGradient(
    { x: 0, y: 0 }, { x: 0, y: w.HZ + 4 },
    [w.pal.skyTop, w.pal.skyBottom], null, TileMode.Clamp,
  );
}

export type RunOpts = { seed: number; skin: string; trail: string; magnet: boolean; shield: boolean; headstart: boolean; qa: boolean };

export function skinColors(S: any) {
  'worklet';
  return {
    skin: Skia.Color(S.skin), hair: Skia.Color(S.hair), top: Skia.Color(S.top), topDark: Skia.Color(S.topDark),
    bottom: Skia.Color(S.bottom), shoe: Skia.Color(S.shoe), sole: Skia.Color(S.sole), accent: Skia.Color(S.accent),
    outline: Skia.Color('#0B1020'),
  };
}

export function setSkin(w: World, skin: string, trail: string) {
  'worklet';
  w.skin = SKINS[skin] ? skin : 'char_bit';
  w.trail = TRAILS[trail] ? trail : 'trail_none';
  w.sk = skinColors(SKINS[w.skin]);
  const tc = TRAILS[w.trail];
  const out: any[] = [];
  for (let i = 0; i < tc.length; i++) out.push(Skia.Color(tc[i]));
  w.trailCols = out;
}

/** New run from stage 1. */

function nearBillboard(w: World, side: number, pos: number) {
  'worklet';
  for (let i = 0; i < N_BB; i++) {
    const b = w.bb[i];
    if (b.on && b.side === side && pos > b.pos - 18 && pos < b.pos + 8) return true;
  }
  return false;
}

function spawnScenery(w: World) {
  'worklet';
  while (w.nextBB < w.dist + DRAW_FAR + 20) {
    for (let i = 0; i < N_BB; i++) {
      const b = w.bb[i];
      if (!b.on) { b.on = true; b.side = w.bbSide; b.pos = w.nextBB; b.seen = false; break; }
    }
    w.bbSide = -w.bbSide;
    w.nextBB += 120 + rnd(w) * 40;
  }
  while (w.nextProp < w.dist + DRAW_FAR) {
    for (let side = -1; side <= 1; side += 2) {
      if (nearBillboard(w, side, w.nextProp)) continue;
      for (let i = 0; i < N_PROP; i++) {
        const p = w.prop[i];
        if (p.on) continue;
        p.on = true; p.side = side; p.pos = w.nextProp + rnd(w) * 4;
        p.off = 2.35 + rnd(w) * 1.6; p.w = 0.9 + rnd(w) * 1.3; p.h = 2.5 + rnd(w) * 7; p.d = 3 + rnd(w) * 5;
        p.seed = Math.floor(rnd(w) * 1000);
        break;
      }
    }
    w.nextProp += 9 + rnd(w) * 5;
  }
}

export function makeWorld(W: number, H: number, top: number): World {
  'worklet';
  const obs: Obs[] = [];
  for (let i = 0; i < N_OBS; i++) obs.push({ on: false, kind: 0, x: 0, pos: 0, len: 0, base: 0, amp: 0, ph: 0, dead: false, taught: false });
  const coin: Coin[] = [];
  for (let i = 0; i < N_COIN; i++) coin.push({ on: false, x: 0, pos: 0, y: 0, fly: false, fx: 0, fy: 0, fz: 0 });
  const box: Box[] = [];
  for (let i = 0; i < N_BOX; i++) box.push({ on: false, x: 0, pos: 0 });
  const prop: Prop[] = [];
  for (let i = 0; i < N_PROP; i++) prop.push({ on: false, side: 1, off: 0, pos: 0, w: 0, h: 0, d: 0, seed: 0 });
  const bb: BB[] = [];
  for (let i = 0; i < N_BB; i++) bb.push({ on: false, side: 1, pos: 0, seen: false });
  const part: Part[] = [];
  for (let i = 0; i < N_PART; i++) part.push({ on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, c: 0, size: 1 });
  const draw: DrawItem[] = [];
  for (let i = 0; i < N_DRAW; i++) draw.push({ z: 0, t: 0, i: 0 });

  const HZ = H * 0.33;
  const FY = H * 0.82;
  const LANE = Math.min(W * 0.29, 150);
  const w: World = {
    W, H, top, HZ, FY, CX: W / 2, LANE, M2PX: LANE / 1.45,
    state: ST_IDLE, stage: 0, stageT: 0, dur: 60, prog: 0, dist: 0, speed: 12, t: 0, seed: 1,
    nextRow: 40, laneBusy: [0, 0, 0], corridorLane: -9, corridorUntil: 0, arch: -1,
    nextProp: 0, nextBB: 60, bbSide: 1,
    px: 0, lane: 0, py: 0, vy: 0, slideT: 0, phase: 0,
    invuln: 0, shield: false, magnetT: 0, boostT: 0, usedMagnet: false,
    shake: 0, flash: 0, crashT: 0, clearT: 0, countdown: 0, banner: 0, bump: 0,
    coins: 0, boxes: 0, coinsRun: 0, boxPlan: [0.22, 0.52, 0.8], boxIdx: 0, impressions: 0,
    taught: 0, hint: -1, hintT: 0,
    obs, coin, box, prop, bb, part, draw, nDraw: 0,
    pal: makePalette(0), sky: null, themeIdx: -1,
    skin: 'char_bit', trail: 'trail_none', hasBillboard: false, brand: '',
    sk: null, trailCols: [], lastFree: 0,
    qa: false,
    R: { x: 0, y: 0, width: 0, height: 0 },
    RR: { rect: null, rx: 0, ry: 0 },
  };
  setSkin(w, 'char_bit', 'trail_none');
  applyTheme(w, 0);
  spawnScenery(w);
  return w;
}

/** Back to the menu: an empty, decorated street with the runner standing. */
export function resetIdle(w: World) {
  'worklet';
  for (let i = 0; i < N_OBS; i++) w.obs[i].on = false;
  for (let i = 0; i < N_COIN; i++) w.coin[i].on = false;
  for (let i = 0; i < N_BOX; i++) w.box[i].on = false;
  for (let i = 0; i < N_PART; i++) w.part[i].on = false;
  for (let i = 0; i < N_BB; i++) w.bb[i].on = false;
  for (let i = 0; i < N_PROP; i++) w.prop[i].on = false;
  w.dist = 0; w.nextProp = -8; w.nextBB = 55; w.arch = -1;
  w.px = 0; w.lane = 0; w.py = 0; w.vy = 0; w.slideT = 0; w.phase = 0.9;
  w.invuln = 0; w.shield = false; w.magnetT = 0; w.boostT = 0; w.shake = 0; w.flash = 0; w.bump = 0;
  w.state = ST_IDLE;
  applyTheme(w, 0);
  spawnScenery(w);
}

export function beginStage(w: World, s: number, headstart: boolean) {
  'worklet';
  const def = STAGES[s];
  w.stage = s; w.stageT = 0; w.dur = def.durationSec; w.prog = 0;
  w.speed = def.speed[0];
  w.coins = 0; w.boxes = 0; w.boxIdx = 0; w.impressions = 0;
  for (let i = 0; i < N_OBS; i++) w.obs[i].on = false;
  for (let i = 0; i < N_COIN; i++) w.coin[i].on = false;
  for (let i = 0; i < N_BOX; i++) w.box[i].on = false;
  for (let i = 0; i < N_PART; i++) w.part[i].on = false;
  for (let i = 0; i < N_BB; i++) w.bb[i].on = false;
  for (let i = 0; i < N_PROP; i++) w.prop[i].on = false;
  w.nextRow = w.dist + 48;
  w.laneBusy[0] = 0; w.laneBusy[1] = 0; w.laneBusy[2] = 0;
  w.corridorLane = -9; w.corridorUntil = 0;
  w.arch = -1;
  w.nextProp = w.dist - 8;
  w.nextBB = w.dist + 55;
  w.px = 0; w.lane = 0; w.py = 0; w.vy = 0; w.slideT = 0;
  w.invuln = 1.2; w.shake = 0; w.flash = 0; w.crashT = 0; w.clearT = 0; w.bump = 0;
  w.magnetT = w.usedMagnet ? MAGNET_SEC : 0;
  w.boostT = headstart && s === 0 ? HEADSTART_SEC / 4 : 0;
  w.banner = 2.2;
  w.hint = -1; w.hintT = 0;
  applyTheme(w, s);
  // pre-populate scenery so the stage does not start on an empty plain
  spawnScenery(w);
  w.state = ST_RUN;
}

export function startRun(w: World, o: RunOpts) {
  'worklet';
  w.seed = o.seed | 0;
  setSkin(w, o.skin, o.trail);
  w.shield = o.shield; w.usedMagnet = o.magnet; w.qa = o.qa;
  w.coinsRun = 0; w.dist = 0; w.taught = 0;
  beginStage(w, 0, o.headstart);
  w.state = ST_COUNTDOWN;
  w.countdown = 3.0;
}

/** Resets the track for a stage (0-based). */

export function input(w: World, dir: number) {
  'worklet';
  // 0 left, 1 right, 2 up, 3 down
  if (w.state !== ST_RUN) return;
  if (dir === 0 || dir === 1) {
    const target = w.lane + (dir === 0 ? -1 : 1);
    if (target < -1 || target > 1) { w.bump = 0.18; return; }
    // Changing into the side of a crate is refused with a stumble rather
    // than a death -- fairer, and how players expect runners to behave.
    for (let i = 0; i < N_OBS; i++) {
      const o = w.obs[i];
      if (!o.on || o.dead) continue;
      if (o.kind !== K_CRATE && o.kind !== K_LASER) continue;
      const z0 = o.pos - w.dist;
      if (Math.abs(o.x - target) < 0.5 && z0 < 0.6 && z0 + o.len > -0.6) {
        w.bump = 0.25; w.shake = Math.max(w.shake, 0.18);
        return;
      }
    }
    w.lane = target;
  } else if (dir === 2) {
    if (w.py <= 0.001) { w.vy = JUMP_V; w.slideT = 0; }
  } else if (dir === 3) {
    if (w.py > 0.001) { w.vy = -JUMP_V * 1.6; } // slam down
    w.slideT = SLIDE_SEC;
  }
}

export function revive(w: World) {
  'worklet';
  for (let i = 0; i < N_OBS; i++) {
    const o = w.obs[i];
    if (o.on && o.pos - w.dist < 55) o.on = false;
  }
  for (let i = 0; i < 3; i++) if (w.laneBusy[i] > w.dist) w.laneBusy[i] = w.dist;
  w.corridorUntil = 0;
  if (w.nextRow < w.dist + 50) w.nextRow = w.dist + 50;
  w.invuln = 2.6; w.py = 0; w.vy = 0; w.slideT = 0; w.crashT = 0; w.flash = 0;
  w.state = ST_RUN;
}

// ---------------------------------------------------------------- spawning

function freeObs(w: World) {
  'worklet';
  for (let i = 0; i < N_OBS; i++) if (!w.obs[i].on) return w.obs[i];
  return null;
}

function addObs(w: World, kind: number, lane: number, pos: number, len: number) {
  'worklet';
  const o = freeObs(w);
  if (!o) return null;
  o.on = true; o.kind = kind; o.x = lane; o.pos = pos; o.len = len; o.dead = false; o.base = lane; o.amp = 0; o.ph = 0; o.taught = false;
  if (kind === K_CRATE || kind === K_LASER) {
    const li = lane + 1;
    if (w.laneBusy[li] < pos + len) w.laneBusy[li] = pos + len;
  }
  return o;
}

function addCoin(w: World, x: number, pos: number, y: number) {
  'worklet';
  for (let i = 0; i < N_COIN; i++) {
    const c = w.coin[i];
    if (!c.on) { c.on = true; c.x = x; c.pos = pos; c.y = y; c.fly = false; return; }
  }
}

function laneBlockedAt(w: World, lane: number, pos: number) {
  'worklet';
  return w.laneBusy[lane + 1] > pos - 1.5;
}

function spawnRow(w: World) {
  'worklet';
  const def = STAGES[w.stage];
  const pos = w.nextRow;
  const timeLeft = w.dur - w.stageT;
  const eta = (pos - w.dist) / Math.max(w.speed, 1);
  // Keep the last stretch before the finish clear.
  if (eta > timeLeft - 1.3) {
    if (w.arch < 0) w.arch = w.dist + Math.max(timeLeft, 0.5) * w.speed;
    w.nextRow = pos + 1000;
    return;
  }
  const prog = w.prog;
  const gapSec = lerp(def.gap[0], def.gap[1], prog) * (0.85 + rnd(w) * 0.35);
  let gapM = gapSec * w.speed;
  const minGap = Math.max(9, w.speed * 0.6);
  if (gapM < minGap) gapM = minGap;
  const allowed = def.kinds;
  const hasGate = allowed.indexOf('gate') >= 0;
  const hasLaser = allowed.indexOf('laser') >= 0;
  const blocked = [false, false, false];
  let jumpLane = -9; // a lane with a hurdle, for coin arcs

  // During the boost nothing spawns but chips.
  if (w.boostT > 0) {
    for (let k = 0; k < 6; k++) addCoin(w, w.lane, pos + k * 2.4, 0.6);
    w.nextRow = pos + gapM;
    return;
  }

  // corridors: one lane closed by a laser fence for a stretch (stage 4+)
  if (w.corridorUntil > pos) {
    const o = addObs(w, K_LASER, w.corridorLane, pos, Math.min(gapM, w.corridorUntil - pos));
    if (o) blocked[w.corridorLane + 1] = true;
  } else if (hasLaser && rnd(w) < def.corridor) {
    w.corridorLane = rnd(w) < 0.5 ? -1 : 1;
    w.corridorUntil = pos + gapM * (3 + Math.floor(rnd(w) * 3));
    addObs(w, K_LASER, w.corridorLane, pos, gapM);
    blocked[w.corridorLane + 1] = true;
  }
  for (let l = -1; l <= 1; l++) if (laneBlockedAt(w, l, pos)) blocked[l + 1] = true;

  const r = rnd(w);
  if (r < def.fullRow && !blocked[0] && !blocked[1] && !blocked[2]) {
    // full-width row: everyone must jump (or slide)
    const kind = hasGate && rnd(w) < 0.5 ? K_GATE : K_HURDLE;
    for (let l = -1; l <= 1; l++) addObs(w, kind, l, pos, 0.5);
    if (kind === K_HURDLE) jumpLane = Math.floor(rnd(w) * 3) - 1;
  } else {
    // pick a guaranteed free lane among currently open ones
    const open: number[] = [];
    for (let l = -1; l <= 1; l++) if (!blocked[l + 1]) open.push(l);
    if (open.length === 0) { w.nextRow = pos + gapM; return; }
    let free = open[Math.floor(rnd(w) * open.length)];
    // Never ask for a jump across a blocked middle lane: if the middle is
    // walled off, stay on the side the runner was already sent to.
    if (Math.abs(free - w.lastFree) === 2 && blocked[1] && open.indexOf(w.lastFree) >= 0) free = w.lastFree;
    w.lastFree = free;
    const nBlock = rnd(w) < def.doubleRow ? 2 : 1;
    let placed = 0;
    for (let tries = 0; tries < 6 && placed < nBlock; tries++) {
      const l = Math.floor(rnd(w) * 3) - 1;
      if (l === free || blocked[l + 1]) continue;
      const kname = allowed[Math.floor(rnd(w) * allowed.length)];
      let kind = KIND_IDS[kname];
      if (kind === K_LASER) kind = K_CRATE; // lasers are corridor-only
      if (kind === K_SWEEPER && rnd(w) > def.mover * 3) kind = K_HURDLE;
      if (kind === K_CRATE) {
        const len = lerp(2.4, 7.5, prog * 0.6 + w.stage * 0.08) * (0.6 + rnd(w) * 0.6);
        addObs(w, K_CRATE, l, pos, len);
      } else if (kind === K_SWEEPER && free !== 0) {
        // a sweeper patrols two adjacent lanes; keep it on the far side of the free lane
        const o = addObs(w, K_SWEEPER, l, pos, 0.55);
        if (o) { o.base = -free * 0.5; o.amp = 0.5; o.ph = rnd(w) * 6.28; o.x = o.base; }
        blocked[1] = true; blocked[-free + 1] = true;
        placed = nBlock;
        continue;
      } else {
        if (kind === K_SWEEPER) kind = K_HURDLE;
        addObs(w, kind, l, pos, 0.5);
        if (kind === K_HURDLE) jumpLane = l;
      }
      blocked[l + 1] = true;
      placed++;
    }
    // chips: a line down the free lane, or an arc over a hurdle
    if (jumpLane > -9 && rnd(w) < 0.5) {
      for (let k = -3; k <= 3; k++) {
        const z = pos + k * 1.4;
        const y = 0.6 + Math.max(0, 1.25 - (k * k) * 0.13);
        addCoin(w, jumpLane, z, y);
      }
    } else if (rnd(w) < 0.85) {
      const n = Math.min(8, Math.floor(gapM / 2.6));
      for (let k = 1; k < n; k++) {
        const z = pos + k * 2.6;
        if (!laneBlockedAt(w, free, z + 1.5)) addCoin(w, free, z, 0.6);
      }
    }
  }

  // gift boxes at planned moments of the stage, in an open lane
  if (w.boxIdx < w.boxPlan.length && w.prog + eta / w.dur >= w.boxPlan[w.boxIdx]) {
    for (let l0 = 0; l0 < 3; l0++) {
      const l = ((Math.floor(rnd(w) * 3) + l0) % 3) - 1;
      if (!blocked[l + 1] && !laneBlockedAt(w, l, pos + gapM * 0.5)) {
        for (let i = 0; i < N_BOX; i++) {
          const b = w.box[i];
          if (!b.on) { b.on = true; b.x = l; b.pos = pos + gapM * 0.5; break; }
        }
        w.boxIdx++;
        break;
      }
    }
  }
  w.nextRow = pos + gapM;
}

function emit(w: World, x: number, y: number, z: number, n: number, c: number, spread: number, size: number) {
  'worklet';
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < N_PART; i++) {
      const p = w.part[i];
      if (p.on) continue;
      p.on = true; p.x = x; p.y = y; p.z = z;
      p.vx = (rnd(w) - 0.5) * spread; p.vy = rnd(w) * spread; p.vz = (rnd(w) - 0.3) * spread;
      p.life = 0; p.max = 0.35 + rnd(w) * 0.35; p.c = c; p.size = size;
      break;
    }
  }
}

// ---------------------------------------------------------------- simulation
export type StepEvent = 0 | 1 | 2; // none, crash, stage clear

/** Advances the world. Returns an event code for the JS side. */

function stepParticles(w: World, dt: number, v: number) {
  'worklet';
  for (let i = 0; i < N_PART; i++) {
    const p = w.part[i];
    if (!p.on) continue;
    p.life += dt;
    if (p.life >= p.max) { p.on = false; continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt - v * dt;
    p.vy -= 6 * dt;
  }
}

function collectCoin(w: World, c: Coin) {
  'worklet';
  c.on = false; c.fly = false;
  w.coins++; w.coinsRun++;
  emit(w, c.x, c.y, c.pos - w.dist, 3, 0, 2.5, 0.7);
}

// ---------------------------------------------------------------- drawing

function sub(w: World, dt: number): StepEvent {
  'worklet';
  const def = STAGES[w.stage];
  // timer: the head start fast-forwards the clock while boosting
  const boosting = w.boostT > 0;
  w.stageT += boosting ? dt * 4 : dt;
  if (boosting) w.boostT -= dt;
  w.prog = clamp(w.stageT / w.dur, 0, 1);
  const base = lerp(def.speed[0], def.speed[1], w.prog);
  w.speed = boosting ? base * 2.6 : base;
  const v = w.speed;
  w.dist += v * dt;
  w.phase += v * dt * 0.9;
  if (w.invuln > 0) w.invuln -= dt;
  if (w.magnetT > 0) w.magnetT -= dt;
  if (w.banner > 0) w.banner -= dt;
  if (w.hintT > 0) w.hintT -= dt;

  // player
  const dx = w.lane - w.px;
  const stepX = LANE_SPEED * dt;
  w.px = Math.abs(dx) <= stepX ? w.lane : w.px + Math.sign(dx) * stepX;
  if (w.py > 0 || w.vy > 0) {
    w.vy -= GRAVITY * dt;
    w.py += w.vy * dt;
    if (w.py <= 0) { w.py = 0; w.vy = 0; }
  }
  if (w.slideT > 0) w.slideT -= dt;

  // spawning
  while (w.nextRow < w.dist + SPAWN_AHEAD) spawnRow(w);
  spawnScenery(w);

  // finish line
  if (w.arch > 0 && w.dist >= w.arch) {
    w.state = ST_CLEAR; w.clearT = 0;
    emit(w, w.px, 1.2, 0.5, 14, 2, 6, 1.2);
    return 2;
  }
  if (w.arch < 0 && w.stageT >= w.dur + 3) {
    // safety net: never let a stage run long if the finish was not placed
    w.state = ST_CLEAR; w.clearT = 0;
    return 2;
  }

  const sliding = w.slideT > 0 && w.py <= 0.001;
  const pTop = sliding ? SLIDE_H : w.py + RUNNER_H;

  // first-time hints in stage 1: always about the NEAREST obstacle ahead
  // (pool order is arbitrary, so a farther one must not steal the hint)
  if (w.stage === 0) {
    // Only the very nearest obstacle ahead may teach (taught or not), and never
    // while a hint is still showing -- otherwise a crate further back could put
    // "dodge" on screen with a jump barrier right in front of the runner.
    let hi = -1, hz = 34;
    for (let i = 0; i < N_OBS; i++) {
      const o = w.obs[i];
      if (!o.on) continue;
      const z0 = o.pos - w.dist;
      if (z0 > 0 && z0 < hz) { hz = z0; hi = i; }
    }
    if (hi >= 0 && (w.obs[hi].taught || w.hintT > 0)) hi = -1;
    if (hi >= 0) {
      const o = w.obs[hi];
      // the rest of the same row counts as taught, so it can't swap the hint next frame
      for (let i = 0; i < N_OBS; i++) {
        const q = w.obs[i];
        if (q.on && Math.abs(q.pos - w.dist - hz) < 2) q.taught = true;
      }
      const bit = o.kind === K_HURDLE ? 1 : o.kind === K_GATE ? 2 : 4;
      if ((w.taught & bit) === 0) { w.taught |= bit; w.hint = o.kind; w.hintT = 1.8; }
    }
  }

  // obstacles
  for (let i = 0; i < N_OBS; i++) {
    const o = w.obs[i];
    if (!o.on) continue;
    const z0 = o.pos - w.dist;
    if (z0 + o.len < -6) { o.on = false; continue; }
    if (o.kind === K_SWEEPER) o.x = o.base + Math.sin(w.t * 2.2 + o.ph) * o.amp;
    if (o.dead) continue;
    if (z0 > PLAYER_HALF_DEPTH || z0 + o.len < -PLAYER_HALF_DEPTH) continue;
    if (Math.abs(o.x - w.px) > LANE_HIT) continue;
    let hit = false;
    if (o.kind === K_HURDLE || o.kind === K_SWEEPER) hit = w.py < 0.78;
    else if (o.kind === K_GATE) hit = pTop > 1.08;
    else hit = true;
    if (!hit) continue;
    if (w.invuln > 0 || w.boostT > 0 || w.qa) continue;
    if (w.shield) {
      w.shield = false; o.dead = true; w.invuln = 1.0; w.shake = 0.3; w.flash = 0.5;
      emit(w, o.x, 0.8, z0, 16, 3, 7, 1.4);
      continue;
    }
    w.state = ST_CRASH; w.crashT = 0; w.shake = 0.5; w.flash = 1;
    emit(w, w.px, 1.0, 0.2, 18, 1, 7, 1.3);
    return 1;
  }

  // chips
  const magnet = w.magnetT > 0 || w.boostT > 0;
  for (let i = 0; i < N_COIN; i++) {
    const c = w.coin[i];
    if (!c.on) continue;
    let z = c.pos - w.dist;
    if (z < -4) { c.on = false; continue; }
    if (magnet && !c.fly && z < 14 && z > -1) { c.fly = true; c.fx = c.x; c.fy = c.y; c.fz = z; }
    if (c.fly) {
      const a = Math.min(1, dt * 12);
      c.fx += (w.px - c.fx) * a; c.fy += (w.py + 0.9 - c.fy) * a; c.fz += (0 - c.fz) * a;
      c.pos = w.dist + c.fz; c.x = c.fx; c.y = c.fy; z = c.fz;
      if (Math.abs(c.fz) < 0.45 && Math.abs(c.fx - w.px) < 0.3) { collectCoin(w, c); }
      continue;
    }
    if (Math.abs(z) < 0.7 && Math.abs(c.x - w.px) < 0.45 && c.y > w.py - 0.3 && c.y < w.py + pTop + 0.2) collectCoin(w, c);
  }
  // gift boxes
  for (let i = 0; i < N_BOX; i++) {
    const b = w.box[i];
    if (!b.on) continue;
    const z = b.pos - w.dist;
    if (z < -4) { b.on = false; continue; }
    if (Math.abs(z) < 0.8 && Math.abs(b.x - w.px) < 0.5 && w.py < 1.6) {
      b.on = false; w.boxes++;
      emit(w, b.x, 0.8, z, 16, 4, 6, 1.5);
      w.flash = Math.max(w.flash, 0.25);
    }
  }
  // props & billboards
  for (let i = 0; i < N_PROP; i++) { const p = w.prop[i]; if (p.on && p.pos + p.d - w.dist < -8) p.on = false; }
  for (let i = 0; i < N_BB; i++) {
    const b = w.bb[i];
    if (!b.on) continue;
    const z = b.pos - w.dist;
    if (z < -8) { b.on = false; continue; }
    if (!b.seen && z < 45 && w.hasBillboard) { b.seen = true; w.impressions++; }
  }
  // trail
  const tn = w.trailCols.length;
  if (tn > 0 && rnd(w) < 0.35) {
    emit(w, w.px + (rnd(w) - 0.5) * 0.3, w.py + 0.5 + rnd(w) * 0.5, -0.2, 1, 10 + Math.floor(rnd(w) * tn), 0.6, 0.8);
  }
  stepParticles(w, dt, v);
  return 0;
}

export function step(w: World, dtIn: number): StepEvent {
  'worklet';
  const dt = dtIn > 0.05 ? 0.05 : dtIn < 0 ? 0 : dtIn;
  w.t += dt;
  if (w.flash > 0) w.flash = Math.max(0, w.flash - dt * 2.5);
  if (w.shake > 0) w.shake = Math.max(0, w.shake - dt);
  if (w.bump > 0) w.bump = Math.max(0, w.bump - dt);

  if (w.state === ST_COUNTDOWN) {
    w.countdown -= dt;
    w.phase += dt * 3;
    if (w.countdown <= 0) { w.state = ST_RUN; w.banner = 1.6; }
    return 0;
  }
  if (w.state === ST_CRASH) {
    w.crashT += dt;
    stepParticles(w, dt, 0);
    return 0;
  }
  if (w.state === ST_CLEAR) {
    w.clearT += dt;
    // coast to a stop past the finish line
    const v = w.speed * Math.max(0, 1 - w.clearT * 1.6);
    w.dist += v * dt;
    w.phase += v * dt * 0.9;
    stepParticles(w, dt, v);
    return 0;
  }
  if (w.state !== ST_RUN) return 0;

  // sub-steps keep collisions exact at top speed
  let rem = dt;
  while (rem > 0) {
    const h = rem > 1 / 120 ? 1 / 120 : rem;
    rem -= h;
    const ev = sub(w, h);
    if (ev !== 0) return ev;
  }
  return 0;
}

function partColor(w: World, c: number) {
  'worklet';
  const P = w.pal;
  if (c === 0) return P.brandC;
  if (c === 1) return P.red;
  if (c === 2) return P.accent;
  if (c === 3) return P.shield;
  if (c === 4) return P.box;
  const tc = w.trailCols;
  if (c >= 10 && tc.length > 0) return tc[(c - 10) % tc.length];
  return P.white;
}

function drawProp(w: World, c: SkCanvas, res: Res, p: Prop, z: number) {
  'worklet';
  const f = res.fill;
  const P = w.pal;
  const z0 = Math.max(z, -CAM_D + 1);
  const z1 = z + p.d;
  const xin = p.side * p.off;
  const xout = p.side * (p.off + p.w);
  // inner wall (faces the road)
  col(f, P.prop, 1);
  quad(c, res.path, f, sx(w, xin, z0), sy(w, p.h, z0), sx(w, xin, z1), sy(w, p.h, z1), sx(w, xin, z1), sy(w, 0, z1), sx(w, xin, z0), sy(w, 0, z0));
  // front face
  col(f, P.prop, 1);
  const fx1 = sx(w, Math.min(xin, xout), z0), fx2 = sx(w, Math.max(xin, xout), z0);
  rect(w, c, f, fx1, sy(w, p.h, z0), fx2 - fx1, sy(w, 0, z0) - sy(w, p.h, z0));
  // darker shading on the inner wall
  col(f, P.black, 0.25);
  quad(c, res.path, f, sx(w, xin, z0), sy(w, p.h, z0), sx(w, xin, z1), sy(w, p.h, z1), sx(w, xin, z1), sy(w, 0, z1), sx(w, xin, z0), sy(w, 0, z0));
  // lit windows on the front
  const k = kz(w, z0);
  if (k > 0.08) {
    col(f, P.propLit, 0.75);
    const cols = 2, rows = Math.min(6, Math.floor(p.h / 1.2));
    const fw = fx2 - fx1;
    const top = sy(w, p.h, z0);
    const hh = sy(w, 0, z0) - top;
    for (let r = 0; r < rows; r++) {
      for (let q = 0; q < cols; q++) {
        if (((p.seed + r * 3 + q * 7) % 5) < 2) continue;
        rect(w, c, f, fx1 + fw * (0.18 + q * 0.42), top + hh * (0.1 + r * (0.85 / rows)), fw * 0.22, hh * 0.06);
      }
    }
    // neon edge
    col(f, P.accent, 0.5);
    rect(w, c, f, fx1, top, fw, Math.max(1, 0.04 * w.M2PX * k));
    // a BitPlay neon sign near the roof of every third building
    if (p.seed % 3 === 0 && k > 0.12) {
      const s = Math.min(fw, hh) * 0.2;
      if (s > 3) {
        c.save();
        c.translate(fx1 + fw * 0.5, top + s * 1.6);
        c.scale(s, s);
        drawMark(w, c, res.path, f, 0.95, P.white, res.brand, P.white);
        c.restore();
      }
    }
  }
}

function drawBillboard(w: World, c: SkCanvas, res: Res, b: BB, z: number, img: SkImage | null) {
  'worklet';
  const f = res.fill;
  const P = w.pal;
  const k = kz(w, z);
  // big roadside hoarding (1.625:1, matches the 1040x640 creative)
  const xc = b.side * 4.1;
  const bw = 4.2, bh = 2.58, by = 2.1;
  const x1 = sx(w, xc - bw / 2, z), x2 = sx(w, xc + bw / 2, z);
  const yTop = sy(w, by + bh, z), yBot = sy(w, by, z);
  // posts
  col(f, P.black, 0.85);
  const pw = Math.max(1.5, 0.08 * w.M2PX * k);
  rect(w, c, f, sx(w, xc - bw * 0.3, z) - pw / 2, yBot, pw, sy(w, 0, z) - yBot);
  rect(w, c, f, sx(w, xc + bw * 0.3, z) - pw / 2, yBot, pw, sy(w, 0, z) - yBot);
  // frame
  const fr = Math.max(1.5, 0.07 * w.M2PX * k);
  col(f, P.accent, 0.95);
  rrect(w, c, f, x1 - fr, yTop - fr, x2 - x1 + fr * 2, yBot - yTop + fr * 2, fr);
  col(f, P.dark, 1);
  rect(w, c, f, x1, yTop, x2 - x1, yBot - yTop);
  if (img && w.hasBillboard) {
    const iw = img.width(), ih = img.height();
    // cover-fit
    const s = Math.max((x2 - x1) / iw, (yBot - yTop) / ih);
    const sw = (x2 - x1) / s, sh = (yBot - yTop) / s;
    f.setAlphaf(1);
    c.save();
    const R = w.R;
    R.x = x1; R.y = yTop; R.width = x2 - x1; R.height = yBot - yTop;
    c.clipRect(R, ClipOp.Intersect, true);
    c.drawImageRect(img, { x: (iw - sw) / 2, y: (ih - sh) / 2, width: sw, height: sh }, { x: x1, y: yTop, width: x2 - x1, height: yBot - yTop }, f);
    c.restore();
  } else if (k > 0.12 && w.hasBillboard && w.brand) {
    // brand name while the sponsor image loads
    const sc = (x2 - x1) / 180;
    c.save();
    c.translate((x1 + x2) / 2, (yTop + yBot) / 2);
    c.scale(sc, sc);
    col(f, P.accent, 1);
    const tw = res.fontL.measureText(w.brand).width;
    c.drawText(w.brand, -tw / 2, 10, f, res.fontL);
    c.restore();
  } else if (k > 0.12) {
    // house panel: BitPlay logo + wordmark on navy, gradient underline
    col(f, P.navy, 1);
    rect(w, c, f, x1, yTop, x2 - x1, yBot - yTop);
    const sc = (x2 - x1) / 180;
    c.save();
    c.translate((x1 + x2) / 2, (yTop + yBot) / 2);
    c.scale(sc, sc);
    const tw = res.fontL.measureText('BitPlay').width;
    const total = 44 + 12 + tw;
    c.save();
    c.translate(-total / 2 + 22, -4);
    c.scale(22, 22);
    drawMark(w, c, res.path, f, 1, P.white, res.brand, P.white);
    c.restore();
    col(f, P.white, 1);
    c.drawText('BitPlay', -total / 2 + 56, 5, f, res.fontL);
    c.restore();
    brandRect(w, c, res, x1 + (x2 - x1) * 0.12, yBot - (yBot - yTop) * 0.16, (x2 - x1) * 0.76, Math.max(1, (yBot - yTop) * 0.035), 0.9);
  }
  // "Ad" tag -- in-game ads must be identifiable (Google Play Ads policy)
  if (w.hasBillboard && k > 0.1) {
    const sc = Math.max(0.35, (x2 - x1) / 200);
    c.save();
    // top-right corner: keeps the brand logo (top-left) clear
    c.translate(x2 - 33 * sc, yTop + 3 * sc);
    c.scale(sc, sc);
    col(f, P.black, 0.75);
    rrect(w, c, f, 0, 0, 30, 18, 4);
    col(f, P.white, 1);
    c.drawText('Ad', 6, 14, f, res.fontS);
    c.restore();
  }
}

function drawBoxShape(w: World, c: SkCanvas, res: Res, x: number, hw: number, z: number, len: number, h: number, front: any, top: any, side: any, y0: number) {
  'worklet';
  const f = res.fill;
  const z0 = Math.max(z, -CAM_D + 1);
  const z1 = Math.max(z + len, z0 + 0.01);
  const xl = x - hw, xr = x + hw;
  // inner side
  if (x < -0.05 || x > 0.05) {
    const xs = x < 0 ? xr : xl;
    col(f, side, 1);
    quad(c, res.path, f, sx(w, xs, z0), sy(w, h, z0), sx(w, xs, z1), sy(w, h, z1), sx(w, xs, z1), sy(w, y0, z1), sx(w, xs, z0), sy(w, y0, z0));
  }
  // top
  col(f, top, 1);
  quad(c, res.path, f, sx(w, xl, z0), sy(w, h, z0), sx(w, xr, z0), sy(w, h, z0), sx(w, xr, z1), sy(w, h, z1), sx(w, xl, z1), sy(w, h, z1));
  // front
  col(f, front, 1);
  const X1 = sx(w, xl, z0), X2 = sx(w, xr, z0), Y1 = sy(w, h, z0), Y2 = sy(w, y0, z0);
  rect(w, c, f, X1, Y1, X2 - X1, Y2 - Y1);
  return [X1, Y1, X2, Y2];
}

function drawObs(w: World, c: SkCanvas, res: Res, o: Obs, z: number) {
  'worklet';
  const f = res.fill;
  const P = w.pal;
  const k = kz(w, z);
  // ground shadow
  col(f, P.shadow, 0.3);
  const zs = Math.max(z, -CAM_D + 1);
  oval(w, c, f, sx(w, o.x, zs + 0.2), sy(w, 0, zs + 0.2), 0.5 * w.LANE * k, 0.06 * w.LANE * k);
  if (o.kind === K_CRATE) {
    const fr = drawBoxShape(w, c, res, o.x, 0.44, z, o.len, 2.35, P.crate, P.crateTop, P.crate, 0);
    // panel details
    col(f, P.black, 0.25);
    const fw = fr[2] - fr[0], fh = fr[3] - fr[1];
    rect(w, c, f, fr[0] + fw * 0.08, fr[1] + fh * 0.1, fw * 0.84, fh * 0.06);
    rect(w, c, f, fr[0] + fw * 0.08, fr[1] + fh * 0.84, fw * 0.84, fh * 0.06);
    col(f, P.accent, 0.9);
    rect(w, c, f, fr[0] + fw * 0.3, fr[1] + fh * 0.42, fw * 0.4, fh * 0.12);
  } else if (o.kind === K_LASER) {
    // energy fence: posts + pulsing beams
    const z0 = Math.max(z, -CAM_D + 1);
    const pulse = 0.6 + 0.4 * Math.sin(w.t * 14 + o.pos);
    for (let b = 0; b < 4; b++) {
      const yy = 0.35 + b * 0.55;
      col(f, P.red, 0.35 * pulse);
      quad(c, res.path, f, sx(w, o.x - 0.46, z0), sy(w, yy + 0.09, z0), sx(w, o.x + 0.46, z0), sy(w, yy + 0.09, z0), sx(w, o.x + 0.46, z0), sy(w, yy - 0.09, z0), sx(w, o.x - 0.46, z0), sy(w, yy - 0.09, z0));
      col(f, P.redGlow, 0.95);
      quad(c, res.path, f, sx(w, o.x - 0.46, z0), sy(w, yy + 0.025, z0), sx(w, o.x + 0.46, z0), sy(w, yy + 0.025, z0), sx(w, o.x + 0.46, z0), sy(w, yy - 0.025, z0), sx(w, o.x - 0.46, z0), sy(w, yy - 0.025, z0));
    }
    col(f, P.dark, 1);
    for (let s = -1; s <= 1; s += 2) {
      const xx = o.x + s * 0.48;
      rect(w, c, f, sx(w, xx, z0) - 0.05 * w.M2PX * k, sy(w, 2.3, z0), 0.1 * w.M2PX * k, sy(w, 0, z0) - sy(w, 2.3, z0));
    }
  } else if (o.kind === K_GATE) {
    // overhead bar on two posts: slide under
    const z0 = Math.max(z, -CAM_D + 1);
    col(f, P.dark, 1);
    for (let s = -1; s <= 1; s += 2) {
      const xx = o.x + s * 0.46;
      rect(w, c, f, sx(w, xx, z0) - 0.05 * w.M2PX * k, sy(w, 1.95, z0), 0.1 * w.M2PX * k, sy(w, 0, z0) - sy(w, 1.95, z0));
    }
    drawBoxShape(w, c, res, o.x, 0.5, z, 0.3, 1.95, P.stripe, P.white, P.stripe, 1.12);
    // hazard stripes
    const X1 = sx(w, o.x - 0.5, z0), X2 = sx(w, o.x + 0.5, z0), Y1 = sy(w, 1.95, z0), Y2 = sy(w, 1.12, z0);
    col(f, P.dark, 0.9);
    const n = 5;
    for (let i = 0; i < n; i++) {
      const a = X1 + (X2 - X1) * (i / n), b = a + (X2 - X1) / (n * 2);
      quad(c, res.path, f, a, Y1, b, Y1, b - (Y2 - Y1) * 0.3, Y2, a - (Y2 - Y1) * 0.3, Y2);
    }
  } else {
    // hurdle / sweeper: low barrier, jump over
    const sweeper = o.kind === K_SWEEPER;
    const fr = drawBoxShape(w, c, res, o.x, 0.46, z, 0.35, 0.78, sweeper ? P.pink : P.hurdle, sweeper ? P.white : P.lane, sweeper ? P.pink : P.hurdle, 0.18);
    col(f, sweeper ? P.dark : P.stripe, 1);
    const fw = fr[2] - fr[0];
    for (let i = 0; i < 4; i++) rect(w, c, f, fr[0] + fw * (0.06 + i * 0.25), fr[1], fw * 0.12, fr[3] - fr[1]);
    // feet
    col(f, P.dark, 1);
    const z0 = Math.max(z, -CAM_D + 1);
    rect(w, c, f, sx(w, o.x - 0.4, z0), sy(w, 0.18, z0), 0.08 * w.M2PX * k, sy(w, 0, z0) - sy(w, 0.18, z0));
    rect(w, c, f, sx(w, o.x + 0.34, z0), sy(w, 0.18, z0), 0.08 * w.M2PX * k, sy(w, 0, z0) - sy(w, 0.18, z0));
    if (sweeper) {
      // warning light
      col(f, P.red, 0.6 + 0.4 * Math.sin(w.t * 12));
      c.drawCircle(sx(w, o.x, z0), sy(w, 0.95, z0), 0.09 * w.M2PX * k, f);
    }
  }
}

function drawCoin(w: World, c: SkCanvas, res: Res, o: Coin, z: number) {
  'worklet';
  // BitPlay coin: cyan -> purple disc with a white B, spinning on its axis
  const f = res.fill;
  const P = w.pal;
  const k = kz(w, z);
  const cx = sx(w, o.x, z);
  const cy = sy(w, o.y + Math.sin(w.t * 4 + o.pos) * 0.06, z);
  const r = 0.2 * w.M2PX * k;
  const spin = Math.abs(Math.cos(w.t * 5 + o.pos * 0.7));
  col(f, P.brandC, 0.22);
  c.drawCircle(cx, cy, r * 1.7, f);
  c.save();
  c.translate(cx, cy);
  c.scale(r * Math.max(0.18, spin), r);
  col(f, P.brandDeep, 1);
  c.drawCircle(0, 0, 1, f);
  col(f, P.white, 1);
  f.setShader(res.brand);
  c.drawCircle(0, 0, 0.8, f);
  f.setShader(null);
  if (spin > 0.4 && r > 3.5) {
    c.scale(0.68, 0.68);
    markB(w, c, f, 0.52, 1, P.white, P.white, res.brand);
  } else {
    col(f, P.white, 0.8);
    oval(w, c, f, -0.2, -0.3, 0.15, 0.25);
  }
  c.restore();
}

function drawBox(w: World, c: SkCanvas, res: Res, b: Box, z: number) {
  'worklet';
  const f = res.fill;
  const P = w.pal;
  const k = kz(w, z);
  const bob = 0.25 + Math.sin(w.t * 3 + b.pos) * 0.12;
  // glow ring on the ground
  col(f, P.box, 0.35 + 0.15 * Math.sin(w.t * 6));
  oval(w, c, f, sx(w, b.x, z), sy(w, 0, z), 0.45 * w.LANE * k, 0.08 * w.LANE * k);
  col(f, P.box, 0.25);
  c.drawCircle(sx(w, b.x, z), sy(w, bob + 0.35, z), 0.75 * w.M2PX * k, f);
  const fr = drawBoxShape(w, c, res, b.x, 0.28, z, 0.5, bob + 0.62, P.box, P.boxTop, P.box, bob);
  // ribbon
  col(f, P.ribbon, 1);
  const fw = fr[2] - fr[0], fh = fr[3] - fr[1];
  rect(w, c, f, fr[0] + fw * 0.42, fr[1], fw * 0.16, fh);
  rect(w, c, f, fr[0], fr[1] + fh * 0.42, fw, fh * 0.16);
  c.drawCircle(fr[0] + fw * 0.5, fr[1] - fh * 0.05, fw * 0.14, f);
  // sparkle
  col(f, P.white, 0.5 + 0.5 * Math.sin(w.t * 9 + b.pos));
  c.drawCircle(fr[2] - fw * 0.1, fr[1] + fh * 0.15, Math.max(1, fw * 0.05), f);
}

function drawArch(w: World, c: SkCanvas, res: Res, z: number) {
  'worklet';
  // BitPlay finish gate: gradient posts, navy banner with the logo + wordmark,
  // checkered flags at both ends
  const f = res.fill;
  const P = w.pal;
  const k = kz(w, z);
  const z0 = Math.max(z, -CAM_D + 1);
  const pw = 0.18 * w.M2PX * k;
  const yTop = sy(w, 3.3, z0), yGnd = sy(w, 0, z0);
  brandRect(w, c, res, sx(w, -1.8, z0) - pw / 2, yTop, pw, yGnd - yTop, 1);
  brandRect(w, c, res, sx(w, 1.8, z0) - pw / 2, yTop, pw, yGnd - yTop, 1);
  const X1 = sx(w, -1.8, z0), X2 = sx(w, 1.8, z0), Y1 = sy(w, 3.3, z0), Y2 = sy(w, 2.55, z0);
  const bw = X2 - X1, bh = Y2 - Y1;
  col(f, P.navy, 1);
  rect(w, c, f, X1, Y1, bw, bh);
  // checkered ends
  const cw = bw * 0.16, n = 3;
  for (let e = 0; e < 2; e++) {
    const ex = e === 0 ? X1 : X2 - cw;
    for (let i = 0; i < n; i++) {
      for (let r = 0; r < 3; r++) {
        col(f, (i + r) % 2 === 0 ? P.white : P.dark, 1);
        rect(w, c, f, ex + cw * (i / n), Y1 + bh * (r / 3), cw / n + 0.5, bh / 3 + 0.5);
      }
    }
  }
  // gradient trims
  const tr = Math.max(1, bh * 0.08);
  brandRect(w, c, res, X1, Y1 - tr, bw, tr, 1);
  brandRect(w, c, res, X1, Y2, bw, tr, 1);
  // logo + BITPLAY
  if (bh > 8) {
    const sc = bh / 40;
    const label = 'BITPLAY';
    const tw = res.fontM.measureText(label).width;
    const total = 22 + 8 + tw;
    c.save();
    c.translate((X1 + X2) / 2, (Y1 + Y2) / 2);
    c.scale(sc, sc);
    c.save();
    c.translate(-total / 2 + 11, 0);
    c.scale(11, 11);
    drawMark(w, c, res.path, f, 1, P.white, res.brand, P.white);
    c.restore();
    col(f, P.white, 1);
    c.drawText(label, -total / 2 + 30, 6, f, res.fontM);
    c.restore();
  }
  // ground line
  col(f, P.white, 0.85);
  quad(c, res.path, f, sx(w, -1.72, z0), sy(w, 0, z0), sx(w, 1.72, z0), sy(w, 0, z0), sx(w, 1.72, z0 + 0.4), sy(w, 0, z0 + 0.4), sx(w, -1.72, z0 + 0.4), sy(w, 0, z0 + 0.4));
}

function limb(c: SkCanvas, st: SkPaint, x1: number, y1: number, x2: number, y2: number, wd: number, color: any, outline: any, a: number) {
  'worklet';
  st.setStrokeWidth(wd + 2.4);
  st.setColor(outline);
  st.setAlphaf(0.5 * a);
  c.drawLine(x1, y1, x2, y2, st);
  st.setStrokeWidth(wd);
  st.setColor(color);
  st.setAlphaf(a);
  c.drawLine(x1, y1, x2, y2, st);
}

/**
 * The runner, seen from behind, drawn at the feet origin (y up is negative).
 * pose: 0 run, 1 airborne, 2 slide. `phase` drives the stride.
 * Used by the game and by the menu/shop portraits.
 */
export function drawFigure(c: SkCanvas, f: SkPaint, st: SkPaint, path: SkPath, S: any, m: number, phase: number, pose: number, a: number, scr: any) {
  'worklet';
  const run = Math.sin(phase);
  const OUT = S.outline;
  if (pose === 2) {
    // slide: low crouch, leaning back, hands trailing on the ground
    const hipY = -0.3 * m, shY = -0.78 * m;
    for (let side = -1; side <= 1; side += 2) {
      limb(c, st, side * 0.2 * m, shY + 0.05 * m, side * 0.33 * m, -0.48 * m, 0.1 * m, S.top, OUT, a);
      limb(c, st, side * 0.33 * m, -0.48 * m, side * 0.38 * m, -0.1 * m, 0.085 * m, S.top, OUT, a);
      col(f, S.skin, a);
      c.drawCircle(side * 0.38 * m, -0.08 * m, 0.05 * m, f);
    }
    col(f, S.bottom, a);
    rrect(scr, c, f, -0.2 * m, hipY - 0.06 * m, 0.4 * m, 0.2 * m, 0.06 * m);
    col(f, S.top, a);
    rrect(scr, c, f, -0.21 * m, shY - 0.02 * m, 0.42 * m, hipY - shY + 0.06 * m, 0.1 * m);
    col(f, S.topDark, a * 0.6);
    rrect(scr, c, f, 0.04 * m, shY, 0.17 * m, hipY - shY + 0.02 * m, 0.08 * m);
    col(f, S.accent, a);
    rect(scr, c, f, -0.1 * m, shY + 0.06 * m, 0.025 * m, hipY - shY - 0.06 * m);
    rect(scr, c, f, 0.075 * m, shY + 0.06 * m, 0.025 * m, hipY - shY - 0.06 * m);
    c.save();
    c.translate(0, shY + 0.19 * m);
    c.scale(0.058 * m, 0.058 * m);
    drawMark(scr, c, path, f, a, S.accent, null, S.top);
    c.restore();
    col(f, S.skin, a);
    rect(scr, c, f, -0.045 * m, shY - 0.09 * m, 0.09 * m, 0.09 * m);
    col(f, S.hair, a);
    c.drawCircle(0, shY - 0.19 * m, 0.125 * m, f);
    col(f, S.accent, a);
    rrect(scr, c, f, -0.135 * m, shY - 0.24 * m, 0.27 * m, 0.035 * m, 0.015 * m);
    c.drawCircle(-0.125 * m, shY - 0.18 * m, 0.038 * m, f);
    c.drawCircle(0.125 * m, shY - 0.18 * m, 0.038 * m, f);
    return;
  }
  const air = pose === 1;
  const bob = air ? 0 : Math.abs(Math.cos(phase)) * 0.045 * m;
  const hipY = -0.93 * m - bob;
  const shY = hipY - 0.5 * m;

  // legs: the planted leg first, then the recovering one (its heel kicks up
  // toward the camera, so it is in front)
  for (let k = 0; k < 2; k++) {
    const leftLifted = run > 0;
    const side = (k === 0) === leftLifted ? 1 : -1; // k=0 planted, k=1 lifted
    const sLeg = side === -1 ? run : -run;
    const lift = air ? 0.75 : Math.max(0, sLeg);
    const hx = side * 0.1 * m;
    const kx = side * (0.12 + lift * 0.02) * m;
    const ky = hipY + (0.46 - lift * 0.12) * m;
    const fx = side * 0.11 * m;
    const fy = air ? hipY + 0.55 * m : -(lift * 0.5) * m;
    limb(c, st, hx, hipY + 0.05 * m, kx, ky, 0.15 * m, S.skin, OUT, a);
    limb(c, st, kx, ky, fx, fy - 0.06 * m, 0.12 * m, S.skin, OUT, a);
    // sock + shoe; the sole shows when the foot kicks up
    col(f, S.accent, a);
    rect(scr, c, f, fx - 0.055 * m, fy - 0.12 * m, 0.11 * m, 0.04 * m);
    col(f, S.shoe, a);
    rrect(scr, c, f, fx - 0.075 * m, fy - 0.09 * m, 0.15 * m, 0.1 * m, 0.04 * m);
    col(f, S.sole, a);
    const sh = (0.025 + lift * 0.05) * m;
    rrect(scr, c, f, fx - 0.07 * m, fy + 0.01 * m - sh, 0.14 * m, sh, 0.02 * m);
  }

  // arms: the one swinging away goes behind the torso
  const armAt = (side: number, front: boolean) => {
    const sw = side === -1 ? -run : run; // opposite to the legs
    const fwd = air ? 0 : Math.max(0, sw);
    const back = air ? 0 : Math.max(0, -sw);
    if ((back > 0 || air) !== front) return;
    const sx0 = side * 0.2 * m, sy0 = shY + 0.05 * m;
    const ex = air ? side * 0.33 * m : side * (0.26 + back * 0.04) * m;
    const ey = air ? shY - 0.02 * m : shY + (0.27 - fwd * 0.07) * m;
    const hx = air ? side * 0.36 * m : side * (0.2 - fwd * 0.08 + back * 0.06) * m;
    const hy = air ? shY - 0.22 * m : shY + (0.45 - fwd * 0.22 + back * 0.02) * m;
    limb(c, st, sx0, sy0, ex, ey, 0.105 * m, S.top, OUT, a);
    limb(c, st, ex, ey, hx, hy, 0.09 * m, S.top, OUT, a);
    col(f, S.skin, a);
    c.drawCircle(hx, hy + 0.02 * m, 0.05 * m, f);
  };
  armAt(-1, false);
  armAt(1, false);

  // shorts
  col(f, S.bottom, a);
  rrect(scr, c, f, -0.18 * m, hipY - 0.04 * m, 0.36 * m, 0.24 * m, 0.06 * m);
  col(f, S.accent, a * 0.9);
  rect(scr, c, f, -0.18 * m, hipY + 0.02 * m, 0.03 * m, 0.16 * m);
  rect(scr, c, f, 0.15 * m, hipY + 0.02 * m, 0.03 * m, 0.16 * m);

  // torso: tapered jacket with shading and two stripes
  path.reset();
  path.moveTo(-0.23 * m, shY + 0.06 * m);
  path.quadTo(-0.21 * m, shY - 0.04 * m, -0.11 * m, shY - 0.05 * m);
  path.lineTo(0.11 * m, shY - 0.05 * m);
  path.quadTo(0.21 * m, shY - 0.04 * m, 0.23 * m, shY + 0.06 * m);
  path.lineTo(0.17 * m, hipY + 0.03 * m);
  path.lineTo(-0.17 * m, hipY + 0.03 * m);
  path.close();
  col(f, S.top, a);
  c.drawPath(path, f);
  st.setStrokeWidth(2);
  st.setColor(OUT);
  st.setAlphaf(0.45 * a);
  c.drawPath(path, st);
  col(f, S.topDark, a * 0.55);
  quad(c, path, f, 0.05 * m, shY - 0.05 * m, 0.11 * m, shY - 0.05 * m, 0.17 * m, hipY + 0.03 * m, 0.08 * m, hipY + 0.03 * m);
  col(f, S.accent, a);
  quad(c, path, f, -0.12 * m, shY - 0.02 * m, -0.09 * m, shY - 0.02 * m, -0.08 * m, hipY + 0.02 * m, -0.11 * m, hipY + 0.02 * m);
  quad(c, path, f, 0.09 * m, shY - 0.02 * m, 0.12 * m, shY - 0.02 * m, 0.11 * m, hipY + 0.02 * m, 0.08 * m, hipY + 0.02 * m);
  col(f, S.topDark, a);
  rect(scr, c, f, -0.17 * m, hipY - 0.03 * m, 0.34 * m, 0.05 * m);
  // BitPlay mark on the back of the jacket (B cut out of the play triangle)
  c.save();
  c.translate(0, shY + 0.17 * m);
  c.scale(0.065 * m, 0.065 * m);
  drawMark(scr, c, path, f, a, S.accent, null, S.top);
  c.restore();

  armAt(-1, true);
  armAt(1, true);

  // neck, head (back of the head), headphones
  col(f, S.skin, a);
  rect(scr, c, f, -0.045 * m, shY - 0.1 * m, 0.09 * m, 0.08 * m);
  c.drawCircle(-0.122 * m, shY - 0.19 * m, 0.03 * m, f);
  c.drawCircle(0.122 * m, shY - 0.19 * m, 0.03 * m, f);
  col(f, S.hair, a);
  c.drawCircle(0, shY - 0.2 * m, 0.125 * m, f);
  col(f, S.accent, a);
  st.setStrokeWidth(0.03 * m);
  st.setColor(S.accent);
  st.setAlphaf(a);
  path.reset();
  path.moveTo(-0.13 * m, shY - 0.17 * m);
  path.quadTo(0, shY - 0.44 * m, 0.13 * m, shY - 0.17 * m);
  c.drawPath(path, st);
  col(f, S.accent, a);
  rrect(scr, c, f, -0.17 * m, shY - 0.23 * m, 0.06 * m, 0.1 * m, 0.025 * m);
  rrect(scr, c, f, 0.11 * m, shY - 0.23 * m, 0.06 * m, 0.1 * m, 0.025 * m);
}

function drawRunner(w: World, c: SkCanvas, res: Res) {
  'worklet';
  const f = res.fill;
  const P = w.pal;
  const m = w.M2PX; // px per metre at the runner
  const bx = sx(w, w.px, 0) + (w.bump > 0 ? Math.sin(w.t * 60) * 4 : 0);
  const groundY = sy(w, 0, 0);
  const feetY = sy(w, w.py, 0);
  const crashed = w.state === ST_CRASH;
  const blink = w.invuln > 0 && w.state === ST_RUN && Math.floor(w.t * 14) % 2 === 0;
  const alpha = blink ? 0.45 : 1;

  // shadow shrinks while airborne
  const sh = 1 / (1 + w.py * 0.6);
  col(f, P.shadow, 0.35);
  oval(w, c, f, bx, groundY, 0.42 * m * sh, 0.09 * m * sh);

  const sliding = w.slideT > 0 && w.py <= 0.001;
  const lean = (w.lane - w.px) * 0.25; // tilt into lane changes

  c.save();
  c.translate(bx, feetY);
  c.rotate(crashed ? Math.min(w.crashT * 300, 80) : lean * 25, 0, 0);

  const pose = sliding ? 2 : w.py > 0.05 ? 1 : 0;
  drawFigure(c, f, res.stroke, res.path2, w.sk, m, w.phase * 2.1, pose, alpha, w);
  c.restore();

  // shield bubble / magnet ring / boost flame
  if (w.shield && !crashed) {
    col(f, P.shield, 0.16);
    c.drawCircle(bx, feetY - 0.85 * m, 0.95 * m, f);
    res.stroke.setColor(P.shield);
    res.stroke.setAlphaf(0.7);
    res.stroke.setStrokeWidth(2);
    c.drawCircle(bx, feetY - 0.85 * m, 0.95 * m, res.stroke);
  }
  if (w.magnetT > 0 && !crashed) {
    const pr = (w.t * 1.5) % 1;
    res.stroke.setColor(P.pink);
    res.stroke.setAlphaf(0.6 * (1 - pr));
    res.stroke.setStrokeWidth(2);
    c.drawCircle(bx, feetY - 0.8 * m, (0.5 + pr * 0.9) * m, res.stroke);
  }
  if (w.boostT > 0) {
    col(f, P.gold, 0.8);
    oval(w, c, f, bx, feetY + 0.05 * m, 0.25 * m, 0.12 * m + Math.random() * 0.1 * m);
    col(f, P.white, 0.6);
    oval(w, c, f, bx, feetY + 0.02 * m, 0.12 * m, 0.06 * m);
  }
}

function fmtTime(s: number) {
  'worklet';
  const t = Math.max(0, Math.ceil(s));
  const mm = Math.floor(t / 60);
  const ss = t % 60;
  return mm + ':' + (ss < 10 ? '0' : '') + ss;
}

function pill(w: World, c: SkCanvas, res: Res, x: number, y: number, ww: number, hh: number) {
  'worklet';
  col(res.fill, w.pal.black, 0.45);
  rrect(w, c, res.fill, x, y, ww, hh, hh / 2);
}

function powerBar(w: World, c: SkCanvas, res: Res, x: number, y: number, color: any, frac: number, label: string) {
  'worklet';
  const f = res.fill;
  col(f, w.pal.black, 0.45);
  rrect(w, c, f, x, y, 110, 20, 10);
  col(f, color, 1);
  rrect(w, c, f, x, y, Math.max(20, 110 * clamp(frac, 0, 1)), 20, 10);
  col(f, w.pal.white, 1);
  c.drawText(label, x + 10, y + 14, f, res.fontS);
}

function drawHud(w: World, c: SkCanvas, res: Res) {
  'worklet';
  const f = res.fill;
  const P = w.pal;
  const top = w.top + 8;
  const W = w.W;
  // chips
  pill(w, c, res, 12, top, 92, 34);
  c.save();
  c.translate(31, top + 17);
  c.scale(10, 10);
  col(f, P.brandDeep, 1);
  c.drawCircle(0, 0, 1, f);
  col(f, P.white, 1);
  f.setShader(res.brand);
  c.drawCircle(0, 0, 0.84, f);
  f.setShader(null);
  c.scale(0.68, 0.68);
  markB(w, c, f, 0.52, 1, P.white, P.white, res.brand);
  c.restore();
  col(f, P.white, 1);
  c.drawText(String(w.coins), 46, top + 23, f, res.fontM);
  // gift boxes
  pill(w, c, res, 110, top, 74, 34);
  col(f, P.box, 1);
  rrect(w, c, f, 121, top + 9, 16, 16, 3);
  col(f, P.ribbon, 1);
  rect(w, c, f, 127, top + 9, 4, 16);
  col(f, P.white, 1);
  c.drawText(w.boxes + '/3', 143, top + 23, f, res.fontM);
  // stage + progress (centre, below)
  const cx = W / 2;
  const y2 = top + 44;
  pill(w, c, res, cx - 86, y2, 172, 40);
  col(f, P.white, 1);
  const label = w.stage === 5 ? 'FINAL STAGE' : 'STAGE ' + (w.stage + 1) + ' / 6';
  const lw = res.fontS.measureText(label).width;
  c.drawText(label, cx - lw / 2, y2 + 16, f, res.fontS);
  col(f, P.white, 0.2);
  rrect(w, c, f, cx - 70, y2 + 24, 140, 7, 3.5);
  col(f, P.accent, 1);
  rrect(w, c, f, cx - 70, y2 + 24, Math.max(7, 140 * w.prog), 7, 3.5);
  // timer (left of the pause button, which is a native view at top-right)
  pill(w, c, res, W - 136, top, 72, 34);
  col(f, w.dur - w.stageT < 10 ? P.redGlow : P.white, 1);
  const ts = fmtTime(w.dur - w.stageT);
  const tw = res.fontM.measureText(ts).width;
  c.drawText(ts, W - 100 - tw / 2, top + 23, f, res.fontM);
  // distance
  col(f, P.white, 0.75);
  const ds = Math.floor(w.dist) + ' m';
  const dw = res.fontS.measureText(ds).width;
  c.drawText(ds, cx - dw / 2, y2 + 58, f, res.fontS);
  // active power-up bars
  let py = top + 44;
  if (w.magnetT > 0) { powerBar(w, c, res, 12, py, P.pink, w.magnetT / MAGNET_SEC, 'MAGNET'); py += 26; }
  if (w.shield) { powerBar(w, c, res, 12, py, P.shield, 1, 'SHIELD'); py += 26; }
  if (w.boostT > 0) { powerBar(w, c, res, 12, py, P.gold, w.boostT / (HEADSTART_SEC / 4), 'BOOST'); py += 26; }

  // banners
  if (w.state === ST_COUNTDOWN) {
    const n = Math.ceil((w.countdown - 0.6) / 0.8);
    const s = n >= 1 ? String(n) : 'GO!';
    const frac = (w.countdown % 0.8) / 0.8;
    c.save();
    c.translate(cx, w.H * 0.45);
    const sc = 0.8 + frac * 0.6;
    c.scale(sc, sc);
    col(f, P.white, 0.3 + frac * 0.7);
    const sw = res.fontXL.measureText(s).width;
    c.drawText(s, -sw / 2, 24, f, res.fontXL);
    c.restore();
  } else if (w.banner > 0 && w.state === ST_RUN) {
    const a = Math.min(1, w.banner * 2);
    const name = STAGES[w.stage].name.toUpperCase();
    const head = w.stage === 5 ? 'FINAL STAGE' : 'STAGE ' + (w.stage + 1);
    col(f, P.black, 0.45 * a);
    rect(w, c, f, 0, w.H * 0.4 - 40, W, 84);
    col(f, P.accent, a);
    const hw = res.fontL.measureText(head).width;
    c.drawText(head, cx - hw / 2, w.H * 0.4, f, res.fontL);
    col(f, P.white, a);
    const nw = res.fontS.measureText(name).width;
    c.drawText(name, cx - nw / 2, w.H * 0.4 + 28, f, res.fontS);
  } else if (w.hintT > 0 && w.state === ST_RUN) {
    const a = Math.min(1, w.hintT * 2);
    const msg = w.hint === K_HURDLE ? 'SWIPE UP TO JUMP' : w.hint === K_GATE ? 'SWIPE DOWN TO SLIDE' : 'SWIPE LEFT / RIGHT TO DODGE';
    col(f, P.black, 0.5 * a);
    const mw = res.fontM.measureText(msg).width;
    rrect(w, c, f, cx - mw / 2 - 16, w.H * 0.56 - 26, mw + 32, 40, 20);
    col(f, P.white, a);
    c.drawText(msg, cx - mw / 2, w.H * 0.56, f, res.fontM);
  }
}

export function render(w: World, c: SkCanvas, res: Res, bbImage: SkImage | null) {
  'worklet';
  const P = w.pal;
  const f = res.fill;
  const W = w.W, H = w.H;
  c.save();
  if (w.shake > 0) {
    const m = w.shake * 14;
    c.translate((Math.sin(w.t * 90) * m), (Math.cos(w.t * 75) * m * 0.6));
  }
  // sky
  f.setShader(w.sky);
  f.setAlphaf(1);
  rect(w, c, f, -20, -20, W + 40, w.HZ + 24);
  f.setShader(null);
  if (P.stars) {
    col(f, P.white, 0.7);
    for (let i = 0; i < 40; i++) {
      const x = ((i * 7919) % 1000) / 1000 * W;
      const y = ((i * 104729) % 997) / 997 * w.HZ * 0.9;
      const tw = 0.5 + 0.5 * Math.sin(w.t * 2 + i);
      f.setAlphaf(0.25 + tw * 0.6);
      c.drawCircle(x, y, i % 5 === 0 ? 1.6 : 1, f);
    }
  }
  // sun / core glow on the horizon
  col(f, P.accent, 0.18);
  c.drawCircle(w.CX, w.HZ, w.W * 0.32, f);
  col(f, P.accent, 0.35);
  c.drawCircle(w.CX, w.HZ, w.W * 0.14, f);
  // the BitPlay mark rising in the glow, behind the skyline
  c.save();
  c.translate(w.CX, w.HZ - w.W * 0.07);
  c.scale(w.W * 0.075, w.W * 0.075);
  drawMark(w, c, res.path, f, 0.55, P.white, res.brand, P.white);
  c.restore();
  // skyline silhouette
  col(f, P.prop, 1);
  for (let i = 0; i < 14; i++) {
    const bw = W / 14;
    const bh = 10 + (((i * 37) % 11) / 11) * w.HZ * 0.22;
    rect(w, c, f, i * bw - 2, w.HZ - bh, bw * 0.86, bh + 2);
  }
  // ground
  col(f, P.dark, 1);
  rect(w, c, f, -20, w.HZ, W + 40, H - w.HZ + 20);
  // road
  const zN = -CAM_D + 0.8;
  const roadHalf = 1.72;
  col(f, P.road, 1);
  quad(c, res.path, f, sx(w, -roadHalf, DRAW_FAR + 40), w.HZ + 1, sx(w, roadHalf, DRAW_FAR + 40), w.HZ + 1, sx(w, roadHalf, zN), sy(w, 0, zN), sx(w, -roadHalf, zN), sy(w, 0, zN));
  // road edges
  col(f, P.roadEdge, 0.9);
  for (let s = -1; s <= 1; s += 2) {
    quad(c, res.path, f,
      sx(w, s * roadHalf, DRAW_FAR + 40), w.HZ + 1, sx(w, s * (roadHalf - 0.06), DRAW_FAR + 40), w.HZ + 1,
      sx(w, s * (roadHalf - 0.06), zN), sy(w, 0, zN), sx(w, s * roadHalf, zN), sy(w, 0, zN));
  }
  // lane dashes moving toward the camera
  col(f, P.lane, 0.55);
  const dash = 4.2;
  const off = w.dist % (dash * 2);
  for (let l = -1; l <= 1; l += 2) {
    const lx = l * 0.5;
    for (let z = -off - dash * 2; z < DRAW_FAR; z += dash * 2) {
      const a = Math.max(z, zN), b = z + dash;
      if (b <= a) continue;
      const wv = 0.035;
      quad(c, res.path, f, sx(w, lx - wv, b), sy(w, 0, b), sx(w, lx + wv, b), sy(w, 0, b), sx(w, lx + wv, a), sy(w, 0, a), sx(w, lx - wv, a), sy(w, 0, a));
    }
  }
  // speed streaks at high speed
  if (w.speed > 19 || w.boostT > 0) {
    col(f, P.white, w.boostT > 0 ? 0.25 : 0.1);
    for (let i = 0; i < 10; i++) {
      const s = i % 2 === 0 ? -1 : 1;
      const zz = ((w.dist * 1.5 + i * 13) % 60);
      const z1 = 60 - zz, z2 = z1 - 6;
      const xx = s * (2.2 + (i % 3) * 0.5);
      quad(c, res.path, f, sx(w, xx, z1), sy(w, 2 + (i % 4), z1), sx(w, xx + 0.04 * s, z1), sy(w, 2 + (i % 4), z1), sx(w, xx + 0.04 * s, z2), sy(w, 2 + (i % 4), z2), sx(w, xx, z2), sy(w, 2 + (i % 4), z2));
    }
  }

  // ---- depth-sorted world objects
  let n = 0;
  const D = w.draw;
  for (let i = 0; i < N_PROP; i++) { const p = w.prop[i]; if (p.on) { const z = p.pos - w.dist; if (z < DRAW_FAR && z + p.d > -3) { D[n].z = z; D[n].t = 0; D[n].i = i; n++; } } }
  for (let i = 0; i < N_BB; i++) { const b = w.bb[i]; if (b.on) { const z = b.pos - w.dist; if (z < DRAW_FAR && z > -3) { D[n].z = z; D[n].t = 1; D[n].i = i; n++; } } }
  for (let i = 0; i < N_OBS; i++) { const o = w.obs[i]; if (o.on && !o.dead) { const z = o.pos - w.dist; if (z < DRAW_FAR && z + o.len > -3) { D[n].z = z; D[n].t = 2; D[n].i = i; n++; } } }
  for (let i = 0; i < N_COIN; i++) { const o = w.coin[i]; if (o.on) { const z = o.pos - w.dist; if (z < DRAW_FAR - 20 && z > -0.9) { D[n].z = z; D[n].t = 3; D[n].i = i; n++; } } }
  for (let i = 0; i < N_BOX; i++) { const o = w.box[i]; if (o.on) { const z = o.pos - w.dist; if (z < DRAW_FAR && z > -0.9) { D[n].z = z; D[n].t = 4; D[n].i = i; n++; } } }
  if (w.arch > 0) { const z = w.arch - w.dist; if (z < DRAW_FAR && z > -3) { D[n].z = z; D[n].t = 5; D[n].i = 0; n++; } }
  // runner sits at z=0
  D[n].z = 0.01; D[n].t = 6; D[n].i = 0; n++;
  // insertion sort, far to near (lists are nearly sorted frame to frame)
  for (let i = 1; i < n; i++) {
    const it = D[i];
    let j = i - 1;
    while (j >= 0 && D[j].z < it.z) { D[j + 1] = D[j]; j--; }
    D[j + 1] = it;
  }
  for (let i = 0; i < n; i++) {
    const d = D[i];
    if (d.t === 0) drawProp(w, c, res, w.prop[d.i], d.z);
    else if (d.t === 1) drawBillboard(w, c, res, w.bb[d.i], d.z, bbImage);
    else if (d.t === 2) drawObs(w, c, res, w.obs[d.i], d.z);
    else if (d.t === 3) drawCoin(w, c, res, w.coin[d.i], d.z);
    else if (d.t === 4) drawBox(w, c, res, w.box[d.i], d.z);
    else if (d.t === 5) drawArch(w, c, res, d.z);
    else drawRunner(w, c, res);
  }
  // particles on top
  for (let i = 0; i < N_PART; i++) {
    const p = w.part[i];
    if (!p.on) continue;
    if (p.z < -CAM_D + 0.8) continue;
    const k = kz(w, p.z);
    const a = 1 - p.life / p.max;
    col(f, partColor(w, p.c), a);
    c.drawCircle(sx(w, p.x, p.z), sy(w, p.y, p.z), Math.max(1, 0.09 * w.M2PX * k * p.size * (0.6 + a * 0.6)), f);
  }
  c.restore();

  // flash
  if (w.flash > 0) {
    col(f, w.state === ST_CRASH ? P.red : P.white, w.flash * 0.35);
    rect(w, c, f, 0, 0, W, H);
  }
  if (w.state !== ST_IDLE) drawHud(w, c, res);
}
