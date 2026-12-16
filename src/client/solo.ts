import { applyAction, initialState, playerMatch, snapshot } from '../server/engine';
import type { Action } from '../shared/protocol';
import { cells, randomFleet, SHIPS, type Shot } from '../shared/game';

export const HUMAN = 'human';
export const BOT = 'computer';

// Count legal locations of each remaining vessel. Lines through unresolved
// hits take priority. Ties use cell order, including within a three-shot salvo.
export function chooseTargets(shots: Shot[], charged: boolean) {
  const tried = new Set(shots.map((s) => s.cell));
  const ruledOut = new Set(
    shots.flatMap((s) => (s.result === 'MISS' ? [s.cell] : (s.sunkCells ?? []))),
  );
  const scores = Array<number>(100).fill(0);
  for (const { id, length } of SHIPS) {
    if (shots.some((s) => s.ship === id)) continue;
    for (const vertical of [false, true]) {
      for (let y = 0; y <= (vertical ? 10 - length : 9); y++) {
        for (let x = 0; x <= (vertical ? 9 : 10 - length); x++) {
          const line = cells({ id, x, y, vertical });
          if (line.some((cell) => ruledOut.has(cell))) continue;
          const hits = line.filter((cell) => tried.has(cell)).length;
          for (const cell of line) scores[cell] += 100 ** hits;
        }
      }
    }
  }
  const options = scores.map((_, i) => i).filter((i) => !tried.has(i));
  options.sort((a, b) => scores[b] - scores[a] || a - b);
  return options.slice(0, charged && options.length >= 3 ? 3 : 1);
}

export function startSolo(round: number) {
  const room = initialState(false);
  room.users = [HUMAN, BOT].map((id) => ({
    id,
    name: id === HUMAN ? 'Captain' : 'Mariner',
    ready: true,
    connection: id,
    credentialHash: '',
  }));
  applyAction(room, HUMAN, { type: 'challenge', target: BOT });
  applyAction(
    room,
    BOT,
    { type: 'respond', challenge: room.challenges[0].id, accept: true },
    Date.now(),
    () => 0,
  );
  const match = playerMatch(room, HUMAN)!;
  // A reproducible fleet per round, independent of the human deployment.
  let seed = round;
  const fleet = randomFleet(() => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
  applyAction(room, BOT, { type: 'fleet', match: match.id, fleet });
  return room;
}

export const SOLO_SAVE = 'battleships-solo-v1';
export const SOLO_DRAFT = 'battleships-solo-fleet';
export function clearSolo() {
  try {
    sessionStorage.removeItem(SOLO_SAVE);
    sessionStorage.removeItem(SOLO_DRAFT);
  } catch {
    /* Storage is optional. */
  }
}

export type SoloGame = { round: number; room: ReturnType<typeof startSolo>; actions: Action[] };
export function newGame(round: number): SoloGame {
  return { round, room: startSolo(round), actions: [] };
}

// Reconstruct using the same legality checks and deterministic opponent as live play.
// Only human commands are saved. Never trust a stored board, result or bot decision.
export function replaySolo(saved: string): SoloGame {
  const { round, actions } = JSON.parse(saved);
  if (!Number.isSafeInteger(round) || round < 1 || !Array.isArray(actions) || actions.length > 102)
    throw new Error('Invalid solo game');
  const game = newGame(round);
  const match = playerMatch(game.room, HUMAN)!;
  for (const action of actions) {
    if (!['fleet', 'fire', 'forfeit'].includes(action.type)) throw new Error('Invalid solo move');
    const move = { ...action, match: match.id };
    applyAction(game.room, HUMAN, move);
    if (!playerMatch(game.room, HUMAN)) throw new Error('Cancelled solo game');
    game.actions.push(move);
    computerTurn(game.room);
  }
  return game;
}

export function computerTurn(room: ReturnType<typeof startSolo>) {
  const match = snapshot(room, BOT).match;
  if (match?.phase !== 'playing' || match.turn !== BOT) return;
  const own = match.boards.find((b) => b.player === BOT)!;
  const opponent = match.boards.find((b) => b.player === HUMAN)!;
  const targets = chooseTargets(opponent.shots, own.cooldown === 0);
  applyAction(room, BOT, { type: 'fire', match: match.id, revision: match.revision, targets });
}
