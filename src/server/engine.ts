import {
  cells,
  coordinate,
  validateFleet,
  shipName,
  type Fleet,
  type Shot,
  type ShipId,
} from '../shared/game';
import {
  actionSchema,
  MAX_MATCHES,
  MAX_PLAYERS,
  RECONNECT_MS,
  GUEST_TTL,
  IDLE_MS,
  type Challenge,
  type Snapshot,
  type Capacity,
} from '../shared/protocol';

export type User = {
  id: string;
  name: string;
  expires?: number;
  credentialHash: string;
  ready: boolean;
  connection: string | null;
  watching?: string;
  notice?: string;
  lobbySince?: number;
  idleWarning?: boolean;
};
type Board = { fleet: Fleet | null; shots: Shot[]; turns: number; cooldown: number };
export type Match = {
  id: string;
  phase: 'placement' | 'playing' | 'finished';
  players: [string, string];
  turn: string;
  revision: number;
  boards: Record<string, Board>;
  events: string[];
  winner?: string;
  reason?: string;
  // Keep the original pairing for the boards even after a captain starts a new game.
  reviewers?: string[];
  hidden?: string[];
  playerNames?: Record<string, string>;
  idleAt?: number;
  disconnected: Record<string, number>;
};
export type RoomState = {
  timed: boolean;
  users: User[];
  challenges: Challenge[];
  matches: Record<string, Match>;
};
export const initialState = (timed = true): RoomState => ({
  timed,
  users: [],
  challenges: [],
  matches: {},
});
export const playerMatch = (s: RoomState, id: string) =>
  Object.values(s.matches).find((m) => (m.reviewers ?? m.players).includes(id));
export const getMatch = (s: RoomState, id: string) =>
  Object.hasOwn(s.matches, id) ? s.matches[id] : undefined;
export const activeMatches = (s: RoomState) =>
  Object.values(s.matches).filter((m) => m.phase !== 'finished');
export const reserved = (s: RoomState, id: string) => !!playerMatch(s, id)?.disconnected[id];
export function capacity(s: RoomState, id?: string): Capacity {
  const used = s.users.filter((u) => !!u.connection || reserved(s, u.id)).length;
  return {
    used,
    limit: MAX_PLAYERS,
    canConnect:
      used < MAX_PLAYERS ||
      !!s.users.find((u) => u.id === id && (u.connection || reserved(s, u.id))),
  };
}
const available = (s: RoomState, u: User) =>
  !!u.connection && u.ready && !u.watching && !playerMatch(s, u.id);
const clearChallenges = (s: RoomState, ids: string[]) => {
  s.challenges = s.challenges.filter((c) => !ids.includes(c.from) && !ids.includes(c.to));
};
export class RuleError extends Error {}
const requireThat: (condition: unknown, message: string) => asserts condition = (
  condition,
  message,
) => {
  if (!condition) throw new RuleError(message);
};
export const guest = (s: RoomState, id: string) => {
  const user = s.users.find((u) => u.id === id);
  requireThat(user, 'Guest session expired. Join the ready room again.');
  return user;
};
export function connect(s: RoomState, id: string, connection: string, now = Date.now()) {
  cleanExpired(s, now);
  const user = guest(s, id);
  requireThat(capacity(s, id).canConnect, 'The ready room is full. Please wait for a place.');
  const m = playerMatch(s, id);
  if (!m && !user.watching) user.lobbySince ??= now;
  user.connection = connection;
  if (m?.hidden?.includes(id)) m.hidden = m.hidden.filter((p) => p !== id);
  delete user.expires;
  if (m?.disconnected[id]) {
    delete m.disconnected[id];
    if (m.idleAt && !Object.keys(m.disconnected).length)
      m.idleAt = Math.max(m.idleAt, now + 60_000);
  }
}
export function finish(s: RoomState, m: Match, winner: string | undefined, reason: string) {
  m.phase = 'finished';
  delete m.idleAt;
  m.winner = winner;
  m.reason = reason;
  m.reviewers = [...m.players];
  m.playerNames = Object.fromEntries(m.players.map((id) => [id, guest(s, id).name]));
  updateResultViewers(s, m);
  m.disconnected = {};
  m.events.push(
    winner
      ? `${s.users.find((u) => u.id === winner)?.name ?? 'Opponent'} wins — ${reason}.`
      : 'Match abandoned — both captains disconnected.',
  );
}
export function reset(
  s: RoomState,
  matchId: string,
  notice = 'Waters clear. Ready for the next match.',
) {
  const m = getMatch(s, matchId);
  if (!m) return;
  for (const u of s.users) {
    if ((m.reviewers ?? m.players).includes(u.id)) {
      u.ready = true;
      u.notice = notice;
    }
    if (u.watching === matchId) {
      delete u.watching;
      u.notice = notice;
    }
  }
  delete s.matches[matchId];
}
// Only captains still connected to this specific result keep its audience here.
// An absent captain can recover the result until their guest session expires.
function updateResultViewers(s: RoomState, m: Match) {
  const reviewers = m.reviewers ?? m.players;
  if (
    reviewers.some(
      (id) => !m.hidden?.includes(id) && s.users.some((u) => u.id === id && u.connection),
    )
  )
    return;
  for (const user of s.users) if (user.watching === m.id) delete user.watching;
  if (!reviewers.length) delete s.matches[m.id];
}

