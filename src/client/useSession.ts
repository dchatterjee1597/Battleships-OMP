import { useCallback, useEffect, useRef, useState } from 'react';
import type { Identity, Session } from '../shared/protocol';
import { api, DailyLimit } from './network';

export function useSession(enabled: boolean) {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const delay = useRef(1000);

  const refresh = useCallback(async function check() {
    clearTimeout(retry.current);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const { user } = await api<Session>('/session', undefined, controller.signal);
      if (request.current !== controller) return;
      setIdentity(user);
      setLoaded(true);
      setFailed(false);
      delay.current = 1000;
    } catch (err) {
      if (request.current !== controller) return;
      if (err instanceof DailyLimit) {
        setLoaded(true);
        setIdentity(null);
        return;
      }
      setFailed(true);
      retry.current = setTimeout(check, delay.current);
      delay.current = Math.min(delay.current * 2, 30_000);
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) request.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setIdentity(null);
      setLoaded(false);
      setFailed(false);
      return;
    }
    void refresh();
    window.addEventListener('online', refresh);
    return () => {
      window.removeEventListener('online', refresh);
      clearTimeout(retry.current);
      request.current?.abort();
      request.current = null;
    };
  }, [enabled, refresh]);
  return { identity, loaded, failed, refresh };
}
