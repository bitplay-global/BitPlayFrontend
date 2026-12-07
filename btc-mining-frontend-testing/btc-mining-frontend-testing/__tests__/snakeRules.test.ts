import {
  COLS, GRACE_MAX_MS, MODE_CLASSIC, MODE_MAZE, MODE_WRAP, OPEN_START, ROWS, START_LENGTH,
} from '../src/games/snake/config';
import {
  DOWN, EV_BONUS, EV_BONUS_GONE, EV_BONUS_SPAWN, EV_DEAD, EV_EAT, EV_GO, EV_GRACE, EV_LEVEL, Game, LEFT, RIGHT, UP,
  ST_COUNT, ST_DEAD, ST_PAUSE, ST_PLAY,
  advance, enqueue, headCell, levelFor, makeGame, pauseGame, resetGame, resumeGame, reviveGame, segAt, startCountdown,
  summarize, tick, tickFor,
} from '../src/games/snake/rules';

const at = (x: number, y: number) => y * COLS + x;

function fresh(mode = MODE_CLASSIC, maze = 'box', seed = 42): Game {
  const g = makeGame();
  resetGame(g, mode, maze, seed);
  g.state = ST_PLAY;
  return g;
}

/** Lay the body out explicitly (head first) and clear food/bonus. */
function place(g: Game, cells: number[], dir: number) {
  for (let c = 0; c < g.n; c++) g.occ[c] = 0;
  const len = cells.length;
  g.head = len - 1;
  g.len = len;
  for (let i = 0; i < len; i++) {
    g.ring[len - 1 - i] = cells[i];
    g.occ[cells[i]] += 1;
  }
  g.dir = dir;
  g.qn = 0;
  g.grow = 0;
  g.food = -1;
  g.bonus = -1;
  g.grace = 0;
}

const body = (g: Game) => Array.from({ length: g.len }, (_, i) => segAt(g, i));

describe('Bit Snake rules: setup and speed', () => {
  it('starts with length 3 in the middle, facing up', () => {
    const g = fresh();
    expect(g.len).toBe(START_LENGTH);
    expect(headCell(g)).toBe(at(OPEN_START.x, OPEN_START.y));
    expect(body(g)).toEqual([at(10, 15), at(10, 16), at(10, 17)]);
    expect(g.dir).toBe(UP);
    expect(g.food).toBeGreaterThanOrEqual(0);
    expect(g.occ[g.food]).toBe(0);
  });

  it('starts slow and speeds up ~7% every 6 food, levels 1..10, floor 120ms', () => {
    expect(levelFor(0)).toBe(1);
    expect(levelFor(5)).toBe(1);
    expect(levelFor(6)).toBe(2);
    expect(levelFor(54)).toBe(10);
    expect(levelFor(500)).toBe(10);
    expect(tickFor(1)).toBe(280);
    expect(tickFor(2)).toBe(260);
    for (let l = 2; l <= 10; l++) expect(tickFor(l)).toBeLessThan(tickFor(l - 1));
    expect(tickFor(10)).toBe(146);
    expect(tickFor(30)).toBe(120);
  });

  it('places food deterministically from the seed', () => {
    expect(fresh(MODE_CLASSIC, 'box', 7).food).toBe(fresh(MODE_CLASSIC, 'box', 7).food);
  });
});

