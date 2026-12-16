import { describe, expect, it } from 'vitest';
import {
  applyAction,
  capacity,
  cleanExpired,
  connect,
  disconnect,
  initialState,
  playerMatch,
  reset,
  snapshot,
  type RoomState,
} from '../../src/server/engine';
import { SHIPS } from '../../src/shared/game';

function community(count = 12, online = count) {
  const s = initialState();
  s.users = Array.from({ length: count }, (_, i) => ({
    id: `u${i}`,
    name: `Captain ${i}`,
    credentialHash: `secret${i}`,
    ready: true,
    connection: i < online ? `c${i}` : null,
  }));
  return s;
}
const fleet = SHIPS.map((ship, y) => ({ id: ship.id, x: 0, y, vertical: false }));
function start(s: RoomState, a = 'u0', b = 'u1', playing = true) {
  applyAction(s, a, { type: 'challenge', target: b }, 0);
  const challenge = s.challenges.find((c) => c.from === a)!;
  applyAction(s, b, { type: 'respond', challenge: challenge.id, accept: true }, 1, () => 0);
  const match = playerMatch(s, a)!;
  if (playing)
    for (const id of [a, b]) applyAction(s, id, { type: 'fleet', match: match.id, fleet }, 2);
  return match;
}

describe('independent community matches', () => {
  it('allows twelve battles, rechecks acceptance and releases a slot before cleanup', () => {
    const s = community(28);
    applyAction(s, 'u24', { type: 'challenge', target: 'u25' }, 0);
    const challenge = s.challenges[0].id;
    const games = Array.from({ length: 12 }, (_, i) => start(s, 'u' + 2 * i, 'u' + (2 * i + 1)));
    const accept = () => applyAction(s, 'u25', { type: 'respond', challenge, accept: true }, 5);
    expect(accept).toThrow(/slots/);
    expect(() => applyAction(s, 'u26', { type: 'challenge', target: 'u27' }, 3)).toThrow(/slots/);
    applyAction(s, 'u0', { type: 'forfeit', match: games[0].id }, 4);
    accept();
    expect(Object.keys(s.matches)).toHaveLength(13);
    expect(snapshot(s, 'u26').matches).toHaveLength(12);
  });
  it('prevents shared-player and duplicate acceptance while preserving unrelated challenges', () => {
    const s = community();
    applyAction(s, 'u0', { type: 'challenge', target: 'u1' }, 0);
    applyAction(s, 'u2', { type: 'challenge', target: 'u1' }, 0);
    applyAction(s, 'u3', { type: 'challenge', target: 'u4' }, 0);
    const [one, two, independent] = s.challenges;
    applyAction(s, 'u1', { type: 'respond', challenge: one.id, accept: true }, 1);
    for (const challenge of [one, two])
      expect(() =>
        applyAction(s, 'u1', { type: 'respond', challenge: challenge.id, accept: true }, 2),
      ).toThrow();
    expect(s.challenges).toEqual([independent]);
    expect(() => applyAction(s, 'u1', { type: 'challenge', target: 'u5' }, 2)).toThrow();
  });
  it('isolates actions, secrecy, spectator routing, forfeit and cleanup', () => {
    const s = community();
    const a = start(s);
    const b = start(s, 'u2', 'u3');
    applyAction(s, 'u4', { type: 'spectate', match: a.id }, 3);
    applyAction(s, 'u5', { type: 'spectate', match: b.id }, 3);
    const beforeB = structuredClone(b);
    expect(() =>
      applyAction(s, 'u0', { type: 'fire', match: b.id, revision: b.revision, targets: [0] }, 4),
    ).toThrow(/Spectators/);
    applyAction(s, 'u0', { type: 'fire', match: a.id, revision: a.revision, targets: [0] }, 4);
    expect(b).toEqual(beforeB);
    expect(snapshot(s, 'u5').match!.events).not.toContain(a.events.at(-1));
    expect(snapshot(s, 'u6').match).toBeNull();
    for (const viewer of ['u4', 'u5'])
      expect(JSON.stringify(snapshot(s, viewer))).not.toMatch(
        /credentialHash|secret\d|"fleet"|"vertical"/,
      );
    expect(
      snapshot(s, 'u0')
        .match!.boards.filter((board) => board.fleet)
        .map((board) => board.player),
    ).toEqual(['u0']);
    disconnect(s, 'u0', 'c0', 5);
    cleanExpired(s, 90_005);
    expect(b).toEqual(beforeB);
    applyAction(s, 'u1', { type: 'lobby', match: a.id }, 90_006);
    expect(s.users[4].watching).toBeUndefined();
    expect(s.users[5].watching).toBe(b.id);
    expect(b).toEqual(beforeB);
  });
  it('spectators leave before switching or challenging and restore readiness', () => {
    const s = community();
    const a = start(s);
    const b = start(s, 'u2', 'u3');
    applyAction(s, 'u4', { type: 'ready', ready: false }, 2);
    applyAction(s, 'u5', { type: 'challenge', target: 'u6' }, 2);
    applyAction(s, 'u5', { type: 'spectate', match: a.id }, 3);
    expect(s.challenges).toHaveLength(0);
    applyAction(s, 'u4', { type: 'spectate', match: a.id }, 3);
    expect(snapshot(s, 'u6').users.find((u) => u.id === 'u5')).toMatchObject({
      activity: 'spectating',
      ready: false,
      matchId: a.id,
    });
    expect(() => applyAction(s, 'u5', { type: 'spectate', match: b.id }, 4)).toThrow(/lobby/);
    expect(() => applyAction(s, 'u6', { type: 'challenge', target: 'u5' }, 4)).toThrow();
    expect(() => applyAction(s, 'u5', { type: 'forfeit', match: a.id }, 4)).toThrow();
    applyAction(s, 'u5', { type: 'leaveSpectating' }, 4);
    expect(snapshot(s, 'u5').users.find((u) => u.id === 'u5')!.ready).toBe(true);
    applyAction(s, 'u5', { type: 'spectate', match: b.id }, 5);
    reset(s, a.id);
    expect(s.users[4].ready).toBe(false);
    expect(s.users[5].watching).toBe(b.id);
  });
});

