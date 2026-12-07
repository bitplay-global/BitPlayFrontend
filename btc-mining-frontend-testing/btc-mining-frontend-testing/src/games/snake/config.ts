/**
 * Bit Snake: constants, offline defaults and maze layouts.
 *
 * Rewards are Play Points only (the shared balance in services/playPoints),
 * never GH/s, BTC or anything withdrawable, identical on iOS and Android.
 * The server is authoritative for every point value, price and unlock; the
 * values here mirror GET /api/snake/config so the game works offline.
 *
 * This module must stay free of React Native / Skia imports: the pure rules
 * (rules.ts) and the jest tests import it.
 */

/** Exactly as listed in GameZoneScreen's ALL_GAMES. */
export const SNAKE_GAME_NAME = 'Bit Snake';
export const SNAKE_REWARD_LABEL = 'Earn Play Points';

export const COLS = 20;
export const ROWS = 28;
export const CELLS = COLS * ROWS;

export const START_LENGTH = 3;
/**
 * Speed: starts gentle (~3.6 cells/s) and ramps slowly -- 7% faster every 6
 * food, so level 10 (~146ms, ~6.8 cells/s) takes 54 food to reach.
 */
export const TICK_START_MS = 280;
export const TICK_FLOOR_MS = 120;
/** Interval multiplier per speed level (7% faster each level). */
export const TICK_FACTOR = 0.93;
/** A stage ends after FOOD_PER_LEVEL bits or STAGE_MS of play, whichever comes first. */
export const FOOD_PER_LEVEL = 6;
export const STAGE_MS = 90_000;
/** Speed stops rising at this stage (stages themselves go on). */
export const MAX_LEVEL = 10;
/** How long the "Stage N" banner stays up. */
export const STAGE_BANNER_MS = 1800;
/** A bonus bug appears after every Nth food. */
export const BONUS_EVERY = 6;
export const BONUS_MS = 5000;
/** A bonus bug counts as this many food for the score. */
export const BONUS_VALUE = 5;
/** Wall grace never holds longer than this. */
export const GRACE_MAX_MS = 150;
export const COUNTDOWN_MS = 3000;
/** Buffered turns (applied one per tick). */
export const INPUT_QUEUE = 2;

/** Interstitials: at most once every N finished games, on the player's tap. */
export const INTERSTITIAL_EVERY_GAMES = 3;
export const INTERSTITIAL_MIN_GAP_MS = 110_000;

export type ModeId = 'classic' | 'wrap' | 'maze';
export type MazeId = 'box' | 'tunnels' | 'cross' | 'spiral' | 'rooms';
export const MAZE_IDS: MazeId[] = ['box', 'tunnels', 'cross', 'spiral', 'rooms'];

export type MazeDef = { id: MazeId; name: string; unlockScore: number; price: number };
export type ShopItem = { id: string; name: string; price: number };

export type SnakeConfig = {
  enabled: boolean;
  pointsPerFood: number;
  bestBonus: number;
  maxPointsPerGame: number;
  /** Play Points for one continue after a crash. */
  continuePrice: number;
  /** Play Points per stage cleared. */
  stageBonus: number;
  /** Continues that can be bought per game. */
  maxBoughtContinues: number;
  /** Permanent upgrades (currently the free continue every game). */
  upgrades: ShopItem[];
  modes: ModeId[];
  mazes: MazeDef[];
  skins: ShopItem[];
  themes: ShopItem[];
};

export const DEFAULT_CONFIG: SnakeConfig = {
  enabled: true,
  pointsPerFood: 2,
  bestBonus: 20,
  maxPointsPerGame: 150,
  continuePrice: 100,
  stageBonus: 5,
  maxBoughtContinues: 2,
  upgrades: [{ id: 'snake_free_continue', name: 'Free continue every game', price: 5000 }],
  modes: ['classic', 'maze', 'wrap'],
  mazes: [
    { id: 'box', name: 'Box', unlockScore: 0, price: 0 },
    { id: 'tunnels', name: 'Tunnels', unlockScore: 30, price: 800 },
    { id: 'cross', name: 'Cross', unlockScore: 40, price: 1500 },
    { id: 'spiral', name: 'Spiral', unlockScore: 50, price: 2500 },
    { id: 'rooms', name: 'Rooms', unlockScore: 60, price: 4000 },
  ],
  skins: [
    { id: 'snake_skin_classic', name: 'Classic', price: 0 },
    { id: 'snake_skin_neon', name: 'Neon', price: 1500 },
    { id: 'snake_skin_gold', name: 'Gold', price: 4000 },
    { id: 'snake_skin_rainbow', name: 'Rainbow', price: 9000 },
  ],
  themes: [
    { id: 'snake_theme_bitplay', name: 'BitPlay', price: 0 },
    { id: 'snake_theme_lcd', name: 'LCD', price: 0 },
    { id: 'snake_theme_midnight', name: 'Midnight', price: 1000 },
    { id: 'snake_theme_sunset', name: 'Sunset', price: 2500 },
  ],
};

