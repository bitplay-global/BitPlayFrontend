jest.mock('../src/config/api', () => ({ SERVER_BASE_URL: 'http://x', getMobileSecurityHeaders: () => ({}) }));
jest.mock('../src/services/playPoints', () => ({ setPlayPointsBalance: jest.fn() }));
import { endPayload, normConfig } from '../src/games/chase/api';

const base = { score: 100, bits: 10, powers: 0, bots: 0, levelsCleared: 0, level: 1, durationMs: 60000 };

describe('Bit Chase /end payload', () => {
  it('caps lives to start + paid + confirmed video life', () => {
    expect(endPayload({ ...base, livesUsed: 7, extraLife: true, livesBought: 2, startLives: 4 }, true).livesUsed).toBe(7);
    expect(endPayload({ ...base, livesUsed: 7, extraLife: true, livesBought: 2, startLives: 4 }, false)).toMatchObject({ livesUsed: 6, extraLife: false });
    expect(endPayload({ ...base, livesUsed: 9, extraLife: false, livesBought: 0, startLives: 3 }, true).livesUsed).toBe(3);
  });

  it('defaults to 3 starting lives and strips the local-only fields', () => {
    const b = endPayload({ ...base, livesUsed: 5, extraLife: false }, false);
    expect(b.livesUsed).toBe(3);
    expect(Object.keys(b)).not.toContain('livesBought');
    expect(Object.keys(b)).not.toContain('startLives');
  });

  it('reads the lives settings from /config, with defaults', () => {
    const c = normConfig({ lifePrice: 150, maxBoughtLives: 1, upgrades: [{ id: 'chase_life_1', name: '+1', price: 10, lives: 1, requires: null }] });
    expect(c.lifePrice).toBe(150);
    expect(c.maxBoughtLives).toBe(1);
    expect(c.upgrades).toHaveLength(1);
    const d = normConfig({});
    expect(d.lifePrice).toBe(100);
    expect(d.upgrades.map(u => u.id)).toEqual(['chase_life_1', 'chase_life_2']);
  });
});
