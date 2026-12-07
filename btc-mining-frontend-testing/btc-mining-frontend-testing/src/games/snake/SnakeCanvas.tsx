import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { GestureResponderEvent, Platform, StyleSheet, View } from 'react-native';
import { Canvas, PaintStyle, Picture, Skia, SkPicture, StrokeCap, TileMode, matchFont } from '@shopify/react-native-skia';
import { runOnJS, runOnUI, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import {
  EV_BONUS, EV_DEAD, EV_EAT, EV_LEVEL, Game, ST_DEAD, RoundSummary, DOWN, LEFT, RIGHT, UP,
  advance, enqueue, makeGame, pauseGame, resetGame, resumeGame, reviveGame, startCountdown, summarize,
} from './rules';
import { Layout, Look, Res, buildBoard, disposeLook, makeLook, render, setColors } from './render';

/** `stagePts`: Play Points per stage cleared, shown in the stage banner. */
export type PrepareOpts = { mode: number; maze: string; seed: number; best: number; stagePts: number };

export type SnakeHandle = {
  /** Reset the board for a new round (or the menu preview) and paint it. */
  prepare: (o: PrepareOpts) => void;
  /** 3-2-1 countdown, then play. */
  start: () => void;
  pause: () => void;
  resume: () => void;
  /** Continue after a death (rewarded video): safe heading + countdown. */
  revive: () => void;
  /** Stop the frame loop (game over sheet showing). */
  stop: () => void;
  /** End the round now (from the pause sheet); reports it through onDeath. */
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
  onEat: (bonus: boolean) => void;
  /** A stage was cleared (for a haptic). */
  onStage?: () => void;
  onDeath: (s: RoundSummary) => void;
};

const SWIPE_MIN = 20;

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
  return { fill, stroke, text, path: Skia.Path.Make(), fontS: font(11), fontM: font(20), fontL: font(30), fontXL: font(84), brand };
}

/**
 * The Bit Snake surface: one Skia canvas showing a picture recorded each frame
 * by a UI-thread frame callback, plus a transparent touch layer for swipes.
 * The JS thread only hears about food (haptics) and death.
 */
const SnakeCanvas = forwardRef<SnakeHandle, Props>(function SnakeCanvas(props, ref) {
  const { width, height, layout, skin, theme, touchHeight, onEat, onStage, onDeath } = props;
  const res = useMemo(makeRes, []);
  const game = useSharedValue<Game | null>(null);
  const look = useSharedValue<Look | null>(null);
  const empty = useMemo(() => {
    const r = Skia.PictureRecorder();
    r.beginRecording(Skia.XYWHRect(0, 0, 1, 1));
    return r.finishRecordingAsPicture();
  }, []);
  const picture = useSharedValue<SkPicture>(empty);

  const cbRef = useRef({ onEat, onStage, onDeath });
  cbRef.current = { onEat, onStage, onDeath };
  const emitEat = (bonus: number) => cbRef.current.onEat(bonus === 1);
  const emitDeath = (s: RoundSummary) => cbRef.current.onDeath(s);
  const emitStage = () => cbRef.current.onStage?.();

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
        resetGame(g, 0, 'box', 1);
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
        resetGame(g, 0, 'box', 1);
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
    if ((ev & (EV_EAT | EV_BONUS)) !== 0) runOnJS(emitEat)((ev & EV_BONUS) !== 0 ? 1 : 0);
    if ((ev & EV_LEVEL) !== 0 && (ev & EV_DEAD) === 0) runOnJS(emitStage)();
    if ((ev & EV_DEAD) !== 0) runOnJS(emitDeath)(summarize(g));
  }, false);

  // Never leave a frame loop or a board picture behind (unmount only).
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
        const mazeChanged = g.mode !== opts.mode || g.maze !== opts.maze;
        resetGame(g, opts.mode, opts.maze, opts.seed);
        g.stagePts = opts.stagePts;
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
        if (g) startCountdown(g);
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
    revive: () => {
      runOnUI(() => {
        'worklet';
        const g = game.value;
        // No safe cell to continue from (practically never): report the death
        // again so the game-over sheet comes back instead of a frozen board.
        if (g && !reviveGame(g)) runOnJS(emitDeath)(summarize(g));
      })();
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
        if (!g || g.state === ST_DEAD) return;
        g.state = ST_DEAD;
        g.deadMs = 10000;
        runOnJS(emitDeath)(summarize(g));
      })();
    },
    input: (dir: number) => {
      runOnUI((d: number) => {
        'worklet';
        const g = game.value;
        if (g) enqueue(g, d);
      })(dir);
    },
    // paint and res are stable for the component's life
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [frame, game, look]);

  // Swipe: fires as soon as the finger has travelled far enough (not on
  // release), and re-arms on release so the next swipe is ready.
  const touch = useRef({ x: 0, y: 0, fired: false });
  const send = (dir: number) => {
    runOnUI((d: number) => {
      'worklet';
      const g = game.value;
      if (g) enqueue(g, d);
    })(dir);
  };
  const onGrant = (e: GestureResponderEvent) => {
    touch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, fired: false };
  };
  const onMove = (e: GestureResponderEvent) => {
    const t = touch.current;
    if (t.fired) return;
    const dx = e.nativeEvent.pageX - t.x;
    const dy = e.nativeEvent.pageY - t.y;
    if (Math.abs(dx) < SWIPE_MIN && Math.abs(dy) < SWIPE_MIN) return;
    t.fired = true;
    if (Math.abs(dx) > Math.abs(dy)) send(dx < 0 ? LEFT : RIGHT);
    else send(dy < 0 ? UP : DOWN);
  };
  const onRelease = (e: GestureResponderEvent) => {
    if (!touch.current.fired) onMove(e);
    touch.current.fired = false;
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

export default SnakeCanvas;