describe('Bit Snake rules: movement and growth', () => {
  it('moves one cell per tick and keeps its length', () => {
    const g = fresh();
    tick(g);
    expect(headCell(g)).toBe(at(10, 14)); // one cell up from the centre start
    expect(g.len).toBe(3);
    expect(g.occ[at(10, 17)]).toBe(0);
  });

  it('eats food, grows by one on the next move, scores food x level', () => {
    const g = fresh();
    place(g, [at(5, 5), at(4, 5), at(3, 5)], RIGHT);
    g.food = at(6, 5);
    const ev = tick(g);
    expect(ev & EV_EAT).toBeTruthy();
    expect(g.score).toBe(1);
    expect(g.food).not.toBe(at(6, 5));
    expect(g.occ[g.food]).toBe(0);
    tick(g);
    expect(g.len).toBe(4);
  });

  it('uses the speed level at the time of eating', () => {
    const g = fresh();
    place(g, [at(5, 5), at(4, 5), at(3, 5)], RIGHT);
    g.eaten = 5; // the 6th food levels up
    g.stageFood = 5;
    g.food = at(6, 5);
    const ev = tick(g);
    expect(ev & EV_LEVEL).toBeTruthy();
    expect(g.score).toBe(1);
    expect(g.level).toBe(2);
    expect(g.tickMs).toBe(260);
  });

  it('spawns a bonus bug after every 6th food that expires after 5s', () => {
    const g = fresh();
    place(g, [at(5, 5), at(4, 5), at(3, 5)], RIGHT);
    g.eaten = 5;
    g.food = at(6, 5);
    const ev = tick(g);
    expect(ev & EV_BONUS_SPAWN).toBeTruthy();
    expect(g.bonus).toBeGreaterThanOrEqual(0);
    expect(g.bonus).not.toBe(g.food);
    // keep the snake safe: stop ticking by parking it in countdown-free play with a huge wait
    g.waitMs = 1e9;
    let gone = 0;
    for (let t = 0; t < 5100; t += 50) gone |= advance(g, 50);
    expect(gone & EV_BONUS_GONE).toBeTruthy();
    expect(g.bonus).toBe(-1);
  });

  it('a bonus bug is worth 5 food x level', () => {
    const g = fresh();
    place(g, [at(5, 5), at(4, 5), at(3, 5)], RIGHT);
    g.level = 3;
    g.bonus = at(6, 5);
    g.bonusMs = 4000;
    const ev = tick(g);
    expect(ev & EV_BONUS).toBeTruthy();
    expect(g.score).toBe(15);
    expect(g.bonusEaten).toBe(1);
    expect(g.bonus).toBe(-1);
  });
});

describe('Bit Snake rules: collisions, wall grace and wrap', () => {
  it('holds one grace tick at a wall, then dies', () => {
    const g = fresh();
    place(g, [at(COLS - 1, 5), at(COLS - 2, 5), at(COLS - 3, 5)], RIGHT);
    expect(tick(g)).toBe(EV_GRACE);
    expect(g.state).toBe(ST_PLAY);
    expect(g.waitMs).toBeLessThanOrEqual(GRACE_MAX_MS);
    expect(headCell(g)).toBe(at(COLS - 1, 5));
    expect(tick(g) & EV_DEAD).toBeTruthy();
    expect(g.state).toBe(ST_DEAD);
  });

  it('a late swipe during the grace tick saves the snake', () => {
    const g = fresh();
    place(g, [at(COLS - 1, 5), at(COLS - 2, 5), at(COLS - 3, 5)], RIGHT);
    tick(g);
    expect(enqueue(g, DOWN)).toBe(true);
    const ev = tick(g);
    expect(ev & EV_DEAD).toBeFalsy();
    expect(headCell(g)).toBe(at(COLS - 1, 6));
    expect(g.grace).toBe(0);
  });

  it('grace is real time: the hold lasts one tick length (max 150ms)', () => {
    const g = fresh();
    place(g, [at(COLS - 1, 5), at(COLS - 2, 5), at(COLS - 3, 5)], RIGHT);
    g.acc = 0;
    g.waitMs = g.tickMs;
    expect(advance(g, 100)).toBe(0);
    expect(advance(g, 100)).toBe(0);
    expect(advance(g, 80) & EV_GRACE).toBeTruthy(); // first tick at 280ms
    expect(advance(g, 100) & EV_DEAD).toBeFalsy();
    expect(advance(g, 60) & EV_DEAD).toBeTruthy();
  });

  it('maze walls also get grace', () => {
    const g = fresh(MODE_MAZE, 'tunnels');
    // tunnels: row 7 is a wall from x=0..14
    place(g, [at(5, 6), at(4, 6), at(3, 6)], DOWN);
    expect(tick(g)).toBe(EV_GRACE);
    expect(tick(g) & EV_DEAD).toBeTruthy();
  });

  it('dies on its own body without grace', () => {
    const g = fresh();
    // a hook: head at (5,5) moving down into its own body at (5,6)
    place(g, [at(5, 5), at(6, 5), at(6, 6), at(5, 6), at(4, 6)], DOWN);
    expect(tick(g) & EV_DEAD).toBeTruthy();
  });

  it('may move into the tail cell that is vacating this tick', () => {
    const g = fresh();
    // a 2x2 loop: head (5,5), then (6,5), (6,6), tail (5,6); moving down hits the tail
    place(g, [at(5, 5), at(6, 5), at(6, 6), at(5, 6)], DOWN);
    const ev = tick(g);
    expect(ev & EV_DEAD).toBeFalsy();
    expect(headCell(g)).toBe(at(5, 6));
    expect(g.occ[at(5, 6)]).toBe(1);
  });

  it('but not when the snake is about to grow', () => {
    const g = fresh();
    place(g, [at(5, 5), at(6, 5), at(6, 6), at(5, 6)], DOWN);
    g.grow = 1;
    expect(tick(g) & EV_DEAD).toBeTruthy();
  });

  it('wraps through every edge in Wrap mode', () => {
    const g = fresh(MODE_WRAP);
    place(g, [at(COLS - 1, 3), at(COLS - 2, 3), at(COLS - 3, 3)], RIGHT);
    expect(tick(g) & EV_DEAD).toBeFalsy();
    expect(headCell(g)).toBe(at(0, 3));
    place(g, [at(4, 0), at(4, 1), at(4, 2)], UP);
    tick(g);
    expect(headCell(g)).toBe(at(4, ROWS - 1));
    place(g, [at(0, 9), at(1, 9), at(2, 9)], LEFT);
    tick(g);
    expect(headCell(g)).toBe(at(COLS - 1, 9));
    place(g, [at(4, ROWS - 1), at(4, ROWS - 2), at(4, ROWS - 3)], DOWN);
    tick(g);
    expect(headCell(g)).toBe(at(4, 0));
  });
});

