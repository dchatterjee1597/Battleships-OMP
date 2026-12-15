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
  const admin = await call('/admin/login', { passphrase: 'local-test-admin-not-for-production' });
  const oldSession = await call('/session', undefined, 'tideline_device=' + oldCredential);
  assert.equal(oldSession.data.user.name, 'José');
  const migrated = await call('/admin/users', undefined, admin.cookie);
  assert.deepEqual(
    migrated.data.users.map((u) => u.name),
    ['José', 'José 3', 'José 2'],
  );
  const origin = `http://${worker.address}:${worker.port}`;
  const duplicate = await fetch(origin + '/api/join', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'JOSE\u0301',
      invite: 'local-test-invite-not-for-production-1234',
    }),
  });
  assert.equal(duplicate.status, 409);
  const device = await call('/join', {
    name: 'Persistence captain',
    invite: 'local-test-invite-not-for-production-1234',
  });
  const pending = await call('/session', undefined, device.cookie);
  assert.equal(pending.data.user.status, 'pending');
  await call('/admin/decision', { id: pending.data.user.id, action: 'approve' }, admin.cookie);
  await worker.stop();

  await start();
  const restored = await call('/session', undefined, device.cookie);
  assert.equal(restored.data.user.id, pending.data.user.id);
  assert.equal(restored.data.user.status, 'approved');
  const listing = await call('/admin/users', undefined, admin.cookie);
  assert.equal(listing.data.users[0].connected, false);
  assert.equal(JSON.stringify(listing.data).includes('credentialHash'), false);
  await call('/admin/decision', { id: pending.data.user.id, action: 'revoke' }, admin.cookie);
  await worker.stop();

  await start();
  const revoked = await call('/session', undefined, device.cookie);
  assert.equal(revoked.data.user.status, 'revoked');
  console.log(
    'PASS: approval, admin session, identity and revocation survive two real Worker restarts.',
  );
} finally {
  try {
    await worker?.stop();
  } finally {
    state.remove();
  }
}
