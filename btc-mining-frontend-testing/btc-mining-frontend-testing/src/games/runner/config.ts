/**
 * Bit Runner: game constants.
 *
 * Rewards are Play Points only (cosmetics, power-ups, leaderboard), the same
 * balance every Game Zone game pays (services/playPoints.ts). They are
 * never GH/s, BTC or anything withdrawable, on either platform -- that is what
 * keeps the game inside App Store 3.1.5(v) and identical on iOS and Android.
 * The server is authoritative for every point value and price; the numbers
 * here are display defaults until /runner/config answers.
 */

export const STAGE_COUNT = 6;

export type StageDef = {
  stage: number;
  name: string;
  durationSec: number;
  /** Run speed in m/s at the start and end of the stage. */
  speed: [number, number];
  /** Seconds between obstacle rows (lower = denser). */
  gap: [number, number];
  /** Obstacle kinds that may appear. */
  kinds: ObstacleKind[];
  /** Chance a row blocks two lanes. */
  doubleRow: number;
  /** Chance of a full-width jump/slide row. */
  fullRow: number;
  /** Chance a row starts a closed-lane corridor. */
  corridor: number;
  /** Chance an obstacle is a lane-sweeper. */
  mover: number;
};

export type ObstacleKind = 'hurdle' | 'gate' | 'crate' | 'laser' | 'sweeper';

export const STAGES: StageDef[] = [
  { stage: 1, name: 'Dawn Boulevard', durationSec: 60, speed: [12, 14], gap: [1.35, 1.15], kinds: ['hurdle', 'crate'], doubleRow: 0.08, fullRow: 0, corridor: 0, mover: 0 },
  { stage: 2, name: 'Neon Nights', durationSec: 60, speed: [14, 16.5], gap: [1.15, 1.0], kinds: ['hurdle', 'crate', 'gate'], doubleRow: 0.25, fullRow: 0.06, corridor: 0, mover: 0 },
  { stage: 3, name: 'Circuit Grid', durationSec: 60, speed: [16.5, 19], gap: [1.0, 0.9], kinds: ['hurdle', 'crate', 'gate'], doubleRow: 0.35, fullRow: 0.1, corridor: 0, mover: 0 },
  { stage: 4, name: 'Frost Line', durationSec: 60, speed: [18.5, 21], gap: [0.95, 0.85], kinds: ['hurdle', 'crate', 'gate', 'laser'], doubleRow: 0.4, fullRow: 0.12, corridor: 0.12, mover: 0 },
  { stage: 5, name: 'Magma Run', durationSec: 60, speed: [21, 23.5], gap: [0.88, 0.78], kinds: ['hurdle', 'crate', 'gate', 'laser', 'sweeper'], doubleRow: 0.45, fullRow: 0.14, corridor: 0.12, mover: 0.14 },
  { stage: 6, name: 'The Core', durationSec: 75, speed: [24, 27], gap: [0.8, 0.7], kinds: ['hurdle', 'crate', 'gate', 'laser', 'sweeper'], doubleRow: 0.5, fullRow: 0.16, corridor: 0.15, mover: 0.2 },
];

export type Theme = {
  skyTop: string;
  skyBottom: string;
  road: string;
  roadEdge: string;
  lane: string;
  accent: string;
  prop: string;
  propLit: string;
  crate: string;
  crateTop: string;
  stars: boolean;
};

/**
 * One environment per stage, all in the BitPlay palette (navy/indigo with the
 * cyan #22D3EE -> purple #A78BFA brand gradient): each stage leans on a
 * different part of it so the six still feel distinct.
 */
export const THEMES: Theme[] = [
  // 1 Dawn Boulevard: violet dawn, cyan neon
  { skyTop: '#0B1033', skyBottom: '#6D5BD0', road: '#161A33', roadEdge: '#22D3EE', lane: '#A5F3FC', accent: '#22D3EE', prop: '#1B1F4A', propLit: '#67E8F9', crate: '#7C3AED', crateTop: '#A78BFA', stars: false },
  // 2 Neon Nights: deep night, purple-led
  { skyTop: '#05071A', skyBottom: '#4C1D95', road: '#0E1324', roadEdge: '#22D3EE', lane: '#22D3EE', accent: '#A78BFA', prop: '#1A1440', propLit: '#C4B5FD', crate: '#5B21B6', crateTop: '#8B5CF6', stars: true },
  // 3 Circuit Grid: indigo sky over a bright cyan horizon
  { skyTop: '#1E1B4B', skyBottom: '#0891B2', road: '#1A1836', roadEdge: '#A78BFA', lane: '#C4B5FD', accent: '#67E8F9', prop: '#2E2A6B', propLit: '#A5F3FC', crate: '#4338CA', crateTop: '#818CF8', stars: false },
  // 4 Frost Line: icy cyan
  { skyTop: '#0C2A4A', skyBottom: '#67E8F9', road: '#13223A', roadEdge: '#E0F2FE', lane: '#BAE6FD', accent: '#22D3EE', prop: '#1F3A5F', propLit: '#E0F2FE', crate: '#0E7490', crateTop: '#22D3EE', stars: false },
  // 5 Magma Run: hot magenta-violet
  { skyTop: '#1A0B2E', skyBottom: '#A21CAF', road: '#150F24', roadEdge: '#E879F9', lane: '#F0ABFC', accent: '#D946EF', prop: '#2A1240', propLit: '#F0ABFC', crate: '#86198F', crateTop: '#C026D3', stars: false },
  // 6 The Core: black-to-indigo, full brand gradient
  { skyTop: '#000000', skyBottom: '#312E81', road: '#0B0B18', roadEdge: '#22D3EE', lane: '#A78BFA', accent: '#A78BFA', prop: '#17153A', propLit: '#22D3EE', crate: '#3F3A8C', crateTop: '#6366F1', stars: true },
];