function leaveResult(s: RoomState, m: Match, user: User) {
  m.reviewers = (m.reviewers ?? m.players).filter((id) => id !== user.id);
  user.ready = true;
  user.notice = 'Waters clear. Ready for the next match.';
  updateResultViewers(s, m);
}
export function disconnect(s: RoomState, id: string, connection: string, now: number) {
  const u = s.users.find((u) => u.id === id);
  if (!u || u.connection !== connection) return;
  u.connection = null;
  u.expires = now + GUEST_TTL;
  clearChallenges(s, [id]);
  delete u.watching;
  const m = playerMatch(s, id);
  if (m?.phase === 'finished') updateResultViewers(s, m);
  else if (m) m.disconnected[id] ??= now + RECONNECT_MS;
}
const minute = 60000;
export function lobbyDeadline(u: User) {
  if (u.lobbySince === undefined) return Infinity;
  return u.lobbySince + (u.ready ? 20 : u.idleWarning ? 60 : 55) * minute;
}
export function syncLobby(s: RoomState, now: number) {
  const engaged = new Set(Object.values(s.matches).flatMap((m) => m.reviewers ?? m.players));
  for (const u of s.users) {
    if (u.watching || engaged.has(u.id)) {
      if (u.lobbySince !== undefined) delete u.lobbySince;
      if (u.idleWarning) delete u.idleWarning;
    } else if (u.connection) u.lobbySince ??= now;
  }
}
export function cleanExpired(s: RoomState, now: number) {
  for (const u of s.users) {
    if (lobbyDeadline(u) > now || u.watching || playerMatch(s, u.id)) continue;
    const elapsed = now - u.lobbySince!;
    if (u.ready) {
      u.ready = false;
      clearChallenges(s, [u.id]);
    }
    if (elapsed >= 60 * minute) {
      u.connection = null;
      u.expires = now;
      clearChallenges(s, [u.id]);
    } else if (elapsed >= 55 * minute) u.idleWarning = true;
  }
  if (s.challenges.some((c) => c.expires <= now))
    s.challenges = s.challenges.filter((c) => c.expires > now);
  for (const m of Object.values(s.matches)) {
    if (m.phase === 'finished') continue;
    if (m.idleAt && m.idleAt <= now && !Object.keys(m.disconnected).length) {
      if (m.phase === 'placement')
        reset(s, m.id, 'Fleet setup cancelled after five minutes of inactivity.');
      else
        finish(
          s,
          m,
          m.players.find((p) => p !== m.turn),
          'turn timed out',
        );
      continue;
    }
    if (!Object.values(m.disconnected).some((deadline) => deadline <= now)) continue;
    if (m.phase === 'placement') reset(s, m.id, 'Reconnect window expired. Fleet setup cancelled.');
    else {
      const connected = m.players.filter((id) => s.users.find((u) => u.id === id)?.connection);
      finish(
        s,
        m,
        connected.length === 1 ? connected[0] : undefined,
        connected.length === 1 ? 'opponent disconnected / forfeit' : 'both captains disconnected',
      );
    }
  }
  // Disconnects can expire while the other captain is still reviewing this result.
  if (s.users.some((u) => u.expires && u.expires <= now)) {
    s.users = s.users.filter((user) => {
      if (user.connection || !user.expires || user.expires > now) return true;
      const match = playerMatch(s, user.id);
      if (match && match.phase !== 'finished') return true;
      if (match) leaveResult(s, match, user);
      return false;
    });
  }
}
// Plain HTTP on a LAN exposes getRandomValues but can omit randomUUID in solo play.
function gameId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export function applyAction(
  s: RoomState,
  id: string,
  raw: unknown,
  now = Date.now(),
  random = Math.random,
) {
  const parsed = actionSchema.safeParse(raw);
  requireThat(parsed.success, 'Malformed action. Please synchronize and try again.');
  const a = parsed.data;
  cleanExpired(s, now);
  const user = guest(s, id);
  requireThat(user.connection, 'Connect before taking an action.');
  if (s.timed && !playerMatch(s, id) && !user.watching) {
    if (a.type !== 'active' || user.idleWarning || now - (user.lobbySince ?? 0) >= 60000)
      user.lobbySince = now;
    if (user.idleWarning) delete user.idleWarning;
  }
  if (a.type === 'active') return;
  if (a.type === 'leaveSpectating') {
    requireThat(user.watching, 'You are not spectating a match.');
    delete user.watching;
    return;
  }
  if (a.type === 'spectate') {
    requireThat(
      !playerMatch(s, id) && !user.watching,
      'Return to the lobby before choosing a match.',
    );
    const target = getMatch(s, a.match);
    requireThat(target && target.phase !== 'finished', 'This match has ended.');
    user.watching = target.id;
    clearChallenges(s, [id]);
    return;
  }
  if (a.type === 'ready') {
    requireThat(!playerMatch(s, id) && !user.watching, 'Return to the lobby to change readiness.');
    user.ready = a.ready;
    if (!a.ready) s.challenges = s.challenges.filter((c) => c.from !== id && c.to !== id);
    return;
  }
  if (a.type === 'challenge') {
    requireThat(activeMatches(s).length < MAX_MATCHES, 'All match slots are occupied.');
    const target = guest(s, a.target);
    requireThat(
      id !== a.target && available(s, user) && available(s, target),
      'Both captains must be connected and ready.',
    );
    requireThat(
      !s.challenges.some((c) => c.from === id),
      'You already have an outgoing challenge.',
    );
    requireThat(
      s.challenges.filter((c) => c.to === a.target).length < 3,
      'That captain already has three challenges. Try another captain.',
    );
    s.challenges.push({ id: gameId(), from: id, to: a.target, expires: now + 60_000 });
    return;
  }
  if (a.type === 'cancelChallenge' || a.type === 'respond') {
    const challenge = s.challenges.find((c) => c.id === a.challenge);
    requireThat(challenge, 'This challenge has expired or was cancelled.');
    if (a.type === 'cancelChallenge') {
      requireThat(challenge.from === id, 'Only the challenger can cancel.');
      s.challenges = s.challenges.filter((c) => c.id !== challenge.id);
      return;
    }
    requireThat(challenge.to === id, 'This challenge is for another captain.');
    if (!a.accept) {
      s.challenges = s.challenges.filter((c) => c.id !== challenge.id);
      return;
    }
    const other = guest(s, challenge.from);
    requireThat(activeMatches(s).length < MAX_MATCHES, 'All match slots are occupied.');
    requireThat(available(s, user) && available(s, other), 'Both captains must still be ready.');
    const players: [string, string] = [other.id, id];
    const match: Match = {
      id: gameId(),
      players,
      phase: 'placement',
      turn: players[random() < 0.5 ? 0 : 1],
      revision: 0,
      idleAt: s.timed ? now + IDLE_MS : undefined,
      boards: Object.fromEntries(
        players.map((p) => [p, { fleet: null, shots: [], turns: 0, cooldown: 2 }]),
      ),
      events: ['Captains selected. Deploy your fleets.'],
      disconnected: {},
    };
    s.matches[match.id] = match;
    clearChallenges(s, players);
    user.notice = '';
    other.notice = '';
    return;
  }
  const m = getMatch(s, a.match);
  requireThat(m && m.id === a.match, 'This match has ended.');
  requireThat(m.players.includes(id), 'Spectators cannot change a match.');
  if (a.type === 'viewing') {
    if (a.visible) {
      if (m.hidden?.includes(id)) m.hidden = m.hidden.filter((p) => p !== id);
    } else if (!m.hidden?.includes(id)) {
      (m.hidden ??= []).push(id);
      if (m.phase === 'finished') updateResultViewers(s, m);
    }
    return;
  }
  if (a.type === 'lobby') {
    requireThat(m.phase === 'finished', 'The match is still active.');
    requireThat(playerMatch(s, id)?.id === m.id, 'You already left this result.');
    leaveResult(s, m, user);
    return;
  }
  if (a.type === 'forfeit') {
    requireThat(m.phase !== 'finished', 'The match has already ended.');
    if (m.phase === 'placement') reset(s, m.id, `${user.name} cancelled fleet setup.`);
    else
      finish(
        s,
        m,
        m.players.find((p) => p !== id)!,
        'opponent forfeited',
      );
    return;
  }
  requireThat(!Object.keys(m.disconnected).length, 'Match paused while a captain reconnects.');
  const own = m.boards[id];
  if (a.type === 'fleet') {
    requireThat(m.phase === 'placement' && !own.fleet, 'This fleet is already locked.');
    try {
      validateFleet(a.fleet);
    } catch {
      throw new RuleError('Place all five vessels inside the board without overlap.');
    }
    own.fleet = structuredClone(a.fleet);
    if (s.timed) m.idleAt = now + IDLE_MS;
    m.events.push(`${user.name} locked their fleet.`);
    if (m.players.every((p) => m.boards[p].fleet)) {
      m.phase = 'playing';
      m.events.push('Both fleets deployed. Weapons online.');
    }
    m.revision++;
    return;
  }
  requireThat(m.phase === 'playing' && m.turn === id, 'Wait for your firing turn.');
  requireThat(
    m.revision === a.revision,
    'That firing command is stale. Select your targets again.',
  );
  const targetId = m.players.find((p) => p !== id)!;
  const target = m.boards[targetId];
  const salvo = a.targets.length === 3;
  requireThat(a.targets.length === 1 || salvo, 'Fire exactly one shot or three salvo shots.');
  requireThat(!salvo || own.cooldown === 0, 'Salvo is not available yet.');
  requireThat(new Set(a.targets).size === a.targets.length, 'Choose distinct target cells.');
  requireThat(
    a.targets.every((c) => !target.shots.some((shot) => shot.cell === c)),
    'That cell has already been targeted.',
  );
  if (salvo) m.events.push(`${user.name} launched a SALVO.`);
  for (const cell of a.targets) {
    const ship = target.fleet!.find((ship) => cells(ship).includes(cell));
    let result: Shot['result'] = ship ? 'HIT' : 'MISS';
    if (
      ship &&
      cells(ship).every((c) => c === cell || target.shots.some((shot) => shot.cell === c))
    )
      result = 'HIT & SINK';
    // Ship name is public only on sinking, avoiding extra information from partial hits.
    const shot: Shot = { cell, result, ...(result === 'HIT & SINK' ? { ship: ship!.id } : {}) };
    target.shots.push(shot);
    m.events.push(
      `${user.name} · ${coordinate(cell)} — ${result}${shot.ship ? ` — ${shipName(shot.ship)}` : ''}`,
    );
  }
  own.turns++;
  own.cooldown = salvo ? 2 : Math.max(0, own.cooldown - 1);
  m.revision++;
  if (
    target.fleet!.every((ship) =>
      cells(ship).every((c) => target.shots.some((shot) => shot.cell === c)),
    )
  )
    finish(s, m, id, 'fleet destroyed');
  else {
    m.turn = targetId;
    if (s.timed) m.idleAt = now + IDLE_MS;
  }
}

