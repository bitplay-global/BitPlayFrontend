/**
 * Bit Match: an original BitPlay match-3 puzzle. Swap neighbouring gems to
 * line up 3 or more of a kind; clear each level's goal within its moves.
 *
 * Rewards are Play Points only (the one shared balance, services/playPoints),
 * never GH/s, BTC or anything withdrawable, on both platforms. The server is
 * authoritative for every point value, price and unlock; the numbers here are
 * display defaults until /api/match/config answers.
 */

export const COLS = 8;
export const ROWS = 8;
export const CELLS = COLS * ROWS;

/** Gem kinds 0..5 (levels 1-10 use the first 5). Each has its own shape so colour is never the only cue. */
export const KIND_COUNT = 6;
export const GEM_NAMES = ['B-coin', 'Chip', 'Diamond', 'Block', 'Bolt', 'Hex'];

/** Special gems. */
export const SP_NONE = 0;
/** Clears its whole row. */
export const SP_ROW = 1;
/** Clears its whole column. */
export const SP_COL = 2;
/** Clears the 3x3 around it. */
export const SP_BOMB = 3;
/** Colourless: swapped with a gem, clears every gem of that kind. */
export const SP_PRISM = 4;

/** Kind value used by prisms (matches nothing). */
export const PRISM_KIND = 9;

export const SCORE_GEM = 20;
/** Bonus for each move left when a level is won. */
export const SCORE_MOVE_LEFT = 60;

/** Extra moves given by the video or a Play Points purchase. */
export const EXTRA_MOVES = 5;

/** Animation timings (ms). */
export const T_SWAP = 140;
export const T_CLEAR = 200;
export const T_FALL = 240;

export const MAX_LEVEL = 100;

export type GoalKind = 'score' | 'collect';
export type LevelDef = {
  level: number;
  moves: number;
  /** Score needed to win (all levels). Stars at 1x, 1.5x, 2x. */
  target: number;
  kinds: number;
  /** Optional "collect N gems of kind K" goal on top of the score. */
  collect: { kind: number; count: number } | null;
};

/** Deterministic level table (mirrored by the server's helpers/matchRules.js). */
export function levelDef(level: number): LevelDef {
  const n = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  const kinds = n <= 10 ? 5 : 6;
  const moves = 20 + (n % 5 === 0 ? 4 : 0) - Math.min(4, Math.floor(n / 20));
  // Tuned by simulation (median random-play score: ~5000 with 5 kinds / 20
  // moves, ~2900 with 6 kinds): levels 1-10 2500 -> 4480, then 2000 -> ~3600.
  const target = kinds === 5 ? 2500 + (n - 1) * 220 : 2000 + (n - 11) * 18;
  const collect = n >= 4 && n % 3 !== 0 ? { kind: n % kinds, count: Math.min(40, 12 + n) } : null;
  return { level: n, moves, target, kinds, collect };
}

export function starsFor(score: number, target: number): number {
  if (score >= target * 2) return 3;
  if (score >= target * 1.5) return 2;
  return score >= target ? 1 : 0;
}

/** Interstitials: at most once every N finished levels, on the player's tap. */
export const INTERSTITIAL_EVERY_GAMES = 3;
export const INTERSTITIAL_MIN_GAP_MS = 110_000;

// ---------------------------------------------------------------- cosmetics
export type ShopItem = { id: string; name: string; price: number };
export type Booster = ShopItem & { max: number };

export type GemTheme = {
  board: string; cell: string; cellAlt: string; frame: string;
  gems: string[];
  /** Highlight colour on each gem. */
  shine: string;
  glow: boolean;
};

export const THEMES: Record<string, GemTheme> = {
  match_theme_bitplay: {
    board: '#0B1026', cell: '#111833', cellAlt: '#141C3D', frame: '#22D3EE',
    gems: ['#22D3EE', '#A78BFA', '#F472B6', '#4ADE80', '#FACC15', '#FB923C'], shine: '#FFFFFF', glow: false,
  },
  match_theme_neon: {
    board: '#05050F', cell: '#0B0B1E', cellAlt: '#0F0F26', frame: '#E879F9',
    gems: ['#00F5FF', '#BF5AF2', '#FF2D95', '#39FF14', '#FFE600', '#FF7A00'], shine: '#FFFFFF', glow: true,
  },
  match_theme_gold: {
    board: '#1A1306', cell: '#241A08', cellAlt: '#2B200B', frame: '#FACC15',
    gems: ['#FDE68A', '#F59E0B', '#FCA5A5', '#A7F3D0', '#FFFBEB', '#FDBA74'], shine: '#FFFFFF', glow: false,
  },
  match_theme_ice: {
    board: '#0C1E33', cell: '#12304F', cellAlt: '#15385C', frame: '#BAE6FD',
    gems: ['#7DD3FC', '#C4B5FD', '#FBCFE8', '#99F6E4', '#E0F2FE', '#FED7AA'], shine: '#FFFFFF', glow: false,
  },
};
export const DEFAULT_THEME = 'match_theme_bitplay';
export const themeOf = (id: string): GemTheme => THEMES[id] || THEMES[DEFAULT_THEME];

export type MatchConfig = {
  enabled: boolean;
  /** Play Points for +EXTRA_MOVES moves during a level. */
  movesPrice: number;
  /** Extra-move purchases per level. */
  maxBoughtMoves: number;
  themes: ShopItem[];
  boosters: Booster[];
};

export const DEFAULT_CONFIG: MatchConfig = {
  enabled: true,
  movesPrice: 100,
  maxBoughtMoves: 2,
  themes: [
    { id: 'match_theme_bitplay', name: 'BitPlay', price: 0 },
    { id: 'match_theme_ice', name: 'Ice', price: 1500 },
    { id: 'match_theme_gold', name: 'Gold', price: 4000 },
    { id: 'match_theme_neon', name: 'Neon', price: 6000 },
  ],
  boosters: [
    { id: 'hammer', name: 'Hammer', price: 150, max: 20 },
    { id: 'shuffle', name: 'Shuffle', price: 100, max: 20 },
  ],
};

export const BOOSTER_INFO: Record<string, { icon: string; desc: string }> = {
  hammer: { icon: 'hammer', desc: 'Smash any one gem (specials go off)' },
  shuffle: { icon: 'shuffle-variant', desc: 'Mix up the board without using a move' },
};

export const MATCH_REWARD_LABEL = 'Play Points';
