import { Platform, Vibration } from 'react-native';
import { getObjectFromStorage, saveObjectToStorage } from '../../config/storage';
import { MAZE_IDS, MazeId, ModeId } from './config';

/**
 * Bit Snake device settings, kept in the app's MMKV store (config/storage).
 * Also remembers the last mode/maze so the menu opens where the player left.
 */
export type SnakeSettings = { dpad: boolean; vibration: boolean; mode: ModeId; maze: MazeId };

const KEY = 'bitSnake.settings.v1';
export const DEFAULT_SETTINGS: SnakeSettings = { dpad: false, vibration: true, mode: 'classic', maze: 'box' };

export function loadSettings(): SnakeSettings {
  try {
    const s = getObjectFromStorage(KEY) || {};
    return {
      dpad: typeof s.dpad === 'boolean' ? s.dpad : DEFAULT_SETTINGS.dpad,
      vibration: typeof s.vibration === 'boolean' ? s.vibration : DEFAULT_SETTINGS.vibration,
      mode: s.mode === 'wrap' || s.mode === 'maze' ? s.mode : 'classic',
      maze: MAZE_IDS.includes(s.maze) ? s.maze : 'box',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: SnakeSettings) {
  try { saveObjectToStorage(KEY, s); } catch { /* storage unavailable: keep in memory */ }
}

/**
 * Haptics through RN Vibration (no sound assets). Android takes exact
 * durations. iOS ignores durations and always buzzes ~0.4s, which would be
 * far too heavy per food, so iOS only buzzes for a death.
 */
let lastBuzz = 0;
export function buzz(kind: 'eat' | 'bonus' | 'death', enabled: boolean) {
  if (!enabled) return;
  try {
    const now = Date.now();
    if (kind !== 'death' && now - lastBuzz < 60) return;
    lastBuzz = now;
    if (Platform.OS === 'ios') {
      if (kind === 'death') Vibration.vibrate();
      return;
    }
    if (kind === 'eat') Vibration.vibrate(12);
    else if (kind === 'bonus') Vibration.vibrate([0, 18, 60, 18]);
    else Vibration.vibrate(220);
  } catch { /* no vibrator */ }
}
