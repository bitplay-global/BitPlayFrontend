/**
 * Bit Match board: draws the 8x8 grid with Skia and runs each turn
 * (swap -> clear -> fall -> cascade) with short animations in between.
 *
 * Turn-based, so everything runs on the JS thread: a picture is recorded per
 * animation frame (requestAnimationFrame) only while something moves, and
 * handed to the canvas through a shared value. Gem art is original: six
 * BitPlay shapes (B-coin, chip, diamond, block, bolt, hex), each a distinct
 * silhouette so colour is never the only cue.
 */
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { GestureResponderEvent, Platform, StyleSheet, View } from 'react-native';
import { Canvas, ClipOp, PaintStyle, Picture, Skia, SkCanvas, SkPicture, StrokeJoin, TileMode, matchFont } from '@shopify/react-native-skia';
import { useSharedValue } from 'react-native-reanimated';
import {
  CELLS, COLS, GemTheme, KIND_COUNT, ROWS, SP_BOMB, SP_COL, SP_NONE, SP_PRISM, SP_ROW, T_CLEAR, T_FALL, T_SWAP, themeOf,
} from './config';
import {
  Cell, Grid, Plan, Rng, applyClear, colOf, findHint, findRuns, gravity, hasMove, idx, makeBoard, makeRng,
  planMatches, rowOf, shuffle, swapClear, trySwap,
} from './rules';

export type TurnResult = {
  /** Points scored this turn (all cascades). */
  gained: number;
  /** Gems cleared per kind this turn. */
  collected: number[];
  /** Cascade depth reached (1 = no cascade). */
  combo: number;
  /** A special gem went off. */
  blast: boolean;
};

export type MatchBoardHandle = {
  /** Deal a fresh board for a level. */
  deal: (seed: number, kinds: number) => void;
  /** Mix up the board (booster). Resolves when the animation ends. */
  shuffle: () => Promise<void>;
  /** Next tap smashes a gem (booster) instead of selecting. */
  setHammer: (on: boolean) => void;
  /** Ignore input (paused, game over, sheet showing). */
  setLocked: (locked: boolean) => void;
  busy: () => boolean;
};

type Props = {
  /** Board origin and cell size in px. */
  x: number; y: number; cell: number;
  theme: string;
  /** A swap was made (a move is spent) and the turn finished settling. */
  onTurn: (r: TurnResult, usedMove: boolean) => void;
  /** The hammer was used on a gem (the turn finished settling). */
  onHammered?: () => void;
  /** Called when an armed hammer hits a gem, before it smashes: resolve true to go ahead (the booster was charged). */
  onHammerTap?: () => Promise<boolean>;
  onBuzz?: (kind: 'match' | 'blast' | 'bad') => void;
};

type Vis = { x: number; y: number; s: number; a: number };
type Tween = { id: number; f: Vis; t: Vis };
type Pop = { x: number; y: number; text: string; born: number };

const ease = (t: number) => 1 - (1 - t) * (1 - t);
const HINT_AFTER_MS = 6000;

