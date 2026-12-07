import { SERVER_BASE_URL, getMobileSecurityHeaders } from '../../config/api';
import { setPlayPointsBalance } from '../../services/playPoints';
import { Booster, DEFAULT_CONFIG, DEFAULT_THEME, MAX_LEVEL, MatchConfig, ShopItem } from './config';

/**
 * Bit Match backend (base `${SERVER_BASE_URL}/api/match`). Points are the
 * shared Play Points balance: every balance the server returns is published
 * to services/playPoints so Game Zone and the other games show the same number.
 */

export type MatchProfile = {
  points: number;
  /** Highest level cleared (the next one is open). */
  unlocked: number;
  /** Best stars per level, index 0 = level 1. */
  stars: number[];
  owned: string[];
  equipped: { theme: string };
  boosters: Record<string, number>;
  gamesPlayed: number;
};

export const EMPTY_PROFILE: MatchProfile = {
  points: 0, unlocked: 0, stars: [], owned: [DEFAULT_THEME], equipped: { theme: DEFAULT_THEME },
  boosters: { hammer: 0, shuffle: 0 }, gamesPlayed: 0,
};

export type EndResult = {
  granted: number;
  balance: number | null;
  stars: number;
  /** The next level was opened by this win. */
  unlockedNext: boolean;
  reason: string | null;
  asked: number;
  streakBonus: { points: number; streakDays: number } | null;
  duplicate: boolean;
};

/** `collected`: gems of the level's collect-goal kind cleared (0 on levels without one); the server checks it. */
export type EndBody = { score: number; movesUsed: number; won: boolean; durationMs: number; collected: number };

export type LbRow = { rank: number; name: string; stars: number; level: number };
export type LbMe = { rank: number; stars: number; level: number } | null;

const TIMEOUT_MS = 10_000;

async function call<T = any>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${SERVER_BASE_URL}/api/match${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...getMobileSecurityHeaders() },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      const err: any = new Error(data?.message || `Request failed (${res.status})`);
      err.status = res.status;
      // e.g. LEVEL_LOCKED (403), SESSION_EXPIRED (410), CONTINUE_USED / NO_MOVES_LEFT (409), INSUFFICIENT_POINTS (400), NO_BOOSTER (400)
      err.code = data?.code || null;
      throw err;
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