// Compute public presence and pairings once per broadcast. Match viewers
// receive just their own roster, so unrelated room activity stays in the lobby.
export function directory(s: RoomState) {
  const users: Snapshot['users'] = s.users
    .filter((u) => u.connection || reserved(s, u.id) || playerMatch(s, u.id)?.phase === 'finished')
    .map((u) => {
      const playing = playerMatch(s, u.id);
      return {
        id: u.id,
        name: u.name,
        ready: available(s, u),
        connected: !!u.connection,
        activity: u.watching
          ? 'spectating'
          : playing?.disconnected[u.id]
            ? 'reconnecting'
            : playing
              ? playing.phase
              : u.ready
                ? 'ready'
                : 'unready',
        matchId: playing?.id ?? u.watching,
      };
    });
  const matches: Snapshot['matches'] = activeMatches(s).map((match) => ({
    id: match.id,
    players: [...match.players],
    phase: match.phase,
    reconnecting: Object.keys(match.disconnected),
    spectators: s.users.filter((u) => u.connection && u.watching === match.id).length,
  }));
  const roomCapacity = capacity(s);
  return { users, matches, roomCapacity };
}

/** Whitelist serialization: never spread internal users, matches or boards here. */
export function snapshot(s: RoomState, id: string, shared = directory(s)): Snapshot {
  const me = guest(s, id);
  const m = playerMatch(s, id) ?? (me.watching ? getMatch(s, me.watching) : undefined);
  return {
    type: 'snapshot',
    serverNow: Date.now(),
    me: { id: me.id, name: me.name },
    users: m
      ? shared.users.filter((u) => u.matchId === m.id)
      : shared.users.filter((u) => u.connected || u.activity === 'reconnecting'),
    challenges: s.challenges.filter((c) => c.from === id || c.to === id).map((c) => ({ ...c })),
    idleWarning: me.idleWarning,
    notice: me.notice ?? '',
    capacity: {
      ...shared.roomCapacity,
      canConnect: shared.roomCapacity.canConnect || !!me.connection || reserved(s, id),
    },
    matches: m ? shared.matches.filter((summary) => summary.id === m.id) : shared.matches,
    match: m
      ? {
          id: m.id,
          phase: m.phase,
          players: [...m.players],
          turn: m.turn,
          revision: m.revision,
          events: [...m.events],
          winner: m.winner,
          reason: m.reason,
          playerNames: m.playerNames && { ...m.playerNames },
          idleAt: m.idleAt,
          disconnected: { ...m.disconnected },
          boards: m.players.map((player) => {
            const b = m.boards[player];
            return {
              player,
              locked: !!b.fleet,
              shots: b.shots.map((shot) => {
                const sunkShip =
                  shot.result === 'HIT & SINK'
                    ? b.fleet?.find((ship) => ship.id === shot.ship)
                    : undefined;
                const sunkCells = sunkShip ? cells(sunkShip) : [];
                return {
                  ...shot,
                  // Presentation only, derived on read; never publish an unhit cell.
                  ...(sunkCells.length &&
                  sunkCells.every((cell) =>
                    b.shots.some((hit) => hit.cell === cell && hit.result !== 'MISS'),
                  )
                    ? { sunkCells }
                    : {}),
                };
              }),
              sunk: b.shots.flatMap((shot) => (shot.ship ? [shot.ship as ShipId] : [])),
              turns: b.turns,
              cooldown: b.cooldown,
              ...((player === id || m.phase === 'finished') && b.fleet
                ? { fleet: structuredClone(b.fleet) }
                : {}),
            };
          }),
        }
      : null,
  };
}
