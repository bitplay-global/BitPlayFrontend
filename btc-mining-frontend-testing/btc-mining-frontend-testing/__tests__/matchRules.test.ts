import { CELLS, COLS, PRISM_KIND, ROWS, SP_BOMB, SP_COL, SP_NONE, SP_PRISM, SP_ROW, levelDef, starsFor } from '../src/games/match/config';
import {
  Grid, applyClear, expand, findHint, findRuns, gravity, hasMove, idx, makeBoard, makeRng, newCell, planMatches, shuffle,
  swapClear, trySwap,
} from '../src/games/match/rules';

/** Board from rows of digits ('.' = empty), kinds 0-5. */
function board(rows: string[]): Grid {
  const g: Grid = new Array(CELLS).fill(null);
  rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch !== '.') g[idx(x, y)] = newCell(Number(ch)); }));
  return g;
}
/** A filler pattern with no runs: alternates 4/5 in a checker so nothing lines up. */
const FILL = ['45454545', '54545454', '45454545', '54545454', '45454545', '54545454', '45454545', '54545454'];
const withRows = (over: Record<number, string>) => FILL.map((r, y) => over[y] ?? r);

describe('Bit Match rules', () => {
  it('fresh boards have no runs, always a move, and are seed-reproducible', () => {
    for (let s = 1; s < 40; s++) {
      const g = makeBoard(makeRng(s), s % 2 ? 5 : 6);
      expect(findRuns(g)).toHaveLength(0);
      expect(hasMove(g)).toBe(true);
      expect(g.every(c => c && c.kind >= 0 && c.kind < 6)).toBe(true);
    }
    const a = makeBoard(makeRng(99), 6).map(c => c!.kind).join('');
    const b = makeBoard(makeRng(99), 6).map(c => c!.kind).join('');
    expect(a).toBe(b);
  });

  it('finds horizontal and vertical runs', () => {
    const g = board(withRows({ 0: '00045454', 1: '14545454', 2: '15454545', 3: '14545454' }));
    const runs = findRuns(g);
    expect(runs.map(r => r.dir).sort()).toEqual(['h', 'v']);
    expect(runs.find(r => r.dir === 'h')!.cells).toEqual([0, 1, 2]);
    expect(runs.find(r => r.dir === 'v')!.cells).toEqual([idx(0, 1), idx(0, 2), idx(0, 3)]);
  });

  it('a swap that makes no match is undone', () => {
    const g = board(FILL);
    const before = g.map(c => c!.id).join();
    expect(trySwap(g, 0, 1)).toBe('none');
    expect(g.map(c => c!.id).join()).toBe(before);
    expect(trySwap(g, 0, 9)).toBe('none'); // not adjacent (diagonal)
  });

  it('match 3 clears 3 and scores 20 each, times the combo', () => {
    const g = board(withRows({ 0: '00145454' }));
    g[3] = newCell(0);
    expect(trySwap(g, 2, 3)).toBe('match');
    const plan = planMatches(g, findRuns(g), [2, 3]);
    expect(plan.create).toHaveLength(0);
    const r = applyClear(g, plan, 2);
    expect(r.cleared).toHaveLength(3);
    expect(r.gained).toBe(3 * 20 * 2);
    expect(r.collected[0]).toBe(3);
  });

  it('4 in a row makes a row gem on the swapped cell; vertical 4 makes a column gem', () => {
    const g = board(withRows({ 0: '00005454' }));
    let plan = planMatches(g, findRuns(g), [1]);
    expect(plan.create).toEqual([{ at: 1, kind: 0, sp: SP_ROW }]);
    const v = board(withRows({ 0: '05454545', 1: '04545454', 2: '05454545', 3: '04545454' }));
    plan = planMatches(v, findRuns(v), []);
    expect(plan.create[0].sp).toBe(SP_COL);
  });

  it('5 in a row makes a prism; an L makes a bomb', () => {
    const g = board(withRows({ 0: '00000454' }));
    expect(planMatches(g, findRuns(g), []).create[0]).toMatchObject({ sp: SP_PRISM, kind: PRISM_KIND });
    const l = board(withRows({ 0: '00045454', 1: '04545454', 2: '05454545' }));
    expect(planMatches(l, findRuns(l), []).create[0].sp).toBe(SP_BOMB);
  });

  it('a row gem going off clears its whole row; a bomb clears 3x3', () => {
    const g = board(FILL);
    g[idx(3, 4)] = newCell(1, SP_ROW);
    const set = expand(g, new Set([idx(3, 4)]));
    expect(set.size).toBe(COLS);
    const b = board(FILL);
    b[idx(3, 4)] = newCell(1, SP_BOMB);
    expect(expand(b, new Set([idx(3, 4)])).size).toBe(9);
    const corner = board(FILL);
    corner[0] = newCell(1, SP_BOMB);
    expect(expand(corner, new Set([0])).size).toBe(4);
  });

  it('chain reactions: a bomb inside a row blast also goes off', () => {
    const g = board(FILL);
    g[idx(0, 4)] = newCell(1, SP_ROW);
    g[idx(7, 4)] = newCell(2, SP_BOMB);
    const set = expand(g, new Set([idx(0, 4)]));
    expect(set.has(idx(7, 3))).toBe(true);
    expect(set.has(idx(7, 5))).toBe(true);
    expect(set.size).toBe(COLS + 4);
  });

  it('swapping a prism clears every gem of the other kind', () => {
    const g = board(FILL);
    g[0] = newCell(PRISM_KIND, SP_PRISM);
    expect(trySwap(g, 0, 1)).toBe('prism');
    const clear = swapClear(g, 0, 1);
    const kind = g[0]!.kind; // the gem that moved into cell 0
    expect(clear.size).toBe(1 + g.filter(c => c && c.kind === kind).length);
    const two = board(FILL);
    two[0] = newCell(PRISM_KIND, SP_PRISM);
    two[1] = newCell(PRISM_KIND, SP_PRISM);
    trySwap(two, 0, 1);
    expect(swapClear(two, 0, 1).size).toBe(CELLS);
  });

  it('a fresh special is not set off by the match that made it', () => {
    const g = board(withRows({ 0: '00005454' }));
    g[1] = newCell(0, SP_COL); // the cell where the new gem lands already held a special
    const plan = planMatches(g, findRuns(g), [1]);
    const r = applyClear(g, plan, 1);
    expect(r.cleared.length).toBe(4);
    expect(g[1]!.sp).toBe(SP_ROW);
  });

  it('gravity drops gems and refills every gap from above', () => {
    const g = board(FILL);
    const keep = g[idx(2, 3)]!.id;
    g[idx(2, 4)] = null; g[idx(2, 5)] = null;
    const falls = gravity(g, makeRng(1), 5);
    expect(g.every(Boolean)).toBe(true);
    expect(g[idx(2, 5)]!.id).toBe(keep);
    expect(falls.filter(f => f.fromY < 0)).toHaveLength(2);
    expect(falls.find(f => f.id === keep)).toMatchObject({ fromY: 3, toY: 5 });
  });

  it('shuffle leaves a playable board with the same gems; hint finds a real move', () => {
    const g = makeBoard(makeRng(5), 6);
    const ids = g.map(c => c!.id).sort().join();
    shuffle(g, makeRng(6));
    expect(g.map(c => c!.id).sort().join()).toBe(ids);
    expect(hasMove(g)).toBe(true);
    const h = findHint(g)!;
    expect(trySwap(g, h[0], h[1])).not.toBe('none');
  });

  it('levels: deterministic, harder later, stars at 1x / 1.5x / 2x', () => {
    expect(levelDef(1)).toMatchObject({ level: 1, kinds: 5, collect: null });
    expect(levelDef(11).kinds).toBe(6);
    expect(levelDef(10).target).toBeGreaterThan(levelDef(1).target);
    expect(levelDef(50).target).toBeGreaterThan(levelDef(11).target);
    expect(levelDef(4).collect).not.toBeNull();
    expect(levelDef(0).level).toBe(1);
    expect([starsFor(999, 1000), starsFor(1000, 1000), starsFor(1500, 1000), starsFor(2000, 1000)]).toEqual([0, 1, 2, 3]);
    expect(ROWS * COLS).toBe(64);
    expect(SP_NONE).toBe(0);
  });
});
