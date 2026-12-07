import { SERVER_BASE_URL, getMobileSecurityHeaders } from '../../config/api';
import { setPlayPointsBalance } from '../../services/playPoints';
import { DEFAULT_CONFIG, DEFAULT_SKIN, DEFAULT_THEME, FREE_ITEMS, MAZE_IDS, MazeId, ModeId, ShopItem, SnakeConfig } from './config';

/**
 * Bit Snake backend (base `${SERVER_BASE_URL}/api/snake`). Points are the
 * shared Play Points balance: every balance the server returns is published to
 * services/playPoints so Game Zone and Bit Runner show the same number.
 */

export type SnakeBest = { classic: number; wrap: number; maze: Record<MazeId, number> };

export type SnakeProfile = {
  points: number;
  best: SnakeBest;
  owned: string[];
  equipped: { skin: string; theme: string };
  unlockedMazes: string[];
  gamesPlayed: number;
  /** Owns the free-continue upgrade. */
  freeContinue: boolean;
};

export const EMPTY_PROFILE: SnakeProfile = {
  points: 0,
  best: { classic: 0, wrap: 0, maze: { box: 0, tunnels: 0, cross: 0, spiral: 0, rooms: 0 } },
  owned: [...FREE_ITEMS],
  equipped: { skin: DEFAULT_SKIN, theme: DEFAULT_THEME },
  unlockedMazes: ['box'],
  gamesPlayed: 0,
  freeContinue: false,
};

export type EndResult = {
  granted: number;
  balance: number | null;
  best: number | null;
  isBest: boolean;
  reason: string | null;
  unlocked: string[];
  /** Points the score asked for before caps. */
  asked: number;
  streakBonus: { points: number; streakDays: number } | null;
  /** The server had already settled this session (a retried /end). */
  duplicate: boolean;
};

export type LbRow = { rank: number; name: string; score: number };
export type LbMe = { rank: number | null; score: number } | null;

const TIMEOUT_MS = 10_000;

async function call<T = any>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${SERVER_BASE_URL}/api/snake${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...getMobileSecurityHeaders() },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      const err: any = new Error(data?.message || `Request failed (${res.status})`);
      err.status = res.status;
      // e.g. SESSION_EXPIRED (410), CONTINUE_USED (409), ALREADY_OWNED (409), INSUFFICIENT_POINTS (400)
      err.code = data?.code || data?.error || null;
      throw err;
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

const num = (v: any, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const strList = (v: any, d: string[]) => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : d);

export function normProfile(p: any): SnakeProfile {
  if (!p || typeof p !== 'object') return EMPTY_PROFILE;
  if (p.points != null) setPlayPointsBalance(p.points);
  const b = p.best || {};
  const m = b.maze || {};
  const maze = { ...EMPTY_PROFILE.best.maze };
  MAZE_IDS.forEach(id => { maze[id] = num(m[id]); });
  const owned = strList(p.owned, EMPTY_PROFILE.owned);
  return {
    points: num(p.points),
    best: { classic: num(b.classic), wrap: num(b.wrap), maze },
    owned: Array.from(new Set([...FREE_ITEMS, ...owned])),
    equipped: {
      skin: typeof p.equipped?.skin === 'string' ? p.equipped.skin : DEFAULT_SKIN,
      theme: typeof p.equipped?.theme === 'string' ? p.equipped.theme : DEFAULT_THEME,
    },
    unlockedMazes: Array.from(new Set(['box', ...strList(p.unlockedMazes, [])])),
    gamesPlayed: num(p.gamesPlayed),
    freeContinue: !!p.freeContinue,
  };
}

function normItems(v: any, d: ShopItem[]): ShopItem[] {
  if (!Array.isArray(v) || v.length === 0) return d;
  const out = v
    .filter(i => i && typeof i.id === 'string')
    .map(i => ({ id: String(i.id), name: String(i.name || i.id), price: Math.max(0, num(i.price)) }));
  return out.length ? out : d;
}