export const DEFAULT_SKIN = 'snake_skin_classic';
export const DEFAULT_THEME = 'snake_theme_bitplay';
/** Free items: always owned (mirrors the server's FREE_ITEMS). */
export const FREE_ITEMS = [DEFAULT_SKIN, DEFAULT_THEME, 'snake_theme_lcd'];
/** Permanent upgrade: one free continue (no video) in every game. */
export const FREE_CONTINUE_UPGRADE = 'snake_free_continue';

// ---------------------------------------------------------------- mazes
/**
 * Maze layouts, COLS x ROWS, '#' = wall. The board edge is always a wall in
 * Classic and Maze (it wraps only in Wrap mode), so the layouts hold interior
 * walls only. Every layout keeps its free area fully connected and a straight
 * start corridor; __tests__/snakeMazes.test.ts checks both.
 */
export const MAZE_LAYOUTS: Record<MazeId, string[]> = {
  box: [
    '....................',
    '....................',
    '..#####......#####..',
    '..#..............#..',
    '..#..............#..',
    '....................',
    '....................',
    '....................',
    '......########......',
    '......#......#......',
    '......#......#......',
    '......#......#......',
    '....................',
    '....................',
    '....................',
    '....................',
    '......#......#......',
    '......#......#......',
    '......#......#......',
    '......########......',
    '....................',
    '....................',
    '....................',
    '..#..............#..',
    '..#..............#..',
    '..#####......#####..',
    '....................',
    '....................',
  ],
  tunnels: [
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
    '###############.....',
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
    '.....###############',
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
    '###############.....',
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
  ],
  cross: [
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
    '.........##.........',
    '.........##.........',
    '....##...##...##....',
    '....##...##...##....',
    '.........##.........',
    '.........##.........',
    '.........##.........',
    '.........##.........',
    '...##############...',
    '...##############...',
    '.........##.........',
    '.........##.........',
    '.........##.........',
    '.........##.........',
    '....##...##...##....',
    '....##...##...##....',
    '.........##.........',
    '.........##.........',
    '....................',
    '....................',
    '....................',
    '....................',
    '....................',
  ],
  spiral: [
    '....................',
    '....................',
    '....................',
    '...##############...',
    '................#...',
    '................#...',
    '................#...',
    '...##########...#...',
    '...#........#...#...',
    '...#........#...#...',
    '...#........#...#...',
    '...#...###..#...#...',
    '...#...#....#...#...',
    '...#...#....#...#...',
    '...#...#....#...#...',
    '...#...#....#...#...',
    '...#...#....#...#...',
    '...#...#....#...#...',
    '...#...#....#...#...',
    '...#...#....#...#...',
    '...#...######...#...',
    '...#............#...',
    '...#............#...',
    '...#............#...',
    '...##############...',
    '....................',
    '....................',
    '....................',
  ],
  rooms: [
    '.........#..........',
    '.........#..........',
    '.........#..........',
    '....................',
    '....................',
    '.........#..........',
    '.........#..........',
    '.........#..........',
    '.........#..........',
    '###..#########..####',
    '.........#..........',
    '.........#..........',
    '.........#..........',
    '....................',
    '....................',
    '.........#..........',
    '.........#..........',
    '.........#..........',
    '###..#########..####',
    '.........#..........',
    '.........#..........',
    '.........#..........',
    '....................',
    '....................',
    '.........#..........',
    '.........#..........',
    '.........#..........',
    '.........#..........',
  ],
};

/**
 * Snake head start cell; the body trails behind it, facing right -- or facing
 * up when `up` is set (body trailing below).
 */
export type StartDef = { x: number; y: number; up?: boolean };
/** Classic/Wrap: centre of the board heading up the long axis (15 cells of room). */
export const OPEN_START: StartDef = { x: 10, y: 15, up: true };
export const MAZE_STARTS: Record<MazeId, StartDef> = {
  box: { x: 5, y: 6 },
  tunnels: { x: 5, y: 3 },
  cross: { x: 5, y: 2 },
  spiral: { x: 5, y: 1 },
  rooms: { x: 5, y: 3 },
};

/** Numeric ids used on the UI thread. */
export const MODE_CLASSIC = 0;
export const MODE_WRAP = 1;
export const MODE_MAZE = 2;
export function modeNum(m: ModeId): number {
  return m === 'wrap' ? MODE_WRAP : m === 'maze' ? MODE_MAZE : MODE_CLASSIC;
}

/** The maze whose score unlocks `id` (null for the first one). */
export function previousMaze(id: MazeId): MazeId | null {
  const i = MAZE_IDS.indexOf(id);
  return i > 0 ? MAZE_IDS[i - 1] : null;
}

// ---------------------------------------------------------------- cosmetics
/**
 * Board themes. `ink` is the classic skin's colour on that theme (the LCD look
 * is dark pixels on a lime screen; it is our own palette, not a copy of any
 * phone's).
 */