describe('Bit Snake rules: input queue', () => {
  it('buffers at most 2 turns and applies one per tick', () => {
    const g = fresh();
    place(g, [at(5, 5), at(4, 5), at(3, 5)], RIGHT);
    expect(enqueue(g, UP)).toBe(true);
    expect(enqueue(g, LEFT)).toBe(true);
    expect(enqueue(g, DOWN)).toBe(false); // queue full
    tick(g);
    expect(headCell(g)).toBe(at(5, 4));
    tick(g);
    expect(headCell(g)).toBe(at(4, 4));
    expect(g.qn).toBe(0);
  });

  it('ignores a reverse or duplicate of the current or last queued direction', () => {
    const g = fresh();
    place(g, [at(5, 5), at(4, 5), at(3, 5)], RIGHT);
    expect(enqueue(g, LEFT)).toBe(false);
    expect(enqueue(g, RIGHT)).toBe(false);
    expect(enqueue(g, UP)).toBe(true);
    expect(enqueue(g, UP)).toBe(false);
    expect(enqueue(g, DOWN)).toBe(false);
    expect(g.qn).toBe(1);
  });

  it('never folds the head back onto the neck', () => {
    const g = fresh();
    place(g, [at(5, 5), at(4, 5), at(3, 5)], RIGHT);
    // queue up then left: legal as a pair; applied one per tick it never reverses
    enqueue(g, UP);
    enqueue(g, LEFT);
    tick(g);
    tick(g);
    expect(g.state).toBe(ST_PLAY);
    expect(body(g)).toEqual([at(4, 4), at(5, 4), at(5, 5)]);
  });

  it('accepts input during the countdown but not when paused', () => {
    const g = fresh();
    startCountdown(g);
    expect(g.state).toBe(ST_COUNT);
    expect(enqueue(g, LEFT)).toBe(true); // facing up at the start: a sideways turn
    pauseGame(g);
    expect(g.state).toBe(ST_PAUSE);
    expect(g.qn).toBe(0);
    expect(enqueue(g, UP)).toBe(false);
  });
});

