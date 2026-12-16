import { createTestState } from './test-state.mjs';
import { spawn } from 'node:child_process';
import { unstable_dev } from 'wrangler';

// Own the runtime outside Playwright's module loader and Windows shell teardown.
const state = createTestState();
let worker;
try {
  const passphrase = crypto.randomUUID();
  worker = await unstable_dev('src/server/index.ts', {
    vars: { ADMIN_PASSPHRASE: passphrase },
    config: 'tests/wrangler.jsonc',
    ip: '127.0.0.1',
    port: 0,
    inspectorPort: 0,
    local: true,
    persist: true,
    persistTo: state.path,
    logLevel: 'error',
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true, watch: false },
  });
  console.log('Local browser-test Worker ready.');
  const child = spawn(
    process.execPath,
    ['node_modules/@playwright/test/cli.js', 'test', ...process.argv.slice(2)],
    {
      stdio: 'inherit',
      windowsHide: true,
      env: {
        ...process.env,
        BATTLESHIPS_TEST_OWNER: passphrase,
        BATTLESHIPS_TEST_URL: `http://${worker.address}:${worker.port}`,
        BATTLESHIPS_TEST_OUTPUT: `test-results/run-${Date.now()}`,
      },
    },
  );
  process.exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
} finally {
  try {
    await worker?.stop();
  } finally {
    state.remove();
  }
}