export function normConfig(c: any): SnakeConfig {
  if (!c || typeof c !== 'object') return DEFAULT_CONFIG;
  const mazes = Array.isArray(c.mazes)
    ? DEFAULT_CONFIG.mazes.map(def => {
      const s = c.mazes.find((m: any) => m && m.id === def.id);
      // Only layouts the app ships can be played; the server sets names/prices.
      return s ? { id: def.id, name: String(s.name || def.name), unlockScore: num(s.unlockScore, def.unlockScore), price: num(s.price, def.price) } : def;
    })
    : DEFAULT_CONFIG.mazes;
  const modes = strList(c.modes, DEFAULT_CONFIG.modes).filter((m): m is ModeId => m === 'classic' || m === 'wrap' || m === 'maze');
  return {
    enabled: c.enabled !== false,
    pointsPerFood: num(c.pointsPerFood, DEFAULT_CONFIG.pointsPerFood),
    bestBonus: num(c.bestBonus, DEFAULT_CONFIG.bestBonus),
    maxPointsPerGame: num(c.maxPointsPerGame, DEFAULT_CONFIG.maxPointsPerGame),
    continuePrice: Math.max(1, num(c.continuePrice, DEFAULT_CONFIG.continuePrice)),
    stageBonus: Math.max(0, num(c.stageBonus, DEFAULT_CONFIG.stageBonus)),
    maxBoughtContinues: Math.max(0, num(c.maxBoughtContinues, DEFAULT_CONFIG.maxBoughtContinues)),
    upgrades: Array.isArray(c.upgrades) ? normItems(c.upgrades, []) : DEFAULT_CONFIG.upgrades,
    modes: modes.length ? modes : DEFAULT_CONFIG.modes,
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

export const snakeApi = {
  async config(): Promise<SnakeConfig> {
    const d: any = await call('GET', '/config');
    return normConfig(d.config);
  },
  async profile(userId: string): Promise<SnakeProfile> {
    const d: any = await call('GET', `/profile/${encodeURIComponent(userId)}`);
    return normProfile(d.profile);
  },
  async start(userId: string, mode: ModeId, maze?: MazeId) {
    const body: any = { user_id: userId, mode };
    if (mode === 'maze' && maze) body.maze = maze;
    const d: any = await call('POST', '/start', body);
    if (!d.session_id) throw new Error('no session');
    return { sessionId: String(d.session_id), seed: seedFrom(d.seed), startedAt: d.startedAt };
  },
  async end(userId: string, sessionId: string, r: {
    score: number; food: number; bonus: number; length: number; durationMs: number; speedLevel: number; stages: number; continued: boolean;
  }): Promise<EndResult> {
    const d: any = await call('POST', '/end', {
      user_id: userId, session_id: sessionId,
      score: r.score, food: r.food, bonus: r.bonus, length: r.length,
      durationMs: r.durationMs, speedLevel: r.speedLevel, stages: r.stages, continued: r.continued,
    });
    if (d.balance != null) setPlayPointsBalance(d.balance);
    const unlocked = Array.isArray(d.unlocked) ? d.unlocked.map(String) : typeof d.unlocked === 'string' && d.unlocked ? [d.unlocked] : [];
    return {
      granted: Math.max(0, num(d.granted)),
      balance: d.balance == null ? null : num(d.balance),
      best: d.best == null ? null : num(d.best),
      isBest: !!d.isBest,
      reason: d.reason ? String(d.reason) : null,
      unlocked,
      asked: Math.max(0, num(d.asked)),
      streakBonus: d.streak_bonus && typeof d.streak_bonus === 'object'
        ? { points: num(d.streak_bonus.points), streakDays: num(d.streak_bonus.streakDays ?? d.streak_bonus.streak_days) }
        : null,
      duplicate: !!d.duplicate,
    };
  },
  /** Continue after the rewarded video ('ad') or with the free-continue upgrade ('free'). */
  async continue(userId: string, sessionId: string, method: 'ad' | 'free' = 'ad') {
    return call('POST', '/continue', { user_id: userId, session_id: sessionId, method });
  },
  /** Continue paid with Play Points; the server charges before answering. */
  async buyContinue(userId: string, sessionId: string, expect: number): Promise<{ balance: number | null }> {
    const d: any = await call('POST', '/continue', { user_id: userId, session_id: sessionId, method: 'points', expect });
    if (d.balance != null) setPlayPointsBalance(d.balance);
    return { balance: d.balance == null ? null : num(d.balance) };
  },
  async buy(userId: string, item: string) {
    const d: any = await call('POST', '/shop/buy', { user_id: userId, item });
    if (d.balance != null) setPlayPointsBalance(d.balance);
    return {
      balance: d.balance == null ? null : num(d.balance),
      owned: Array.isArray(d.owned) ? strList(d.owned, []) : null,
      unlockedMazes: Array.isArray(d.unlockedMazes) ? strList(d.unlockedMazes, []) : null,
      freeContinue: typeof d.freeContinue === 'boolean' ? d.freeContinue : null,
    };
  },
  async equip(userId: string, sel: { skin?: string; theme?: string }) {
    const d: any = await call('POST', '/equip', { user_id: userId, ...sel });
    return { equipped: d.equipped && typeof d.equipped === 'object' ? d.equipped as { skin?: string; theme?: string } : sel };
  },
  async leaderboard(userId: string, mode: ModeId, period: 'daily' | 'weekly' | 'all', maze?: MazeId) {
    const q = `mode=${mode}${mode === 'maze' && maze ? `&maze=${maze}` : ''}&period=${period}&userId=${encodeURIComponent(userId)}`;
    const d: any = await call('GET', `/leaderboard?${q}`);
    const rows: LbRow[] = Array.isArray(d.rows)
      ? d.rows.filter(Boolean).map((r: any) => ({ rank: num(r.rank), name: String(r.name ?? 'Player'), score: num(r.score) }))
      : [];
    const me: LbMe = d.me && typeof d.me === 'object' ? { rank: d.me.rank == null ? null : num(d.me.rank), score: num(d.me.score) } : null;
    return { rows, me };
  },
};
