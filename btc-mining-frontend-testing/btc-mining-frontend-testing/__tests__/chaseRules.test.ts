import {
  BOT_HOMES, CAUGHT_MS, CHASE_MS, CLEAR_MS, COLS, CONTINUE_READY_MS, EXIT_X, EXIT_Y, LAG_AHEAD, READY_MS, RELEASE_MS,
  RESUME_READY_MS, SCATTER_MS, START_LIVES,
} from '../src/games/chase/config';
import {
  ACTORS, B_BIT, B_NONE, B_POWER, BUG, BYTE, DOWN, EV_BIT, EV_BOT, EV_CAUGHT, EV_CLEAR, EV_GO, EV_LEVEL, EV_OVER, EV_POWER,
  Game, LAG, LEFT, M_ACTIVE, M_LEAVE, M_PEN, M_RETURN, PH_CHASE, PH_SCATTER, RIGHT, SPAM, ST_CAUGHT, ST_CLEAR, ST_OVER,
  ST_PAUSE, ST_PLAY, ST_READY, UP,
  advance, botFactor, botScore, botSpeed, botTarget, chooseDir, collide, forfeitGame, input, makeGame, pauseGame, playerSpeed,
  posX, posY, resetGame, resumeGame, reviveGame, startGame, summarize, vulnMs,
} from '../src/games/chase/rules';

const at = (x: number, y: number) => y * COLS + x;

/** Grid maze, in play, bots parked in the rack (never released) unless asked. */
function fresh(seed = 7): Game {
  const g = makeGame();
  resetGame(g, 'grid', seed);
  g.state = ST_PLAY;
  return g;
}

function park(g: Game) {
  for (let i = 1; i < ACTORS; i++) g.mode[i] = M_PEN;
  g.lifeMs = -1e9;
}

function placePlayer(g: Game, x: number, y: number, dir: number, p = 0, moving = 1) {
  g.ax[0] = x; g.ay[0] = y; g.dir[0] = dir; g.p[0] = p; g.moving = moving;
  g.want = -1; g.wantMs = 0;
}

function placeBot(g: Game, i: number, x: number, y: number, dir: number, mode = M_ACTIVE) {
  g.ax[i] = x; g.ay[i] = y; g.dir[i] = dir; g.p[i] = 0; g.mode[i] = mode;
}

/** Advance in 16ms frames. Returns the OR of all events. */
function run(g: Game, ms: number) {
  let ev = 0;
  for (let t = 0; t < ms; t += 16) ev |= advance(g, Math.min(16, ms - t));
  return ev;
}

describe('Bit Chase rules: speed and timing tables', () => {
  it('player runs 6.5 cells/s at level 1, +4% per level, capped at 9', () => {
    expect(playerSpeed(1)).toBeCloseTo(6.5);
    expect(playerSpeed(2)).toBeCloseTo(6.76);
    for (let l = 2; l <= 8; l++) expect(playerSpeed(l)).toBeGreaterThan(playerSpeed(l - 1));
    expect(playerSpeed(30)).toBe(9);
  });

  it('bots are a little slower than the player and catch up with levels', () => {
    expect(botFactor(1)).toBeCloseTo(0.88);
    expect(botFactor(3)).toBeCloseTo(0.93);
    expect(botFactor(50)).toBe(1);
  });

  it('vulnerable window: 7s, -0.5s per level, never under 3s', () => {
    expect(vulnMs(1)).toBe(7000);
    expect(vulnMs(5)).toBe(5000);
    expect(vulnMs(9)).toBe(3000);
    expect(vulnMs(20)).toBe(3000);
  });

  it('catch chain scores 200 / 400 / 800 / 1600', () => {
    expect([0, 1, 2, 3, 4].map(botScore)).toEqual([200, 400, 800, 1600, 1600]);
  });
});

