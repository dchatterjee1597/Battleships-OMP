import { expect, it } from 'vitest';
import {
  BOT,
  HUMAN,
  chooseTargets,
  computerTurn,
  startSolo,
  replaySolo,
} from '../../src/client/solo';
import { applyAction, playerMatch, snapshot } from '../../src/server/engine';
import { SHIPS, cells, validateFleet, type Shot } from '../../src/shared/game';

it('replays only validated human moves with one bot response per firing turn', () => {
  const fleet = SHIPS.map(({ id }, y) => ({ id, x: 0, y, vertical: false }));
  const actions = [
    { type: 'fleet', fleet },
    { type: 'fire', revision: 2, targets: [9] },
  ];
  const restore = () => replaySolo(JSON.stringify({ round: 2, actions }));
  const m = playerMatch(restore().room, HUMAN)!;
  expect(m.turn).toBe(HUMAN);
  expect(m.boards[BOT].shots).toHaveLength(1);
  expect(m.boards[HUMAN].shots).toHaveLength(1);
  expect(playerMatch(restore().room, HUMAN)!.boards).toEqual(m.boards);
  actions.push(actions[1]);
  expect(restore).toThrow(/stale/);
  expect(() => replaySolo('{"round":1,"actions":[{"type":"viewing"}]}')).toThrow();
});

it('repeats its deployment per round, changes it on replay and gives the player first turn', () => {
  const fleets = [1, 1, 2].map((round) => {
    const s = startSolo(round);
    const match = snapshot(s, HUMAN).match!;
    expect(match.turn).toBe(HUMAN);
    expect(match.idleAt).toBeUndefined();
    expect(match.boards[1].fleet).toBeUndefined();
    const fleet = playerMatch(s, BOT)!.boards[BOT].fleet!;
    validateFleet(fleet);
    return fleet;
  });
  expect(fleets[0]).toEqual(fleets[1]);
  expect(fleets[1]).not.toEqual(fleets[2]);
});

it('tracks hit lines, rules out sunk ships, and chooses a legal salvo or single shot', () => {
  const hits: Shot[] = [
    { cell: 0, result: 'HIT' },
    { cell: 1, result: 'HIT' },
  ];
  expect(chooseTargets(hits, false)).toEqual([2]);
  const sunk: Shot[] = [
    hits[0],
    { cell: 1, result: 'HIT & SINK', ship: 'destroyer', sunkCells: [0, 1] },
  ];
  expect(chooseTargets(sunk, false)).not.toEqual([2]);
  const salvo = chooseTargets(hits, true);
  expect(new Set(salvo).size).toBe(3);
  expect(chooseTargets(hits, true)).toEqual(salvo);
  expect(
    chooseTargets(
      Array.from({ length: 98 }, (_, cell) => ({ cell, result: 'MISS' })),
      true,
    ),
  ).toHaveLength(1);
});

for (const win of [true, false])
  it(
    'plays a complete game to ' + (win ? 'victory' : 'defeat') + ' with legal turns and salvos',
    () => {
      const s = startSolo(1);
      const m = playerMatch(s, HUMAN)!;
      const fleet = SHIPS.map(({ id }, y) => ({ id, x: 0, y, vertical: false }));
      applyAction(s, HUMAN, { type: 'fleet', match: m.id, fleet });
      const enemy = m.boards[BOT].fleet!.flatMap(cells);
      const misses = Array.from({ length: 100 }, (_, cell) => cell).filter(
        (cell) => !enemy.includes(cell),
      );
      const plan = win ? enemy : [...misses, ...enemy];
      while (m.phase === 'playing') {
        expect(m.turn).toBe(HUMAN);
        const targets = plan.splice(0, m.boards[HUMAN].cooldown === 0 && plan.length >= 3 ? 3 : 1);
        applyAction(s, HUMAN, { type: 'fire', match: m.id, revision: m.revision, targets });
        const before = m.boards[HUMAN].shots.length;
        const count = m.boards[BOT].cooldown === 0 && before <= 97 ? 3 : 1;
        const shouldFire = m.turn === BOT;
        computerTurn(s);
        expect(m.boards[HUMAN].shots.length - before).toBe(shouldFire ? count : 0);
      }
      expect(m.winner).toBe(win ? HUMAN : BOT);
      expect(m.reason).toBe('fleet destroyed');
      expect(snapshot(s, HUMAN).match!.boards[1].fleet).toEqual(m.boards[BOT].fleet);
    },
  );
