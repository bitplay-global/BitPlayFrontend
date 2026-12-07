import {
  COLS, DEFAULT_CONFIG, MAZE_IDS, MAZE_LAYOUTS, MAZE_STARTS, MODE_MAZE, ROWS, START_LENGTH, isMazeUnlocked,
} from '../src/games/snake/config';
import { RIGHT, floodSize, headCell, makeGame, nextCell, resetGame } from '../src/games/snake/rules';
import { createClaimQueue } from '../src/games/shared/claimQueue';
import { normConfig, normProfile, seedFrom } from '../src/games/snake/api';

jest.mock('../src/config/api', () => ({ SERVER_BASE_URL: 'http://test', getMobileSecurityHeaders: () => ({}) }));

describe('Bit Snake maze layouts', () => {
  it.each(MAZE_IDS)('%s is COLS x ROWS', id => {
    const rows = MAZE_LAYOUTS[id];
    expect(rows).toHaveLength(ROWS);
    rows.forEach(r => expect(r).toMatch(new RegExp(`^[.#]{${COLS}}$`)));
  });

  it.each(MAZE_IDS)('%s has a fully connected free area', id => {
    const g = makeGame();
    resetGame(g, MODE_MAZE, id, 1);
    // clear the body so the flood sees every free cell
    for (let c = 0; c < g.n; c++) g.occ[c] = 0;
    let free = 0;
    for (let c = 0; c < g.n; c++) if (g.walls[c] === 0) free++;
    const start = MAZE_STARTS[id];
    expect(floodSize(g, start.y * COLS + start.x, g.n)).toBe(free);
    expect(free).toBeGreaterThan(g.n * 0.7);
  });

  it.each(MAZE_IDS)('%s leaves a safe start corridor', id => {
    const g = makeGame();
    resetGame(g, MODE_MAZE, id, 1);
    expect(g.len).toBe(START_LENGTH);
    for (let i = 0; i < g.len; i++) expect(g.walls[g.ring[i]]).toBe(0);
    // at least 8 free cells straight ahead
    let c = headCell(g);
    for (let i = 0; i < 8; i++) {
      c = nextCell(g, c, RIGHT);
      expect(c).toBeGreaterThanOrEqual(0);
      expect(g.walls[c]).toBe(0);
    }
    expect(g.walls[g.food]).toBe(0);
    expect(g.occ[g.food]).toBe(0);
  });
});

describe('Bit Snake unlocks and config', () => {
  it('box is always open; others by unlock list or the previous best', () => {
    expect(isMazeUnlocked('box', [], {})).toBe(true);
    expect(isMazeUnlocked('tunnels', [], {})).toBe(false);
    expect(isMazeUnlocked('tunnels', [], { box: 29 })).toBe(false);
    expect(isMazeUnlocked('tunnels', [], { box: 30 })).toBe(true);
    expect(isMazeUnlocked('cross', ['cross'], {})).toBe(true);
    expect(isMazeUnlocked('cross', [], { box: 100 })).toBe(false);
  });

  it('ships the server defaults', () => {
    expect(DEFAULT_CONFIG.mazes.map(m => [m.id, m.unlockScore, m.price])).toEqual([
      ['box', 0, 0], ['tunnels', 30, 800], ['cross', 40, 1500], ['spiral', 50, 2500], ['rooms', 60, 4000],
    ]);
    expect(DEFAULT_CONFIG.skins.map(s => s.price)).toEqual([0, 1500, 4000, 9000]);
    expect(DEFAULT_CONFIG.themes.map(s => [s.id, s.price])).toEqual([
      ['snake_theme_bitplay', 0], ['snake_theme_lcd', 0], ['snake_theme_midnight', 1000], ['snake_theme_sunset', 2500],
    ]);
    expect([DEFAULT_CONFIG.pointsPerFood, DEFAULT_CONFIG.bestBonus, DEFAULT_CONFIG.maxPointsPerGame]).toEqual([2, 20, 150]);
  });

  it('normalises config and profile defensively', () => {
    expect(normConfig(null)).toBe(DEFAULT_CONFIG);
    const c = normConfig({ enabled: false, mazes: [{ id: 'tunnels', price: 10 }, { id: 'unknown', price: 1 }] });
    expect(c.enabled).toBe(false);
    expect(c.mazes.find(m => m.id === 'tunnels')!.price).toBe(10);
    expect(c.mazes.map(m => m.id)).toEqual(MAZE_IDS);
    const p = normProfile({ points: 12, best: { classic: 5, maze: { spiral: 7 } }, unlockedMazes: ['cross'] });
    expect(p.best.classic).toBe(5);
    expect(p.best.maze.spiral).toBe(7);
    expect(p.best.maze.box).toBe(0);
    expect(p.unlockedMazes).toEqual(['box', 'cross']);
    expect(p.equipped.skin).toBe('snake_skin_classic');
    expect(p.equipped.theme).toBe('snake_theme_bitplay');
    expect(p.owned).toEqual(expect.arrayContaining(['snake_skin_classic', 'snake_theme_bitplay', 'snake_theme_lcd']));
  });

  it('turns any server seed into a 32-bit int', () => {
    expect(seedFrom(2147483647)).toBe(2147483647);
    expect(seedFrom('abc')).toBe(seedFrom('abc'));
    expect(Number.isInteger(seedFrom(undefined))).toBe(true);
  });
});

describe('claim queue', () => {
  it('retries transient failures and stops on a 4xx', async () => {
    const q = createClaimQueue([0, 1, 1]);
    let n = 0;
    await expect(q(async () => { n++; if (n < 3) throw new Error('net'); return 'ok'; })).resolves.toBe('ok');
    let m = 0;
    const gone: any = new Error('expired');
    gone.status = 410;
    await expect(q(async () => { m++; throw gone; })).rejects.toBe(gone);
    expect(m).toBe(1);
  });
});