describe('Bit Chase rules: setup', () => {
  it('starts with 3 lives, Byte outside the rack and the others inside', () => {
    const g = makeGame();
    resetGame(g, 'grid', 1);
    expect(g.lives).toBe(START_LIVES);
    expect([g.ax[0], g.ay[0]]).toEqual([10, 17]);
    expect(g.mode[BYTE]).toBe(M_ACTIVE);
    expect([g.ax[BYTE], g.ay[BYTE]]).toEqual([EXIT_X, EXIT_Y]);
    expect([g.mode[LAG], g.mode[BUG], g.mode[SPAM]]).toEqual([M_PEN, M_PEN, M_PEN]);
    expect(g.phase).toBe(PH_SCATTER);
  });

  it('a Ready pause leads into play; Ready time is not play time', () => {
    const g = makeGame();
    resetGame(g, 'grid', 1);
    startGame(g);
    expect(g.state).toBe(ST_READY);
    const ev = run(g, READY_MS + 32);
    expect(ev & EV_GO).toBeTruthy();
    expect(g.state).toBe(ST_PLAY);
    expect(g.playMs).toBeLessThan(40);
  });

  it('bots leave the rack one by one', () => {
    const g = makeGame();
    resetGame(g, 'grid', 1);
    g.state = ST_PLAY;
    run(g, RELEASE_MS[1] + 20);
    expect(g.mode[LAG]).not.toBe(M_PEN);
    expect(g.mode[BUG]).toBe(M_PEN);
    run(g, RELEASE_MS[2] - RELEASE_MS[1]);
    expect(g.mode[BUG]).not.toBe(M_PEN);
    expect(g.mode[SPAM]).toBe(M_PEN);
  });
});

describe('Bit Chase rules: movement', () => {
  it('moves smoothly 6.5 cells per second and eats the bits it passes', () => {
    const g = fresh();
    park(g);
    const ev = run(g, 1000);
    expect(posX(g, 0)).toBeCloseTo(3.5, 1);
    expect(posY(g, 0)).toBe(17);
    expect(g.bitsEaten).toBe(6);
    expect(g.score).toBe(60);
    expect(ev & EV_BIT).toBeTruthy();
    expect(g.bit[at(9, 17)]).toBe(B_NONE);
  });

  it('stops against a wall', () => {
    const g = fresh();
    park(g);
    run(g, 2500);
    expect([g.ax[0], g.ay[0], g.p[0], g.moving]).toEqual([1, 17, 0, 0]);
  });

  it('a turn toward a wall is buffered and taken at the next opening (within 250ms)', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 8, 17, LEFT, 0.5); // x = 7.5, the opening up is at x = 6
    input(g, UP);
    run(g, 400);
    expect(g.ax[0]).toBe(6);
    expect(g.dir[0]).toBe(UP);
    expect(posY(g, 0)).toBeLessThan(17);
  });

  it('a buffered turn expires after ~250ms', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 9, 17, LEFT, 0.5); // x = 8.5: the opening at 6 is ~385ms away
    input(g, UP);
    run(g, 500);
    expect(g.dir[0]).toBe(LEFT);
    expect(posY(g, 0)).toBe(17);
    expect(posX(g, 0)).toBeLessThan(6);
  });

  it('turns straight away when stopped', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 1, 17, LEFT, 0, 0);
    input(g, UP);
    run(g, 100);
    expect(g.dir[0]).toBe(UP);
    expect(posY(g, 0)).toBeLessThan(17);
  });

  it('reverses instantly, mid-cell, without jumping', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 8, 17, LEFT, 0.3);
    const before = posX(g, 0);
    input(g, RIGHT);
    expect(g.dir[0]).toBe(RIGHT);
    expect(posX(g, 0)).toBeCloseTo(before);
    run(g, 100);
    expect(posX(g, 0)).toBeGreaterThan(before);
  });

  it('wraps through the side tunnel', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 2, 12, LEFT);
    run(g, 500);
    expect(g.ax[0]).toBeGreaterThanOrEqual(19);
    expect(posX(g, 0)).toBeGreaterThan(18);
    expect(g.ay[0]).toBe(12);
  });

  it('bots slow down in the tunnel', () => {
    const g = fresh();
    placeBot(g, BYTE, 2, 12, LEFT);
    const inTunnel = botSpeed(g, BYTE);
    placeBot(g, BYTE, 4, 17, LEFT);
    expect(inTunnel).toBeLessThan(botSpeed(g, BYTE) * 0.6);
  });
});

