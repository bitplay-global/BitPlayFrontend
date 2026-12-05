/**
 * Bit Chase: constants, offline defaults and maze layouts.
 *
 * An original maze-chase game in BitPlay branding: the player is a BitPlay
 * "B" coin, the chasers are boxy Glitch bots, and the five mazes below are
 * our own designs.
 *
 * Rewards are Play Points only (the shared balance in services/playPoints),
 * never GH/s, BTC or anything withdrawable, identical on iOS and Android.
 * The server is authoritative for every point value, price and unlock; the
 * values here mirror GET /api/chase/config so the game works offline.
 *
 * This module must stay free of React Native / Skia imports: the pure rules
 * (rules.ts) and the jest tests import it.
 */

/** Exactly as listed in GameZoneScreen's ALL_GAMES. */
export const CHASE_GAME_NAME = 'Bit Chase';
export const CHASE_REWARD_LABEL = 'Earn Play Points';

export const COLS = 21;
export const ROWS = 25;
export const CELLS = COLS * ROWS;

// ---------------------------------------------------------------- tuning
/** Player speed in cells/s: 6.5 at level 1, +4% per level, capped. */
export const PLAYER_SPEED = 6.5;
export const SPEED_GROWTH = 1.04;
export const PLAYER_SPEED_MAX = 9;
/** Bot speed as a share of the player's: 0.88 at level 1, +2.5% per level, max 1.0. */
export const BOT_FACTOR = 0.88;
export const BOT_FACTOR_STEP = 0.025;
export const BOT_FACTOR_MAX = 1.0;
/** Bot speed multipliers. */
export const TUNNEL_FACTOR = 0.5;
export const VULNERABLE_FACTOR = 0.6;
export const RETURN_FACTOR = 2.2;
export const PEN_FACTOR = 0.55;

/** Vulnerable window: 7s at level 1, -0.5s per level, never under 3s. */
export const VULN_MS = 7000;
export const VULN_STEP_MS = 500;
export const VULN_MIN_MS = 3000;
/** Bots flicker during the last stretch of the window. */
export const VULN_WARN_MS = 2000;

/** Scatter / chase phases (repeat for the whole level). */
export const SCATTER_MS = 7000;
export const CHASE_MS = 20000;

/** A swipe toward a wall is remembered this long and taken at the next opening. */
export const TURN_BUFFER_MS = 250;
/** "Ready" pause at the start of every life / level. */
export const READY_MS = 2500;
/** Resuming from pause or after the extra-life video. */
export const RESUME_READY_MS = 1500;
export const CONTINUE_READY_MS = 3000;
/** Glitch-out animation after being caught. */
export const CAUGHT_MS = 1500;
/** Level-clear celebration. */
export const CLEAR_MS = 2200;
/** Collision radius in cells (centre to centre). */
export const HIT_DIST = 0.62;

export const START_LIVES = 3;
/** Most lives a game can start with (base + both life upgrades); the HUD draws up to this many. */
export const MAX_START_LIVES = 5;

/** Scoring. */
export const SCORE_BIT = 10;
export const SCORE_POWER = 50;
/** Catching bots within one power window: 200, 400, 800, 1600. */
export const SCORE_BOT = 200;
export const SCORE_LEVEL = 500;

/** Bot targeting. */
export const LAG_AHEAD = 4;
export const BUG_RANGE = 8;
export const SPAM_RETARGET_MS = 3000;
/** Bots leave the pen one by one (ms of play in the current life). */
export const RELEASE_MS = [0, 1000, 4000, 7000];

/** Interstitials: at most once every N finished games, on the player's tap. */
export const INTERSTITIAL_EVERY_GAMES = 3;
export const INTERSTITIAL_MIN_GAP_MS = 110_000;

// ---------------------------------------------------------------- mazes
export type MazeId = 'grid' | 'circuit' | 'vault' | 'orbit' | 'core';
export const MAZE_IDS: MazeId[] = ['grid', 'circuit', 'vault', 'orbit', 'core'];

export type MazeDef = { id: MazeId; name: string; unlockLevel: number; price: number };
export type ShopItem = { id: string; name: string; price: number };
/** Permanent upgrade: +`lives` starting lives, bought after `requires`. */
export type LifeUpgrade = ShopItem & { lives: number; requires: string | null };

export type ChaseConfig = {
  enabled: boolean;
  pointsPerScore: number;
  bestBonus: number;
  maxPointsPerGame: number;
  /** Lives every game starts with before upgrades. */
  baseLives: number;
  /** Play Points for one extra life during a game. */
  lifePrice: number;
  /** Extra lives that can be bought per game. */
  maxBoughtLives: number;
  upgrades: LifeUpgrade[];
  mazes: MazeDef[];
  skins: ShopItem[];
  themes: ShopItem[];
};

