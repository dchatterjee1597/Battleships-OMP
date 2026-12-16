// Isolated real Worker / SQLite / WebSocket tests, including a real 90-second alarm.
import assert from 'node:assert/strict';

import { createTestState } from './test-state.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { unstable_dev } from 'wrangler';
import WebSocket from 'ws';

const state = createTestState();
const options = {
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
let origin;
const sockets = [];
const ids = ['carrier', 'battleship', 'cruiser', 'submarine', 'destroyer'];
const fleet = ids.map((id, y) => ({ id, x: 0, y, vertical: false }));
const cookies = [];
const cookie = (i) => cookies[i];
const passphrase = crypto.randomUUID();
const places = 64;
const matches = 12;
async function start() {
  worker = await unstable_dev('src/server/index.ts', {
    ...options,
    vars: { ADMIN_PASSPHRASE: passphrase },
    config: 'tests/wrangler.jsonc',
  });
  origin = `http://${worker.address}:${worker.port}`;
}
async function stop() {
  for (const client of sockets) client.ws.terminate();
  sockets.length = 0;
  await worker?.stop();
}
async function api(path, data, cookie = '', status = 200) {
  const response = await fetch(`${origin}/api${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      Origin: origin,
      Cookie: cookie,
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '192.0.2.' + (cookies.length + 1),
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  assert.equal(response.status, status, `${path}: ${response.status}`);
  return { data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

async function until(fn, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (fn()) return;
    await delay(30);
  }
  throw new Error(`Condition did not arrive within ${timeout}ms`);
}
async function open(i, expected = 101) {
  const client = {
    ws: new WebSocket(origin.replace('http:', 'ws:') + '/api/ws', {
      headers: { Origin: origin, Cookie: cookie(i) },
    }),
    messages: [],
    state: null,
  };
  const rejected = new Promise((resolve, reject) => {
    client.ws.on('unexpected-response', (_request, response) => {
      response.resume();
      resolve(response.statusCode);
      client.ws.terminate();
    });
    client.ws.on('error', (error) => {
      if (expected === 101) reject(error);
    });
    client.ws.on('message', (raw) => {
      const message = JSON.parse(String(raw));
      client.messages.push(message);
      if (message.type === 'snapshot') client.state = message;
    });
    client.ws.on('open', () => resolve(101));
  });
  assert.equal(await rejected, expected);
  if (expected !== 101) return client;
  sockets.push(client);
  await until(() => client.state);
  return client;
}
async function command(client, action, error = false) {
  const offset = client.messages.length;
  client.ws.send(JSON.stringify(action));
  await until(() =>
    client.messages.slice(offset).some((m) => m.type === (error ? 'error' : 'snapshot')),
  );
  if (!error)
    assert.equal(
      client.messages.slice(offset).some((m) => m.type === 'error'),
      false,
      JSON.stringify(client.messages.slice(offset)),
    );
}
async function match(a, b) {
  await command(a, { type: 'challenge', target: b.state.me.id });
  await until(() => b.state.challenges.length);
  await command(b, { type: 'respond', challenge: b.state.challenges[0].id, accept: true });
  const id = b.state.match.id;
  await command(a, { type: 'fleet', match: id, fleet });
  await command(b, { type: 'fleet', match: id, fleet });
  return id;
}

try {
  await start();
  for (let i = 0; i <= places + 1; i++)
    cookies.push((await api('/join', { name: 'Runtime ' + i })).cookie);
  const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const dashboard = async () => (await api('/owner', { passphrase, day })).data;
  await api('/owner', { passphrase: 'wrong', day }, '', 403);
  await api('/report', { text: 'x'.repeat(1001) }, '', 400);
  await api('/report', { text: ' '.repeat(50) }, '', 400);
  await api('/report', { text: '<test>' + 'x'.repeat(994) }, cookie(0));
  await api('/solo', { name: 'Runtime 0', started: true });
  assert.equal((await dashboard()).reports[0].text.length, 1000);
  const limited = await open(places + 1);
  let closeCode;
  limited.ws.once('close', (code) => {
    closeCode = code;
  });
  const offset = limited.messages.length;
  for (let i = 0; i < 20; i++) {
    limited.ws.send(Buffer.from([1]));
    limited.ws.send('x'.repeat(4097));
  }
  await until(() => limited.messages.length >= offset + 40);
  assert.ok(limited.messages.slice(offset).every((message) => message.type === 'error'));
  limited.ws.send(JSON.stringify({ type: 'ready', ready: false }));
  await until(() => closeCode !== undefined);
  assert.equal(closeCode, 4008);
  console.log('PASS: rejected frames count toward the shared limit without sending snapshots.');
  const people = [];
  for (let i = 0; i < places; i++) people.push(await open(i));
  for (const guest of people.slice(0, 26)) {
    assert.equal(guest.state.users.find((u) => u.id === guest.state.me.id).ready, false);
    await command(guest, { type: 'ready', ready: true });
  }
  const a = await match(people[0], people[1]);
  const log = await dashboard();
  assert.equal(log.visits.find((v) => v.name === 'Runtime 0').multi, 1);
  assert.equal(log.visits.find((v) => v.name === 'Runtime 0').solo, 1);
  assert.equal(log.visits.find((v) => v.name === 'Runtime 1').multi, 1);
  assert.equal(log.visits.find((v) => v.name === 'Runtime 2').multi, 0);
  assert.equal(log.errors.length, 0);
  assert.ok(log.usage.writes > 0);
  assert.equal(JSON.stringify(people[0].state).includes('<test>'), false);
  const id = (i) => people[i].state.me.id;
  assert.deepEqual(people[0].state.match.boards[0].fleet, fleet);
  assert.equal(people[0].state.match.boards[1].fleet, undefined);
  assert.equal((await api('/session', undefined, cookie(places))).data.capacity.canConnect, false);
  await open(places, 429);
  await api('/join', { name: 'Overflow' }, '', 429);
  await api('/leave', { id: id(0) }, cookie(0), 409);
  people[0].ws.close();
  await until(() => people[1].state.match.disconnected[id(0)]);
  assert.equal((await api('/session', undefined, cookie(places))).data.capacity.canConnect, false);
  people[0] = await open(0);
  const old = people[1];
  people[1] = await open(1);
  await until(() => old.messages.some((m) => m.type === 'superseded'));
  old.ws.close();
  assert.deepEqual(people[1].state.match.disconnected, {});
  const b = await match(people[2], people[3]);
  for (let i = 4; i < matches * 2; i += 2) await match(people[i], people[i + 1]);
  await command(people[24], { type: 'challenge', target: id(25) }, true);
  await command(people[24], { type: 'spectate', match: a });
  await command(people[25], { type: 'spectate', match: b });
  const shooter = people[0].state.match.turn === id(0) ? people[0] : people[1];
  await command(
    people[0],
    { type: 'fire', match: b, revision: people[2].state.match.revision, targets: [0] },
    true,
  );
  await delay(100);
  const otherCount = people[25].messages.length;
  await command(shooter, {
    type: 'fire',
    match: a,
    revision: people[0].state.match.revision,
    targets: [0],
  });
  await delay(200);
  assert.equal(
    people[25].messages.length,
    otherCount,
    'Other match spectator received an unrelated shot update',
  );
  assert.equal(
    people[24].state.match.boards.some((board) => board.fleet),
    false,
  );
  assert.equal(people[26].state.match, null);
  await command(people[24], { type: 'leaveSpectating' });
  await command(people[24], { type: 'spectate', match: b });
  people[0].ws.close();
  await until(() => people[1].state.match.disconnected[id(0)]);
  const deadline = people[1].state.match.disconnected[id(0)];
  const frozenB = structuredClone(people[2].state.match);
  console.log(
    'PASS: 64 places, admission/takeover, 12 matches and wire isolation. Waiting for the real 90-second alarm.',
  );
  await until(() => people[1].state.match?.phase === 'finished', 100_000);
  assert.ok(Date.now() >= deadline, 'Forfeit happened before the deadline');
  assert.equal(people[1].state.match.winner, id(1));
  assert.deepEqual(
    people[1].state.match.boards.map((board) => board.fleet),
    [fleet, fleet],
  );
  assert.deepEqual(people[2].state.match, frozenB);
  await command(people[1], { type: 'lobby', match: a });
  people[places] = await open(places);
  assert.equal(people[places].state.capacity.used, places);
  // Restore a live second match across an actual Worker restart, retaining its grace deadline.
  people[2].ws.close();
  await until(() => people[3].state.match.disconnected[id(2)]);
  const restartDeadline = people[3].state.match.disconnected[id(2)];
  await stop();
  await start();

  assert.equal((await dashboard()).reports[0].name, 'Runtime 0');
  const reviewer = await open(0);
  assert.equal(reviewer.state.match.id, a);
  assert.deepEqual(
    reviewer.state.match.boards.map((board) => board.fleet),
    [fleet, fleet],
  );
  await command(reviewer, { type: 'lobby', match: a });
  assert.equal(reviewer.state.match, null);
  const resumed2 = await open(2);
  assert.equal(resumed2.state.match.id, b);
  const resumed3 = await open(3);
  await until(() => Object.keys(resumed3.state.match.disconnected).length === 0);
  assert.deepEqual(
    resumed3.state.match.boards,
    frozenB.boards.map((board) => {
      const { fleet: _fleet, ...publicBoard } = board;
      return board.player === id(3) ? { ...publicBoard, fleet } : publicBoard;
    }),
  );
  assert.ok(Date.now() < restartDeadline);
  await command(resumed2, { type: 'forfeit', match: b });
  await until(() => resumed3.state.match.phase === 'finished');
  assert.equal(resumed3.state.match.winner, id(3));
  console.log('PASS: real timeout, match-local cleanup and recovery across restart.');
} finally {
  try {
    await stop();
  } finally {
    state.remove();
  }
}