describe('Bit Chase rules: power cores and vulnerable bots', () => {
  it('a power core scores 50, turns the bots vulnerable and reverses them', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 2, 17, LEFT);
    g.bit[at(1, 17)] = B_POWER;
    placeBot(g, BYTE, 10, 15, RIGHT);
    const ev = run(g, 200);
    expect(ev & EV_POWER).toBeTruthy();
    expect(g.score).toBe(50);
    expect(g.powers).toBe(1);
    expect(g.fright[BYTE]).toBe(1);
    expect(g.fright[LAG]).toBe(1); // in the rack too
    expect(g.dir[BYTE]).toBe(LEFT);
    expect(g.frightMs).toBeGreaterThan(6500);
  });

  it('vulnerable bots are slower and the window runs out', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 1, 23, UP, 0, 0);
    g.bit[at(1, 23)] = B_NONE;
    placeBot(g, BYTE, 4, 17, LEFT);
    const normal = botSpeed(g, BYTE);
    g.fright[BYTE] = 1;
    expect(botSpeed(g, BYTE)).toBeLessThan(normal);
    g.frightMs = 300;
    g.mode[BYTE] = M_PEN;
    run(g, 320);
    expect(g.fright[BYTE]).toBe(0);
    expect(g.frightMs).toBe(0);
  });

  it('catching vulnerable bots scores 200, 400, 800, 1600 and sends them home', () => {
    const g = fresh();
    for (let i = 1; i < ACTORS; i++) { placeBot(g, i, 4, 17, LEFT); g.fright[i] = 1; }
    g.chain = 0;
    let ev = 0;
    for (let i = 1; i < ACTORS; i++) ev |= collide(g, i);
    expect(ev & EV_BOT).toBeTruthy();
    expect(g.score).toBe(200 + 400 + 800 + 1600);
    expect(g.bots).toBe(4);
    for (let i = 1; i < ACTORS; i++) { expect(g.mode[i]).toBe(M_RETURN); expect(g.fright[i]).toBe(0); }
    expect(g.state).toBe(ST_PLAY);
  });

  it('a caught bot returns to the rack as a spark and comes out again', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 1, 23, UP, 0, 0);
    placeBot(g, BYTE, 4, 17, RIGHT, M_RETURN);
    const seen = new Set<number>();
    for (let t = 0; t < 8000 && g.mode[BYTE] !== M_ACTIVE; t += 16) { advance(g, 16); seen.add(g.mode[BYTE]); }
    expect(seen.has(M_LEAVE)).toBe(true);
    expect(g.mode[BYTE]).toBe(M_ACTIVE);
    expect([g.ax[BYTE], g.ay[BYTE]]).toEqual([EXIT_X, EXIT_Y]);
  });
});