describe('reconnect lifecycle', () => {
  for (const playing of [false, true])
    it(`restores ${playing ? 'combat' : 'placement'} without changing game state`, () => {
      const s = community();
      const m = start(s, 'u0', 'u1', playing);
      const before = structuredClone(m);
      disconnect(s, 'u0', 'c0', 100);
      expect(m.disconnected).toEqual({ u0: 90_100 });
      const action = playing
        ? { type: 'fire', match: m.id, revision: m.revision, targets: [99] }
        : { type: 'fleet', match: m.id, fleet };
      expect(() => applyAction(s, 'u1', action, 101)).toThrow(/paused/);
      disconnect(s, 'u0', 'c0', 500);
      expect(m.disconnected.u0).toBe(90_100);
      connect(s, 'u0', 'new', 90_099);
      expect(m).toEqual(before);
      disconnect(s, 'u0', 'c0', 90_100);
      cleanExpired(s, 90_100);
      expect(m).toEqual(before);
    });
  it('expires exactly at deadline, cannot revive a finished match, and is idempotent', () => {
    const s = community();
    const m = start(s);
    disconnect(s, 'u0', 'c0', 0);
    connect(s, 'u0', 'new', 90_000);
    expect(m).toMatchObject({ phase: 'finished', winner: 'u1', disconnected: {} });
    const before = structuredClone(m);
    cleanExpired(s, 90_001);
    cleanExpired(s, 90_001);
    expect(m).toEqual(before);
  });
  it('abandons if both are absent; one returning before expiry can win', () => {
    for (const returns of [false, true]) {
      const s = community();
      const m = start(s);
      disconnect(s, 'u0', 'c0', 100);
      disconnect(s, 'u1', 'c1', 200);
      if (returns) connect(s, 'u1', 'new', 90_000);
      cleanExpired(s, 90_100);
      expect(m.phase).toBe('finished');
      expect(m.winner).toBe(returns ? 'u1' : undefined);
      expect(m.disconnected).toEqual({});
    }
  });
  it('explicit forfeits are immediate even while paused', () => {
    const s = community();
    const b = start(s, 'u2', 'u3');
    disconnect(s, 'u2', 'c2', 10);
    applyAction(s, 'u3', { type: 'forfeit', match: b.id }, 11);
    expect(b).toMatchObject({ phase: 'finished', winner: 'u2' });
  });
});

