import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import type { Snapshot } from '../../src/shared/protocol';
const last = new WeakMap<Page, Snapshot>();
let localIp = 0;
async function observe(page: Page) {
  const group = ['desktop', 'phone', 'firefox', 'webkit-phone'].indexOf(test.info().project.name);
  await page.setExtraHTTPHeaders({ 'CF-Connecting-IP': '192.0.2.' + (group * 40 + ++localIp) });
  page.on('websocket', (ws) =>
    ws.on('framereceived', (frame) => {
      try {
        const data = JSON.parse(String(frame.payload));
        if (data.type === 'snapshot') last.set(page, data);
      } catch {
        /* ping/pong */
      }
    }),
  );
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function revealedOutcome(page: Page) {
  await expect(page.getByRole('heading', { name: 'Match outcome.' })).toBeVisible();
  const boards = page.locator('.boards-stack .board-panel');
  for (const board of [boards.first(), boards.last()]) {
    await expect(board.locator('.board-ship')).toHaveCount(5);
    await expect(board.locator('.cell[data-ship]')).toHaveCount(17);
    await expect(board.locator('.cell[aria-disabled="false"]')).toHaveCount(0);
  }
  await noOverflow(page);
}
async function returnToLobby(page: Page) {
  await page.getByRole('button', { name: 'Return to Lobby' }).click();
  await expect(page.getByText('Ready room.', { exact: true })).toBeVisible();
}
async function startMatch(a: Page, b: Page, bName: string) {
  for (const p of [a, b]) {
    const toggle = p.locator('.ready-toggle');
    if ((await toggle.getAttribute('aria-pressed')) === 'false') await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  }
  await a
    .locator('.crew-row')
    .filter({ hasText: bName })
    .getByRole('button', { name: 'Challenge' })
    .click();
  const accept = b.getByRole('button', { name: 'Accept', exact: true });
  await expect(accept).toBeInViewport({ timeout: 25000 });
  await expect(b.locator('.invitations [role="timer"]')).toHaveText(/^\d+s$/);
  await accept.click({ timeout: 25000 });
  await expect(a.getByText('Fleet deployment.')).toBeVisible();
  await expect(a.getByText(/Deployment time left/)).toBeVisible();
}
async function ready(page: Page) {
  await page.getByRole('button', { name: 'Randomize Fleet' }).click();
  await page.getByRole('button', { name: 'Ready · Lock fleet' }).click();
}
async function fire(page: Page, cells: number[], salvo = false) {
  await expect(page.getByRole('heading', { name: 'YOUR TURN', exact: true })).toBeVisible();
  if (salvo) await page.getByRole('button', { name: 'Salvo ×3' }).click();
  for (const cell of cells)
    await page.locator('.boards-stack .grid').first().locator(`[data-cell="${cell}"]`).click();
  const before = last.get(page)!.match!.revision;
  await page.getByRole('button', { name: salvo ? 'Fire Salvo' : 'Fire', exact: true }).click();
  await expect.poll(() => last.get(page)?.match?.revision).toBeGreaterThan(before);
}

test('public multiplayer lifecycle, secrecy, control transfer, disconnect and responsive placement', async ({
  browser,
  page,
  context,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const bContext = await browser.newContext({
    baseURL: process.env.BATTLESHIPS_TEST_URL ?? 'http://127.0.0.1:8788',
    viewport: { width: 1280, height: 900 },
    deviceScaleFactor: 1,
  });

  const b = await bContext.newPage();
  const spectatorContext = await browser.newContext({
    baseURL: process.env.BATTLESHIPS_TEST_URL ?? 'http://127.0.0.1:8788',
  });

  const spectator = await spectatorContext.newPage();
  const suffix = Date.now().toString(36).slice(-6);
  const names = [`Maya-${suffix}`, `Arjun-${suffix}`, `Shore-${suffix}`];
  const ids: string[] = [];
  try {
    for (const [i, p] of [page, b, spectator].entries()) {
      await observe(p);
      await p.goto('/');
      await p.getByLabel('Your callsign').fill(names[i]);
      await p.getByRole('button', { name: 'Enter ready room' }).click();
      await expect(p.getByText('Ready room.', { exact: true })).toBeVisible();
      await expect.poll(() => last.get(p)?.me.name).toBe(names[i]);
      ids.push(last.get(p)!.me.id);
    }
    // Returning guest browser remembers identity without typing.
    let failures = 2;
    await page.route('**/api/session', (route) =>
      failures-- > 0
        ? route.fulfill({ status: 503, json: { error: 'Temporary outage' } })
        : route.continue(),
    );
    await page.reload();
    await page.getByRole('button', { name: 'Retry now' }).click({ timeout: 12000 });
    await expect(page.getByText('Ready room.', { exact: true })).toBeVisible();
    await page.unroute('**/api/session');
    expect((await context.cookies()).find((c) => c.name === 'battleships_guest')?.httpOnly).toBe(
      true,
    );
    await noOverflow(page);
    await page.screenshot({ path: info.outputPath('lobby.png'), fullPage: true });
    await startMatch(page, b, names[1]);
    await expect(spectator.getByText('Ready room.', { exact: true })).toBeVisible();
    await spectator.getByRole('button', { name: 'Spectate', exact: true }).click();
    // Real pointer placement: start at fleet tray and drag into the board.
    const ship = page.locator('.tray-ship[data-ship="carrier"]');
    const grid = page.locator('.placement-grid');
    const sb = (await ship.boundingBox())!;
    const gb = (await grid.boundingBox())!;
    if (info.project.name === 'phone') {
      await ship.scrollIntoViewIfNeeded();
      const s = (await ship.boundingBox())!;
      const g = (await grid.boundingBox())!;
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: s.x + 30, y: s.y + 20 }],
      });
      await expect(ship).toHaveClass(/held/);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: g.x + g.width * 0.05, y: g.y + g.height * 0.05 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else if (info.project.name === 'webkit-phone') {
      await ship.tap();
      await grid.locator('[data-cell="0"]').tap();
    } else {
      await page.mouse.move(sb.x + 30, sb.y + 20);
      await page.mouse.down();
      await page.mouse.move(gb.x + gb.width * 0.05, gb.y + gb.height * 0.05, { steps: 10 });
      await page.mouse.up();
    }
    await expect(page.locator('.board-ship')).toHaveCount(1);
    await ship.click();
    await page.getByRole('button', { name: 'Rotate' }).click();
    await expect(page.locator('.board-ship.vertical')).toHaveCount(1);
    const firstCell = grid.locator('[data-cell="0"]');
    await firstCell.focus();
    await firstCell.press('ArrowRight');
    await expect(grid.locator('[data-cell="1"]')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(grid.locator('[data-cell="11"]')).toBeFocused();
    await page.keyboard.press('End');
    await expect(grid.locator('[data-cell="19"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(grid.locator(':focus')).toHaveCount(0);
    await expect(grid.locator('button[tabindex="0"]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Randomize Fleet' }).click();
    const carrierVertical = await grid.locator('.board-ship.vertical[data-ship="carrier"]').count();
    await expect(page.getByRole('button', { name: 'Rotate' })).toContainText(
      carrierVertical ? 'Vertical' : 'Horizontal',
    );
    await noOverflow(page);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath('placement.png'), fullPage: true });
    await ready(page);
    await ready(b);
    await expect.poll(() => last.get(page)?.match?.phase).toBe('playing');
    await expect.poll(() => last.get(spectator)?.match?.phase).toBe('playing');
    await expect.poll(() => last.get(b)?.match?.phase).toBe('playing');
    // Inspect wire snapshots rather than just hidden DOM elements.
    for (const p of [page, b])
      expect(
        last
          .get(p)!
          .match!.boards.filter((board) => board.fleet)
          .map((board) => board.player),
      ).toEqual([last.get(p)!.me.id]);
    expect(last.get(spectator)!.match!.boards.every((board) => !('fleet' in board))).toBe(true);
    expect(JSON.stringify(last.get(spectator))).not.toMatch(/credentialHash|vertical|"x":|"y":/);
    // Late spectator gets all public history and no private positions.
    const first = last.get(page)!.match!.turn === ids[0] ? page : b;
    const second = first === page ? b : page;
    for (let i = 0; i < 2; i++) {
      await fire(first, [99 - i]);
      await fire(second, [99 - i]);
    }
    await expect(first.getByText('Salvo available', { exact: true })).toBeVisible();
    await fire(first, [97, 96, 95], true);
    await expect(first.getByText('2 normal firing turns until ready')).toBeVisible();
    await spectator.reload();
    await spectator.getByRole('button', { name: 'Spectate', exact: true }).click();
    await expect
      .poll(() =>
        last.get(spectator)?.match?.boards.reduce((n, board) => n + board.shots.length, 0),
      )
      .toBe(7);
    expect(last.get(spectator)!.match!.boards.every((board) => !board.fleet)).toBe(true);
    await noOverflow(page);
    const boards = page.locator('.boards-stack .board-panel');
    const top = (await boards.nth(0).boundingBox())!;
    const bottom = (await boards.nth(1).boundingBox())!;
    expect(bottom.y).toBeGreaterThan(top.y + top.height);
    expect(Math.abs(bottom.x - top.x)).toBeLessThan(5);
    if (info.project.name.includes('phone')) {
      const dock = (await page.locator('.fire-dock').boundingBox())!;
      expect(dock.y + dock.height).toBeLessThanOrEqual(845);
      await expect(page.locator('.dock-turn')).toBeInViewport();
      await expect(page.locator('.dock-turn')).toContainText(/turn · \d:\d\d/);
    }
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath('battle.png'), fullPage: true });
    await spectator.screenshot({ path: info.outputPath('spectator.png'), fullPage: true });
    if (!info.project.name.includes('phone')) {
      const log = page.locator('.event-feed');
      if ((await log.getAttribute('open')) === null) await log.locator('summary').click();
      await page.evaluate(() => scrollTo(0, 500));
      for (const selector of ['.crew-sidebar', '.battle-controls']) {
        const bounds = (await page.locator(selector).boundingBox())!;
        expect(bounds.y).toBeGreaterThanOrEqual(19);
        expect(bounds.y).toBeLessThanOrEqual(21);
        expect(bounds.height).toBeLessThanOrEqual(961);
      }
      await page.screenshot({ path: info.outputPath('sticky-panels-expanded-log.png') });
      await log.locator('summary').click();
      await page.evaluate(() => scrollTo(0, 650));
      expect((await page.locator('.battle-controls').boundingBox())!.y).toBeLessThanOrEqual(21);
    }
    // New controlling tab supersedes the old; closing it cannot forfeit.
    const replacement = await context.newPage();
    await observe(replacement);
    await replacement.goto('/');
    await expect(page.getByText('Command has moved.')).toBeVisible();
    await page.close();
    await expect.poll(() => last.get(replacement)?.match?.phase).toBe('playing');
    // A lost controlling connection pauses; the same guest browser can resume.
    await replacement.close();
    await expect(b.getByText('Match paused — waiting for reconnection.')).toBeVisible();
    expect(last.get(b)!.match!.phase).toBe('playing');
    const resumed = await context.newPage();
    await observe(resumed);
    await resumed.goto('/');
    await expect
      .poll(() => Object.keys(last.get(resumed)?.match?.disconnected ?? { waiting: 0 }).length)
      .toBe(0);
    await expect(b.getByText('Match paused — waiting for reconnection.')).toBeHidden();
    await resumed.getByRole('button', { name: 'Forfeit Match', exact: true }).click();
    await resumed.getByRole('button', { name: 'Confirm forfeit' }).click();
    for (const p of [resumed, b, spectator]) {
      await revealedOutcome(p);
      expect(last.get(p)?.match?.boards.map((board) => board.fleet?.length)).toEqual([5, 5]);
    }
    await returnToLobby(b);
    await revealedOutcome(resumed);
    await revealedOutcome(spectator);
    await spectator.screenshot({ path: info.outputPath('spectator-outcome.png'), fullPage: true });
    await returnToLobby(resumed);
    await resumed.close();
    await expect(spectator.getByText('Ready room.', { exact: true })).toBeVisible();
    const returning = await context.newPage();
    await observe(returning);
    await returning.goto('/');
    await expect(returning.getByText('Ready room.', { exact: true })).toBeVisible();
    await startMatch(returning, b, names[1]);
    await returning.getByRole('button', { name: 'Randomize Fleet' }).click();
    await returning.reload();
    await expect(returning.locator('.board-ship')).toHaveCount(5);
    await returning.getByRole('button', { name: 'Forfeit Match', exact: true }).click();
    await returning.getByRole('button', { name: 'Confirm forfeit' }).click();
    await expect(b.getByText('Ready room.', { exact: true })).toBeVisible();
    await returning.close();
    // The outcome survives a reload and each captain controls their own return.
    const final = await context.newPage();
    await observe(final);
    await final.goto('/');
    await expect(final.getByText('Ready room.', { exact: true })).toBeVisible();
    await startMatch(final, b, names[1]);
    await ready(final);
    await ready(b);
    await expect.poll(() => last.get(final)?.match?.phase).toBe('playing');
    await final.getByRole('button', { name: 'Forfeit Match', exact: true }).click();
    expect(last.get(final)!.match!.phase).toBe('playing');
    await final.getByRole('button', { name: 'Confirm forfeit' }).click();
    await expect(b.getByText(`${names[1]} wins at sea.`)).toBeVisible();
    await returnToLobby(final);
    await b.reload();
    await revealedOutcome(b);
    await expect(b.getByText(names[1] + ' wins at sea.')).toBeVisible();
    await returnToLobby(b);
    await final.close();
    expect(errors).toEqual([]);
  } finally {
    await bContext.close();
    await spectatorContext.close();
  }
});

