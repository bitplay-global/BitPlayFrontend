import React, { useMemo } from 'react';
import { Canvas, PaintStyle, Picture, Skia, StrokeCap } from '@shopify/react-native-skia';
import { SKINS, TRAILS } from './config';
import { drawFigure, skinColors } from './engine';

/** Static portrait of the runner (mid-stride) in a given outfit, for the shop. */
export default function RunnerAvatar({ skin, trail, size = 96 }: { skin: string; trail?: string; size?: number }) {
  const picture = useMemo(() => {
    const fill = Skia.Paint();
    fill.setAntiAlias(true);
    const stroke = Skia.Paint();
    stroke.setAntiAlias(true);
    stroke.setStyle(PaintStyle.Stroke);
    stroke.setStrokeCap(StrokeCap.Round);
    const path = Skia.Path.Make();
    const scr = { R: { x: 0, y: 0, width: 0, height: 0 }, RR: { rect: null, rx: 0, ry: 0 } };
    const m = size / 2.05; // px per metre
    const rec = Skia.PictureRecorder();
    const c = rec.beginRecording(Skia.XYWHRect(0, 0, size, size));
    const tc = (trail && TRAILS[trail]) || [];
    tc.forEach((hex, i) => {
      fill.setColor(Skia.Color(hex));
      fill.setAlphaf(0.85);
      c.drawCircle(size / 2 + (i - (tc.length - 1) / 2) * m * 0.2, size * 0.96 - m * (0.25 + (i % 2) * 0.15), m * 0.06, fill);
    });
    c.save();
    c.translate(size / 2, size * 0.97);
    drawFigure(c, fill, stroke, path, skinColors(SKINS[skin] || SKINS.char_bit), m, 0.9, 0, 1, scr);
    c.restore();
    return rec.finishRecordingAsPicture();
  }, [skin, trail, size]);

  return (
    <Canvas style={{ width: size, height: size }}>
      <Picture picture={picture} />
    </Canvas>
  );
}
