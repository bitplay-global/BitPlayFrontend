import {
  COLS, DEFAULT_CONFIG, DOOR_X, DOOR_Y, EXIT_X, EXIT_Y, MAZE_IDS, MAZE_LAYOUTS, PEN_X0, PEN_X1, PEN_Y0, PEN_Y1,
  PLAYER_STARTS, ROWS, isMazeUnlocked, previousMaze,
} from '../src/games/chase/config';
import {
  B_BIT, B_POWER, DOWN, K_DOOR, K_OPEN, K_PEN, LEFT, RIGHT, UP, dxOf, dyOf, makeGame, openAt, resetGame, wrapX, wrapsRow,
} from '../src/games/chase/rules';
import { endPayload, normConfig, normProfile, seedFrom } from '../src/games/chase/api';

jest.mock('../src/config/api', () => ({ SERVER_BASE_URL: 'http://test', getMobileSecurityHeaders: () => ({}) }));

function loaded(id: string) {
  const g = makeGame();
  resetGame(g, id, 1);
  return g;
}

/** Open neighbours of (x, y), across tunnels. */
function neighbours(g: ReturnType<typeof makeGame>, x: number, y: number) {
  const out: [number, number][] = [];
  for (const d of [UP, RIGHT, DOWN, LEFT]) {
    const nx = x + dxOf(d);
    const ny = y + dyOf(d);
    if (openAt(g, nx, ny)) out.push([wrapX(g, nx), ny]);
  }
  return out;
}

describe('Bit Chase maze layouts', () => {
  it('ships exactly five mazes', () => {
    expect(MAZE_IDS).toEqual(['grid', 'circuit', 'vault', 'orbit', 'core']);
  });

  it.each(MAZE_IDS)('%s is COLS x ROWS using only # . o space -', id => {
    const rows = MAZE_LAYOUTS[id];
    expect(rows).toHaveLength(ROWS);
    rows.forEach(r => expect(r).toMatch(new RegExp(`^[#.o \\-]{${COLS}}$`)));
  });

  it.each(MAZE_IDS)('%s is symmetric left/right', id => {
    MAZE_LAYOUTS[id].forEach(r => expect(r.split('').reverse().join('')).toBe(r));
  });

  it.each(MAZE_IDS)('%s has the pen in the centre with the door on top', id => {
    const g = loaded(id);
    expect(PEN_X0 + PEN_X1).toBe(COLS - 1); // centred
    for (let y = PEN_Y0; y <= PEN_Y1; y++) for (let x = PEN_X0; x <= PEN_X1; x++) expect(g.kind[y * COLS + x]).toBe(K_PEN);
    expect(g.kind[DOOR_Y * COLS + DOOR_X]).toBe(K_DOOR);
    expect(MAZE_LAYOUTS[id][DOOR_Y][DOOR_X]).toBe('-');
    expect(g.kind[EXIT_Y * COLS + EXIT_X]).toBe(K_OPEN);
    // walled round, apart from the door
    for (let x = PEN_X0 - 1; x <= PEN_X1 + 1; x++) {
      if (x !== DOOR_X) expect(MAZE_LAYOUTS[id][PEN_Y0 - 1][x]).toBe('#');
      expect(MAZE_LAYOUTS[id][PEN_Y1 + 1][x]).toBe('#');
    }
  });

  it.each(MAZE_IDS)('%s: every corridor cell is connected', id => {
    const g = loaded(id);
    const open: number[] = [];
    for (let c = 0; c < g.n; c++) if (g.kind[c] === K_OPEN) open.push(c);
    const seen = new Set<number>([open[0]]);
    const q = [open[0]];
    while (q.length) {
      const c = q.shift()!;
      for (const [x, y] of neighbours(g, c % COLS, Math.floor(c / COLS))) {
        const k = y * COLS + x;
        if (!seen.has(k)) { seen.add(k); q.push(k); }
      }
    }
    expect(seen.size).toBe(open.length);
    // so every bit is reachable
    for (let c = 0; c < g.n; c++) if (g.bit[c] !== 0) expect(seen.has(c)).toBe(true);
  });

  it.each(MAZE_IDS)('%s has no dead ends (every corridor cell has 2+ open neighbours)', id => {
    const g = loaded(id);
    for (let c = 0; c < g.n; c++) {
      if (g.kind[c] !== K_OPEN) continue;
      expect([c % COLS, Math.floor(c / COLS), neighbours(g, c % COLS, Math.floor(c / COLS)).length >= 2])
        .toEqual([c % COLS, Math.floor(c / COLS), true]);
    }
  });

  it.each(MAZE_IDS)('%s has 4 power cores near the corners and fewer than 400 bits', id => {
    const g = loaded(id);
    let bits = 0;
    const powers: [number, number][] = [];
    for (let c = 0; c < g.n; c++) {
      if (g.bit[c] === B_BIT) bits++;
      if (g.bit[c] === B_POWER) powers.push([c % COLS, Math.floor(c / COLS)]);
    }
    expect(powers).toHaveLength(4);
    expect(bits).toBeLessThan(400);
    expect(bits).toBeGreaterThan(150);
    expect(g.bitsLeft).toBe(bits + 4);
    // one per quadrant
    const quads = new Set(powers.map(([x, y]) => `${x < COLS / 2 ? 'L' : 'R'}${y < ROWS / 2 ? 'T' : 'B'}`));
    expect(quads.size).toBe(4);
  });

  it.each(MAZE_IDS)('%s has a wrap-around tunnel row', id => {
    const g = loaded(id);
    let tunnels = 0;
    for (let y = 0; y < ROWS; y++) if (wrapsRow(g, y)) tunnels++;
    expect(tunnels).toBeGreaterThanOrEqual(1);
    expect(g.tunnel.some(t => t === 1)).toBe(true);
  });

  it.each(MAZE_IDS)('%s player start is an open corridor cell without a bit', id => {
    const g = loaded(id);
    const s = PLAYER_STARTS[id];
    expect(g.kind[s.y * COLS + s.x]).toBe(K_OPEN);
    expect(g.bit[s.y * COLS + s.x]).toBe(0);
    expect(s.y).toBeGreaterThan(PEN_Y1);
  });

  it('mazes are all different from each other', () => {
    const keys = MAZE_IDS.map(id => MAZE_LAYOUTS[id].join('\n'));
    expect(new Set(keys).size).toBe(5);
  });
});