const num = (v: any, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const int = (v: any) => { const n = Math.round(num(v)); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
const strList = (v: any) => (Array.isArray(v) ? v.filter((x: any) => typeof x === 'string') : []);

export function normProfile(p: any): MatchProfile {
  if (!p || typeof p !== 'object') return EMPTY_PROFILE;
  if (p.points != null) setPlayPointsBalance(p.points);
  const b = p.boosters && typeof p.boosters === 'object' ? p.boosters : {};
  return {
    points: num(p.points),
    unlocked: Math.max(0, Math.min(MAX_LEVEL, int(p.unlocked))),
    stars: Array.isArray(p.stars) ? p.stars.map((s: any) => Math.max(0, Math.min(3, int(s)))) : [],
    owned: Array.from(new Set([DEFAULT_THEME, ...strList(p.owned)])),
    equipped: { theme: typeof p.equipped?.theme === 'string' ? p.equipped.theme : DEFAULT_THEME },
    boosters: { hammer: int(b.hammer), shuffle: int(b.shuffle) },
    gamesPlayed: num(p.gamesPlayed),
  };
}

function normItems(v: any, d: ShopItem[]): ShopItem[] {
  if (!Array.isArray(v) || !v.length) return d;
  const out = v.filter(i => i && typeof i.id === 'string').map(i => ({ id: String(i.id), name: String(i.name || i.id), price: Math.max(0, num(i.price)) }));
  return out.length ? out : d;
}

export function normConfig(c: any): MatchConfig {
  if (!c || typeof c !== 'object') return DEFAULT_CONFIG;
  const boosters: Booster[] = Array.isArray(c.boosters) && c.boosters.length
    ? c.boosters.filter((i: any) => i && typeof i.id === 'string')
      .map((i: any) => ({ id: String(i.id), name: String(i.name || i.id), price: Math.max(0, num(i.price)), max: Math.max(1, num(i.max, 20)) }))
    : DEFAULT_CONFIG.boosters;
  return {
    enabled: c.enabled !== false,
    movesPrice: Math.max(1, num(c.movesPrice, DEFAULT_CONFIG.movesPrice)),
    maxBoughtMoves: Math.max(0, num(c.maxBoughtMoves, DEFAULT_CONFIG.maxBoughtMoves)),
    themes: normItems(c.themes, DEFAULT_CONFIG.themes),
    boosters,
  };
}

export function seedFrom(v: any): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v | 0;
  const s = String(v ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h | 0;
}

export const matchApi = {
  async config(): Promise<MatchConfig> {
    const d: any = await call('GET', '/config');
    return normConfig(d.config);
  },
  async profile(userId: string): Promise<MatchProfile> {
    const d: any = await call('GET', `/profile/${encodeURIComponent(userId)}`);
    return normProfile(d.profile);
  },
  async start(userId: string, level: number) {
    const d: any = await call('POST', '/start', { user_id: userId, level });
    if (!d.session_id) throw new Error('no session');
    return { sessionId: String(d.session_id), seed: seedFrom(d.seed) };
  },
  /** +moves after the rewarded video (once per level). */
  async continueAd(userId: string, sessionId: string) {
    return call('POST', '/continue', { user_id: userId, session_id: sessionId, method: 'ad' });
  },
  /** +moves paid with Play Points; the server charges before answering. */
  async buyMoves(userId: string, sessionId: string, expect: number): Promise<{ balance: number | null }> {
    const d: any = await call('POST', '/continue', { user_id: userId, session_id: sessionId, method: 'points', expect });
    if (d.balance != null) setPlayPointsBalance(d.balance);
    return { balance: d.balance == null ? null : num(d.balance) };
  },
  /** Spend one owned booster in this level; returns the counts left. */
  async useBooster(userId: string, sessionId: string, booster: string): Promise<Record<string, number>> {
    const d: any = await call('POST', '/booster', { user_id: userId, session_id: sessionId, booster });
    return normProfile({ boosters: d.boosters }).boosters;
  },
  async end(userId: string, sessionId: string, r: EndBody): Promise<EndResult> {
    const d: any = await call('POST', '/end', {
      user_id: userId, session_id: sessionId,
      score: int(r.score), movesUsed: int(r.movesUsed), won: !!r.won, durationMs: int(r.durationMs), collected: int(r.collected),
      offset: new Date().getTimezoneOffset(),
    });
    if (d.balance != null) setPlayPointsBalance(d.balance);
    return {
      granted: Math.max(0, num(d.granted)),
      balance: d.balance == null ? null : num(d.balance),
      stars: Math.max(0, Math.min(3, int(d.stars))),
      unlockedNext: !!d.unlockedNext,
      reason: d.reason ? String(d.reason) : null,
      asked: Math.max(0, num(d.asked)),
      streakBonus: d.streak_bonus && typeof d.streak_bonus === 'object'
        ? { points: num(d.streak_bonus.points), streakDays: num(d.streak_bonus.streakDays ?? d.streak_bonus.streak_days) }
        : null,
      duplicate: !!d.duplicate,
    };
  },
  /** Players by total stars, then highest level cleared; `me` is null until the player has a star. */
  async leaderboard(userId: string): Promise<{ rows: LbRow[]; me: LbMe }> {
    const d: any = await call('GET', `/leaderboard?userId=${encodeURIComponent(userId)}`);
    const rows: LbRow[] = Array.isArray(d.rows)
      ? d.rows.filter(Boolean).map((x: any) => ({ rank: int(x.rank), name: String(x.name ?? 'Player'), stars: int(x.stars), level: int(x.level) }))
      : [];
    const me: LbMe = d.me && typeof d.me === 'object' ? { rank: int(d.me.rank), stars: int(d.me.stars), level: int(d.me.level) } : null;
    return { rows, me };
  },
  async buy(userId: string, item: string) {
    const d: any = await call('POST', '/shop/buy', { user_id: userId, item });
    if (d.balance != null) setPlayPointsBalance(d.balance);
    return {
      balance: d.balance == null ? null : num(d.balance),
      owned: Array.isArray(d.owned) ? strList(d.owned) : null,
      boosters: d.boosters ? normProfile({ boosters: d.boosters }).boosters : null,
    };
  },
  async equip(userId: string, theme: string) {
    const d: any = await call('POST', '/equip', { user_id: userId, theme });
    return { theme: typeof d.equipped?.theme === 'string' ? d.equipped.theme : theme };
  },
};