export const DEFAULT_CONFIG: ChaseConfig = {
  enabled: true,
  pointsPerScore: 100,
  bestBonus: 20,
  maxPointsPerGame: 150,
  baseLives: START_LIVES,
  lifePrice: 100,
  maxBoughtLives: 2,
  upgrades: [
    { id: 'chase_life_1', name: '+1 starting life', price: 3000, lives: 1, requires: null },
    { id: 'chase_life_2', name: '+1 starting life', price: 8000, lives: 1, requires: 'chase_life_1' },
  ],
  mazes: [
    { id: 'grid', name: 'Grid', unlockLevel: 0, price: 0 },
    { id: 'circuit', name: 'Circuit', unlockLevel: 3, price: 1000 },
    { id: 'vault', name: 'Vault', unlockLevel: 3, price: 2000 },
    { id: 'orbit', name: 'Orbit', unlockLevel: 3, price: 3000 },
    { id: 'core', name: 'Core', unlockLevel: 3, price: 5000 },
  ],
  skins: [
    { id: 'chase_skin_bitplay', name: 'BitPlay', price: 0 },
    { id: 'chase_skin_gold', name: 'Gold', price: 2000 },
    { id: 'chase_skin_neon', name: 'Neon', price: 4000 },
    { id: 'chase_skin_prism', name: 'Prism', price: 9000 },
  ],
  themes: [
    { id: 'chase_theme_bitplay', name: 'BitPlay', price: 0 },
    { id: 'chase_theme_retro', name: 'Retro', price: 0 },
    { id: 'chase_theme_matrix', name: 'Matrix', price: 2500 },
    { id: 'chase_theme_sunset', name: 'Sunset', price: 2500 },
  ],
};

export const DEFAULT_SKIN = 'chase_skin_bitplay';
export const DEFAULT_THEME = 'chase_theme_bitplay';
/** Free items: always owned (mirrors the server's FREE_ITEMS). */
export const FREE_ITEMS = [DEFAULT_SKIN, DEFAULT_THEME, 'chase_theme_retro'];

/**
 * Maze layouts, COLS x ROWS:
 *   '#' wall, '.' bit, 'o' power core, ' ' empty corridor (no bit),
 *   '-' pen door (bots only).
 * A row whose first and last cells are open is a wrap-around tunnel.
 * The "server rack" pen is the same in every maze: interior PEN_X0..PEN_X1 x
 * PEN_Y0..PEN_Y1, door at (DOOR_X, DOOR_Y), and a corridor ring around it.
 * __tests__/chaseMazes.test.ts checks every rule: size, left/right symmetry,
 * connectivity, no dead ends, 4 power cores, fewer than 400 bits, a tunnel.
 */
