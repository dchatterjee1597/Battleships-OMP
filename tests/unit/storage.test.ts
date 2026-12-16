import { expect, it, vi } from 'vitest';
import { RoomStorage } from '../../src/server/storage';

it('reserves batches of writes across wakes and resets the allowance at UTC midnight', () => {
  let saved: { day: number; reserved: number } | undefined;
  let writes = 0;
  const storage = {
    sql: {
      exec(query: string, day: number, reserved: number) {
        if (query.startsWith('INSERT')) {
          saved = { day, reserved };
          writes++;
        }
        return { toArray: () => (saved && query.includes('public_usage') ? [saved] : []) };
      },
    },
  } as unknown as DurableObjectStorage;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(86_399_999);
  try {
    const room = new RoomStorage(storage);
    for (let i = 0; i < 15; i++) room.account(1);
    expect(writes).toBe(1);
    expect(room.busyDay).toBe(false);
    const wake = new RoomStorage(storage);
    wake.account(17500);
    expect(() => wake.account(8000)).toThrow(/allowance/);
    expect(wake.busyDay).toBe(true);
    const again = new RoomStorage(storage);
    expect(again.busyDay).toBe(true);
    clock.mockReturnValue(86_400_000);
    expect(again.busyDay).toBe(false);
    again.account(1);
    expect(saved).toEqual({ day: 1, reserved: 16 });
  } finally {
    clock.mockRestore();
  }
});
