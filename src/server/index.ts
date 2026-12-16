import { timingSafeEqual } from 'node:crypto';
import { body, HttpError, sameOrigin } from './auth';
async function owner(request: Request, env: Env, supplied: unknown) {
  const secret = env.ADMIN_PASSPHRASE;
  const url = new URL(request.url);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw new HttpError(403, 'HTTPS required.');
  if (!secret || secret.length < 16 || typeof supplied !== 'string')
    throw new HttpError(403, 'Access denied.');
  const digest = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  if (!timingSafeEqual(await digest(secret), await digest(supplied)))
    throw new HttpError(403, 'Access denied.');
}
export { BattleshipsRoom } from './room';
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const api = url.pathname.startsWith('/api/');
    if (
      ((request.method !== 'GET' && request.method !== 'HEAD') || request.headers.get('Upgrade')) &&
      !sameOrigin(request)
    )
      return Response.json({ error: 'Same-origin requests required.' }, { status: 403 });
    if (
      api &&
      ![
        '/api/join',
        '/api/leave',
        '/api/session',
        '/api/ws',
        '/api/report',
        '/api/solo',
        '/api/owner',
      ].includes(url.pathname)
    )
      return Response.json({ error: 'Endpoint not found.' }, { status: 404 });
    let response: Response;
    try {
      if (api) {
        const socket = url.pathname === '/api/ws';
        const expected = socket || url.pathname === '/api/session' ? 'GET' : 'POST';
        if (
          request.method !== expected ||
          socket !== (request.headers.get('Upgrade')?.toLowerCase() === 'websocket')
        )
          throw new HttpError(405, 'Invalid method.');
        if (!(await env.ROOM_LIMIT.limit({ key: 'game' })).success)
          throw new HttpError(429, 'Room busy. Please try again later.');
        const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
        if (!(await env.API_LIMIT.limit({ key: ip })).success)
          throw new HttpError(429, 'Please wait a minute.');
        if (
          ['/api/report', '/api/owner'].includes(url.pathname) &&
          !(await env.SENSITIVE_LIMIT.limit({ key: url.pathname + ip })).success
        )
          throw new HttpError(429, 'Please wait a minute.');
      }
      // Fully buffer bounded JSON before forwarding. An authorization rejection from
      // the DO must not leave the caller's request stream in use after its response.
      if (api && request.method === 'POST') {
        let data = await body(request);
        if (url.pathname === '/api/owner') {
          await owner(request, env, data.passphrase);
          data = { day: data.day };
        }
        const json = JSON.stringify(data);
        const headers = new Headers(request.headers);
        headers.delete('Content-Length');
        request = new Request(request, { headers, body: json });
      }
      response = api
        ? await env.ROOM.getByName('public-room-v1').fetch(request)
        : await env.ASSETS.fetch(request);
    } catch (error) {
      if (!(error instanceof HttpError)) console.error('Worker request failed');
      response = Response.json(
        {
          error:
            error instanceof HttpError ? error.message : 'Command service temporarily unavailable.',
        },
        { status: error instanceof HttpError ? error.status : 503 },
      );
    }
    if (response.status === 101) return response;
    const result = new Response(response.body, response);
    result.headers.set('Cache-Control', api ? 'no-store' : 'no-cache');
    result.headers.set('X-Content-Type-Options', 'nosniff');
    result.headers.set('Referrer-Policy', 'no-referrer');
    result.headers.set('X-Frame-Options', 'DENY');
    result.headers.set(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    result.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (url.protocol === 'https:')
      result.headers.set('Strict-Transport-Security', 'max-age=31536000');
    return result;
  },
} satisfies ExportedHandler<Env>;
