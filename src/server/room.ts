import { DurableObject } from 'cloudflare:workers';
import { produce } from 'immer';
import { Journal } from './journal';
import { RoomStorage, DAILY_MESSAGE } from './storage';
import { callsignKey, usernameSchema, GUEST_TTL, MAX_PLAYERS } from '../shared/protocol';
import {
  applyAction,
  RuleError,
  lobbyDeadline,
  syncLobby,
  cleanExpired,
  connect,
  disconnect,
  playerMatch,
  capacity,
  getMatch,
  directory,
  snapshot,
  type RoomState,
} from './engine';
import { body, cookie, hash, HttpError, requestLabel, sessionCookie, token } from './auth';

type Attachment = {
  id: string;
  connection: string;
  window: number;
  count: number;
  challengeAt: number;
  reviewAt?: number;
};
export class BattleshipsRoom extends DurableObject<Env> {
  private journal: Journal;
  private state: RoomState;
  private store: RoomStorage;
  private scheduled: number | null = null;
  private limitExpiry: number | null;
  private sent = new Map<string, string>();
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new RoomStorage(ctx.storage);
    this.journal = new Journal(ctx.storage, this.store);
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS public_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL) WITHOUT ROWID',
    );
    const first = ctx.storage.sql
      .exec<{ deadline: number }>('SELECT expires AS deadline FROM public_limits LIMIT 1')
      .toArray()[0];
    this.limitExpiry = first?.deadline ?? null;
    this.state = this.store.load();
    // Hibernation preserves attachments. A full runtime restart may not preserve sockets.
    const active = new Set(
      ctx.getWebSockets().map((ws) => (ws.deserializeAttachment() as Attachment).connection),
    );
    this.mutate((s) => {
      for (const u of s.users)
        if (u.connection && !active.has(u.connection))
          disconnect(s, u.id, u.connection, Date.now());
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    // A hibernation wake runs this constructor before its due alarm handler.
    // Do not consume that deadline or replace its alarm before it can broadcast.
    ctx.blockConcurrencyWhile(async () => {
      this.scheduled = await ctx.storage.getAlarm();
      if (this.scheduled === null || this.scheduled > Date.now()) await this.schedule();
    });
  }
  private mutate(change: (draft: RoomState) => void) {
    const next = produce(this.state, (draft) => {
      change(draft);
      syncLobby(draft, Date.now());
    });
    if (next === this.state) return;
    this.store.save(this.state, next);
    const previous = this.state;
    this.state = next;
    try {
      if (previous.matches !== next.matches)
        for (const m of Object.values(next.matches)) {
          if (m.phase === 'playing' && previous.matches[m.id]?.phase === 'placement')
            this.journal.visit(
              m.players.map((id) => next.users.find((u) => u.id === id)!.name),
              'multi',
            );
        }
    } catch (err) {
      this.journal.error('Match statistics', err);
    }
  }
  private limit(key: string, max: number, period: number) {
    const now = Date.now();

    const row = this.ctx.storage.sql
      .exec<{ count: number; expires: number }>(
        'SELECT count, expires FROM public_limits WHERE key = ?',
        key,
      )
      .toArray()[0];
    if (row && row.expires > now && row.count >= max)
      throw new HttpError(429, 'Too many attempts. Please wait a minute.');
    this.store.account(1);
    this.ctx.storage.sql.exec(
      'INSERT INTO public_limits(key,count,expires) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET count=excluded.count,expires=excluded.expires',
      key,
      row && row.expires > now ? row.count + 1 : 1,
      row && row.expires > now ? row.expires : now + period,
    );
    if (!this.limitExpiry) {
      this.limitExpiry = now + period;
      this.ctx.waitUntil(this.schedule());
    }
  }
  private async identity(request: Request) {
    const credential = cookie(request, 'battleships_guest');
    if (!/^[a-f0-9]{64}$/.test(credential)) return undefined;
    const digest = await hash(credential);
    this.expire();
    return this.state.users.find((u) => u.credentialHash === digest);
  }
  private broadcast(forceId?: string, matchId?: string) {
    let failed = false;
    const shared = directory(this.state);
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment;
      const u = this.state.users.find((u) => u.id === a.id);
      if (!u || u.connection !== a.connection) continue;
      const playing = playerMatch(this.state, u.id);
      if (matchId && u.watching !== matchId && playing?.id !== matchId) continue;
      try {
        const view = snapshot(this.state, a.id, shared);
        // A shot in another match does not send this connection any match update.
        const content = JSON.stringify({ ...view, serverNow: 0 });
        if (this.sent.get(a.connection) === content && forceId !== a.id) continue;
        ws.send(JSON.stringify(view));
        this.sent.set(a.connection, content);
      } catch {
        this.drop(ws);
        failed = true;
      }
    }
    if (failed) {
      this.broadcast();
      this.ctx.waitUntil(this.schedule());
    }
  }
  private async schedule() {
    const times = [
      ...this.state.users.map(lobbyDeadline).filter(Number.isFinite),
      ...(this.limitExpiry ? [this.limitExpiry] : []),
      ...this.state.users.flatMap((u) => (u.expires ? [u.expires] : [])),
      ...this.state.challenges.map((c) => c.expires),
      ...Object.values(this.state.matches).flatMap((m) => [
        ...Object.values(m.disconnected),
        ...(m.idleAt && !Object.keys(m.disconnected).length ? [m.idleAt] : []),
      ]),
    ];
    const deadline = times.length ? Math.min(...times) : null;
    // An earlier wake can check the updated turn clock. Avoid an alarm write per shot.
    if (
      this.scheduled === deadline ||
      (this.scheduled && deadline && this.scheduled < deadline && this.scheduled > Date.now())
    )
      return;
    this.scheduled = deadline;
    if (deadline) {
      this.store.account(1);
      await this.ctx.storage.setAlarm(deadline);
    } else await this.ctx.storage.deleteAlarm();
  }
  async fetch(request: Request): Promise<Response> {
    try {
      const path = new URL(request.url).pathname;
      this.store.charge('http');
      this.store.charge('reads', 6);
      if (path === '/api/owner' && request.method === 'POST') {
        const { day } = await body(request);
        if (typeof day !== 'string') throw new HttpError(400, 'Choose a date.');
        return Response.json(this.journal.read(day));
      }
      this.expire();
      if (path === '/api/report' && request.method === 'POST') {
        const data = await body(request);
        if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 1000)
          throw new HttpError(400, 'Use 1–1000 characters.');
        const user = await this.identity(request);
        const ip = await hash(request.headers.get('CF-Connecting-IP') ?? 'local');
        this.limit('report:' + ip, 2, 60000);
        this.journal.report(user?.name ?? 'Guest', data.text.trim());
        return Response.json({ ok: true });
      }
      if (path === '/api/solo' && request.method === 'POST') {
        const data = await body(request);
        if (this.store.busyDay) throw new HttpError(429, DAILY_MESSAGE);
        const name = usernameSchema.safeParse(data.name);
        this.store.charge('solo');
        const ip = await hash(request.headers.get('CF-Connecting-IP') ?? 'local');
        this.limit('solo:' + ip, 8, 60000);
        this.journal.visit(
          [name.success ? name.data : 'Anonymous'],
          data.started === true ? 'solo' : undefined,
        );
        return Response.json({ ok: true });
      }
      if (path === '/api/session' && request.method === 'GET') {
        const user = await this.identity(request);
        if (this.store.busyDay && (!user || !playerMatch(this.state, user.id)))
          throw new HttpError(429, DAILY_MESSAGE);
        return Response.json({
          user: user ? { id: user.id, name: user.name } : null,
          capacity: capacity(this.state, user?.id),
        });
      }
      if (path === '/api/leave' && request.method === 'POST') {
        const data = await body(request);
        const user = await this.identity(request);
        if (user) {
          if (data.id !== user.id || playerMatch(this.state, user.id))
            throw new HttpError(409, 'Finish your current match or reload before leaving.');
          this.mutate((s) => {
            if (user.connection) disconnect(s, user.id, user.connection, Date.now());
            s.users = s.users.filter((u) => u.id !== user.id);
          });
          for (const ws of this.ctx.getWebSockets()) {
            if (ws.deserializeAttachment()?.id === user.id) {
              try {
                ws.close(4001, 'Left the room');
              } catch {
                /* Already disconnected. */
              }
            }
          }
          this.broadcast();
          await this.schedule();
        }
        return Response.json(
          { ok: true },
          { headers: { 'Set-Cookie': sessionCookie(request, 'battleships_guest', '', 0) } },
        );
      }
      if (path === '/api/join' && request.method === 'POST') {
        const data = await body(request);
        const current = await this.identity(request);
        if (current && (!this.store.busyDay || playerMatch(this.state, current.id)))
          return Response.json({ ok: true });
        if (this.store.busyDay) throw new HttpError(429, DAILY_MESSAGE);
        if (!capacity(this.state).canConnect || this.state.users.length >= MAX_PLAYERS * 3)
          throw new HttpError(429, 'The ready room is full. Please play Single Player.');
        this.store.charge('joins');
        const ip = await hash(request.headers.get('CF-Connecting-IP') ?? 'local');
        this.limit('join:' + ip, 12, 60_000);
        const name = usernameSchema.safeParse(
          data.name === '' || data.name === undefined
            ? 'Captain ' + crypto.randomUUID().slice(0, 6)
            : data.name,
        );
        if (!name.success)
          throw new HttpError(
            400,
            'Choose a 2–20 character callsign with at least one letter or number.',
          );
        const credential = token();
        const credentialHash = await hash(credential);
        this.expire();
        if (!capacity(this.state).canConnect || this.state.users.length >= MAX_PLAYERS * 3)
          throw new HttpError(
            429,
            'The ready room is full. Try again shortly or play Single Player.',
          );
        if (this.state.users.some((u) => callsignKey(u.name) === callsignKey(name.data)))
          throw new HttpError(409, 'That callsign is in use. Choose another or leave it blank.');
        this.mutate((s) => {
          s.users.push({
            id: crypto.randomUUID(),
            name: name.data,
            credentialHash,
            ready: false,
            connection: null,
            expires: Date.now() + GUEST_TTL,
          });
        });
        await this.schedule();
        return Response.json(
          { ok: true },
          { headers: { 'Set-Cookie': sessionCookie(request, 'battleships_guest', credential) } },
        );
      }
      if (path === '/api/ws' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
        const user = await this.identity(request);
        if (!user) throw new HttpError(403, 'Join the ready room first.');

        if (this.store.busyDay && !playerMatch(this.state, user.id))
          throw new HttpError(429, DAILY_MESSAGE);
        if (!capacity(this.state, user.id).canConnect)
          throw new HttpError(429, 'The ready room is full.');
        this.limit(`connect:${user.id}`, 20, 60_000);

        const pair = new WebSocketPair();
        const connection = crypto.randomUUID();
        const old = this.ctx
          .getWebSockets()
          .filter((ws) => (ws.deserializeAttachment() as Attachment).id === user.id);
        this.mutate((s) => connect(s, user.id, connection));
        try {
          this.journal.visit([user.name]);
        } catch (err) {
          this.journal.error('Guest statistics', err);
        }
        this.ctx.acceptWebSocket(pair[1]);
        pair[1].serializeAttachment({
          id: user.id,
          connection,
          window: Date.now(),
          count: 0,
          challengeAt: 0,
        } satisfies Attachment);
        for (const ws of old) {
          try {
            ws.send(JSON.stringify({ type: 'superseded' }));
            ws.close(4001, 'Control moved to another tab');
          } catch {
            /* stale socket is already superseded */
          }
        }
        this.broadcast();
        await this.schedule();
        return new Response(null, { status: 101, webSocket: pair[0] });
      }
      throw new HttpError(404, 'Endpoint not found.');
    } catch (error) {
      if (!(error instanceof HttpError))
        this.journal.error('Room request ' + requestLabel(request), error);
      return Response.json(
        { error: error instanceof HttpError ? error.message : 'Unable to complete this request.' },
        { status: error instanceof HttpError ? error.status : 500 },
      );
    }
  }
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const a = ws.deserializeAttachment() as Attachment;
    if (this.state.users.find((u) => u.id === a.id)?.connection !== a.connection) return;
    let resync = false;
    let charged = false;
    try {
      this.store.charge('commands');
      charged = true;
      const now = Date.now();
      if (now - a.window >= 10_000) {
        a.window = now;
        a.count = 0;
      }
      a.count++;
      ws.serializeAttachment(a);
      if (a.count > 40) {
        ws.close(4008, 'Too many commands');
        this.drop(ws);
        this.broadcast();
        await this.schedule();
        return;
      }
      // Charge every incoming command before validation or snapshot work.
      if (typeof message !== 'string' || message.length > 4096)
        throw new RuleError('Invalid message size.');
      let raw;
      try {
        raw = JSON.parse(message);
      } catch {
        throw new RuleError('Invalid command.');
      }
      this.expire();
      if (
        this.store.busyDay &&
        (['ready', 'spectate', 'challenge'].includes(raw?.type) ||
          (raw?.type === 'respond' && raw.accept))
      )
        throw new HttpError(429, DAILY_MESSAGE);
      if (raw?.type === 'challenge') {
        if (now - a.challengeAt < 2000)
          throw new RuleError('Wait a moment before another challenge.');
        a.challengeAt = now;
        ws.serializeAttachment(a);
      }
      resync = true;
      this.mutate((s) =>
        applyAction(
          s,
          a.id,
          raw,
          now,
          () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296,
        ),
      );
      if (raw.type === 'active') {
        this.broadcast(a.id);
        await this.schedule();
        return;
      }
      // Most turns affect only the players and viewers of one battle.
      if (raw.type === 'viewing') {
        // Presence renewals do not write records or resend the full boards.
        if (getMatch(this.state, raw.match)?.phase === 'finished') {
          if (!raw.visible) this.broadcast();
          else if (!a.reviewAt || now - a.reviewAt >= 1000) {
            a.reviewAt = now;
            ws.serializeAttachment(a);
            const pulse = JSON.stringify({ type: 'review', match: raw.match });
            const viewers = new Set(
              this.state.users.filter((u) => u.watching === raw.match).map((u) => u.connection),
            );
            let dropped = false;
            for (const viewer of this.ctx.getWebSockets()) {
              const peer = viewer.deserializeAttachment() as Attachment;
              if (viewers.has(peer.connection)) {
                try {
                  viewer.send(pulse);
                } catch {
                  this.drop(viewer);
                  dropped = true;
                }
              }
            }
            if (dropped) {
              this.broadcast();
              await this.schedule();
            }
          }
        }
        return;
      }
      const localTurn = raw.type === 'fire' && getMatch(this.state, raw.match)?.phase === 'playing';
      this.broadcast(a.id, localTurn ? raw.match : undefined);
      await this.schedule();
    } catch (error) {
      const known = error instanceof RuleError || error instanceof HttpError;
      if (!known) this.journal.error('Socket command', error);
      try {
        ws.send(
          JSON.stringify({
            type: 'error',
            message: known ? error.message : 'Service interrupted. Please try again.',
          }),
        );
        if (!charged)
          ws.close(
            error instanceof HttpError && error.message === DAILY_MESSAGE ? 4010 : 4008,
            'Room busy',
          );
        if (resync) ws.send(JSON.stringify(snapshot(this.state, a.id)));
      } catch {
        this.drop(ws);
        this.broadcast();
        await this.schedule();
      }
    }
  }
  private drop(ws: WebSocket) {
    const a = ws.deserializeAttachment() as Attachment;
    this.sent.delete(a.connection);
    if (!this.state.users.some((u) => u.connection === a.connection)) return;
    this.mutate((s) => disconnect(s, a.id, a.connection, Date.now()));
  }
  private expire(inAlarm = false) {
    const now = Date.now();
    if (this.limitExpiry && this.limitExpiry <= now) {
      // Sweep at most once a minute. Expired keys are reusable immediately.
      const size = this.ctx.storage.sql
        .exec<{ n: number }>('SELECT count(*) AS n FROM public_limits')
        .one().n;
      this.store.charge('reads', 3 * size + 1);
      const due = this.ctx.storage.sql
        .exec<{ n: number }>('SELECT count(*) AS n FROM public_limits WHERE expires<=?', now)
        .one().n;
      this.store.account(due);
      this.ctx.storage.sql.exec('DELETE FROM public_limits WHERE expires<=?', now);
      this.limitExpiry = size > due ? now + 60000 : null;
      if (!inAlarm) this.ctx.waitUntil(this.schedule());
    }
    if (
      this.state.users.some((u) => lobbyDeadline(u) <= now || (u.expires && u.expires <= now)) ||
      this.state.challenges.some((c) => c.expires <= now) ||
      Object.values(this.state.matches).some(
        (m) =>
          (m.idleAt && !Object.keys(m.disconnected).length && m.idleAt <= now) ||
          Object.values(m.disconnected).some((deadline) => deadline <= now),
      )
    ) {
      this.mutate((s) => cleanExpired(s, now));
      for (const ws of this.ctx.getWebSockets()) {
        const peer = ws.deserializeAttachment() as Attachment;
        if (!this.state.users.some((u) => u.id === peer.id)) {
          this.sent.delete(peer.connection);
          try {
            ws.close(4009, 'Lobby session expired');
          } catch {
            /* Already closed */
          }
        }
      }
      this.broadcast();
      if (!inAlarm) this.ctx.waitUntil(this.schedule());
    }
  }
  async webSocketClose(ws: WebSocket, code: number) {
    this.drop(ws);
    try {
      ws.close(code === 1006 ? 1000 : code);
    } catch {
      /* already closed */
    }
    this.broadcast();
    await this.schedule();
  }
  async webSocketError(ws: WebSocket, error: unknown) {
    this.journal.error('Socket transport', error);
    this.drop(ws);
    try {
      ws.close(1011, 'Connection lost');
    } catch {
      /* already closed */
    }
    this.broadcast();
    await this.schedule();
  }
  async alarm() {
    this.scheduled = null;
    try {
      this.store.charge('alarms');
      this.expire(true);
      await this.schedule();
    } catch (error) {
      if (!(error instanceof HttpError)) {
        this.journal.error('Room alarm', error);
        throw error;
      }
      await this.ctx.storage.setAlarm((Math.floor(Date.now() / 86400000) + 1) * 86400000);
    }
  }
}