// ---------------------------------------------------------------- gem art
function gemPath(kind: number, cx: number, cy: number, r: number) {
  const p = Skia.Path.Make();
  switch (kind) {
    case 0: // B-coin
      p.addCircle(cx, cy, r);
      break;
    case 1: { // chip: rounded square
      p.addRRect(Skia.RRectXY(Skia.XYWHRect(cx - r * 0.86, cy - r * 0.86, r * 1.72, r * 1.72), r * 0.3, r * 0.3));
      break;
    }
    case 2: // diamond
      p.moveTo(cx, cy - r); p.lineTo(cx + r * 0.9, cy - r * 0.15); p.lineTo(cx, cy + r); p.lineTo(cx - r * 0.9, cy - r * 0.15); p.close();
      break;
    case 3: { // block: iso cube outline (hexagon)
      for (let k = 0; k < 6; k++) {
        const a = Math.PI / 6 + (k * Math.PI) / 3;
        const px = cx + Math.cos(a) * r; const py = cy + Math.sin(a) * r;
        if (k === 0) p.moveTo(px, py); else p.lineTo(px, py);
      }
      p.close();
      break;
    }
    case 4: // bolt
      p.moveTo(cx + r * 0.25, cy - r); p.lineTo(cx - r * 0.7, cy + r * 0.15); p.lineTo(cx - r * 0.05, cy + r * 0.15);
      p.lineTo(cx - r * 0.3, cy + r); p.lineTo(cx + r * 0.7, cy - r * 0.2); p.lineTo(cx + r * 0.05, cy - r * 0.2); p.close();
      break;
    default: { // hex token (flat-top) with a notch ring drawn on top
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3;
        const px = cx + Math.cos(a) * r; const py = cy + Math.sin(a) * r * 0.92;
        if (k === 0) p.moveTo(px, py); else p.lineTo(px, py);
      }
      p.close();
    }
  }
  return p;
}

export function drawGem(c: SkCanvas, kind: number, sp: number, cx: number, cy: number, size: number, T: GemTheme, alpha = 1, font?: any) {
  const r = size * 0.4;
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  paint.setAlphaf(alpha);
  if (sp === SP_PRISM) {
    paint.setShader(Skia.Shader.MakeSweepGradient(cx, cy, T.gems.slice(0, 5).concat(T.gems[0]).map(Skia.Color), null, TileMode.Clamp));
    c.drawCircle(cx, cy, r, paint);
    const core = Skia.Paint(); core.setAntiAlias(true); core.setColor(Skia.Color('#FFFFFF')); core.setAlphaf(alpha * 0.9);
    const star = Skia.Path.Make();
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4 - Math.PI / 2;
      const rr = k % 2 === 0 ? r * 0.55 : r * 0.22;
      const px = cx + Math.cos(a) * rr; const py = cy + Math.sin(a) * rr;
      if (k === 0) star.moveTo(px, py); else star.lineTo(px, py);
    }
    star.close();
    c.drawPath(star, core);
    return;
  }
  const col = T.gems[kind % KIND_COUNT];
  const path = gemPath(kind, cx, cy, r);
  if (T.glow) {
    const g = Skia.Paint(); g.setAntiAlias(true); g.setColor(Skia.Color(col)); g.setAlphaf(alpha * 0.35);
    g.setMaskFilter(Skia.MaskFilter.MakeBlur(1, size * 0.12, true));
    c.drawPath(path, g);
  }
  paint.setShader(Skia.Shader.MakeLinearGradient(
    { x: cx - r, y: cy - r }, { x: cx + r, y: cy + r },
    [Skia.Color(T.shine), Skia.Color(col), Skia.Color(col)], [0, 0.35, 1], TileMode.Clamp,
  ));
  c.drawPath(path, paint);
  const edge = Skia.Paint(); edge.setAntiAlias(true); edge.setStyle(PaintStyle.Stroke); edge.setStrokeJoin(StrokeJoin.Round);
  edge.setStrokeWidth(Math.max(1, size * 0.035)); edge.setColor(Skia.Color('#0B1020')); edge.setAlphaf(alpha * 0.45);
  c.drawPath(path, edge);

  // per-shape detail (dark marks read on every theme)
  const mark = Skia.Paint(); mark.setAntiAlias(true); mark.setColor(Skia.Color('#0B1020')); mark.setAlphaf(alpha * 0.55);
  if (kind === 0 && font) {
    const w = font.getTextWidth('B');
    c.drawText('B', cx - w / 2, cy + r * 0.42, mark, font);
  } else if (kind === 1) {
    mark.setStyle(PaintStyle.Stroke); mark.setStrokeWidth(Math.max(1, size * 0.04));
    c.drawRect(Skia.XYWHRect(cx - r * 0.38, cy - r * 0.38, r * 0.76, r * 0.76), mark);
  } else if (kind === 3) {
    mark.setStyle(PaintStyle.Stroke); mark.setStrokeWidth(Math.max(1, size * 0.035));
    const p = Skia.Path.Make();
    p.moveTo(cx, cy); p.lineTo(cx, cy + r); p.moveTo(cx, cy); p.lineTo(cx + r * 0.87, cy - r * 0.5); p.moveTo(cx, cy); p.lineTo(cx - r * 0.87, cy - r * 0.5);
    c.drawPath(p, mark);
  } else if (kind === 5) {
    mark.setStyle(PaintStyle.Stroke); mark.setStrokeWidth(Math.max(1, size * 0.04));
    c.drawCircle(cx, cy, r * 0.38, mark);
  } else if (kind === 2) {
    const sh = Skia.Paint(); sh.setAntiAlias(true); sh.setColor(Skia.Color('#FFFFFF')); sh.setAlphaf(alpha * 0.5);
    const p = Skia.Path.Make();
    p.moveTo(cx, cy - r); p.lineTo(cx + r * 0.9, cy - r * 0.15); p.lineTo(cx, cy - r * 0.15); p.close();
    c.drawPath(p, sh);
  }

  if (sp === SP_ROW || sp === SP_COL) {
    const st = Skia.Paint(); st.setAntiAlias(true); st.setColor(Skia.Color('#FFFFFF')); st.setAlphaf(alpha * 0.9);
    st.setStyle(PaintStyle.Stroke); st.setStrokeWidth(Math.max(2, size * 0.07));
    for (const o of [-0.3, 0.3]) {
      if (sp === SP_ROW) c.drawLine(cx - r * 1.05, cy + o * r, cx + r * 1.05, cy + o * r, st);
      else c.drawLine(cx + o * r, cy - r * 1.05, cx + o * r, cy + r * 1.05, st);
    }
  } else if (sp === SP_BOMB) {
    const ring = Skia.Paint(); ring.setAntiAlias(true); ring.setStyle(PaintStyle.Stroke); ring.setStrokeWidth(Math.max(2, size * 0.08));
    ring.setColor(Skia.Color('#FFFFFF')); ring.setAlphaf(alpha);
    c.drawCircle(cx, cy, r * 1.08, ring);
    const dot = Skia.Paint(); dot.setAntiAlias(true); dot.setColor(Skia.Color('#FFFFFF')); dot.setAlphaf(alpha);
    c.drawCircle(cx, cy, r * 0.18, dot);
  }
}

