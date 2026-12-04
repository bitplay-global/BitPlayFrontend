import { Platform, Vibration } from 'react-native';
import { getObjectFromStorage, saveObjectToStorage } from '../../config/storage';
import { MAZE_IDS, MazeId } from './config';

/**
 * Bit Chase device settings, kept in the app's MMKV store (config/storage).
 * Also remembers the last maze so the menu opens where the player left.
 */
export type ChaseSettings = { dpad: boolean; vibration: boolean; maze: MazeId };

const KEY = 'bitChase.settings.v1';
export const DEFAULT_SETTINGS: ChaseSettings = { dpad: false, vibration: true, maze: 'grid' };

export function loadSettings(): ChaseSettings {
  try {
    const s = getObjectFromStorage(KEY) || {};
    return {
      dpad: typeof s.dpad === 'boolean' ? s.dpad : DEFAULT_SETTINGS.dpad,
      vibration: typeof s.vibration === 'boolean' ? s.vibration : DEFAULT_SETTINGS.vibration,
      maze: MAZE_IDS.includes(s.maze) ? s.maze : 'grid',
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: ChaseSettings) {
  try { saveObjectToStorage(KEY, s); } catch { /* storage unavailable: keep in memory */ }
}

/**
 * Haptics through RN Vibration (no sound assets). Android takes exact
 * durations. iOS ignores durations and always buzzes ~0.4s, so iOS only
 * buzzes when the player is caught.
 */
let lastBuzz = 0;
export function buzz(kind: 'power' | 'bot' | 'caught' | 'clear', enabled: boolean) {
  if (!enabled) return;
  try {
    const now = Date.now();
    if (kind !== 'caught' && now - lastBuzz < 80) return;
    lastBuzz = now;
    if (Platform.OS === 'ios') {
      if (kind === 'caught') Vibration.vibrate();
      return;
    }
    if (kind === 'power') Vibration.vibrate(30);
    else if (kind === 'bot') Vibration.vibrate([0, 20, 50, 20]);
    else if (kind === 'clear') Vibration.vibrate([0, 25, 70, 25, 70, 40]);
    else Vibration.vibrate(260);
  } catch { /* no vibrator */ }
}