describe('Bit Chase rules: bot personalities', () => {
  function chase(g: Game) { g.phase = PH_CHASE; }

  it('Byte targets the player cell', () => {
    const g = fresh();
    chase(g);
    placePlayer(g, 4, 20, LEFT);
    botTarget(g, BYTE);
    expect([g.tx[BYTE], g.ty[BYTE]]).toEqual([4, 20]);
  });

  it('Lag targets 4 cells ahead of the player', () => {
    const g = fresh();
    chase(g);
    placePlayer(g, 10, 20, LEFT);
    botTarget(g, LAG);
    expect([g.tx[LAG], g.ty[LAG]]).toEqual([10 - LAG_AHEAD, 20]);
    placePlayer(g, 10, 20, UP);
    botTarget(g, LAG);
    expect([g.tx[LAG], g.ty[LAG]]).toEqual([10, 20 - LAG_AHEAD]);
  });

  it('Bug patrols its home corner until the player is within 8 cells', () => {
    const g = fresh();
    chase(g);
    placePlayer(g, 19, 1, LEFT);
    placeBot(g, BUG, 1, 23, UP);
    botTarget(g, BUG);
    expect([g.tx[BUG], g.ty[BUG]]).toEqual([BOT_HOMES[BUG - 1].x, BOT_HOMES[BUG - 1].y]);
    placePlayer(g, 4, 20, LEFT);
    botTarget(g, BUG);
    expect([g.tx[BUG], g.ty[BUG]]).toEqual([4, 20]);
  });

  it('Spam picks a seeded random target every few seconds', () => {
    const a = fresh(99);
    const b = fresh(99);
    park(a); park(b);
    placePlayer(a, 1, 23, UP, 0, 0); placePlayer(b, 1, 23, UP, 0, 0);
    run(a, 50); run(b, 50);
    expect([a.spamX, a.spamY]).toEqual([b.spamX, b.spamY]);
    const first = [a.spamX, a.spamY];
    const picks = new Set<string>([first.join(',')]);
    for (let k = 0; k < 5; k++) { run(a, 3000); picks.add(`${a.spamX},${a.spamY}`); }
    expect(picks.size).toBeGreaterThan(1);
    chase(a);
    botTarget(a, SPAM);
    expect([a.tx[SPAM], a.ty[SPAM]]).toEqual([a.spamX, a.spamY]);
  });

  it('in scatter every bot heads for its home corner', () => {
    const g = fresh();
    g.phase = PH_SCATTER;
    for (let i = 1; i < ACTORS; i++) {
      botTarget(g, i);
      expect([g.tx[i], g.ty[i]]).toEqual([BOT_HOMES[i - 1].x, BOT_HOMES[i - 1].y]);
    }
  });

  it('at a junction a bot takes the open way closest to its target, never back', () => {
    const g = fresh();
    chase(g);
    placeBot(g, BYTE, 4, 17, RIGHT);
    placePlayer(g, 4, 23, LEFT); // straight below
    chooseDir(g, BYTE);
    expect(g.dir[BYTE]).toBe(DOWN);
    placePlayer(g, 1, 17, LEFT); // straight behind: it may not reverse
    placeBot(g, BYTE, 4, 17, RIGHT);
    chooseDir(g, BYTE);
    expect(g.dir[BYTE]).not.toBe(LEFT);
  });

  it('ties are broken up > left > down > right', () => {
    const g = fresh();
    chase(g);
    placeBot(g, BYTE, 4, 17, RIGHT);
    placePlayer(g, 4, 17, LEFT); // up, down, right are all 1 cell away
    chooseDir(g, BYTE);
    expect(g.dir[BYTE]).toBe(UP);
  });

  it('a vulnerable bot flees from the player', () => {
    const g = fresh();
    chase(g);
    placeBot(g, BYTE, 4, 17, RIGHT);
    g.fright[BYTE] = 1;
    placePlayer(g, 4, 20, LEFT); // below
    chooseDir(g, BYTE);
    expect(g.dir[BYTE]).toBe(UP);
  });
});