test('two independent battles, explicit spectating, presence and local cleanup', async ({
  browser,
}, info) => {
  const contexts: BrowserContext[] = [];
  const pages: Page[] = [];

  const origin = process.env.BATTLESHIPS_TEST_URL ?? 'http://127.0.0.1:8788';

  const suffix = Date.now().toString(36).slice(-6);
  const names = Array.from({ length: 6 }, (_, i) => `Crew${i}-${suffix}`);
  try {
    for (let i = 0; i < names.length; i++) {
      const context = await browser.newContext({ ...info.project.use, baseURL: origin });
      contexts.push(context);
      const page = await context.newPage();
      await observe(page);
      pages.push(page);
      await page.goto('/');
      await page.getByLabel('Your callsign').fill(names[i]);
      await page.getByRole('button', { name: 'Enter ready room' }).click();
      await expect(page.getByText('Ready room.', { exact: true })).toBeVisible();
    }
    const [a, b, c, d, s, lobby] = pages;
    await startMatch(a, b, names[1]);
    await startMatch(c, d, names[3]);
    for (const page of [a, b, c, d]) await ready(page);
    await expect.poll(() => last.get(a)?.match?.phase).toBe('playing');
    await expect.poll(() => last.get(c)?.match?.phase).toBe('playing');
    await expect(lobby.locator('.battle-list-row')).toHaveCount(2);
    await s
      .locator('.battle-list-row')
      .filter({ hasText: names[0] })
      .getByRole('button', { name: 'Spectate' })
      .click();
    await expect.poll(() => last.get(s)?.match?.id).toBe(last.get(a)!.match!.id);
    expect(last.get(s)!.match!.boards.every((board) => !board.fleet)).toBe(true);
    await expect(lobby.locator('.crew-row').filter({ hasText: names[4] })).toContainText(
      `Spectating ${names[0]} vs ${names[1]}`,
    );
    await noOverflow(lobby);
    await lobby.screenshot({ path: info.outputPath('two-battles-lobby.png'), fullPage: true });
    await s.getByRole('button', { name: 'Return to lobby', exact: true }).click();
    await s
      .locator('.battle-list-row')
      .filter({ hasText: names[2] })
      .getByRole('button', { name: 'Spectate' })
      .click();
    const second = last.get(c)!.match!.id;
    await expect.poll(() => last.get(s)?.match?.id).toBe(second);
    await a.getByRole('button', { name: 'Forfeit Match', exact: true }).click();
    await a.getByRole('button', { name: 'Confirm forfeit' }).click();
    await returnToLobby(b);
    expect(last.get(s)!.match!.id).toBe(second);
    expect(last.get(c)!.match!.phase).toBe('playing');
    await expect(lobby.locator('.battle-list-row')).toHaveCount(1);
    await c.getByRole('button', { name: 'Forfeit Match', exact: true }).click();
    await c.getByRole('button', { name: 'Confirm forfeit' }).click();
    await returnToLobby(d);
    await revealedOutcome(s);
    await c.close();
    await expect(s.getByText('Ready room.', { exact: true })).toBeVisible();
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test('public guest entry, leave, CSRF and retired routes', async ({ page, request }, info) => {
  await observe(page);
  await page.goto('/');
  await expect(page).toHaveTitle('Battleships Online');
  await expect(
    page.getByRole('heading', { name: 'Battleships Online', exact: true }),
  ).toBeVisible();
  await expect(page.locator('body')).not.toContainText(
    /administrator|invite only|approval|how guest play works/i,
  );
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('home.png'), fullPage: true });
  for (const path of ['/api/admin/users', '/admin', '/join/old-link'])
    expect((await request.get(path)).status()).toBe(404);
  expect((await request.post('/api/join', { data: { name: 'Nobody' } })).status()).toBe(403);
  const response = await request.get('/');
  expect(response.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(response.headers()['referrer-policy']).toBe('no-referrer');
  await page.getByRole('button', { name: 'Enter ready room' }).click();
  await expect(page.locator('.your-status')).toContainText('Captain ');
  await page.getByRole('button', { name: 'Leave room' }).click();
  await expect(page.getByLabel('Your callsign')).toBeVisible();
  expect((await (await page.request.get('/api/session')).json()).user).toBeNull();
});

test('single player deploys, reacts, finishes and replays without a server session', async ({
  page,
}, info) => {
  const calls: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/')) calls.push(req.url());
  });
  page.on('websocket', (ws) => calls.push(ws.url()));
  await page.goto('/');
  await page.getByRole('button', { name: 'Single Player' }).click();
  await ready(page);
  await expect(page.getByText('YOUR TURN', { exact: true })).toBeVisible();
  await page.locator('.boards-stack .grid').first().locator('[data-cell="0"]').click();
  await page.getByRole('button', { name: 'Fire', exact: true }).click();
  await expect(page.getByText('OPPONENT’S TURN', { exact: true })).toBeVisible();
  await expect(page.getByText('YOUR TURN', { exact: true })).toBeVisible();
  await expect(page.locator('.event-feed')).toContainText('Mariner ·');
  await page.reload();
  await expect(page.locator('.turn-active')).toBeVisible();
  await expect(page.locator('.shot-mark')).toHaveCount(2);
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('solo.png'), fullPage: true });
  await page.getByRole('button', { name: 'Forfeit Match' }).click();
  await page.getByRole('button', { name: 'Confirm forfeit' }).click();
  await expect(page.getByText('Mariner wins at sea.')).toBeVisible();
  await revealedOutcome(page);
  await expect(page.locator('.boards-stack').first()).toContainText('Mariner’s fleet');
  await page.screenshot({ path: info.outputPath('solo-outcome.png'), fullPage: true });
  await page.getByRole('button', { name: 'Play again' }).click();
  await expect(page.getByText('Fleet deployment.')).toBeVisible();
  await page.getByRole('button', { name: 'Forfeit Match' }).click();
  await page.getByRole('button', { name: 'Confirm forfeit' }).click();
  await expect(page.getByLabel('Your callsign')).toBeVisible();
  expect(calls.map((url) => new URL(url).pathname)).toEqual(['/api/solo', '/api/solo']);
});

