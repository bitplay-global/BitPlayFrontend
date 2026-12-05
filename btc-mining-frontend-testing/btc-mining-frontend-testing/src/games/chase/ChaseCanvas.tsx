import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { GestureResponderEvent, Platform, StyleSheet, View } from 'react-native';
import { Canvas, PaintStyle, Picture, Skia, SkPicture, StrokeCap, TileMode, matchFont } from '@shopify/react-native-skia';
import { runOnJS, runOnUI, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import {
  ChaseSummary, DOWN, EV_BOT, EV_CAUGHT, EV_CLEAR, EV_OVER, EV_POWER, Game, LEFT, RIGHT, ST_OVER, UP,
  advance, forfeitGame, input, makeGame, pauseGame, resetGame, resumeGame, reviveGame, startGame, summarize,
} from './rules';
import { Layout, Look, Res, buildBoard, disposeLook, makeLook, render, setColors } from './render';

export type PrepareOpts = { maze: string; seed: number; best: number; /** Starting lives (base + upgrades). */ lives?: number };

export type ChaseHandle = {
  /** Reset the board for a new game (or the menu preview) and paint it. */
  prepare: (o: PrepareOpts) => void;
  /** Ready pause, then play. */
  start: () => void;
  pause: () => void;
  resume: () => void;
  /** Extra life after the rewarded video: same level and bits, Ready countdown. */
  /** Extra life; `paid` = bought with Play Points (else the free video life). */
  revive: (paid?: boolean) => void;
  /** Stop the frame loop (game-over sheet showing). */
  stop: () => void;
  /** End the game now (from the pause sheet); reported through onOver. */
  forfeit: () => void;
  input: (dir: number) => void;
};

type Props = {
  width: number;
  height: number;
  layout: Layout;
  skin: string;
  theme: string;
  /** Swipes are read on this area only (the D-pad sits outside it). */
  touchHeight: number;
  /** EV_* bits worth a haptic (power core, bot caught, player caught, level clear). */
  onEvent: (ev: number) => void;
  onOver: (s: ChaseSummary) => void;
};

const SWIPE_MIN = 18;
const NOTIFY = EV_POWER | EV_BOT | EV_CAUGHT | EV_CLEAR;

function makeRes(): Res {
  const family = Platform.select({ ios: 'Menlo', default: 'monospace' }) as string;
  const font = (size: number) => matchFont({ fontFamily: family, fontSize: size, fontWeight: 'bold' });
  const fill = Skia.Paint();
  fill.setAntiAlias(true);
  const stroke = Skia.Paint();
  stroke.setAntiAlias(true);
  stroke.setStyle(PaintStyle.Stroke);
  stroke.setStrokeCap(StrokeCap.Round);
  const text = Skia.Paint();
  text.setAntiAlias(true);
  const brand = Skia.Shader.MakeLinearGradient(
    { x: -1, y: 1 }, { x: 1, y: -1 },
    [Skia.Color('#22D3EE'), Skia.Color('#A78BFA')], null, TileMode.Clamp,
  );
  return { fill, stroke, text, path: Skia.Path.Make(), fontS: font(12), fontM: font(20), fontL: font(28), fontXL: font(64), brand };
}

/**
 * The Bit Chase surface: one Skia canvas showing a picture recorded each frame
 * by a UI-thread frame callback, plus a transparent touch layer for swipes.
 * The JS thread only hears about haptic-worthy events and the game's end.
 */
const ChaseCanvas = forwardRef<ChaseHandle, Props>(function ChaseCanvas(props, ref) {
  const { width, height, layout, skin, theme, touchHeight, onEvent, onOver } = props;
  const res = useMemo(makeRes, []);
  const game = useSharedValue<Game | null>(null);
  const look = useSharedValue<Look | null>(null);
  const empty = useMemo(() => {
    const r = Skia.PictureRecorder();
    r.beginRecording(Skia.XYWHRect(0, 0, 1, 1));
    return r.finishRecordingAsPicture();
  }, []);
  const picture = useSharedValue<SkPicture>(empty);

  const cbRef = useRef({ onEvent, onOver });
  cbRef.current = { onEvent, onOver };
  const emitEvent = (ev: number) => cbRef.current.onEvent(ev);
  const emitOver = (s: ChaseSummary) => cbRef.current.onOver(s);

  // Records one frame; the previous picture is disposed right away so native
  // memory never waits on the UI runtime's garbage collector.
  const paint = (g: Game, L: Look) => {
    'worklet';
    const rec = Skia.PictureRecorder();
    const canvas = rec.beginRecording(Skia.XYWHRect(0, 0, L.W, L.H));
    render(L, g, canvas, res);
    const pic = rec.finishRecordingAsPicture();
    const old = picture.value;
    picture.value = pic;
    if (old && old !== empty) old.dispose();
    (rec as any).dispose?.();
  };

  // Game state lives on the UI thread, allocated once.
  useEffect(() => {
    runOnUI(() => {
      'worklet';
      if (!game.value) {
        const g = makeGame();
        resetGame(g, 'grid', 1);
        game.value = g;
      }
    })();
  }, [game]);

  // Layout or cosmetics changed: new look, new static board, repaint.
  useEffect(() => {
    runOnUI((lay: Layout, th: string, sk: string) => {
      'worklet';
      let g = game.value;
      if (!g) {
        g = makeGame();
        resetGame(g, 'grid', 1);
        game.value = g;
      }
      const prev = look.value;
      const L = makeLook(lay, g.cols, g.rows);
      L.best = prev ? prev.best : 0;
      setColors(L, th, sk);
      buildBoard(L, g, res);
      look.value = L;
      disposeLook(prev);
      paint(g, L);
    })(layout, theme, skin);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout.W, layout.H, layout.ox, layout.oy, layout.cell, layout.hudY, layout.hudH, theme, skin]);

  const frame = useFrameCallback(info => {
    'worklet';
    const g = game.value;
    const L = look.value;
    if (!g || !L) return;
    const dt = info.timeSincePreviousFrame == null ? 0 : info.timeSincePreviousFrame;
    const ev = advance(g, dt);
    paint(g, L);
    if ((ev & NOTIFY) !== 0) runOnJS(emitEvent)(ev);
    if ((ev & EV_OVER) !== 0) runOnJS(emitOver)(summarize(g));
  }, false);

  // Never leave a frame loop, a board picture or a frame picture behind (unmount only).
  const frameRef = useRef(frame);
  frameRef.current = frame;
  useEffect(() => () => {
    frameRef.current.setActive(false);
    runOnUI(() => {
      'worklet';
      disposeLook(look.value);
      look.value = null;
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(ref, () => ({
    prepare: (o: PrepareOpts) => {
      frame.setActive(false);
      runOnUI((opts: PrepareOpts) => {
        'worklet';
        const g = game.value;
        const L = look.value;
        if (!g) return;
        const mazeChanged = g.maze !== opts.maze;
        resetGame(g, opts.maze, opts.seed, opts.lives);
        if (L) {
          L.best = opts.best;
          if (mazeChanged) buildBoard(L, g, res);
          paint(g, L);
        }
      })(o);
    },
    start: () => {
      runOnUI(() => {
        'worklet';
        const g = game.value;
        if (g) startGame(g);
      })();
      frame.setActive(true);
    },
    pause: () => {
      frame.setActive(false);
      runOnUI(() => {
        'worklet';
        const g = game.value;
        const L = look.value;
        if (!g) return;
        pauseGame(g);
        if (L) paint(g, L);
      })();
    },
    resume: () => {
      runOnUI(() => {
        'worklet';
        const g = game.value;
        if (g) resumeGame(g);
      })();
      frame.setActive(true);
    },
    revive: (paid?: boolean) => {
      runOnUI((p: boolean) => {
        'worklet';
        const g = game.value;
        if (g) reviveGame(g, p);
      })(!!paid);
      frame.setActive(true);
    },
    stop: () => {
      frame.setActive(false);
    },
    forfeit: () => {
      frame.setActive(false);
      runOnUI(() => {
        'worklet';
        const g = game.value;
        if (!g || g.state === ST_OVER) return;
        forfeitGame(g);
        runOnJS(emitOver)(summarize(g));
      })();
    },
    input: (dir: number) => {
      runOnUI((d: number) => {
        'worklet';
        const g = game.value;
        if (g) input(g, d);
      })(dir);
    },
    // paint and res are stable for the component's life
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [frame, game, look]);

  // Swipe: fires as soon as the finger has travelled far enough (not on
  // release); a long drag can chain further turns, each after a fresh run.
  const touch = useRef({ x: 0, y: 0, last: -1 });
  const send = (dir: number) => {
    runOnUI((d: number) => {
      'worklet';
      const g = game.value;
      if (g) input(g, d);
    })(dir);
  };
  const onGrant = (e: GestureResponderEvent) => {
    touch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, last: -1 };
  };
  const onMove = (e: GestureResponderEvent) => {
    const t = touch.current;
    const dx = e.nativeEvent.pageX - t.x;
    const dy = e.nativeEvent.pageY - t.y;
    if (Math.abs(dx) < SWIPE_MIN && Math.abs(dy) < SWIPE_MIN) return;
    const d = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? LEFT : RIGHT) : (dy < 0 ? UP : DOWN);
    // re-anchor so the finger can keep steering without lifting
    t.x = e.nativeEvent.pageX;
    t.y = e.nativeEvent.pageY;
    if (d === t.last) return;
    t.last = d;
    send(d);
  };
  const onRelease = (e: GestureResponderEvent) => {
    onMove(e);
  };

  return (
    <View style={{ width, height }}>
      <Canvas style={StyleSheet.absoluteFill}>
        <Picture picture={picture} />
      </Canvas>
      <View
        style={[styles.touch, { height: touchHeight }]}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={onGrant}
        onResponderMove={onMove}
        onResponderRelease={onRelease}
        onResponderTerminationRequest={() => false}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  touch: { position: 'absolute', left: 0, right: 0, top: 0 },
});

export default ChaseCanvas;
