import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// workerd appends the namespace and a 64-character SQLite filename.
// An absolute temp path keeps long checkout names out of that filename.
export function createTestState() {
  let base = tmpdir();
  if (
    process.platform === 'win32' &&
    base.length > 100 &&
    process.cwd().length + 10 < base.length
  ) {
    base = resolve('.wrangler');
  }
  base = resolve(process.env.BATTLESHIPS_TEST_TMP || base);
  mkdirSync(base, { recursive: true });
  const path = mkdtempSync(join(base, 'bs-'));
  return {
    path,
    remove: () => rmSync(path, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }),
  };
}
