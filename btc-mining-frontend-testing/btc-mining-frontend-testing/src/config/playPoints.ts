/**
 * Play Points: the one in-game currency every Game Zone mini-game pays.
 *
 * Games used to pay mining power (GH/s). They now pay Play Points instead,
 * identically on Android and iOS (App Store 3.1.5(v)). Play Points have no
 * cash value and cannot be exchanged for GH/s or BTC, or transferred; they are
 * spent in the Bit Runner shop and count for leaderboards. Bit Runner's own
 * points are this same balance.
 *
 * Games may still size a reward on their old GH scale internally; convert it
 * with toPoints() wherever it is shown or claimed.
 */
export const POINTS_PER_GH = 10;
export const PLAY_POINTS_NAME = 'Play Points';
export const PLAY_POINTS_SHORT = 'pts';

/** Old GH/s reward -> Play Points (1 GH/s = 10 points). */
export function toPoints(gh: number): number {
  return Math.round((Number(gh) || 0) * POINTS_PER_GH);
}

/** Compact label: "50 pts". */
export function ptsLabel(points: number): string {
  return `${points} ${PLAY_POINTS_SHORT}`;
}

/** Full label: "50 Play Points". */
export function playPointsLabel(points: number): string {
  return `${points} ${PLAY_POINTS_NAME}`;
}
