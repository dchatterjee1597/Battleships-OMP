import { callsignKey, type Challenge } from '../shared/protocol';
import { initialState, restoreState, type Match, type RoomState, type User } from './engine';

// The engine still operates on a single consistent snapshot. SQLite stores each
// independently changing entity in its own row, with row 1 as the commit marker.
type Kind = 'user' | 'match' | 'challenge';
type Entity = User | Match | Challenge;

function resolveLegacyNames(users: User[]) {
  const admitted = users.filter((u) => u.status === 'approved' || u.status === 'pending');
  admitted.sort(
    (a, b) =>
      Number(b.status === 'approved') - Number(a.status === 'approved') ||
      a.created - b.created ||
      a.id.localeCompare(b.id),
  );
  const reserved = new Set(admitted.map((u) => callsignKey(u.name)));
  const seen = new Set<string>();
  for (const user of admitted) {
    user.name = user.name.normalize('NFC');
    const key = callsignKey(user.name);
    if (!seen.has(key)) {
      seen.add(key);
      continue;
    }
    const base = user.name;
    let ordinal = 2;
    do {
      const suffix = ' ' + ordinal++;
      // Truncate without splitting an astral character at the UTF-16 length limit.
      const prefix = base
        .slice(0, 20 - suffix.length)
        .replace(/[\uD800-\uDBFF]$/u, '')
        .trimEnd();
      user.name = prefix + suffix;
    } while (reserved.has(callsignKey(user.name)));
    reserved.add(callsignKey(user.name));
  }
}

export class RoomStorage {
  constructor(private storage: DurableObjectStorage) {}

  load(): RoomState {
    const sql = this.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS room (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    sql.exec(
      'CREATE TABLE IF NOT EXISTS room_records (kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,id))',
    );
    const row = sql.exec<{ value: string }>('SELECT value FROM room WHERE id=1').toArray()[0];
    const stored = row && JSON.parse(row.value);
    if (stored?.schemaVersion === 3) {
      const state = initialState();
      state.version = stored.version;
      for (const record of sql.exec<{ kind: Kind; value: string }>(
        'SELECT kind,value FROM room_records ORDER BY rowid',
      )) {
        const item = JSON.parse(record.value);
        if (record.kind === 'user') state.users.push(item);
        else if (record.kind === 'match') state.matches[item.id] = item;
        else state.challenges.push(item);
      }
      return state;
    }
    const state = row ? restoreState(stored) : initialState();
    resolveLegacyNames(state.users);
    this.storage.transactionSync(() => {
      if (row) sql.exec('INSERT OR IGNORE INTO room(id,value) VALUES(2,?)', row.value);
      this.writeChanges(initialState(), state);
    });
    return state;
  }

  save(old: RoomState, next: RoomState) {
    this.storage.transactionSync(() => this.writeChanges(old, next));
  }

  private writeChanges(old: RoomState, next: RoomState) {
    if (old.users !== next.users) this.sync('user', old.users, next.users);
    if (old.matches !== next.matches)
      this.sync('match', Object.values(old.matches), Object.values(next.matches));
    if (old.challenges !== next.challenges) this.sync('challenge', old.challenges, next.challenges);
    this.storage.sql.exec(
      'INSERT INTO room(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value',
      JSON.stringify({ schemaVersion: 3, version: next.version }),
    );
  }

  private sync(kind: Kind, old: Entity[], next: Entity[]) {
    const previous = new Map(old.map((item) => [item.id, item]));
    for (const item of next) {
      if (previous.get(item.id) !== item)
        this.storage.sql.exec(
          'INSERT INTO room_records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value',
          kind,
          item.id,
          JSON.stringify(item),
        );
      previous.delete(item.id);
    }
    for (const id of previous.keys())
      this.storage.sql.exec('DELETE FROM room_records WHERE kind=? AND id=?', kind, id);
  }
}