describe('guest admission and expiry', () => {
  it('counts unique online users and reservations, allowing takeover and reserved return at 64', () => {
    const s = community(300, 64);
    const m = start(s);
    expect(capacity(s, 'u64')).toEqual({ used: 64, limit: 64, canConnect: false });
    expect(() => connect(s, 'u64', 'new', 3)).toThrow(/full/);
    connect(s, 'u1', 'takeover', 3);
    disconnect(s, 'u0', 'c0', 4);
    expect(capacity(s, 'u64').canConnect).toBe(false);
    expect(capacity(s, 'u0').canConnect).toBe(true);
    connect(s, 'u0', 'returned', 5);
    expect(capacity(s).used).toBe(64);
    disconnect(s, 'u0', 'returned', 6);
    cleanExpired(s, 90_006);
    expect(m.phase).toBe('finished');
    connect(s, 'u64', 'new', 90_007);
    expect(capacity(s).used).toBe(64);
    expect(s.users).toHaveLength(300);
    expect(snapshot(s, 'u64').users).toHaveLength(64);
  });
  it('drops disconnected guests after three minutes and keeps reconnected guests', () => {
    const s = community(3);
    disconnect(s, 'u0', 'c0', 0);
    disconnect(s, 'u1', 'c1', 0);
    connect(s, 'u1', 'new', 179999);
    expect(s.users).toHaveLength(3);
    cleanExpired(s, 180000);
    expect(s.users.map((u) => u.id)).toEqual(['u1', 'u2']);
    expect(() => connect(s, 'u0', 'late', 180001)).toThrow(/expired/);
  });
  it('bounds incoming challenges per guest', () => {
    const s = community();
    for (let i = 1; i <= 3; i++) applyAction(s, 'u' + i, { type: 'challenge', target: 'u0' });
    expect(() => applyAction(s, 'u4', { type: 'challenge', target: 'u0' })).toThrow(/three/);
  });
});

describe('idle multiplayer slots', () => {
  it('cancels stalled placement, leaves the lobby and other games intact', () => {
    const s = community();
    const setup = start(s, 'u0', 'u1', false);
    const battle = start(s, 'u2', 'u3');
    applyAction(
      s,
      'u2',
      { type: 'fire', match: battle.id, revision: battle.revision, targets: [33] },
      250000,
    );
    cleanExpired(s, 300001);
    expect(playerMatch(s, 'u0')).toBeUndefined();
    expect(s.users[0].notice).toContain('inactivity');
    expect(battle.phase).toBe('playing');
    expect(s.users).toHaveLength(12);
    expect(setup.phase).toBe('placement');
    cleanExpired(s, 550000);
    expect(battle).toMatchObject({ phase: 'finished', reason: 'turn timed out', winner: 'u2' });
  });
  it('prioritizes reconnect grace and gives a returning player at least one minute', () => {
    const s = community();
    const m = start(s);
    disconnect(s, 'u0', 'c0', 299000);
    cleanExpired(s, 301000);
    expect(m.phase).toBe('playing');
    connect(s, 'u0', 'new', 310000);
    expect(m.idleAt).toBe(370000);
    cleanExpired(s, 370000);
    expect(m.winner).toBe('u1');
  });
});