test('small screen entry, tap selection, draft recovery and keyboard focus', async ({
  page,
}, info) => {
  test.skip(!info.project.name.includes('phone'), 'Touch layout');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Single Player' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Enter ready room' })).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Single Player' }).tap();
  await page.locator('[data-cell="0"]').tap();
  await page.locator('[data-cell="3"]').tap();
  await page.reload();
  await expect(page.locator('.cell[data-ship="carrier"]')).toHaveCount(5);
  await expect(page.locator('[data-cell="0"]')).toHaveAttribute('data-ship', 'carrier');
  const first = page.locator('.grid').first().locator('[data-cell="0"]');
  await first.focus();
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowDown');
  await page.getByRole('button', { name: /Randomize/ }).tap();
  await expect(page.locator('.board-ship')).toHaveCount(5);
  await page.getByRole('button', { name: /Lock fleet/ }).tap();
  await expect(page.locator('.fire-dock')).toBeVisible();
  await first.focus();
  for (let i = 1; i < 10; i++) {
    await page.keyboard.press('ArrowDown');
    const cell = page
      .locator('.grid')
      .first()
      .locator(`[data-cell="${i * 10}"]`);
    await expect(cell).toBeFocused();
    await expect
      .poll(() =>
        cell.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
          );
        }),
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: 568, height: 320 });
  await expect(page.locator('.dock-turn')).toBeInViewport();
  await noOverflow(page);
});

test('public report, owner log, readiness and offline solo fallback', async ({ page }) => {
  await observe(page);
  await page.goto('/');
  const report = page.getByRole('button', { name: 'Report Bug/Problem' });
  await report.click();
  const field = page.locator('dialog textarea');
  await expect(field).toHaveAttribute('maxlength', '1000');
  const text = 'Plain text <b>test</b> ' + Date.now();
  await field.fill(text);
  await page.getByRole('button', { name: 'Submit report' }).click();
  await expect(page.getByText('Thank you. Your report was received.')).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.goto('/#admin');
  await page.getByLabel('Admin passphrase').fill(process.env.BATTLESHIPS_TEST_OWNER!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(text, { exact: true })).toBeVisible();
  await noOverflow(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText(text)).toHaveCount(0);
  await page.goto('/');
  await page.getByRole('button', { name: 'Enter ready room' }).click();
  await expect(page.locator('.ready-toggle')).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(page.locator('.ready-toggle')).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.locator('.connection')).toHaveText('Offline');
  await page.getByRole('button', { name: 'Single Player' }).click();
  await expect(page.getByText('Fleet deployment.')).toBeVisible();
  await expect(report).toBeVisible();
});
