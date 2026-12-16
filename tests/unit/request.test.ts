import { expect, it } from 'vitest';
import { body, requestLabel } from '../../src/server/auth';

function upload(error: Error, oversized = false) {
  let started = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (started) {
        controller.error(error);
        return;
      }
      started = true;
      controller.enqueue(
        new TextEncoder().encode(oversized ? 'x'.repeat(4097) : '{"name":"partial'),
      );
    },
    cancel() {
      throw error;
    },
  });
  return new Request('https://example.test/api/join?private=value', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: stream,
    duplex: 'half',
  } as RequestInit);
}
it.each([new TypeError('private transport failure'), new DOMException('cancelled', 'AbortError')])(
  'handles interrupted uploads without logging a backend failure',
  async (error) => {
    const request = upload(error);
    await expect(body(request)).rejects.toMatchObject({
      status: 400,
      message: 'Request interrupted. Please try again.',
    });
    expect(request.body?.locked).toBe(false);
  },
);
it('preserves unrelated failures', async () => {
  const failure = new Error('unexpected failure');
  await expect(body(upload(failure))).rejects.toBe(failure);
});
it('keeps size rejection even if cancellation fails', async () => {
  await expect(body(upload(new TypeError('closed'), true))).rejects.toMatchObject({ status: 413 });
});
it('only includes recognized endpoint names in diagnostics', () => {
  expect(requestLabel(upload(new Error()))).toBe('/api/join');
  expect(requestLabel(new Request('https://example.test/api/private-value'))).toBe('unknown route');
});
