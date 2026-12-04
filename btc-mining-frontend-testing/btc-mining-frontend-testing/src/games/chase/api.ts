import { SERVER_BASE_URL, getMobileSecurityHeaders } from '../../config/api';
import { setPlayPointsBalance } from '../../services/playPoints';
import { ChaseConfig, DEFAULT_CONFIG, START_LIVES, DEFAULT_SKIN, DEFAULT_THEME, FREE_ITEMS, MAZE_IDS, MazeId, ShopItem } from './config';

/**
 * Bit Chase backend (base `${SERVER_BASE_URL}/api/chase`). Points are the
 * shared Play Points balance: every balance the server returns is published to
 * services/playPoints so Game Zone and the other games show the same number.
 */

export type PerMaze = Record<MazeId, number>;

export type ChaseProfile = {
  points: number;
  best: PerMaze;
  bestLevel: PerMaze;
  owned: string[];
  equipped: { skin: string; theme: string };
  unlockedMazes: string[];
  gamesPlayed: number;
};

const zeroMazes = (): PerMaze => ({ grid: 0, circuit: 0, vault: 0, orbit: 0, core: 0 });

export const EMPTY_PROFILE: ChaseProfile = {
  points: 0,
  best: zeroMazes(),
  bestLevel: zeroMazes(),
  owned: [...FREE_ITEMS],
  equipped: { skin: DEFAULT_SKIN, theme: DEFAULT_THEME },
  unlockedMazes: ['grid'],
  gamesPlayed: 0,
};

export type EndResult = {
  granted: number;
  balance: number | null;
  best: number | null;
  isBest: boolean;
  bestLevel: number | null;
  reason: string | null;
  unlocked: string[];
  /** Points the score asked for before caps. */
  asked: number;
  streakBonus: { points: number; streakDays: number } | null;
  /** The server had already settled this session (a retried /end). */
  duplicate: boolean;
};

export type EndBody = {
  score: number; bits: number; powers: number; bots: number; levelsCleared: number; level: number;
  durationMs: number; livesUsed: number; extraLife: boolean;
};

/**
 * The /end body for a finished game. The server rejects `extraLife: true`
 * unless /continue succeeded for the session, and checks
 * livesUsed <= START_LIVES + (extraLife ? 1 : 0). An extra life the player
 * earned but the server never confirmed is therefore reported as no extra
 * life, with livesUsed capped at START_LIVES.
 */
export function endPayload(s: EndBody, continueConfirmed: boolean): EndBody {
  const extra = !!s.extraLife && continueConfirmed;
  const lives = Math.max(0, Math.round(s.livesUsed));
  return { ...s, extraLife: extra, livesUsed: extra ? Math.min(lives, START_LIVES + 1) : Math.min(lives, START_LIVES) };
}

export type LbRow = { rank: number; name: string; score: number; level: number };
export type LbMe = { rank: number | null; score: number; level: number } | null;

const TIMEOUT_MS = 10_000;

async function call<T = any>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${SERVER_BASE_URL}/api/chase${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...getMobileSecurityHeaders() },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      const err: any = new Error(data?.message || `Request failed (${res.status})`);
      err.status = res.status;
      // e.g. MAZE_LOCKED (403), SESSION_EXPIRED (410), CONTINUE_USED (409), ALREADY_OWNED (409), INSUFFICIENT_POINTS (400)
      err.code = data?.code || data?.error || null;
      throw err;
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

const num = (v: any, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
/** Count fields the server checks must be safe non-negative integers. */
const int = (v: any) => {
  const n = Math.round(num(v));
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};
const strList = (v: any, d: string[]) => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : d);

function perMaze(v: any): PerMaze {
  const out = zeroMazes();
  const m = v && typeof v === 'object' ? v : {};
  MAZE_IDS.forEach(id => { out[id] = num(m[id]); });
  return out;
}

export function normProfile(p: any): ChaseProfile {
  if (!p || typeof p !== 'object') return EMPTY_PROFILE;
  if (p.points != null) setPlayPointsBalance(p.points);
  const owned = strList(p.owned, EMPTY_PROFILE.owned);
  return {
    points: num(p.points),
    best: perMaze(p.best),
    bestLevel: perMaze(p.bestLevel),
    owned: Array.from(new Set([...FREE_ITEMS, ...owned])),
    equipped: {
      skin: typeof p.equipped?.skin === 'string' ? p.equipped.skin : DEFAULT_SKIN,
      theme: typeof p.equipped?.theme === 'string' ? p.equipped.theme : DEFAULT_THEME,
    },
    unlockedMazes: Array.from(new Set(['grid', ...strList(p.unlockedMazes, []).map(m => m.replace(/^maze_/, ''))])),
    gamesPlayed: num(p.gamesPlayed),
  };
}

function normItems(v: any, d: ShopItem[]): ShopItem[] {
  if (!Array.isArray(v) || v.length === 0) return d;
  const out = v
    .filter(i => i && typeof i.id === 'string')
    .map(i => ({ id: String(i.id), name: String(i.name || i.id), price: Math.max(0, num(i.price)) }));
  return out.length ? out : d;
}

