import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { Platform, StyleSheet, View, GestureResponderEvent } from 'react-native';
import { Canvas, Picture, Skia, SkImage, SkPicture, matchFont, PaintStyle, StrokeCap, TileMode, useImage } from '@shopify/react-native-skia';
import { runOnJS, runOnUI, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import {
  World, Res, RunOpts, makeWorld, startRun, beginStage, step, render, input, revive, setSkin, resetIdle,
  ST_IDLE, ST_PAUSE, ST_RUN,
} from './engine';

export type StageResult = { stage: number; coins: number; boxes: number; dist: number; coinsRun: number; impressions: number };

export type RunnerHandle = {
  start: (o: RunOpts) => void;
  nextStage: (stageIndex: number) => void;
  pause: () => void;
  resume: () => void;
  revive: () => void;
  preview: (skin: string, trail: string) => void;
};

type Props = {
  width: number;
  height: number;
  topInset: number;
  /** Remote URL, or a require()'d bundled asset. */
  billboardUrl?: string | number | null;
  brand?: string;
  hasBillboard: boolean;
  onStageClear: (r: StageResult) => void;
  onCrash: (r: StageResult) => void;
};

const SWIPE_MIN = 22;

function makeRes(): Res {
  const family = Platform.select({ ios: 'Helvetica', default: 'sans-serif' }) as string;
  const font = (size: number) => matchFont({ fontFamily: family, fontSize: size, fontWeight: 'bold' });
  const fill = Skia.Paint();
  fill.setAntiAlias(true);
  const stroke = Skia.Paint();
  stroke.setAntiAlias(true);
  stroke.setStyle(PaintStyle.Stroke);
  stroke.setStrokeCap(StrokeCap.Round);
  const glow = Skia.Paint();
  glow.setAntiAlias(true);
  const text = Skia.Paint();
  text.setAntiAlias(true);
  return {
    fill, stroke, glow, text,
    path: Skia.Path.Make(), path2: Skia.Path.Make(),
    fontS: font(13), fontM: font(17), fontL: font(26), fontXL: font(72),
    brand: Skia.Shader.MakeLinearGradient(
      { x: -1, y: 1 }, { x: 1, y: -1 },
      [Skia.Color('#22D3EE'), Skia.Color('#A78BFA')], null, TileMode.Clamp,
    ),
  };
}

/**
 * The game surface: one Skia canvas fed a fresh picture every frame from a
 * UI-thread frame callback, plus a transparent touch layer for swipes.
 */
const RunnerCanvas = forwardRef<RunnerHandle, Props>(function RunnerCanvas(props, ref) {
  const { width, height, topInset, billboardUrl, brand, hasBillboard, onStageClear, onCrash } = props;
  const res = useMemo(makeRes, []);
  const world = useSharedValue<World | null>(null);
  const empty = useMemo(() => {
    const r = Skia.PictureRecorder();
    r.beginRecording(Skia.XYWHRect(0, 0, 1, 1));
    return r.finishRecordingAsPicture();
  }, []);
  const picture = useSharedValue<SkPicture>(empty);
  const bbImage = useSharedValue<SkImage | null>(null);
  const img = useImage(billboardUrl || undefined);


  const cbRef = useRef({ onStageClear, onCrash });
  cbRef.current = { onStageClear, onCrash };
  const emitClear = (r: StageResult) => cbRef.current.onStageClear(r);
  const emitCrash = (r: StageResult) => cbRef.current.onCrash(r);

  // Records one frame. The previous picture is disposed right away so native
  // memory never waits on the UI runtime's garbage collector.
  const paint = (w: World) => {
    'worklet';
    const rec = Skia.PictureRecorder();
    const canvas = rec.beginRecording(Skia.XYWHRect(0, 0, w.W, w.H));
    render(w, canvas, res, bbImage.value);
    const pic = rec.finishRecordingAsPicture();
    const old = picture.value;
    picture.value = pic;
    if (old && old !== empty) old.dispose();
    (rec as any).dispose?.();
  };

  useEffect(() => {
    bbImage.value = billboardUrl ? img : null;
    // The menu scene is painted once, not every frame: repaint it when the
    // billboard creative finishes loading so it doesn't sit there blank.
    runOnUI(() => {
      'worklet';
      const w = world.value;
      if (w && w.state === ST_IDLE) paint(w);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [img, billboardUrl, bbImage]);

  useEffect(() => {
    runOnUI((W: number, H: number, top: number) => {
      'worklet';
      const w = makeWorld(W, H, top);
      world.value = w;
      paint(w);
    })(width, height, topInset);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width, height, topInset]);

  useEffect(() => {
    runOnUI((has: boolean, name: string) => {
      'worklet';
      const w = world.value;
      if (!w) return;
      w.hasBillboard = has;
      w.brand = name;
    })(hasBillboard, brand || '');
  }, [hasBillboard, brand, world]);

  const frame = useFrameCallback(info => {
    'worklet';
    const w = world.value;
    if (!w) return;
    const dt = info.timeSincePreviousFrame == null ? 0 : info.timeSincePreviousFrame / 1000;
    const ev = step(w, dt);
    paint(w);
    if (ev !== 0) {
      const r = { stage: w.stage + 1, coins: w.coins, boxes: w.boxes, dist: Math.floor(w.dist), coinsRun: w.coinsRun, impressions: w.impressions };
      if (ev === 1) runOnJS(emitCrash)(r);
      else runOnJS(emitClear)(r);
    }
  }, false);

  // Stop the loop if the screen unmounts mid-run.
  useEffect(() => () => frame.setActive(false), [frame]);

  useImperativeHandle(ref, () => ({
    start: (o: RunOpts) => {
      runOnUI((opts: RunOpts) => {
        'worklet';
        const w = world.value;
        if (w) startRun(w, opts);
      })(o);
      frame.setActive(true);
    },
    nextStage: (i: number) => {
      runOnUI((s: number) => {
        'worklet';
        const w = world.value;
        if (w) beginStage(w, s, false);
      })(i);
      frame.setActive(true);
    },
    pause: () => {
      frame.setActive(false);
      runOnUI(() => {
        'worklet';
        const w = world.value;
        if (w && w.state === ST_RUN) w.state = ST_PAUSE;
      })();
    },
    resume: () => {
      runOnUI(() => {
        'worklet';
        const w = world.value;
        if (w && w.state === ST_PAUSE) w.state = ST_RUN;
      })();
      frame.setActive(true);
    },
    revive: () => {
      runOnUI(() => {
        'worklet';
        const w = world.value;
        if (w) revive(w);
      })();
      frame.setActive(true);
    },
    preview: (skin: string, trail: string) => {
      runOnUI((a: string, b: string) => {
        'worklet';
        const w = world.value;
        if (!w) return;
        resetIdle(w);
        setSkin(w, a, b);
        paint(w);
      })(skin, trail);
    },
  }), [frame, world]);

  // swipe detection: fires as soon as the finger has travelled far enough,
  // not on release, so input feels instant
  const touch = useRef({ x: 0, y: 0, fired: false });
  const sendInput = (dir: number) => {
    runOnUI((d: number) => {
      'worklet';
      const w = world.value;
      if (w) input(w, d);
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
    if (Math.abs(dx) > Math.abs(dy)) sendInput(dx < 0 ? 0 : 1);
    else sendInput(dy < 0 ? 2 : 3);
  };
  const onRelease = (e: GestureResponderEvent) => {
    // A second swipe can start without lifting: re-arm on release.
    if (!touch.current.fired) onMove(e);
    touch.current.fired = false;
  };

  return (
    <View style={{ width, height }}>
      <Canvas style={StyleSheet.absoluteFill}>
        <Picture picture={picture} />
      </Canvas>
      <View
        style={StyleSheet.absoluteFill}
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

export default RunnerCanvas;
