import { HttpError } from './auth';
import { type Challenge } from '../shared/protocol';
import { initialState, type Match, type RoomState, type User } from './engine';

type Kind = 'user' | 'match' | 'challenge';
type Entity = User | Match | Challenge;

// This is a conservative estimate for this room only. Prepay in small blocks
// to avoid an extra write per shot. Hibernation discards unused allowance.
const BLOCK = 16;
const DAILY_ALLOWANCE = 17500;
export const DAILY_MESSAGE =
  'Multiplayer has reached its daily allowance. Play Single Player now or try again after 00:00 UTC.';
const empty = () => ({ http: 0, commands: 0, alarms: 0, seconds: 0, reads: 0, joins: 0, solo: 0 });
type Units = ReturnType<typeof empty>;
const limits: Units = {
  http: 12000,
  commands: 60000,
  alarms: 4000,
  seconds: 23500,
  reads: 1100000,
  joins: 1000,
  solo: 1500,
};
const blocks: Units = {
  http: 16,
  commands: 64,
  alarms: 8,
  seconds: 30,
  reads: 512,
  joins: 8,
  solo: 4,
};
export class RoomStorage {
  private day: number;
  private reserved: number;
  private remaining = 0;
  private used = empty();
  private credit = empty();
  private until = 0;
  private burst = { start: 0, commands: 0, http: 0, joins: 0 };
  constructor(private storage: DurableObjectStorage) {
    const sql = storage.sql;
    sql.exec(
      'CREATE TABLE IF NOT EXISTS public_usage (id INTEGER PRIMARY KEY, day INTEGER NOT NULL, reserved INTEGER NOT NULL)',
    );
    const row = sql
      .exec<{ day: number; reserved: number }>('SELECT day,reserved FROM public_usage WHERE id=1')
      .toArray()[0];
    this.day = row?.day ?? -1;
    this.reserved = row?.reserved ?? 0;
    sql.exec(
      'CREATE TABLE IF NOT EXISTS public_meter (id INTEGER PRIMARY KEY,day INTEGER,value TEXT)',
    );
    const meter = sql
      .exec<{ day: number; value: string }>('SELECT day,value FROM public_meter WHERE id=1')
      .toArray()[0];
    if (meter && meter.day === this.day) this.used = { ...empty(), ...JSON.parse(meter.value) };
  }
  private rollover() {
    const today = Math.floor(Date.now() / 86400000);
    if (today === this.day) return;
    this.day = today;
    this.reserved = 0;
    this.remaining = 0;
    this.used = empty();
    this.credit = empty();
    this.until = 0;
  }
  usage() {
    this.rollover();
    return { ...this.used, writes: this.reserved };
  }
  // Reserve small blocks durably before accepting work. Unspent credit is
  // discarded at eviction. Estimate awake time with a 12s tail per event.
  charge(kind: keyof Units, count = 1) {
    this.rollover();
    const now = Date.now();
    if (now - this.burst.start >= 10000)
      this.burst = { start: now, commands: 0, http: 0, joins: 0 };
    if (
      (kind === 'http' && ++this.burst.http > 240) ||
      (kind === 'commands' && ++this.burst.commands > 400) ||
      (kind === 'joins' && ++this.burst.joins > 80)
    )
      throw new HttpError(429, 'Room busy. Try again shortly.');
    const costs: Partial<Units> = { [kind]: count };
    const end = Math.ceil(now / 1000) * 1000 + 12000;
    if (kind === 'http' || kind === 'commands' || kind === 'alarms')
      costs.seconds = Math.ceil(Math.min(12000, Math.max(0, end - this.until)) / 1000);
    const used = { ...this.used },
      credit = { ...this.credit };
    let dirty = false;
    for (const k of Object.keys(costs) as (keyof Units)[]) {
      credit[k] -= costs[k]!;
      if (credit[k] >= 0) continue;
      const amount = Math.ceil(-credit[k] / blocks[k]) * blocks[k];
      if (used[k] + amount > limits[k]) throw new HttpError(429, DAILY_MESSAGE);
      used[k] += amount;
      credit[k] += amount;
      dirty = true;
    }
    if (dirty) {
      this.account(1);
      this.storage.sql.exec(
        'INSERT OR REPLACE INTO public_meter(id,day,value) VALUES(1,?,?)',
        this.day,
        JSON.stringify(used),
      );
    }
    this.used = used;
    this.credit = credit;
    if (costs.seconds !== undefined) this.until = end;
  }
  get busyDay() {
    this.rollover();
    return (
      this.reserved >= DAILY_ALLOWANCE ||
      this.used.http >= 10000 ||
      this.used.commands >= 48000 ||
      this.used.alarms >= 3000 ||
      this.used.seconds >= 18500 ||
      this.used.reads >= 900000
    );
  }
  account(writes: number) {
    if (!writes) return;
    this.rollover();
    if (this.reserved + Math.max(0, writes - this.remaining) + BLOCK > 24000)
      throw new HttpError(429, DAILY_MESSAGE);
    this.remaining -= writes;
    if (this.remaining >= 0) return;
    const block = Math.ceil((1 - this.remaining) / BLOCK) * BLOCK;
    this.storage.sql.exec(
      'INSERT INTO public_usage(id,day,reserved) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET day=excluded.day,reserved=excluded.reserved',
      this.day,
      this.reserved + block,
    );
    this.remaining += block - 1;
    this.reserved += block;
  }

  load(): RoomState {
    const sql = this.storage.sql;
    // A separate table also keeps old alarms from loading private player records.
    sql.exec(
      'CREATE TABLE IF NOT EXISTS public_records (kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,id)) WITHOUT ROWID',
    );
    const state = initialState();
    for (const record of sql.exec<{ kind: Kind; value: string }>(
      'SELECT kind,value FROM public_records',
    )) {
      const item = JSON.parse(record.value);
      if (record.kind === 'user') state.users.push(item);
      else if (record.kind === 'match') state.matches[item.id] = item;
      else state.challenges.push(item);
    }
    this.charge(
      'reads',
      8 + state.users.length + state.challenges.length + Object.keys(state.matches).length,
    );
    return state;
  }

  save(old: RoomState, next: RoomState) {
    this.rollover();
    const { remaining, reserved } = this;
    try {
      this.storage.transactionSync(() => this.account(this.writeChanges(old, next)));
    } catch (error) {
      this.remaining = remaining;
      this.reserved = reserved;
      throw error;
    }
  }

  private writeChanges(old: RoomState, next: RoomState) {
    let writes = 0;
    if (old.users !== next.users) writes += this.sync('user', old.users, next.users);
    if (old.matches !== next.matches)
      writes += this.sync('match', Object.values(old.matches), Object.values(next.matches));
    if (old.challenges !== next.challenges)
      writes += this.sync('challenge', old.challenges, next.challenges);
    return writes;
  }

  private sync(kind: Kind, old: Entity[], next: Entity[]) {
    let writes = 0;
    const previous = new Map(old.map((item) => [item.id, item]));
    for (const item of next) {
      if (previous.get(item.id) !== item)
        writes += this.storage.sql.exec(
          'INSERT INTO public_records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value',
          kind,
          item.id,
          JSON.stringify(item),
        ).rowsWritten;
      previous.delete(item.id);
    }
    for (const id of previous.keys())
      writes += this.storage.sql.exec(
        'DELETE FROM public_records WHERE kind=? AND id=?',
        kind,
        id,
      ).rowsWritten;
    return writes;
  }
}