export const MAZE_LAYOUTS: Record<MazeId, string[]> = {
  grid: [
    '#####################',
    '#o.................o#',
    '#.##.##.##.##.##.##.#',
    '#.##.##.##.##.##.##.#',
    '#...................#',
    '#.##.##.##.##.##.##.#',
    '#.##.##.##.##.##.##.#',
    '#...................#',
    '#.##.#.###.###.#.##.#',
    '#...................#',
    '####.#.###-###.#.####',
    '####.#.#     #.#.####',
    '    ...#     #...    ',
    '####.#.#     #.#.####',
    '####.#.#######.#.####',
    '#...................#',
    '#.##.#.###.###.#.##.#',
    '#...................#',
    '#.##.##.##.##.##.##.#',
    '#.##.##.##.##.##.##.#',
    '#...................#',
    '#.##.##.##.##.##.##.#',
    '#.##.##.##.##.##.##.#',
    '#o.................o#',
    '#####################',
  ],
  circuit: [
    '#####################',
    '#o...#.........#...o#',
    '#.##.#.###.###.#.##.#',
    '   ...............   ',
    '#.####.##.#.##.####.#',
    '#......#.....#......#',
    '###.####.###.####.###',
    '#...##....#....##...#',
    '#.#.##.##.#.##.##.#.#',
    '#.#.##.........##.#.#',
    '#.#.##.###-###.##.#.#',
    '#.#....#     #....#.#',
    '#.####.#     #.####.#',
    '#.#....#     #....#.#',
    '#.#.##.#######.##.#.#',
    '#.#.##.........##.#.#',
    '#.#.##.##.#.##.##.#.#',
    '#...##....#....##...#',
    '###.####.###.####.###',
    '#......#.....#......#',
    '#.####.##.#.##.####.#',
    '   ...............   ',
    '#.##.#.###.###.#.##.#',
    '#o...#.........#...o#',
    '#####################',
  ],
  vault: [
    '#####################',
    '#o.................o#',
    '#.#####.#####.#####.#',
    '#.#...............#.#',
    '#.#.#############.#.#',
    '#.#.#############.#.#',
    '#...................#',
    '#.#.######.######.#.#',
    '#.#.######.######.#.#',
    '#.#.##.........##.#.#',
    '#.#.##.###-###.##.#.#',
    '#.#.##.#     #.##.#.#',
    '   ....#     #....   ',
    '#.#.##.#     #.##.#.#',
    '#.#.##.#######.##.#.#',
    '#.#.##.........##.#.#',
    '#.#.######.######.#.#',
    '#.#.######.######.#.#',
    '#...................#',
    '#.#.#############.#.#',
    '#.#.#############.#.#',
    '#.#...............#.#',
    '#.#####.#####.#####.#',
    '#o.................o#',
    '#####################',
  ],
  orbit: [
    '#####################',
    '###...............###',
    '##..######.######..##',
    '#..#######.#######..#',
    '#o########.########o#',
    '#.#####.......#####.#',
    '#.####..##.##..####.#',
    '#.###..###.###..###.#',
    '#.##..####.####..##.#',
    '#.##.#.........#.##.#',
    '#.##.#.###-###.#.##.#',
    '#.##.#.#     #.#.##.#',
    '   ....#     #....   ',
    '#.##.#.#     #.#.##.#',
    '#.##.#.#######.#.##.#',
    '#.##.#.........#.##.#',
    '#.##..####.####..##.#',
    '#.###..###.###..###.#',
    '#.####..##.##..####.#',
    '#.#####.......#####.#',
    '#o########.########o#',
    '#..#######.#######..#',
    '##..######.######..##',
    '###...............###',
    '#####################',
  ],
  core: [
    '#####################',
    '#o.................o#',
    '#.########.########.#',
    '#.########.########.#',
    '#.#...............#.#',
    '#.#.#.#########.#.#.#',
    '#.#.#..#######..#.#.#',
    '#...##..#####..##...#',
    '#.#.###.#####.###.#.#',
    '#.#.##.........##.#.#',
    '#.#.##.###-###.##.#.#',
    '#.#.##.#     #.##.#.#',
    '   ....#     #....   ',
    '#.#.##.#     #.##.#.#',
    '#.#.##.#######.##.#.#',
    '#.#.##.........##.#.#',
    '#.#.###.#####.###.#.#',
    '#...##..#####..##...#',
    '#.#.#..#######..#.#.#',
    '#.#.#.#########.#.#.#',
    '#.#...............#.#',
    '#.########.########.#',
    '#.########.########.#',
    '#o.................o#',
    '#####################',
  ],
};

export const PEN_X0 = 8;
export const PEN_X1 = 12;
export const PEN_Y0 = 11;
export const PEN_Y1 = 13;
export const DOOR_X = 10;
export const DOOR_Y = 10;
/** The corridor cell just outside the door, where bots enter play. */
export const EXIT_X = 10;
export const EXIT_Y = 9;

/** Player start cell per maze (a corridor cell below the pen). */
export const PLAYER_STARTS: Record<MazeId, { x: number; y: number }> = {
  grid: { x: 10, y: 17 },
  circuit: { x: 10, y: 19 },
  vault: { x: 10, y: 18 },
  orbit: { x: 10, y: 19 },
  core: { x: 10, y: 20 },
};

// ---------------------------------------------------------------- bots
export const BOT_NAMES = ['Byte', 'Lag', 'Bug', 'Spam'];
/** Crimson, amber, lime, violet. */
export const BOT_COLORS = ['#F43F5E', '#F59E0B', '#84CC16', '#8B5CF6'];
/** Start cells: Byte waits outside the door, the others inside the pen. */
export const BOT_STARTS = [
  { x: EXIT_X, y: EXIT_Y },
  { x: 10, y: 12 },
  { x: 9, y: 12 },
  { x: 11, y: 12 },
];
/** Scatter targets (home corners; may lie outside the board). */
export const BOT_HOMES = [
  { x: COLS - 2, y: -1 },
  { x: 1, y: -1 },
  { x: 1, y: ROWS },
  { x: COLS - 2, y: ROWS },
];

