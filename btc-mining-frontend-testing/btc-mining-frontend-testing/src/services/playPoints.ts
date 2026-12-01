import { useEffect, useSyncExternalStore } from 'react';
import { SERVER_BASE_URL, getMobileSecurityHeaders } from '../config/api';

const TIMEOUT_MS = 10_000;

/**
 * Play Points: claims and the one shared balance.
 *
 * Every mini-game pays Play Points through POST /api/games/claim, and Bit
 * Runner's points are the same balance (GET /api/runner/profile). The balance
 * lives in this tiny module store so Game Zone, Bit Runner and the game screens
 * all show the same number: it is seeded from the runner profile and replaced
 * by the `balance` of every claim response (the server is authoritative, so
 * there is no optimistic local add that could drift from it). games/runner/api
 * publishes every points total Bit Runner's own endpoints return as well.
 */

// ---------------------------------------------------------------- store
let balance: number | null = null;
const listeners = new Set<() => void>();

function emit() { listeners.forEach(l => l()); }

/** Replace the shared balance with a server-reported value. */
export function setPlayPointsBalance(next: number | null | undefined) {
  if (next == null || !Number.isFinite(Number(next))) return;
  const n = Math.max(0, Math.round(Number(next)));
  if (n === balance) return;
  balance = n;
  emit();
}

export function getPlayPointsBalance(): number | null { return balance; }

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

let inflight: Promise<void> | null = null;
/** Fetch the balance from the runner profile (deduped). */
export function refreshPlayPoints(userId: string | null | undefined): Promise<void> {
  if (!userId) return Promise.resolve();
  if (!inflight) {
    // Same source as runnerApi.profile (not imported: runner/api imports this
    // module to publish every balance it sees).
    inflight = getJson(`/api/runner/profile/${encodeURIComponent(String(userId))}`)
      .then(d => { if (d?.success) setPlayPointsBalance(d.profile?.points); })
      .catch(() => { /* keep last known */ })
      .finally(() => { inflight = null; });
  }
  return inflight;
}

/**
 * The shared Play Points balance (null until first known). Pass the user id to
 * refresh it from the server when the calling component mounts.
 */
export function usePlayPoints(userId?: string | null): number | null {
  const value = useSyncExternalStore(subscribe, getPlayPointsBalance, getPlayPointsBalance);
  useEffect(() => { if (userId) refreshPlayPoints(userId); }, [userId]);
  return value;
}

/** Test hook: forget the cached balance. */
export function __resetPlayPointsForTests() { balance = null; inflight = null; listeners.clear(); }

// ---------------------------------------------------------------- claim
export type GameClaimResult = {
  ok: boolean;
  /** Points actually credited (the server may cap a claim or the day). */
  granted: number;
  balance: number | null;
  /** Server's reason when less than asked was granted, e.g. a daily cap. */
  reason: string | null;
  streakBonus: { points: number; streakDays: number } | null;
};

/** Server rejects more than this per claim. */
export const MAX_POINTS_PER_CLAIM = 100;

async function getJson(path: string): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${SERVER_BASE_URL}${path}`, {
      headers: { 'Content-Type': 'application/json', ...getMobileSecurityHeaders() },
      signal: controller.signal,
    });
    return await res.json().catch(() => null);
  } finally {
    clearTimeout(timer);
  }
}

export async function postJson(path: string, body: object): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${SERVER_BASE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getMobileSecurityHeaders() },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Credit a mini-game win. `game` is the game's name exactly as GameZoneScreen's
 * ALL_GAMES lists it; it labels the win for the game streak and leaderboard.
 * Never throws: a failed request comes back as `ok: false, granted: 0`.
 */
export async function claimGamePoints({
  userId, game, points,
}: { userId: string; game: string; points: number }): Promise<GameClaimResult> {
  const asked = Math.max(0, Math.min(MAX_POINTS_PER_CLAIM, Math.round(points)));
  const fail: GameClaimResult = { ok: false, granted: 0, balance: null, reason: null, streakBonus: null };
  if (!userId || asked <= 0) return fail;
  // One id per win, reused by the retry: if the first response was lost after
  // the server credited it, the retry gets that result back instead of a
  // second credit.
  const claimId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const body = { user_id: userId, game, points: asked, offset: new Date().getTimezoneOffset(), claim_id: claimId };
  // One quiet retry for a dropped connection or a 5xx: the player already
  // watched the video. A 4xx (bad game, capped) will not fix itself.
  for (const delay of [0, 1500]) {
    if (delay) await new Promise<void>(r => { setTimeout(() => r(), delay); });
    try {
      const { status, ok, data } = await postJson('/api/games/claim', body);
      if (ok && data?.success) {
        setPlayPointsBalance(data.balance);
        return {
          ok: true,
          granted: Math.max(0, Number(data.granted) || 0),
          balance: data.balance ?? null,
          reason: data.reason ?? null,
          streakBonus: data.streak_bonus ?? null,
        };
      }
      if (status >= 400 && status < 500) return { ...fail, reason: data?.reason ?? data?.message ?? null };
    } catch { /* network: retry once */ }
  }
  return fail;
}

/** Banner copy for a claim result, shared by every game. */
export function claimBannerText(r: GameClaimResult): string {
  if (!r.ok) return r.reason || "Couldn't add your Play Points right now. Check your connection and try again later.";
  const bonus = r.streakBonus?.points ? ` Streak bonus: +${r.streakBonus.points} Play Points!` : '';
  if (r.granted <= 0) return (r.reason || "You've reached today's Play Points limit for games.") + bonus;
  return `+${r.granted} Play Points added.${r.reason ? ` ${r.reason}` : ''}${bonus}`;
}
