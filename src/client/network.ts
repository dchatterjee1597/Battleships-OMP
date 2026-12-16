import { useCallback, useEffect, useRef, useState } from 'react';
import type { Action, Identity, ServerMessage, Snapshot, Session } from '../shared/protocol';

export class DailyLimit extends Error {}
export async function api<T>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch('/api' + path, {
      signal: signal ?? controller.signal,
      ...(data === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          }),
    });
    const result = (await response.json()) as T & { error?: string };
    if (response.status === 429 && result.error?.includes('daily allowance'))
      throw new DailyLimit(result.error);
    if (!response.ok) throw new Error(result.error ?? 'Connection interrupted. Please try again.');
    return result;
  } catch (error) {
    if (controller.signal.aborted || error instanceof TypeError || error instanceof SyntaxError)
      throw new Error('Connection interrupted. Please try again.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

type Status = 'connecting' | 'online' | 'offline' | 'superseded' | 'full';
type Timer = ReturnType<typeof setTimeout>;
export function useRoom(identity: Identity | null, refresh: () => void) {
  const [state, setState] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState<Status>('connecting');
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = useRef<((action: Action) => void) | null>(null);
  useEffect(() => {
    setState(null);
    setReviewConfirmed(false);
    setError('');
    setBusy(false);
    setStatus('connecting');
    if (!identity) return;
    let stopped = false,
      superseded = false,
      opening = false,
      initial = true;
    let ws: WebSocket | null = null;
    let retry: Timer, deadline: Timer, response: Timer, reviewExpiry: Timer;
    let heartbeat: ReturnType<typeof setInterval>;
    let pendingPing = false,
      synced = false;
    let delay = 2000;
    let last: Snapshot | null = null;
    let hiddenMatch: string | undefined;
    let reviewing: string | undefined;
    let nextProbe = 0,
      nextReview = 0;
    function release() {
      const old = ws;
      ws = null;
      synced = false;
      pendingPing = false;
      reviewing = undefined;
      hiddenMatch = undefined;
      clearTimeout(retry);
      clearTimeout(deadline);
      clearTimeout(response);
      clearTimeout(reviewExpiry);
      clearInterval(heartbeat);
      old?.close();
    }
    function paused() {
      release();
      setBusy(false);
      setState(null);
      setStatus('offline');
      setError(
        'Daily multiplayer allowance reached. Please try after 00:00 UTC or play Single Player.',
      );
      superseded = true;
    }
    function lost() {
      if (stopped || superseded) return;
      release();
      setBusy(false);
      setReviewConfirmed(false);
      setStatus('offline');
      retry = setTimeout(open, delay);
      delay = Math.min(30000, delay * 2);
    }
    function sendAction(action: Action) {
      if (!synced || ws?.readyState !== WebSocket.OPEN) {
        setError('Reconnecting. Wait for the live indicator.');
        if (ws && ws.readyState >= WebSocket.CLOSING) lost();
        return;
      }
      setError('');
      setBusy(true);
      ws.send(JSON.stringify(action));
      // Never replay a command after a network cut. Recover the server's revision.
      clearTimeout(response);
      response = setTimeout(lost, 8000);
    }
    submit.current = sendAction;
    function confirmReview() {
      if (document.hidden || suspended || !reviewing || !synced) return;
      setReviewConfirmed(true);
      clearTimeout(reviewExpiry);
      reviewExpiry = setTimeout(() => {
        setReviewConfirmed(false);
        if (reviewing && !document.hidden) sendAction({ type: 'leaveSpectating' });
      }, 12000);
    }
    let suspended = false;
    function presence() {
      const m = last?.match;
      if (
        !m ||
        !last ||
        !m.players.includes(last.me.id) ||
        !synced ||
        ws?.readyState !== WebSocket.OPEN
      )
        return;
      const audience =
        m.phase === 'finished' && last.users.some((u) => u.activity === 'spectating');
      const hidden = document.hidden || suspended;
      if (
        hidden
          ? hiddenMatch === m.id
          : hiddenMatch !== m.id && (!audience || Date.now() < nextReview)
      )
        return;
      hiddenMatch = hidden ? m.id : undefined;
      nextReview = Date.now() + 4000;
      ws.send(JSON.stringify({ type: 'viewing', match: m.id, visible: !hidden }));
    }
    function probe() {
      if (stopped || superseded || !ws) return;
      if (ws.readyState >= WebSocket.CLOSING) {
        lost();
        return;
      }
      if (!synced || document.hidden || suspended || pendingPing) return;
      pendingPing = true;
      nextProbe = Date.now() + 90000;
      ws.send('ping');
      deadline = setTimeout(lost, 5000);
    }
    function tick() {
      if (!ws || ws.readyState >= WebSocket.CLOSING) {
        lost();
        return;
      }
      if (Date.now() >= nextProbe) probe();
      presence();
    }
    async function open() {
      if (stopped || superseded || opening || ws) return;
      clearTimeout(retry);
      if (!navigator.onLine) {
        lost();
        return;
      }
      setStatus('connecting');
      opening = true;
      try {
        if (!initial) {
          const session = await api<Session>('/session');
          if (stopped || superseded) return;
          if (session.user?.id !== identity?.id) {
            refresh();
            return;
          }
          if (!session.capacity.canConnect) {
            setStatus('full');
            setState(null);
            retry = setTimeout(open, 30000);
            return;
          }
        }
        initial = false;
        if (!navigator.onLine) {
          lost();
          return;
        }
        const channel = new WebSocket(
          (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/ws',
        );
        ws = channel;
        // Includes the handshake and arrival of the first authoritative snapshot.
        deadline = setTimeout(lost, 10000);
        channel.onmessage = (e) => {
          if (ws !== channel || stopped || superseded) return;
          if (e.data === 'pong') {
            if (pendingPing) clearTimeout(deadline);
            pendingPing = false;
            return;
          }
          const message: ServerMessage = JSON.parse(e.data);
          if (message.type === 'review') {
            if (reviewing === message.match) confirmReview();
            return;
          }
          if (message.type === 'superseded') {
            superseded = true;
            release();
            setStatus('superseded');
            return;
          }
          clearTimeout(response);
          setBusy(false);
          if (message.type === 'error') {
            setError(message.message);
            return;
          }
          if (!synced) {
            clearTimeout(deadline);
            synced = true;
            nextProbe = Date.now() + 25000;
            heartbeat = setInterval(tick, 1000);
            setStatus('online');
          }
          delay = 2000;
          const match = message.match;
          const watching =
            match?.phase === 'finished' && !match.players.includes(message.me.id)
              ? match.id
              : undefined;
          if (reviewing !== watching) {
            clearTimeout(reviewExpiry);
            reviewing = watching;
            setReviewConfirmed(false);
            if (watching) {
              confirmReview();
              nextProbe = Date.now() + 4000;
            }
          }
          if (last?.match?.phase !== match?.phase || last?.match?.id !== match?.id) nextReview = 0;
          last = message;
          setState(message);
          presence();
        };
        channel.onclose = (e) => {
          if (ws !== channel) return;
          if (e.code === 4010) {
            paused();
            return;
          }
          if (e.code === 4009) {
            release();
            refresh();
            return;
          }
          if (e.code === 4001) {
            superseded = true;
            release();
            setStatus('superseded');
            return;
          }
          lost();
        };
        channel.onerror = () => {
          if (ws === channel) lost();
        };
      } catch (err) {
        if (err instanceof DailyLimit) paused();
        else lost();
      } finally {
        opening = false;
      }
    }
    function foreground() {
      if (stopped || superseded) return;
      if (!ws) void open();
      else probe();
    }
    function visibility() {
      presence();
      if (document.hidden || suspended) {
        setReviewConfirmed(false);
        clearTimeout(reviewExpiry);
        if (pendingPing) {
          pendingPing = false;
          clearTimeout(deadline);
        }
      } else {
        // The next reviewer pulse must confirm that this audience still exists.
        if (reviewing) {
          clearTimeout(reviewExpiry);
          reviewExpiry = setTimeout(lost, 12000);
        }
        foreground();
      }
    }
    function suspend() {
      suspended = true;
      visibility();
    }
    function resume() {
      suspended = false;
      visibility();
    }
    let lastInput = 0;
    function activity(e: Event) {
      if (
        !e.isTrusted ||
        document.hidden ||
        !last ||
        last.match ||
        !synced ||
        ws?.readyState !== WebSocket.OPEN
      )
        return;
      if (Date.now() - lastInput < 60000 && !last.idleWarning) return;
      if (e.target instanceof Element && e.target.closest('.lobby-wrap button')) return;
      lastInput = Date.now();
      ws.send(JSON.stringify({ type: 'active' }));
    }
    const inputs = ['pointerdown', 'keydown', 'wheel'];
    for (const event of inputs) document.addEventListener(event, activity, { passive: true });
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('freeze', suspend);
    document.addEventListener('resume', resume);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', resume);
    window.addEventListener('focus', foreground);
    window.addEventListener('online', foreground);
    window.addEventListener('offline', lost);
    void open();
    return () => {
      for (const event of inputs) document.removeEventListener(event, activity);
      stopped = true;
      submit.current = null;
      release();
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('freeze', suspend);
      document.removeEventListener('resume', resume);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('focus', foreground);
      window.removeEventListener('online', foreground);
      window.removeEventListener('offline', lost);
    };
  }, [identity?.id, refresh]);
  const send = useCallback((action: Action) => submit.current?.(action), []);
  const checkingReview =
    state?.match?.phase === 'finished' &&
    !state.match.players.includes(state.me.id) &&
    (!reviewConfirmed || status !== 'online');
  return { state, status, error, setError, busy, send, checkingReview };
}