/** The maze whose level unlocks `id` (null for the first one). */
export function previousMaze(id: MazeId): MazeId | null {
  const i = MAZE_IDS.indexOf(id);
  return i > 0 ? MAZE_IDS[i - 1] : null;
}

/**
 * Whether a maze can be played: the first one always; others once the server
 * lists them as unlocked (bought or earned), or once the player's best level
 * in the previous maze reaches the unlock level (shown right away, before the
 * server confirms it on the next /end).
 */
export function isMazeUnlocked(
  id: MazeId,
  unlocked: string[],
  bestLevel: Partial<Record<MazeId, number>>,
  mazes: MazeDef[] = DEFAULT_CONFIG.mazes,
): boolean {
  const prev = previousMaze(id);
  if (!prev) return true;
  if (unlocked.includes(id)) return true;
  const def = mazes.find(m => m.id === id);
  if (!def) return false;
  return def.unlockLevel > 0 && (bestLevel[prev] || 0) >= def.unlockLevel;
}

// ---------------------------------------------------------------- cosmetics
/**
 * Board themes. `pixel` draws square bits and blocky walls (Retro, Matrix).
 */
export type ThemeDef = {
  bg: string; board: string; wall: string; wallEdge: string; wallGlow: string;
  bit: string; power: string; powerHi: string; door: string;
  hud: string; hudDim: string; frame: string; pixel: boolean;
  /** BitPlay look: gradient power cores, cyan neon edge. */
  brand?: boolean;
};

export const THEMES: Record<string, ThemeDef> = {
  chase_theme_bitplay: {
    bg: '#0A0A1A', board: '#0B0B24', wall: '#2A1C6E', wallEdge: '#22D3EE', wallGlow: '#6366F1',
    bit: '#22D3EE', power: '#22D3EE', powerHi: '#A78BFA', door: '#A78BFA',
    hud: '#F8FAFC', hudDim: '#67E8F9', frame: '#1E1B4B', pixel: false, brand: true,
  },
  chase_theme_retro: {
    bg: '#06060C', board: '#000000', wall: '#1D2B53', wallEdge: '#FFF1E8', wallGlow: '#29ADFF',
    bit: '#FFCCAA', power: '#FF77A8', powerHi: '#FFF1E8', door: '#FF77A8',
    hud: '#FFF1E8', hudDim: '#C2C3C7', frame: '#1D2B53', pixel: true,
  },
  chase_theme_matrix: {
    bg: '#000400', board: '#000A02', wall: '#022B0E', wallEdge: '#22C55E', wallGlow: '#16A34A',
    bit: '#4ADE80', power: '#86EFAC', powerHi: '#F0FDF4', door: '#22C55E',
    hud: '#DCFCE7', hudDim: '#4ADE80', frame: '#052E16', pixel: true,
  },
  chase_theme_sunset: {
    bg: '#1A0B1E', board: '#2B1338', wall: '#7C2D4F', wallEdge: '#F4A261', wallGlow: '#E2725B',
    bit: '#FDE68A', power: '#FB7185', powerHi: '#FDE68A', door: '#F4A261',
    hud: '#FFE4E6', hudDim: '#F0A6B5', frame: '#5B2147', pixel: false,
  },
};

/**
 * Player coin skins. `face`/`faceAlt` fill the disc (a gradient when both
 * are set), `mark` is the B, `rim` the outline.
 */
export type SkinDef = { face: string; faceAlt: string; mark: string; rim: string; glow: boolean; prism: boolean };

export const SKINS: Record<string, SkinDef> = {
  chase_skin_bitplay: { face: '#22D3EE', faceAlt: '#A78BFA', mark: '#FFFFFF', rim: '#E0F2FE', glow: false, prism: false },
  chase_skin_gold: { face: '#FDE047', faceAlt: '#D97706', mark: '#422006', rim: '#FEF3C7', glow: false, prism: false },
  chase_skin_neon: { face: '#0B1026', faceAlt: '#0B1026', mark: '#22D3EE', rim: '#22D3EE', glow: true, prism: false },
  chase_skin_prism: { face: '#F472B6', faceAlt: '#60A5FA', mark: '#FFFFFF', rim: '#FFFFFF', glow: true, prism: true },
};

export const PRISM = ['#F87171', '#FB923C', '#FACC15', '#4ADE80', '#22D3EE', '#60A5FA', '#A78BFA', '#F472B6'];

export function themeOf(id: string | null | undefined): ThemeDef {
  return (id && THEMES[id]) || THEMES[DEFAULT_THEME];
}
export function skinOf(id: string | null | undefined): SkinDef {
  return (id && SKINS[id]) || SKINS[DEFAULT_SKIN];
}
