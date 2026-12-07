jest.mock('../src/config/api', () => ({
  SERVER_BASE_URL: 'https://example.test',
  getMobileSecurityHeaders: () => ({ 'x-test': '1' }),
}));

import { toPoints, ptsLabel } from '../src/config/playPoints';
import {
  __resetPlayPointsForTests,
  claimBannerText,
  claimGamePoints,
  getPlayPointsBalance,
  setPlayPointsBalance,
} from '../src/services/playPoints';

const mockFetch = jest.fn();
(global as any).fetch = mockFetch;

const reply = (status: number, data: unknown) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(data) });

beforeEach(() => {
  mockFetch.mockReset();
  __resetPlayPointsForTests();
});

test('1 GH/s of the old reward is 10 Play Points', () => {
  expect(toPoints(5)).toBe(50);
  expect(toPoints(0.55)).toBe(6);
  expect(ptsLabel(50)).toBe('50 pts');
});

test('a claim posts to /api/games/claim and takes the server balance', async () => {
  mockFetch.mockReturnValueOnce(reply(200, { success: true, granted: 50, balance: 1250, reason: null, streak_bonus: null }));
  const r = await claimGamePoints({ userId: 'u1', game: 'Lucky Dice', points: 50 });
  expect(mockFetch).toHaveBeenCalledTimes(1);
  const [url, init] = mockFetch.mock.calls[0];
  expect(url).toBe('https://example.test/api/games/claim');
  expect(JSON.parse(init.body)).toMatchObject({ user_id: 'u1', game: 'Lucky Dice', points: 50 });
  expect(init.headers).toMatchObject({ 'x-test': '1' });
  expect(r).toMatchObject({ ok: true, granted: 50, balance: 1250 });
  expect(getPlayPointsBalance()).toBe(1250);
  expect(claimBannerText(r)).toBe('+50 Play Points added.');
});

test('a claim never asks for more than 100 points', async () => {
  mockFetch.mockReturnValueOnce(reply(200, { success: true, granted: 100, balance: 100, reason: null, streak_bonus: null }));
  await claimGamePoints({ userId: 'u1', game: 'Spin & Win', points: 500 });
  expect(JSON.parse(mockFetch.mock.calls[0][1].body).points).toBe(100);
});

test('a daily cap shows the server reason and keeps the balance', async () => {
  setPlayPointsBalance(900);
  mockFetch.mockReturnValueOnce(reply(200, { success: true, granted: 0, balance: 900, reason: 'Daily game limit reached', streak_bonus: null }));
  const r = await claimGamePoints({ userId: 'u1', game: 'Lucky Dice', points: 50 });
  expect(claimBannerText(r)).toBe('Daily game limit reached');
  expect(getPlayPointsBalance()).toBe(900);
});

test('a 4xx is not retried; a network error is retried once', async () => {
  mockFetch.mockReturnValueOnce(reply(400, { success: false, message: 'Unknown game' }));
  const bad = await claimGamePoints({ userId: 'u1', game: 'Nope', points: 10 });
  expect(bad.ok).toBe(false);
  expect(mockFetch).toHaveBeenCalledTimes(1);

  jest.useFakeTimers();
  mockFetch.mockReset();
  mockFetch
    .mockReturnValueOnce(Promise.reject(new Error('offline')))
    .mockReturnValueOnce(reply(200, { success: true, granted: 10, balance: 10, reason: null, streak_bonus: { points: 100, streakDays: 3 } }));
  const p = claimGamePoints({ userId: 'u1', game: 'Lucky Dice', points: 10 });
  await jest.advanceTimersByTimeAsync(2000);
  const r = await p;
  jest.useRealTimers();
  expect(mockFetch).toHaveBeenCalledTimes(2);
  expect(claimBannerText(r)).toBe('+10 Play Points added. Streak bonus: +100 Play Points!');
});