describe('Bit Snake rules: timing, countdown, pause, continue', () => {
  it('counts down 3s, then plays; only play time counts', () => {
    const g = fresh();
    startCountdown(g);
    let ev = 0;
    for (let i = 0; i < 30; i++) ev |= advance(g, 100);
    expect(ev & EV_GO).toBeTruthy();
    expect(g.state).toBe(ST_PLAY);
    expect(g.playMs).toBe(0);
    advance(g, 100);
    pauseGame(g);
    advance(g, 100);
    advance(g, 100);
    expect(g.playMs).toBe(100);
    resumeGame(g);
    expect(g.state).toBe(ST_COUNT);
    expect(summarize(g).durationMs).toBe(100);
  });

  it('caps a long frame so a hitch never skips cells', () => {
    const g = fresh();
    const h = headCell(g);
    advance(g, 5000);
    expect(headCell(g)).toBe(h); // only 100ms simulated: not a full 280ms tick yet
    advance(g, 5000);
    expect(headCell(g)).toBe(h); // 200ms
    advance(g, 5000);
    expect(headCell(g)).toBe(h - COLS); // 300ms: exactly one cell (up)
  });

  it('continue points the head at the roomiest safe neighbour and counts down', () => {
    const g = fresh();
    place(g, [at(COLS - 1, 5), at(COLS - 2, 5), at(COLS - 3, 5)], RIGHT);
    tick(g); tick(g);
    expect(g.state).toBe(ST_DEAD);
    expect(reviveGame(g)).toBe(true);
    expect(g.state).toBe(ST_COUNT);
    expect(g.continued).toBe(1);
    // right is the edge, left is the neck; up and down both reach the whole
    // board, so the tie keeps the first clockwise turn from the heading
    expect(g.dir).toBe(DOWN);
    expect(g.deathCell).toBe(-1);
    expect(summarize(g).continued).toBe(true);
    for (let i = 0; i < 40; i++) advance(g, 100);
    expect(g.state).toBe(ST_PLAY);
  });

  it('continue backs the head up when it is boxed in', () => {
    const g = fresh();
    // head in the corner (0,0) with its own body on both open sides
    place(g, [at(0, 0), at(0, 1), at(1, 1), at(1, 0), at(2, 0), at(3, 0)], LEFT);
    g.state = ST_DEAD;
    expect(reviveGame(g)).toBe(true);
    const h = headCell(g);
    const next = h + (g.dir === RIGHT ? 1 : g.dir === LEFT ? -1 : g.dir === DOWN ? COLS : -COLS);
    expect(g.occ[next]).toBe(0);
    expect(g.len).toBeLessThan(6);
    expect(g.len + g.grow).toBe(6); // lost segments grow back
  });
});

describe('Bit Snake rules: stages (6 bits or 90 s)', () => {
  it('6 bits clear a stage: stage 2, faster, banner time set', () => {
    const g = fresh();
    place(g, [at(5, 5), at(4, 5), at(3, 5)], RIGHT);
    g.stageFood = 5;
    g.playMs = 30000;
    g.food = at(6, 5);
    const ev = tick(g);
    expect(ev & EV_LEVEL).toBeTruthy();
    expect(g.stage).toBe(2);
    expect(g.stageFood).toBe(0);
    expect(g.stageMs).toBe(0);
    expect(g.stageAt).toBe(30000);
    expect(g.tickMs).toBe(tickFor(2));
  });

  it('90 s of play clear a stage even without bits', () => {
    const g = fresh();
    place(g, [at(5, 5), at(4, 5), at(3, 5)], RIGHT);
    g.stageMs = 90000 - 50;
    g.waitMs = 1e9; // no ticks, just time
    const ev = advance(g, 60);
    expect(ev & EV_LEVEL).toBeTruthy();
    expect(g.stage).toBe(2);
    expect(g.level).toBe(2);
    expect(summarize(g).stages).toBe(1);
  });

  it('stages go on past 10 but speed stays at level 10', () => {
    const g = fresh();
    g.stage = 10; g.level = 10;
    g.stageMs = 90000; g.waitMs = 1e9;
    advance(g, 1);
    expect(g.stage).toBe(11);
    expect(g.level).toBe(10);
  });

  it('pauses and countdowns do not count toward the 90 s', () => {
    const g = fresh();
    g.state = ST_PAUSE;
    advance(g, 100);
    expect(g.stageMs).toBe(0);
  });
});