describe('Bit Chase rules: scatter / chase phases', () => {
  it('scatter 7s, then chase 20s, then scatter again', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 1, 17, LEFT, 0, 0);
    run(g, SCATTER_MS - 100);
    expect(g.phase).toBe(PH_SCATTER);
    run(g, 200);
    expect(g.phase).toBe(PH_CHASE);
    run(g, CHASE_MS - 200);
    expect(g.phase).toBe(PH_CHASE);
    run(g, 200);
    expect(g.phase).toBe(PH_SCATTER);
  });

  it('bots reverse on a phase change', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 1, 23, UP, 0, 0);
    g.bit[at(1, 23)] = B_NONE;
    placeBot(g, BYTE, 7, 17, RIGHT);
    g.p[BYTE] = 0.4;
    g.phaseMs = 10;
    advance(g, 16);
    expect(g.phase).toBe(PH_CHASE);
    expect(g.dir[BYTE]).toBe(LEFT);
  });

  it('the phase clock stops while the bots are vulnerable', () => {
    const g = fresh();
    park(g);
    placePlayer(g, 1, 17, LEFT, 0, 0);
    g.frightMs = 2000;
    const before = g.phaseMs;
    run(g, 1000);
    expect(g.phaseMs).toBe(before);
  });
});

describe('Bit Chase rules: lives, levels and the end', () => {
  it('being caught costs a life, glitches out, then everyone resets behind a Ready pause', () => {
    const g = fresh();
    placePlayer(g, 4, 17, LEFT);
    g.bit[at(3, 17)] = B_NONE;
    const bitsBefore = g.bitsLeft;
    placeBot(g, BYTE, 3, 17, RIGHT);
    const ev = run(g, 200);
    expect(ev & EV_CAUGHT).toBeTruthy();
    expect(g.state).toBe(ST_CAUGHT);
    expect(g.lives).toBe(START_LIVES - 1);
    run(g, CAUGHT_MS + 16);
    expect(g.state).toBe(ST_READY);
    expect([g.ax[0], g.ay[0]]).toEqual([10, 17]);
    expect([g.ax[BYTE], g.ay[BYTE]]).toEqual([EXIT_X, EXIT_Y]);
    expect(g.bitsLeft).toBe(bitsBefore); // bits stay eaten
  });

  it('game over at 0 lives; one extra life resumes the same level and bits', () => {
    const g = fresh();
    g.lives = 1;
    g.level = 2;
    g.bit[at(5, 5)] = B_NONE;
    const left = g.bitsLeft - 1;
    g.bitsLeft = left;
    placePlayer(g, 4, 17, LEFT);
    placeBot(g, BYTE, 4, 17, RIGHT);
    collide(g, BYTE);
    const ev = run(g, CAUGHT_MS + 32);
    expect(ev & EV_OVER).toBeTruthy();
    expect(g.state).toBe(ST_OVER);
    expect(reviveGame(g)).toBe(true);
    expect(g.lives).toBe(1);
    expect(g.state).toBe(ST_READY);
    expect(g.readyMs).toBe(CONTINUE_READY_MS);
    expect(g.level).toBe(2);
    expect(g.bitsLeft).toBe(left);
    const s = summarize(g);
    expect(s.extraLife).toBe(true);
    expect(s.livesUsed).toBe(1);
    g.state = ST_OVER;
    expect(reviveGame(g)).toBe(false); // once per game
  });

  it('clearing every bit clears the level: +500 x level, then the next level is faster', () => {
    const g = fresh();
    park(g);
    for (let c = 0; c < g.n; c++) g.bit[c] = B_NONE;
    g.bit[at(9, 17)] = B_BIT;
    g.bitsLeft = 1;
    g.score = 0;
    const ev = run(g, 200);
    expect(ev & EV_CLEAR).toBeTruthy();
    expect(g.state).toBe(ST_CLEAR);
    expect(g.score).toBe(10 + 500);
    expect(g.levelsCleared).toBe(1);
    const ev2 = run(g, CLEAR_MS + 16);
    expect(ev2 & EV_LEVEL).toBeTruthy();
    expect(g.level).toBe(2);
    expect(g.state).toBe(ST_READY);
    expect(g.bitsLeft).toBe(g.bitsTotal);
    expect([g.ax[0], g.ay[0]]).toEqual([10, 17]);
    expect(playerSpeed(g.level)).toBeGreaterThan(playerSpeed(1));
    expect(botSpeed(g, BYTE)).toBeGreaterThan(playerSpeed(1) * botFactor(1));
  });

  it('level 2 clear scores 1000', () => {
    const g = fresh();
    park(g);
    g.level = 2;
    for (let c = 0; c < g.n; c++) g.bit[c] = B_NONE;
    g.bit[at(9, 17)] = B_BIT;
    g.bitsLeft = 1;
    g.score = 0;
    run(g, 200);
    expect(g.score).toBe(10 + 1000);
  });

  it('pause freezes play; resume goes through a short Ready', () => {
    const g = fresh();
    park(g);
    run(g, 100);
    const pos = posX(g, 0);
    const played = g.playMs;
    pauseGame(g);
    expect(g.state).toBe(ST_PAUSE);
    run(g, 1000);
    expect(posX(g, 0)).toBe(pos);
    expect(g.playMs).toBe(played);
    resumeGame(g);
    expect(g.state).toBe(ST_READY);
    expect(g.readyMs).toBe(RESUME_READY_MS);
  });

  it('forfeit ends the game; the summary counts active play only', () => {
    const g = makeGame();
    resetGame(g, 'grid', 1);
    startGame(g);
    park(g);
    run(g, READY_MS + 1000);
    expect(forfeitGame(g)).toBe(true);
    expect(g.state).toBe(ST_OVER);
    const s = summarize(g);
    expect(s.durationMs).toBeGreaterThan(900);
    expect(s.durationMs).toBeLessThan(1100);
    expect(s).toEqual(expect.objectContaining({ level: 1, levelsCleared: 0, livesUsed: 0, extraLife: false, bots: 0, powers: 0 }));
    expect(s.score).toBe(s.bits * 10);
  });

  it('survives a long random session without breaking invariants', () => {
    const g = makeGame();
    resetGame(g, 'circuit', 3);
    startGame(g);
    let r = 1;
    for (let f = 0; f < 20000 && g.state !== ST_OVER; f++) {
      r = (r * 1103515245 + 12345) & 0x7fffffff;
      if (f % 20 === 0) input(g, r % 4);
      advance(g, 16 + (r % 20));
      for (let i = 0; i < ACTORS; i++) {
        expect(g.p[i]).toBeGreaterThanOrEqual(0);
        expect(g.p[i]).toBeLessThan(1.0001);
        expect(g.ay[i]).toBeGreaterThanOrEqual(0);
        expect(g.ay[i]).toBeLessThan(g.rows);
      }
      expect(g.bitsLeft).toBeGreaterThanOrEqual(0);
    }
    expect(g.livesLost).toBeLessThanOrEqual(START_LIVES);
  });
});