export type ThemeDef = {
  bg: string; bgEdge: string; screen: string; grid: string; wall: string; wallHi: string;
  ink: string; inkHi: string; food: string; foodHi: string; bug: string; bugHi: string;
  hud: string; hudDim: string; frame: string; pixelGrid: boolean;
  /**
   * BitPlay look: the classic skin fades cyan -> purple along its length and
   * the food coin gets the brand gradient + a white B.
   */
  brand?: boolean;
};

export const THEMES: Record<string, ThemeDef> = {
  snake_theme_bitplay: {
    bg: '#0A0A1A', bgEdge: '#1E1B4B', screen: '#0D0D26', grid: '#14304A', wall: '#3B1A7A', wallHi: '#22D3EE',
    ink: '#22D3EE', inkHi: '#A78BFA', food: '#22D3EE', foodHi: '#A78BFA', bug: '#C084FC', bugHi: '#F5D0FE',
    hud: '#F8FAFC', hudDim: '#67E8F9', frame: '#2E1F6B', pixelGrid: true, brand: true,
  },
  snake_theme_lcd: {
    bg: '#0B1220', bgEdge: '#1B2A12', screen: '#A6C93A', grid: '#97B932', wall: '#2E3F14', wallHi: '#45591F',
    ink: '#1D2A0C', inkHi: '#34481A', food: '#1D2A0C', foodHi: '#5C7424', bug: '#3A1F0C', bugHi: '#7A3E16',
    hud: '#E7F5B8', hudDim: '#9DB36A', frame: '#3B4A1F', pixelGrid: true,
  },
  snake_theme_midnight: {
    bg: '#050816', bgEdge: '#121A3A', screen: '#0B1130', grid: '#131B44', wall: '#3B4A8C', wallHi: '#5B6BB5',
    ink: '#4ADE80', inkHi: '#86EFAC', food: '#22D3EE', foodHi: '#A5F3FC', bug: '#F472B6', bugHi: '#FBCFE8',
    hud: '#E2E8F0', hudDim: '#94A3B8', frame: '#26305A', pixelGrid: false,
  },
  snake_theme_sunset: {
    bg: '#1A0B1E', bgEdge: '#3B1530', screen: '#2B1338', grid: '#351846', wall: '#E2725B', wallHi: '#F4A261',
    ink: '#FDE68A', inkHi: '#FFF7CC', food: '#FB7185', foodHi: '#FECDD3', bug: '#A3E635', bugHi: '#ECFCCB',
    hud: '#FFE4E6', hudDim: '#F0A6B5', frame: '#5B2147', pixelGrid: false,
  },
};

/** Snake skins. `null` body means "use the theme's ink". */
export type SkinDef = { body: string | null; bodyAlt: string | null; glow: boolean; rainbow: boolean; eye: string; pupil: string };

export const SKINS: Record<string, SkinDef> = {
  snake_skin_classic: { body: null, bodyAlt: null, glow: false, rainbow: false, eye: '#F8FAFC', pupil: '#0B1020' },
  snake_skin_neon: { body: '#22D3EE', bodyAlt: '#A855F7', glow: true, rainbow: false, eye: '#FFFFFF', pupil: '#0B1020' },
  snake_skin_gold: { body: '#FACC15', bodyAlt: '#D97706', glow: false, rainbow: false, eye: '#FFFBEB', pupil: '#422006' },
  snake_skin_rainbow: { body: '#F87171', bodyAlt: '#60A5FA', glow: false, rainbow: true, eye: '#FFFFFF', pupil: '#0B1020' },
};

export const RAINBOW = ['#F87171', '#FB923C', '#FACC15', '#A3E635', '#4ADE80', '#2DD4BF', '#22D3EE', '#60A5FA', '#818CF8', '#C084FC', '#F472B6', '#FB7185'];

export function themeOf(id: string | null | undefined): ThemeDef {
  return (id && THEMES[id]) || THEMES[DEFAULT_THEME];
}
export function skinOf(id: string | null | undefined): SkinDef {
  return (id && SKINS[id]) || SKINS[DEFAULT_SKIN];
}
/** The colours a skin draws with on a theme (UI previews use this too). */
export function skinColors(skinId: string, themeId: string): { body: string; alt: string } {
  const s = skinOf(skinId);
  const t = themeOf(themeId);
  return { body: s.body || t.ink, alt: s.bodyAlt || t.inkHi };
}

/**
 * Whether a maze can be played: the first one always; others once the server
 * lists them as unlocked (bought or earned), or once the player's best in the
 * previous maze reaches the unlock score (shown right away, before the server
 * confirms it on the next /end).
 */
export function isMazeUnlocked(
  id: MazeId,
  unlocked: string[],
  bestMaze: Partial<Record<MazeId, number>>,
  mazes: MazeDef[] = DEFAULT_CONFIG.mazes,
): boolean {
  const prev = previousMaze(id);
  if (!prev) return true;
  if (unlocked.includes(id)) return true;
  const def = mazes.find(m => m.id === id);
  if (!def) return false;
  return def.unlockScore > 0 && (bestMaze[prev] || 0) >= def.unlockScore;
}
