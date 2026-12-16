import { expect, it, vi } from 'vitest';
import { calendarDay } from '../../src/shared/usage';
import { Journal } from '../../src/server/journal';
import { RoomStorage } from '../../src/server/storage';

function fixture() {
  const rows = new Map<string, unknown>();
  const storage = {
    sql: {
      exec(query: string, a: number, b: unknown) {
        const key = query.includes('public_meter')
          ? 'meter'
          : query.includes('public_usage')
            ? 'usage'
            : 'page' + a;
        if (query.startsWith('INSERT'))
          rows.set(
            key,
            key === 'meter'
              ? { day: a, value: b }
              : key === 'usage'
                ? { day: a, reserved: b }
                : { value: b },
          );
        return { toArray: () => (rows.has(key) ? [rows.get(key)] : []) };
      },
    },
  } as unknown as DurableObjectStorage;
  const meter = new RoomStorage(storage);
  return { meter, storage, journal: new Journal(storage, meter) };
}
it('preserves daily ceilings across eviction and separates UTC reset from IST dates', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-16T18:29:59Z'));
  try {
    const { meter, storage } = fixture();
    expect(calendarDay()).toBe('2026-12-16');
    meter.charge('http', 10000);
    expect(meter.busyDay).toBe(true);
    clock.mockReturnValue(Date.parse('2026-12-16T18:30:00Z'));
    expect(calendarDay()).toBe('2026-12-17');
    const restored = new RoomStorage(storage);
    expect(restored.busyDay).toBe(true);
    expect(() => restored.charge('http', 3001)).toThrow(/allowance/);
    for (const [key, n] of Object.entries({
      commands: 60001,
      reads: 1100001,
      alarms: 4001,
      seconds: 23501,
      solo: 1501,
      joins: 1001,
    }))
      expect(() => restored.charge(key as Parameters<RoomStorage['charge']>[0], n)).toThrow(
        /allowance/,
      );
    clock.mockReturnValue(Date.parse('2026-12-17T00:00:00Z'));
    expect(restored.busyDay).toBe(false);
    expect(restored.usage().http).toBe(0);
  } finally {
    clock.mockRestore();
  }
});
it('bounds the inbox, groups names and redacts server errors', () => {
  const { journal } = fixture();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    journal.visit(['Ada']);
    journal.visit(['ADA'], 'solo');
    journal.visit(['Ada', 'Bob'], 'multi');
    journal.error('Storage', new TypeError('private material'));
    for (let i = 0; i < 100; i++) journal.report('Ada', 'test');
    expect(() => journal.report('Ada', 'overflow')).toThrow(/full/);
    const result = journal.read(calendarDay());
    expect(result.visits).toEqual([
      { name: 'Ada', solo: 1, multi: 1 },
      { name: 'Bob', solo: 0, multi: 1 },
    ]);
    expect(result.errors[0].text).toContain('TypeError');
    expect(JSON.stringify(result)).not.toContain('private material');
    expect(() => journal.read(calendarDay(Date.now() - 14 * 86400000))).toThrow(/14/);
  } finally {
    log.mockRestore();
  }
});