describe('lives bought with Play Points and life upgrades', () => {
  it('a game can start with upgraded lives (clamped to 1..5)', () => {
    const g = makeGame();
    resetGame(g, 'grid', 3, 5);
    expect(g.lives).toBe(5);
    expect(summarize(g).startLives).toBe(5);
    resetGame(g, 'grid', 3, 9);
    expect(g.lives).toBe(5);
    resetGame(g, 'grid', 3, 0);
    expect(g.lives).toBe(START_LIVES);
    resetGame(g, 'grid', 3);
    expect(g.lives).toBe(START_LIVES);
  });

  it('paid lives stack with the free video life and are counted separately', () => {
    const g = fresh();
    g.state = ST_OVER;
    expect(reviveGame(g, true)).toBe(true);
    expect(g.lives).toBe(1);
    expect(g.continued).toBe(0);
    g.state = ST_OVER;
    expect(reviveGame(g)).toBe(true); // the free video life is still there
    g.state = ST_OVER;
    expect(reviveGame(g)).toBe(false);
    expect(reviveGame(g, true)).toBe(true);
    const s = summarize(g);
    expect(s.livesBought).toBe(2);
    expect(s.extraLife).toBe(true);
  });

  it('no revive while the game is still running', () => {
    const g = fresh();
    expect(reviveGame(g, true)).toBe(false);
    expect(g.bought).toBe(0);
  });
});