describe('Bit Chase maze unlocks', () => {
  it('grid is free; each next maze unlocks at level 3 in the previous one', () => {
    expect(isMazeUnlocked('grid', [], {})).toBe(true);
    expect(isMazeUnlocked('circuit', [], {})).toBe(false);
    expect(isMazeUnlocked('circuit', [], { grid: 2 })).toBe(false);
    expect(isMazeUnlocked('circuit', [], { grid: 3 })).toBe(true);
    expect(isMazeUnlocked('vault', [], { grid: 9 })).toBe(false);
    expect(isMazeUnlocked('vault', [], { circuit: 3 })).toBe(true);
    expect(isMazeUnlocked('core', [], { orbit: 4 })).toBe(true);
  });

  it('a bought (server-listed) maze is open', () => {
    expect(isMazeUnlocked('orbit', ['orbit'], {})).toBe(true);
  });

  it('prices and chain match the contract', () => {
    expect(DEFAULT_CONFIG.mazes.map(m => [m.id, m.price])).toEqual([
      ['grid', 0], ['circuit', 1000], ['vault', 2000], ['orbit', 3000], ['core', 5000],
    ]);
    expect(previousMaze('grid')).toBeNull();
    expect(previousMaze('core')).toBe('orbit');
  });
});

describe('Bit Chase API normalisers', () => {
  it('normConfig falls back to defaults and keeps only shipped mazes', () => {
    expect(normConfig(null)).toEqual(DEFAULT_CONFIG);
    const c = normConfig({ enabled: false, mazes: [{ id: 'vault', name: 'Big Vault', price: 1500, unlockLevel: 4 }, { id: 'nope' }] });
    expect(c.enabled).toBe(false);
    expect(c.mazes.map(m => m.id)).toEqual(MAZE_IDS);
    expect(c.mazes.find(m => m.id === 'vault')).toEqual({ id: 'vault', name: 'Big Vault', unlockLevel: 4, price: 1500 });
    expect(c.pointsPerScore).toBe(100);
  });

  it('normProfile fills gaps and always owns the free items', () => {
    const p = normProfile({ points: 50, best: { grid: 1200 }, bestLevel: { grid: 3 }, owned: ['chase_skin_gold'], unlockedMazes: ['circuit'] });
    expect(p.points).toBe(50);
    expect(p.best.grid).toBe(1200);
    expect(p.best.core).toBe(0);
    expect(p.bestLevel.grid).toBe(3);
    expect(p.owned).toEqual(expect.arrayContaining(['chase_skin_bitplay', 'chase_theme_bitplay', 'chase_theme_retro', 'chase_skin_gold']));
    expect(p.unlockedMazes).toEqual(expect.arrayContaining(['grid', 'circuit']));
    expect(p.equipped).toEqual({ skin: 'chase_skin_bitplay', theme: 'chase_theme_bitplay' });
  });

  it('endPayload only claims an extra life the server confirmed, and caps livesUsed', () => {
    const base = { score: 900, bits: 80, powers: 1, bots: 2, levelsCleared: 0, level: 1, durationMs: 60000 };
    expect(endPayload({ ...base, livesUsed: 4, extraLife: true }, true)).toEqual({ ...base, livesUsed: 4, extraLife: true });
    // watched the video but /continue never confirmed
    expect(endPayload({ ...base, livesUsed: 4, extraLife: true }, false)).toEqual({ ...base, livesUsed: 3, extraLife: false });
    expect(endPayload({ ...base, livesUsed: 2, extraLife: false }, false)).toEqual({ ...base, livesUsed: 2, extraLife: false });
    // a confirmed continue never sneaks in without an actual extra life
    expect(endPayload({ ...base, livesUsed: 3, extraLife: false }, true).extraLife).toBe(false);
  });

  it('seedFrom turns any server seed into a 32-bit int', () => {
    expect(seedFrom(12345)).toBe(12345);
    expect(Number.isInteger(seedFrom('abc'))).toBe(true);
    expect(seedFrom('abc')).toBe(seedFrom('abc'));
  });
});
