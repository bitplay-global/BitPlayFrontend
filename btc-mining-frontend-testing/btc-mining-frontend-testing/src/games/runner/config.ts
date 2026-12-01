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
  { stage: 3, name: 'Dune Grid', durationSec: 60, speed: [16.5, 19], gap: [1.0, 0.9], kinds: ['hurdle', 'crate', 'gate'], doubleRow: 0.35, fullRow: 0.1, corridor: 0, mover: 0 },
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

/** One environment per stage; the final stage gets its own gold "core" look. */
export const THEMES: Theme[] = [
  { skyTop: '#1E3A8A', skyBottom: '#FB923C', road: '#1F2633', roadEdge: '#FBBF24', lane: '#FDE68A', accent: '#FBBF24', prop: '#27304A', propLit: '#FCD34D', crate: '#C2410C', crateTop: '#EA580C', stars: false },
  { skyTop: '#05071A', skyBottom: '#4C1D95', road: '#0E1324', roadEdge: '#22D3EE', lane: '#22D3EE', accent: '#F472B6', prop: '#1A1440', propLit: '#F472B6', crate: '#6D28D9', crateTop: '#8B5CF6', stars: true },
  { skyTop: '#9A3412', skyBottom: '#FCD34D', road: '#3B2A1E', roadEdge: '#F59E0B', lane: '#FDBA74', accent: '#F59E0B', prop: '#7C4A21', propLit: '#FDE68A', crate: '#92400E', crateTop: '#B45309', stars: false },
  { skyTop: '#0C4A6E', skyBottom: '#BAE6FD', road: '#1E2B3C', roadEdge: '#E0F2FE', lane: '#BAE6FD', accent: '#38BDF8', prop: '#33506B', propLit: '#E0F2FE', crate: '#0369A1', crateTop: '#0EA5E9', stars: false },
  { skyTop: '#1C0606', skyBottom: '#B91C1C', road: '#1C1514', roadEdge: '#F97316', lane: '#FB923C', accent: '#F97316', prop: '#3A1210', propLit: '#FB923C', crate: '#7F1D1D', crateTop: '#B91C1C', stars: false },
  { skyTop: '#000000', skyBottom: '#312E81', road: '#0B0B18', roadEdge: '#FACC15', lane: '#FACC15', accent: '#FACC15', prop: '#17153A', propLit: '#FACC15', crate: '#3F3A8C', crateTop: '#6366F1', stars: true },
];

/** Runner outfits: skin, hair, jacket (top + shade), shorts, shoes, accent stripes. */
export type Skin = { skin: string; hair: string; top: string; topDark: string; bottom: string; shoe: string; sole: string; accent: string };

export const SKINS: Record<string, Skin> = {
  char_bit: { skin: '#C68A5E', hair: '#1F1611', top: '#0EA5E9', topDark: '#0369A1', bottom: '#1E293B', shoe: '#F8FAFC', sole: '#22D3EE', accent: '#F8FAFC' },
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
