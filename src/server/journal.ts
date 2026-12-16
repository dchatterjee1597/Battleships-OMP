import { calendarDay, type Visit, type Entry, type Dashboard } from '../shared/usage';
import { callsignKey } from '../shared/protocol';
import { HttpError } from './auth';
import type { RoomStorage } from './storage';

type Page = { day: string; visits: Visit[]; reports: Entry[]; errors: Entry[]; truncated: boolean };
// A fixed ring of daily pages. A page is always bounded, including malicious names
// or multi-byte text. Visits, reports and errors occupy separate slots to bound write sizes.
export class Journal {
  constructor(
    private storage: DurableObjectStorage,
    private meter: RoomStorage,
  ) {
    storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS journal(slot INTEGER PRIMARY KEY,value TEXT NOT NULL)',
    );
  }
  private page(day: string, bank = 0): [number, Page] {
    const time = Date.parse(day + 'T00:00:00Z');
    if (
      !/^\d{4}-\d\d-\d\d$/.test(day) ||
      !Number.isFinite(time) ||
      new Date(time).toISOString().slice(0, 10) !== day ||
      day > calendarDay() ||
      day < calendarDay(Date.now() - 13 * 86400000)
    )
      throw new HttpError(400, 'Choose one of the last 14 calendar days.');
    const slot = bank * 14 + (Math.floor(time / 86400000) % 14);
    const row = this.storage.sql
      .exec<{ value: string }>('SELECT value FROM journal WHERE slot=?', slot)
      .toArray()[0];
    const page: Page | undefined = row && JSON.parse(row.value);
    return [
      slot,
      page?.day === day ? page : { day, visits: [], reports: [], errors: [], truncated: false },
    ];
  }
  read(day: string): Dashboard {
    return {
      ...this.page(day)[1],
      reports: this.page(day, 1)[1].reports,
      errors: this.page(day, 2)[1].errors,
      usage: this.meter.usage(),
    };
  }
  private write(slot: number, page: Page) {
    this.meter.account(1);
    this.storage.sql.exec(
      'INSERT OR REPLACE INTO journal(slot,value) VALUES(?,?)',
      slot,
      JSON.stringify(page),
    );
  }
  visit(names: string[], mode?: 'solo' | 'multi') {
    const [slot, page] = this.page(calendarDay());
    let changed = false;
    for (const name of names) {
      const key = callsignKey(name);
      let row = page.visits.find((v) => callsignKey(v.name) === key);
      if (!row) {
        if (page.visits.length >= 1500) {
          if (!page.truncated) {
            page.truncated = true;
            changed = true;
          }
          continue;
        }
        row = { name, solo: 0, multi: 0 };
        page.visits.push(row);
        changed = true;
      }
      if (mode) {
        row[mode]++;
        changed = true;
      }
    }
    if (changed) this.write(slot, page);
  }
  report(name: string, text: string) {
    const [slot, page] = this.page(calendarDay(), 1);
    if (page.reports.length >= 100)
      throw new HttpError(429, 'Report inbox full for today. Please try tomorrow.');
    page.reports.push({ name, text, at: Date.now() });
    this.write(slot, page);
  }
  error(operation: string, err: unknown) {
    // Never persist request bodies, passphrases, SQL, cookies or player messages.
    const kind =
      err instanceof TypeError
        ? 'TypeError'
        : err instanceof RangeError
          ? 'RangeError'
          : 'Internal error';
    console.error(operation, kind);
    try {
      const [slot, page] = this.page(calendarDay(), 2);
      if (page.errors.length >= 100) return;
      const frame =
        err instanceof Error
          ? err.stack
              ?.split('\n')
              .find((l) => /^\s+at /.test(l))
              ?.match(/:[0-9]+:[0-9]+/)?.[0]
          : '';
      page.errors.push({
        at: Date.now(),
        name: operation,
        text: kind + (frame ? ' at bundle' + frame : ''),
      });
      this.write(slot, page);
    } catch {
      /* Provider logs remain available if SQLite itself failed. */
    }
  }
}