export function normConfig(c: any): ChaseConfig {
  if (!c || typeof c !== 'object') return DEFAULT_CONFIG;
  const mazes = Array.isArray(c.mazes)
    ? DEFAULT_CONFIG.mazes.map(def => {
      const s = c.mazes.find((m: any) => m && m.id === def.id);
      // Only layouts the app ships can be played; the server sets names/prices.
      return s ? { id: def.id, name: String(s.name || def.name), unlockLevel: num(s.unlockLevel, def.unlockLevel), price: num(s.price, def.price) } : def;
    })
    : DEFAULT_CONFIG.mazes;
  return {
    enabled: c.enabled !== false,
    pointsPerScore: num(c.pointsPerScore, DEFAULT_CONFIG.pointsPerScore),
    bestBonus: num(c.bestBonus, DEFAULT_CONFIG.bestBonus),
    maxPointsPerGame: num(c.maxPointsPerGame, DEFAULT_CONFIG.maxPointsPerGame),
    mazes,
    skins: normItems(c.skins, DEFAULT_CONFIG.skins),
    themes: normItems(c.themes, DEFAULT_CONFIG.themes),
  };
}

/** Seed from the server (number or string) to a 32-bit int. */
export function seedFrom(v: any): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v | 0;
  const s = String(v ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h | 0;
}

export const chaseApi = {
  async config(): Promise<ChaseConfig> {
    const d: any = await call('GET', '/config');
    return normConfig(d.config);
  },
  async profile(userId: string): Promise<ChaseProfile> {
    const d: any = await call('GET', `/profile/${encodeURIComponent(userId)}`);
    return normProfile(d.profile);
  },
  async start(userId: string, maze: MazeId) {
    const d: any = await call('POST', '/start', { user_id: userId, maze });
    if (!d.session_id) throw new Error('no session');
    return { sessionId: String(d.session_id), seed: seedFrom(d.seed), startedAt: d.startedAt };
  },
  async end(userId: string, sessionId: string, r: EndBody): Promise<EndResult> {
    const d: any = await call('POST', '/end', {
      user_id: userId, session_id: sessionId,
      score: int(r.score), bits: int(r.bits), powers: int(r.powers), bots: int(r.bots),
      levelsCleared: int(r.levelsCleared), level: Math.max(1, int(r.level)),
      durationMs: int(r.durationMs), livesUsed: int(r.livesUsed), extraLife: !!r.extraLife,
      offset: new Date().getTimezoneOffset(),
    });
    if (d.balance != null) setPlayPointsBalance(d.balance);
    const unlocked = Array.isArray(d.unlocked) ? d.unlocked.map(String) : typeof d.unlocked === 'string' && d.unlocked ? [d.unlocked] : [];
    return {
      granted: Math.max(0, num(d.granted)),
      balance: d.balance == null ? null : num(d.balance),
      best: d.best == null ? null : num(d.best),
      isBest: !!d.isBest,
      bestLevel: d.bestLevel == null ? null : num(d.bestLevel),
      reason: d.reason ? String(d.reason) : null,
      unlocked: unlocked.map((u: string) => u.replace(/^maze_/, '')),
      asked: Math.max(0, num(d.asked)),
      streakBonus: d.streak_bonus && typeof d.streak_bonus === 'object'
        ? { points: num(d.streak_bonus.points), streakDays: num(d.streak_bonus.streakDays ?? d.streak_bonus.streak_days) }
        : null,
      duplicate: !!d.duplicate,
    };
  },
  async continue(userId: string, sessionId: string) {
    return call('POST', '/continue', { user_id: userId, session_id: sessionId });
  },
  async buy(userId: string, item: string) {
    const d: any = await call('POST', '/shop/buy', { user_id: userId, item });
    if (d.balance != null) setPlayPointsBalance(d.balance);
    return {
      balance: d.balance == null ? null : num(d.balance),
      owned: Array.isArray(d.owned) ? strList(d.owned, []) : null,
      unlockedMazes: Array.isArray(d.unlockedMazes) ? strList(d.unlockedMazes, []).map(m => m.replace(/^maze_/, '')) : null,
    };
  },
  async equip(userId: string, sel: { skin?: string; theme?: string }) {
    const d: any = await call('POST', '/equip', { user_id: userId, ...sel });
    return { equipped: d.equipped && typeof d.equipped === 'object' ? d.equipped as { skin?: string; theme?: string } : sel };
  },
  async leaderboard(userId: string, maze: MazeId, period: 'daily' | 'weekly' | 'all') {
    const q = `maze=${maze}&period=${period}&userId=${encodeURIComponent(userId)}`;
    const d: any = await call('GET', `/leaderboard?${q}`);
    const rows: LbRow[] = Array.isArray(d.rows)
      ? d.rows.filter(Boolean).map((r: any) => ({ rank: num(r.rank), name: String(r.name ?? 'Player'), score: num(r.score), level: num(r.level) }))
      : [];
    const me: LbMe = d.me && typeof d.me === 'object'
      ? { rank: d.me.rank == null ? null : num(d.me.rank), score: num(d.me.score), level: num(d.me.level) }
      : null;
    return { rows, me };
  },
};
