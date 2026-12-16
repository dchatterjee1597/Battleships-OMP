// Real runtime restart test; no mocked storage or test-only application endpoints.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createTestState } from './test-state.mjs';
import { unstable_dev } from 'wrangler';

const state = createTestState();
const options = {
  config: 'tests/wrangler.jsonc',
  ip: '127.0.0.1',
  port: 0,
  inspectorPort: 0,
  local: true,
  persist: true,
  persistTo: state.path,
  logLevel: 'error',
  experimental: { disableExperimentalWarning: true, disableDevRegistry: true, watch: false },
};
let worker;
async function start(legacy = false) {
  worker = await unstable_dev(
    legacy ? 'tests/fixtures/legacy-room.ts' : 'src/server/index.ts',
    legacy ? { ...options, config: 'tests/legacy.wrangler.jsonc' } : options,
  );
}
async function call(path, data, cookie = '') {
  const origin = `http://${worker.address}:${worker.port}`;
  const response = await fetch(`${origin}/api${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  assert.equal(response.status, 200, `Unexpected status at ${path}`);
  return { data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
try {
  await start(true);
  const oldCredential = 'a'.repeat(64);
  const seed = {
    schemaVersion: 2,
    version: 9,
    challenges: [],
    matches: {},
    users: ['Jose\u0301', 'José', 'José 2'].map((name, i) => ({
      id: 'existing-' + i,
      name,
      created: i,
      status: 'approved',
      ready: true,
      connection: null,
      credentialHash: createHash('sha256')
        .update(i === 0 ? oldCredential : 'unused-test-key-' + i)
        .digest('hex'),
    })),
  };
  const seeded = await fetch(`http://${worker.address}:${worker.port}`, {
    method: 'POST',
    body: JSON.stringify(seed),
  });
  assert.equal(seeded.status, 200);
  await worker.stop();
  await start();
  const oldSession = await call('/session', undefined, 'tideline_device=' + oldCredential);
  assert.equal(oldSession.data.user, null);
  const device = await call('/join', { name: 'José' });
  const session = await call('/session', undefined, device.cookie);
  assert.equal(session.data.user.name, 'José');
  assert.deepEqual(Object.keys(session.data.user).sort(), ['id', 'name']);
  await worker.stop();
  await start();
  const restored = await call('/session', undefined, device.cookie);
  assert.deepEqual(restored.data, session.data);
  const origin = 'http://' + worker.address + ':' + worker.port;
  const duplicate = await fetch(origin + '/api/join', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'JOSE\u0301' }),
  });
  assert.equal(duplicate.status, 409);
  await call('/leave', { id: restored.data.user.id }, device.cookie);
  await worker.stop();
  await start();
  assert.equal((await call('/session', undefined, device.cookie)).data.user, null);
  await call('/join', { name: 'José' });
  console.log(
    'PASS: legacy isolation, temporary guest sessions, name uniqueness and leave across restarts.',
  );
} finally {
  try {
    await worker?.stop();
  } finally {
    state.remove();
  }
}