/** Runner outfits: skin, hair, jacket (top + shade), shorts, shoes, accent stripes. */
export type Skin = { skin: string; hair: string; top: string; topDark: string; bottom: string; shoe: string; sole: string; accent: string };

export const SKINS: Record<string, Skin> = {
  char_bit: { skin: '#C68A5E', hair: '#1F1611', top: '#22D3EE', topDark: '#7C3AED', bottom: '#1E1B4B', shoe: '#F8FAFC', sole: '#A78BFA', accent: '#F8FAFC' },
  char_nova: { skin: '#F1C7A0', hair: '#7C2D12', top: '#DB2777', topDark: '#9D174D', bottom: '#312E81', shoe: '#F9A8D4', sole: '#FFFFFF', accent: '#FDE68A' },
  char_volt: { skin: '#8D5524', hair: '#0B0B0B', top: '#18181B', topDark: '#09090B', bottom: '#27272A', shoe: '#FACC15', sole: '#18181B', accent: '#FACC15' },
  char_aurum: { skin: '#E0AC69', hair: '#3F2A14', top: '#D97706', topDark: '#92400E', bottom: '#FEF3C7', shoe: '#FFFFFF', sole: '#F59E0B', accent: '#FEF3C7' },
};

/** Trail particle colours; empty = no trail. */
export const TRAILS: Record<string, string[]> = {
  trail_none: [],
  trail_spark: ['#E0F2FE', '#7DD3FC', '#FFFFFF'],
  trail_flame: ['#FDE047', '#FB923C', '#EF4444'],
  trail_prism: ['#F472B6', '#A78BFA', '#38BDF8', '#4ADE80', '#FACC15'],
};

export type ShopItem = { id: string; name: string; price: number; max?: number };

export type RunnerConfig = {
  enabled: boolean;
  stages: { stage: number; durationSec: number; points: number }[];
  coinPoints: number;
  boxPoints: number;
  maxCoinsPerStage: number;
  maxBoxesPerStage: number;
  streakBonusPerDay: number;
  streakBonusMax: number;
  shop: { characters: ShopItem[]; trails: ShopItem[]; powerups: ShopItem[] };
  billboards: Record<string, Billboard | null>;
};

export type Billboard = {
  id: string;
  brandName: string;
  imageUrl?: string | null;
  logoUrl?: string | null;
  targetUrl: string;
  /** Bundled creative (require'd asset) for the house fallback brand. */
  localImage?: number;
  /** House fallback: not a server billboard, so no analytics events are sent. */
  house?: boolean;
};

/**
 * Fallback brand shown on stages that have no paid billboard from the server
 * (and offline). Bundled so it renders instantly with no network.
 */
export const FALLBACK_BILLBOARD: Billboard = {
  id: 'house_thecaphevietnam',
  brandName: 'The Caphe Vietnam',
  targetUrl: 'https://thecaphevietnam.com/',
  localImage: require('../../assets/images/runner/billboard_thecaphevietnam.jpg'),
  house: true,
};

export const DEFAULT_CONFIG: RunnerConfig = {
  enabled: true,
  stages: STAGES.map((s, i) => ({ stage: s.stage, durationSec: s.durationSec, points: i === 5 ? 50 : 20 })),
  coinPoints: 1,
  boxPoints: 10,
  maxCoinsPerStage: 90,
  maxBoxesPerStage: 3,
  streakBonusPerDay: 0.1,
  streakBonusMax: 0.5,
  shop: {
    characters: [
      { id: 'char_bit', name: 'Bit', price: 0 },
      { id: 'char_nova', name: 'Nova', price: 2000 },
      { id: 'char_volt', name: 'Volt', price: 5000 },
      { id: 'char_aurum', name: 'Aurum', price: 12000 },
    ],
    trails: [
      { id: 'trail_none', name: 'None', price: 0 },
      { id: 'trail_spark', name: 'Spark', price: 1000 },
      { id: 'trail_flame', name: 'Flame', price: 3000 },
      { id: 'trail_prism', name: 'Prism', price: 7000 },
    ],
    powerups: [
      { id: 'magnet', name: 'Magnet', price: 150, max: 20 },
      { id: 'shield', name: 'Shield', price: 250, max: 20 },
      { id: 'headstart', name: 'Head Start', price: 300, max: 20 },
      { id: 'revive', name: 'Revive', price: 400, max: 20 },
    ],
  },
  billboards: {},
};

export const POWERUP_INFO: Record<string, { icon: string; color: string; desc: string }> = {
  magnet: { icon: 'magnet', color: '#F472B6', desc: 'Pulls in nearby chips for the first 15s of every stage' },
  shield: { icon: 'shield-half-full', color: '#38BDF8', desc: 'Survive one crash' },
  headstart: { icon: 'rocket-launch', color: '#FACC15', desc: 'Blast through the first 20s of Stage 1' },
  revive: { icon: 'heart-pulse', color: '#4ADE80', desc: 'Keep running after a crash' },
};

/** Interstitials only at these stage breaks (after stage N), ~2 min apart. */
export const INTERSTITIAL_AFTER_STAGES = new Set([1, 3, 5]);
/** AdMob frequency guard on the app side. */
export const INTERSTITIAL_MIN_GAP_MS = 110_000;
/** Revives per run: items or one optional video. */
export const MAX_REVIVES = 2;
export const HEADSTART_SEC = 20;
export const MAGNET_SEC = 15;