// ---------------------------------------------------------------- board
const MatchBoard = forwardRef<MatchBoardHandle, Props>(function MatchBoard(props, ref) {
  const { x: ox, y: oy, cell, theme } = props;
  const cbRef = useRef(props);
  cbRef.current = props;
  const T = themeOf(theme);
  const fonts = useMemo(() => {
    const family = Platform.select({ ios: 'Helvetica', default: 'sans-serif' }) as string;
    return {
      gem: matchFont({ fontFamily: family, fontSize: Math.round(cell * 0.42), fontWeight: 'bold' }),
      pop: matchFont({ fontFamily: family, fontSize: Math.round(cell * 0.45), fontWeight: 'bold' }),
    };
  }, [cell]);

  const empty = useMemo(() => {
    const r = Skia.PictureRecorder();
    r.beginRecording(Skia.XYWHRect(0, 0, 1, 1));
    return r.finishRecordingAsPicture();
  }, []);
  const picture = useSharedValue<SkPicture>(empty);

  const st = useRef({
    grid: new Array(CELLS).fill(null) as Grid,
    rng: makeRng(1) as Rng,
    kinds: 5,
    vis: new Map<number, Vis>(),
    dying: [] as { c: Cell; v: Vis }[],
    pops: [] as Pop[],
    sel: -1,
    hint: null as [number, number] | null,
    lastInput: Date.now(),
    busy: false,
    locked: false,
    hammer: false,
    raf: 0,
    alive: true,
  });

  const look = useRef({ T, ox, oy, cell, fonts });
  look.current = { T, ox, oy, cell, fonts };

  // ------------------------------------------------------------ paint
  const paint = () => {
    const s = st.current;
    const L = look.current;
    const W = COLS * L.cell; const H = ROWS * L.cell;
    const rec = Skia.PictureRecorder();
    const c = rec.beginRecording(Skia.XYWHRect(0, 0, L.ox * 2 + W, L.oy + H + 4));
    const p = Skia.Paint(); p.setAntiAlias(true);
    // frame and cells
    p.setColor(Skia.Color(L.T.board));
    c.drawRRect(Skia.RRectXY(Skia.XYWHRect(L.ox - 6, L.oy - 6, W + 12, H + 12), 14, 14), p);
    const fr = Skia.Paint(); fr.setAntiAlias(true); fr.setStyle(PaintStyle.Stroke); fr.setStrokeWidth(2);
    fr.setShader(Skia.Shader.MakeLinearGradient({ x: L.ox, y: L.oy + H }, { x: L.ox + W, y: L.oy }, [Skia.Color('#22D3EE'), Skia.Color('#A78BFA')], null, TileMode.Clamp));
    c.drawRRect(Skia.RRectXY(Skia.XYWHRect(L.ox - 6, L.oy - 6, W + 12, H + 12), 14, 14), fr);
    for (let i = 0; i < CELLS; i++) {
      const cx = L.ox + colOf(i) * L.cell; const cy = L.oy + rowOf(i) * L.cell;
      p.setColor(Skia.Color((colOf(i) + rowOf(i)) % 2 ? L.T.cellAlt : L.T.cell));
      c.drawRRect(Skia.RRectXY(Skia.XYWHRect(cx + 1.5, cy + 1.5, L.cell - 3, L.cell - 3), L.cell * 0.18, L.cell * 0.18), p);
    }
    // selection / hint
    const ring = (i: number, color: string, a: number) => {
      const q = Skia.Paint(); q.setAntiAlias(true); q.setStyle(PaintStyle.Stroke); q.setStrokeWidth(3); q.setColor(Skia.Color(color)); q.setAlphaf(a);
      c.drawRRect(Skia.RRectXY(Skia.XYWHRect(L.ox + colOf(i) * L.cell + 2, L.oy + rowOf(i) * L.cell + 2, L.cell - 4, L.cell - 4), L.cell * 0.2, L.cell * 0.2), q);
    };
    if (s.sel >= 0) ring(s.sel, '#FFFFFF', 1);
    if (s.hint && !s.busy && Date.now() - s.lastInput > HINT_AFTER_MS) {
      const a = 0.35 + 0.35 * Math.sin(Date.now() / 220);
      ring(s.hint[0], '#FACC15', a); ring(s.hint[1], '#FACC15', a);
    }
    if (s.hammer) {
      const q = Skia.Paint(); q.setColor(Skia.Color('#F87171')); q.setAlphaf(0.12);
      c.drawRect(Skia.XYWHRect(L.ox, L.oy, W, H), q);
    }
    // gems (clipped to the board so new gems slide in from the top edge)
    c.save();
    c.clipRect(Skia.XYWHRect(L.ox, L.oy, W, H), ClipOp.Intersect, true);
    const drawAt = (cl: Cell, v: Vis) => {
      if (v.s <= 0.01 || v.a <= 0.01) return;
      const cx = L.ox + (v.x + 0.5) * L.cell; const cy = L.oy + (v.y + 0.5) * L.cell;
      drawGem(c, cl.kind, cl.sp, cx, cy, L.cell * v.s, L.T, v.a, L.fonts.gem);
    };
    for (let i = 0; i < CELLS; i++) {
      const cl = s.grid[i];
      if (!cl) continue;
      drawAt(cl, s.vis.get(cl.id) || { x: colOf(i), y: rowOf(i), s: 1, a: 1 });
    }
    for (const d of s.dying) drawAt(d.c, d.v);
    c.restore();
    // score pops
    const now = Date.now();
    s.pops = s.pops.filter(pp => now - pp.born < 900);
    for (const pp of s.pops) {
      const t = (now - pp.born) / 900;
      const tp = Skia.Paint(); tp.setAntiAlias(true); tp.setColor(Skia.Color('#FFFFFF')); tp.setAlphaf(1 - t);
      const w = L.fonts.pop.getTextWidth(pp.text);
      c.drawText(pp.text, L.ox + pp.x * L.cell - w / 2, L.oy + (pp.y - t * 0.8) * L.cell, tp, L.fonts.pop);
    }
    // No manual dispose of the previous frame: the canvas may still be
    // drawing it during a React commit (disposing crashed with "Attempted to
    // access a disposed object"). Old pictures are freed by the GC.
    picture.value = rec.finishRecordingAsPicture();
  };

  // Idle repaint for the hint pulse and score pops (cheap, ~15 fps).
  useEffect(() => {
    const t = setInterval(() => {
      const s = st.current;
      if (!s.busy && (s.pops.length || (s.hint && Date.now() - s.lastInput > HINT_AFTER_MS))) paint();
    }, 66);
    return () => { clearInterval(t); st.current.alive = false; cancelAnimationFrame(st.current.raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { paint(); /* layout/theme changed */ }, [ox, oy, cell, theme]); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------ animation
  const run = (tweens: Tween[], ms: number) => new Promise<void>(resolve => {
    const s = st.current;
    const t0 = Date.now();
    const step = () => {
      if (!s.alive) { resolve(); return; }
      const k = Math.min(1, (Date.now() - t0) / ms);
      const e = ease(k);
      for (const tw of tweens) {
        const v = { x: tw.f.x + (tw.t.x - tw.f.x) * e, y: tw.f.y + (tw.t.y - tw.f.y) * e, s: tw.f.s + (tw.t.s - tw.f.s) * e, a: tw.f.a + (tw.t.a - tw.f.a) * e };
        s.vis.set(tw.id, v);
        const d = s.dying.find(dd => dd.c.id === tw.id);
        if (d) d.v = v;
      }
      paint();
      if (k < 1) s.raf = requestAnimationFrame(step); else resolve();
    };
    s.raf = requestAnimationFrame(step);
  });

  const at = (i: number): Vis => ({ x: colOf(i), y: rowOf(i), s: 1, a: 1 });

  /** Settle the vis map to the grid (no animation). */
  const snap = () => {
    const s = st.current;
    s.vis.clear();
    s.grid.forEach((c, i) => { if (c) s.vis.set(c.id, at(i)); });
  };

  /** Clear (animated), drop, repeat while runs remain. */
  const resolveTurn = async (first: Plan): Promise<TurnResult> => {
    const s = st.current;
    const total: TurnResult = { gained: 0, collected: new Array(KIND_COUNT).fill(0), combo: 0, blast: false };
    let plan: Plan | null = first;
    let combo = 1;
    while (plan) {
      const before = new Map<number, number>();
      s.grid.forEach((c, i) => { if (c) before.set(c.id, i); });
      const hadSpecial = [...plan.clear].some(i => s.grid[i] && s.grid[i]!.sp !== SP_NONE);
      const r = applyClear(s.grid, plan, combo);
      total.gained += r.gained;
      r.collected.forEach((n, k) => { total.collected[k] += n; });
      total.combo = combo;
      if (hadSpecial || r.cleared.length > 5) total.blast = true;
      cbRef.current.onBuzz?.(hadSpecial ? 'blast' : 'match');
      // pop in the middle of what was cleared
      if (r.cleared.length) {
        let sx = 0; let sy = 0;
        r.cleared.forEach(c => { const i = before.get(c.id)!; sx += colOf(i) + 0.5; sy += rowOf(i) + 0.5; });
        s.pops.push({ x: sx / r.cleared.length, y: sy / r.cleared.length, text: `+${r.gained}`, born: Date.now() });
      }
      s.dying = r.cleared.map(c => ({ c, v: at(before.get(c.id)!) }));
      const grow: Tween[] = plan.create.map(cr => ({ id: s.grid[cr.at]!.id, f: { ...at(cr.at), s: 0.2 }, t: at(cr.at) }));
      await run([...s.dying.map(d => ({ id: d.c.id, f: d.v, t: { ...d.v, s: 0, a: 0.2 } })), ...grow], T_CLEAR);
      s.dying = [];
      const falls = gravity(s.grid, s.rng, s.kinds);
      const ft: Tween[] = falls.map(f => ({ id: f.id, f: { x: f.x, y: f.fromY, s: 1, a: 1 }, t: { x: f.x, y: f.toY, s: 1, a: 1 } }));
      if (ft.length) await run(ft, T_FALL);
      snap();
      const runs = findRuns(s.grid);
      plan = runs.length ? planMatches(s.grid, runs, []) : null;
      combo++;
    }
    if (!hasMove(s.grid)) await doShuffle();
    s.hint = findHint(s.grid);
    return total;
  };

  const doShuffle = async () => {
    const s = st.current;
    const from = new Map<number, number>();
    s.grid.forEach((c, i) => { if (c) from.set(c.id, i); });
    shuffle(s.grid, s.rng);
    const tw: Tween[] = [];
    s.grid.forEach((c, i) => { if (c) tw.push({ id: c.id, f: at(from.get(c.id)!), t: at(i) }); });
    await run(tw, 380);
    snap();
    // a forced shuffle may leave a run: resolve it (free, no move)
    const runs = findRuns(s.grid);
    if (runs.length) await resolveTurn(planMatches(s.grid, runs, []));
  };

  const swap = async (a: number, b: number) => {
    const s = st.current;
    if (s.busy || s.locked) return;
    s.busy = true;
    s.sel = -1;
    s.lastInput = Date.now();
    try {
      const ca = s.grid[a]; const cb = s.grid[b];
      if (!ca || !cb) return;
      const kind = trySwap(s.grid, a, b);
      await run([{ id: ca.id, f: at(a), t: at(b) }, { id: cb.id, f: at(b), t: at(a) }], T_SWAP);
      if (kind === 'none') {
        cbRef.current.onBuzz?.('bad');
        await run([{ id: ca.id, f: at(b), t: at(a) }, { id: cb.id, f: at(a), t: at(b) }], T_SWAP);
        snap();
        paint();
        return;
      }
      snap();
      const plan: Plan = kind === 'match'
        ? planMatches(s.grid, findRuns(s.grid), [a, b])
        : { clear: swapClear(s.grid, a, b), create: [] };
      const r = await resolveTurn(plan);
      if (s.alive) cbRef.current.onTurn(r, true);
    } finally {
      s.busy = false;
      paint();
    }
  };

  const hammerAt = async (i: number) => {
    const s = st.current;
    if (s.busy || s.locked || !s.grid[i]) return;
    s.busy = true;
    s.hammer = false;
    s.lastInput = Date.now();
    paint();
    try {
      const ok = cbRef.current.onHammerTap ? await cbRef.current.onHammerTap() : true;
      if (!ok || !s.alive || !s.grid[i]) return;
      const r = await resolveTurn({ clear: new Set([i]), create: [] });
      if (s.alive) { cbRef.current.onTurn(r, false); cbRef.current.onHammered?.(); }
    } finally {
      s.busy = false;
      paint();
    }
  };

  useImperativeHandle(ref, () => ({
    deal: (seed: number, kinds: number) => {
      const s = st.current;
      cancelAnimationFrame(s.raf);
      s.rng = makeRng(seed);
      s.kinds = kinds;
      s.grid = makeBoard(s.rng, kinds);
      s.dying = []; s.pops = []; s.sel = -1; s.hammer = false; s.busy = false;
      s.hint = findHint(s.grid);
      s.lastInput = Date.now();
      // drop the whole board in
      s.vis.clear();
      const tw: Tween[] = [];
      s.grid.forEach((c, i) => { if (c) tw.push({ id: c.id, f: { x: colOf(i), y: rowOf(i) - ROWS, s: 1, a: 1 }, t: at(i) }); });
      s.busy = true;
      run(tw, 420).then(() => { s.busy = false; snap(); paint(); });
    },
    shuffle: async () => {
      const s = st.current;
      if (s.busy) return;
      s.busy = true;
      try { await doShuffle(); s.hint = findHint(s.grid); } finally { s.busy = false; paint(); }
    },
    setHammer: (on: boolean) => { st.current.hammer = on; st.current.sel = -1; paint(); },
    setLocked: (locked: boolean) => { st.current.locked = locked; },
    busy: () => st.current.busy,
  }));

  // ------------------------------------------------------------ input
  const touch = useRef({ i: -1, x: 0, y: 0, moved: false });
  const cellAt = (px: number, py: number) => {
    const L = look.current;
    const cx = Math.floor((px - L.ox) / L.cell); const cy = Math.floor((py - L.oy) / L.cell);
    return cx >= 0 && cx < COLS && cy >= 0 && cy < ROWS ? idx(cx, cy) : -1;
  };
  const onGrant = (e: GestureResponderEvent) => {
    const { locationX, locationY } = e.nativeEvent;
    touch.current = { i: cellAt(locationX, locationY), x: locationX, y: locationY, moved: false };
  };
  const onMove = (e: GestureResponderEvent) => {
    const t = touch.current;
    const s = st.current;
    if (t.i < 0 || t.moved || s.hammer) return;
    const dx = e.nativeEvent.locationX - t.x; const dy = e.nativeEvent.locationY - t.y;
    const min = look.current.cell * 0.35;
    if (Math.abs(dx) < min && Math.abs(dy) < min) return;
    t.moved = true;
    const x = colOf(t.i); const y = rowOf(t.i);
    const [nx, ny] = Math.abs(dx) > Math.abs(dy) ? [x + Math.sign(dx), y] : [x, y + Math.sign(dy)];
    if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) return;
    swap(t.i, idx(nx, ny));
  };
  const onRelease = () => {
    const t = touch.current;
    const s = st.current;
    if (t.moved || t.i < 0 || s.busy || s.locked) return;
    s.lastInput = Date.now();
    if (s.hammer) { hammerAt(t.i); return; }
    if (s.sel < 0) { s.sel = t.i; paint(); return; }
    if (s.sel === t.i) { s.sel = -1; paint(); return; }
    const a = s.sel;
    const adjacentTap = Math.abs(colOf(a) - colOf(t.i)) + Math.abs(rowOf(a) - rowOf(t.i)) === 1;
    if (adjacentTap) swap(a, t.i); else { s.sel = t.i; paint(); }
  };

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Canvas style={StyleSheet.absoluteFill}>
        <Picture picture={picture} />
      </Canvas>
      <View
        style={[styles.touch, { left: ox, top: oy, width: COLS * cell, height: ROWS * cell }]}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={e => {
          // locations relative to the board view: shift into canvas space
          onGrant({ ...e, nativeEvent: { ...e.nativeEvent, locationX: e.nativeEvent.locationX + ox, locationY: e.nativeEvent.locationY + oy } } as any);
        }}
        onResponderMove={e => onMove({ ...e, nativeEvent: { ...e.nativeEvent, locationX: e.nativeEvent.locationX + ox, locationY: e.nativeEvent.locationY + oy } } as any)}
        onResponderRelease={onRelease}
        onResponderTerminationRequest={() => false}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  touch: { position: 'absolute' },
});

export default MatchBoard;