describe('independent match outcomes', () => {
  function result() {
    const s = community();
    const m = start(s);
    for (const id of ['u2', 'u3']) applyAction(s, id, { type: 'spectate', match: m.id }, 3);
    applyAction(s, 'u0', { type: 'forfeit', match: m.id }, 4);
    return { s, m };
  }
  it('keeps each result for its captain but dismisses spectators when the last reviewer hides', () => {
    const { s, m } = result();
    const hide = { type: 'viewing', match: m.id, visible: false };
    expect(() => applyAction(s, 'u2', hide, 5)).toThrow(/Spectators/);
    applyAction(s, 'u0', hide, 6);
    expect(snapshot(s, 'u2').match?.boards[1].fleet).toEqual(fleet);
    applyAction(s, 'u1', { type: 'lobby', match: m.id }, 7);
    expect(snapshot(s, 'u2').match).toBeNull();
    applyAction(s, 'u0', { ...hide, visible: true }, 8);
    expect(snapshot(s, 'u0').match?.phase).toBe('finished');
    expect(snapshot(s, 'u3').match).toBeNull();
  });
  it('never reveals a result to spectators if both captains were already away', () => {
    const s = community();
    const m = start(s);
    applyAction(s, 'u2', { type: 'spectate', match: m.id }, 4);
    for (const p of m.players)
      applyAction(s, p, { type: 'viewing', match: m.id, visible: false }, 5);
    expect(m.disconnected).toEqual({});
    expect(snapshot(s, 'u2').match?.phase).toBe('playing');
    cleanExpired(s, 300003);
    expect(snapshot(s, 'u2').match).toBeNull();
    expect(snapshot(s, 'u0').match?.phase).toBe('finished');
  });
  it('keeps both fleets visible until the last captain leaves, even across new games', () => {
    const { s, m } = result();
    const leave = { type: 'lobby', match: m.id };
    applyAction(s, 'u1', leave, 5);
    const next = start(s, 'u1', 'u4');
    expect(() => applyAction(s, 'u1', leave, 10)).toThrow(/already/);
    cleanExpired(s, 60_000);
    for (const id of ['u0', 'u2', 'u3']) {
      const view = snapshot(s, id).match!;
      expect(view.id).toBe(m.id);
      expect(view.boards.map((b) => b.fleet)).toEqual([fleet, fleet]);
      expect(view.playerNames?.u1).toBe('Captain 1');
    }
    expect(snapshot(s, 'u1').match!.boards[1].fleet).toBeUndefined();
    applyAction(s, 'u2', { type: 'leaveSpectating' }, 60_001);
    expect(snapshot(s, 'u2').match).toBeNull();
    expect(snapshot(s, 'u3').match?.id).toBe(m.id);
    applyAction(s, 'u0', leave, 60_002);
    expect(snapshot(s, 'u3').match).toBeNull();
    expect(s.matches[m.id]).toBeUndefined();
    expect(playerMatch(s, 'u1')).toBe(next);
  });
  it('ends spectating on last disconnect and expires abandoned reviews independently', () => {
    const { s, m } = result();
    disconnect(s, 'u0', 'c0', 10);
    expect(snapshot(s, 'u2').match?.id).toBe(m.id);
    disconnect(s, 'u1', 'c1', 11);
    for (const id of ['u2', 'u3']) expect(snapshot(s, id).match).toBeNull();
    connect(s, 'u1', 'back', 20);
    cleanExpired(s, 180010);
    expect(s.users.find((u) => u.id === 'u0')).toBeUndefined();
    expect(snapshot(s, 'u1').match?.playerNames?.u0).toBe('Captain 0');
    expect(snapshot(s, 'u2').match).toBeNull();
    disconnect(s, 'u1', 'back', 180011);
    cleanExpired(s, 360011);
    expect(s.matches[m.id]).toBeUndefined();
  });
  it('does not reveal an abandoned game with no connected captain', () => {
    const s = community();
    const m = start(s);
    applyAction(s, 'u2', { type: 'spectate', match: m.id }, 3);
    disconnect(s, 'u0', 'c0', 5);
    disconnect(s, 'u1', 'c1', 6);
    cleanExpired(s, 90005);
    expect(snapshot(s, 'u2').match).toBeNull();
    cleanExpired(s, 180006);
    expect(s.matches[m.id]).toBeUndefined();
  });
});

describe('lobby inactivity', () => {
  it('clears readiness at 20, warns at 55 and ejects at 60 without renewing on reconnect', () => {
    const s = community(2);
    const min = 60000;
    connect(s, 'u0', 'here', 0);
    cleanExpired(s, 20 * min - 1);
    expect(s.users[0].ready).toBe(true);
    cleanExpired(s, 20 * min);
    expect(s.users[0].ready).toBe(false);
    disconnect(s, 'u0', 'here', 21 * min);
    connect(s, 'u0', 'again', 22 * min);
    expect(s.users[0].ready).toBe(false);
    cleanExpired(s, 55 * min - 1);
    expect(snapshot(s, 'u0').idleWarning).toBeFalsy();
    cleanExpired(s, 55 * min);
    expect(snapshot(s, 'u0').idleWarning).toBe(true);
    cleanExpired(s, 60 * min - 1);
    expect(capacity(s).used).toBe(2);
    cleanExpired(s, 60 * min);
    expect(capacity(s).used).toBe(1);
    expect(() => snapshot(s, 'u0')).toThrow(/expired/);
  });
  it('renews only the active guest and preserves Not Ready', () => {
    const s = community(2);
    connect(s, 'u0', 'here', 0);
    connect(s, 'u1', 'there', 0);
    cleanExpired(s, 3300000);
    applyAction(s, 'u0', { type: 'active' }, 3300100);
    cleanExpired(s, 3600000);
    expect(s.users).toHaveLength(1);
    expect(s.users[0]).toMatchObject({ id: 'u0', ready: false });
    expect(snapshot(s, 'u0').idleWarning).toBeFalsy();
  });
});
