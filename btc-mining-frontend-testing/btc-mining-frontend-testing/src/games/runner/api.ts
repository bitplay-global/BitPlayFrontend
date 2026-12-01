import { Platform } from 'react-native';
import { SERVER_BASE_URL, getMobileSecurityHeaders } from '../../config/api';
import { DEFAULT_CONFIG, RunnerConfig } from './config';
import { setPlayPointsBalance } from '../../services/playPoints';

/**
 * Bit Runner backend (routes/api_routes/runner.js on the dashboard server).
 * Runner points are the shared Play Points balance: every total the server
 * returns is published to services/playPoints so Game Zone shows the same.
 */

export type RunnerProfile = {
  points: number;
  lifetimePoints: number;
  owned: string[];
  equipped: { character: string; trail: string };
  powerups: Record<string, number>;
  bestScore: number;
  bestStage: number;
  totalRuns: number;
  streak: { count: number; bonus: number };
};

export const EMPTY_PROFILE: RunnerProfile = {
  points: 0,
  lifetimePoints: 0,
  owned: ['char_bit', 'trail_none'],
  equipped: { character: 'char_bit', trail: 'trail_none' },
  powerups: { magnet: 0, shield: 0, headstart: 0, revive: 0 },
  bestScore: 0,
  bestStage: 0,
  totalRuns: 0,
  streak: { count: 0, bonus: 0 },
};

const TIMEOUT_MS = 10_000;

async function call<T = any>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${SERVER_BASE_URL}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...getMobileSecurityHeaders() },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      const err: any = new Error(data?.message || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

function normProfile(p: any): RunnerProfile {
  if (!p) return EMPTY_PROFILE;
  setPlayPointsBalance(p.points);
  return {
    ...EMPTY_PROFILE,
    ...p,
    owned: Array.isArray(p.owned) ? p.owned : EMPTY_PROFILE.owned,
    equipped: { ...EMPTY_PROFILE.equipped, ...(p.equipped || {}) },
    powerups: { ...EMPTY_PROFILE.powerups, ...(p.powerups || {}) },
    streak: { ...EMPTY_PROFILE.streak, ...(p.streak || {}) },
  };
}

export const runnerApi = {
  async config(): Promise<RunnerConfig> {
    const d: any = await call('GET', '/runner/config');
    return {
      ...DEFAULT_CONFIG,
      ...d,
      shop: { ...DEFAULT_CONFIG.shop, ...(d.shop || {}) },
      billboards: d.billboards || {},
      stages: Array.isArray(d.stages) && d.stages.length === 6 ? d.stages : DEFAULT_CONFIG.stages,
    };
  },
  async profile(userId: string): Promise<RunnerProfile> {
    const d: any = await call('GET', `/runner/profile/${encodeURIComponent(userId)}`);
    return normProfile(d.profile);
  },
  async start(userId: string, use: string[]) {
    // offset lets the server count the daily streak in the player's own day
    const d: any = await call('POST', '/runner/start', { userId, platform: Platform.OS, use, offset: new Date().getTimezoneOffset() });
    return { sessionId: String(d.sessionId), used: (d.used || []) as string[], profile: normProfile(d.profile), streak: d.streak };
  },
  async stage(userId: string, sessionId: string, stage: number, coins: number, boxes: number) {
    const d = await call<{ stage: number; points: number; breakdown: any; totalPoints: number }>(
      'POST', '/runner/stage', { userId, sessionId, stage, coins, boxes });
    setPlayPointsBalance(d.totalPoints);
    return d;
  },
  async double(userId: string, sessionId: string, stage: number) {
    const d = await call<{ added: number; totalPoints: number }>('POST', '/runner/double', { userId, sessionId, stage });
    setPlayPointsBalance(d.totalPoints);
    return d;
  },
  async revive(userId: string, sessionId: string, method: 'item' | 'ad') {
    return call<{ powerups: Record<string, number> }>('POST', '/runner/revive', { userId, sessionId, method });
  },
  async end(userId: string, sessionId: string, score: number, stageReached: number, coinsTotal: number) {
    return call<{ bestScore: number; isBest: boolean; rank: number | null }>(
      'POST', '/runner/end', { userId, sessionId, score, stageReached, coinsTotal });
  },
  async buy(userId: string, itemId: string) {
    const d: any = await call('POST', '/runner/shop/buy', { userId, itemId });
    return normProfile(d.profile);
  },
  async equip(userId: string, slot: 'character' | 'trail', itemId: string) {
    const d: any = await call('POST', '/runner/equip', { userId, slot, itemId });
    return normProfile(d.profile);
  },
  async leaderboard(userId: string, period: 'daily' | 'weekly' | 'all') {
    return call<{ top: { rank: number; name: string; score: number; stageReached: number; isMe: boolean }[]; me: { rank: number; score: number } | null }>(
      'GET', `/runner/leaderboard?period=${period}&userId=${encodeURIComponent(userId)}`);
  },
  async billboardEvents(userId: string, events: { billboardId: string; stage: number; type: 'impression' | 'click'; count?: number }[]) {
    if (!events.length) return;
    try { await call('POST', '/runner/billboard-events', { userId, events: events.slice(0, 50) }); } catch { /* analytics only */ }
  },
};

/**
 * Stage claims must reach the server in order (stage N needs N-1 first), and a
 * flaky connection must not cost the player a stage. Claims are chained and
 * each one retries with backoff; the server makes a repeated claim a no-op.
 */
export function createClaimQueue() {
  let chain: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = async () => {
      const delays = [0, 1500, 4000, 8000];
      let lastErr: any;
      for (const d of delays) {
        if (d) await new Promise<void>(r => { setTimeout(() => r(), d); });
        try { return await fn(); } catch (e: any) {
          lastErr = e;
          // A 4xx other than rate limiting will not fix itself.
          if (e?.status && e.status >= 400 && e.status < 500 && e.status !== 429) break;
        }
      }
      throw lastErr;
    };
    const p: Promise<T> = chain.then(() => run(), () => run());
    chain = p.catch(() => undefined);
    return p;
  };
}
