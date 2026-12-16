import { useEffect, useState, useRef, type FormEvent } from 'react';
import { Report } from './Support';
import { useSession } from './useSession';
import { api, useRoom } from './network';
import { SOLO_SAVE } from './solo';
import { SinglePlayer } from './SinglePlayer';
import { MAX_PLAYERS } from '../shared/protocol';
import { Lobby } from './Lobby';
import { Match } from './Match';
import { ShipArt } from './ShipArt';
import { CommandMark } from './CommandMark';
export function App() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    function resize() {
      document.documentElement.toggleAttribute('data-zoomed', (viewport?.scale ?? 1) > 1.05);
    }
    resize();
    viewport.addEventListener('resize', resize);
    return () => viewport.removeEventListener('resize', resize);
  }, []);
  const [mode, setMode] = useState<'home' | 'online' | 'solo'>(() => {
    try {
      if (sessionStorage.getItem(SOLO_SAVE)) return 'solo';
    } catch {
      /* Storage is optional. */
    }
    try {
      return localStorage.getItem('battleships-resume') ? 'online' : 'home';
    } catch {
      return history.state?.resumeRoom ? 'online' : 'home';
    }
  });
  const joined = useRef(false);
  const online = mode === 'online';
  const { identity, loaded, failed, refresh } = useSession(online);
  function switchMode(next: typeof mode) {
    try {
      if (next === 'online') localStorage.setItem('battleships-resume', '1');
      else localStorage.removeItem('battleships-resume');
    } catch {
      // With cookies enabled but local storage blocked, retain this tab's intent.
      try {
        history.replaceState({ ...history.state, resumeRoom: next === 'online' }, '');
      } catch {
        /* In-memory play remains available. */
      }
    }
    setError('');
    setMode(next);
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    if (identity) joined.current = false;
    if (online && loaded && !identity) {
      switchMode('home');
      if (joined.current)
        setError(
          'Could not resume your guest session. Allow cookies for multiplayer and try again.',
        );
      joined.current = false;
    }
  }, [online, loaded, identity]);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [joining, setJoining] = useState(false);
  const room = useRoom(online ? identity : null, refresh);
  function solo(callsign: string) {
    try {
      sessionStorage.setItem('solo-callsign', callsign);
    } catch {
      /* Optional */
    }
    void api('/solo', { name: callsign }).catch(() => {});
    switchMode('solo');
  }
  async function leave(next: 'home' | 'solo') {
    if (room.status !== 'online') {
      if (next === 'solo') solo(identity?.name ?? '');
      else switchMode('home');
      return;
    }
    setJoining(true);
    try {
      await api('/leave', { id: identity?.id });
      setName('');
      if (next === 'solo') solo(identity?.name ?? '');
      else switchMode(next);
    } catch (err) {
      if (next === 'solo') solo(identity?.name ?? '');
      else room.setError((err as Error).message);
    } finally {
      setJoining(false);
    }
  }
  useEffect(() => {
    if (online && !room.state) return;
    const prefix = 'battleships-fleet:';
    const keep =
      room.state?.match?.phase === 'placement'
        ? `${prefix}${room.state.me.id}:${room.state.match.id}`
        : '';
    try {
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith(prefix) && key !== keep) sessionStorage.removeItem(key);
    } catch {
      /* Optional local drafts. */
    }
  }, [room.state?.match?.id, room.state?.match?.phase, room.state?.me.id, online]);
  async function join(e: FormEvent) {
    e.preventDefault();
    setJoining(true);
    setError('');
    try {
      await api('/join', { name: name.trim() });
      joined.current = true;
      switchMode('online');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setJoining(false);
    }
  }
  return (
    <>
      <header className="topbar">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            if (mode === 'solo' || room.state?.match) e.preventDefault();
          }}
        >
          <span className="brand-mark">
            <CommandMark />
          </span>
          <span>
            Battleships Online<small>NAVAL STRATEGY</small>
          </span>
        </a>
        <div className="topbar-right">
          <Report />
          {online && identity ? (
            <span className={`connection ${room.status === 'online' ? 'live' : ''}`}>
              <i />
              {room.status === 'online'
                ? 'Live'
                : room.status === 'superseded'
                  ? 'Other tab active'
                  : room.status === 'full'
                    ? 'Community full'
                    : room.status === 'offline'
                      ? 'Offline'
                      : 'Connecting'}
            </span>
          ) : (
            <span className="badge">{mode === 'solo' ? 'SINGLE PLAYER' : 'OPEN PLAY'}</span>
          )}
        </div>
      </header>
      {mode === 'solo' ? (
        <SinglePlayer exit={() => switchMode('home')} />
      ) : online && !loaded ? (
        <main className="auth-layout">
          <div className="panel auth-card">
            <h1 role="status">{failed ? 'Checking your connection…' : 'Preparing command…'}</h1>
            {failed && (
              <>
                <button className="secondary" onClick={() => solo(name)}>
                  Single Player
                </button>
                <p>We couldn’t reconnect to the ready room. We’ll try again automatically.</p>
                <button className="primary" onClick={() => void refresh()}>
                  Retry now
                </button>
                <button className="secondary" onClick={() => switchMode('home')}>
                  Back to home
                </button>
              </>
            )}
          </div>
        </main>
      ) : online && identity ? (
        <>
          {room.status === 'superseded' ? (
            <main className="auth-layout">
              <div className="panel auth-card">
                <h1>Command has moved.</h1>
                <p>This device is active in another tab. That tab controls your fleet.</p>
                <button className="primary" onClick={() => location.reload()}>
                  Take control in this tab
                </button>
              </div>
            </main>
          ) : room.status === 'full' ? (
            <main className="auth-layout">
              <div className="panel auth-card">
                <span className="eyebrow">{MAX_PLAYERS} PLACES</span>
                <h1>The ready room is full.</h1>
                <p>
                  We’ll check for space every 30 seconds. You can also play against the computer
                  now.
                </p>
                <button className="primary" onClick={() => solo(identity.name)}>
                  Single Player
                </button>
              </div>
            </main>
          ) : (
            <>
              {room.status !== 'online' && (
                <div className="connection-banner" role="status">
                  Reconnecting to command. Your match pauses for up to 90 seconds after the server
                  detects a disconnect.{' '}
                  {(!room.state || room.state.match) && (
                    <button className="secondary" onClick={() => solo(identity.name)}>
                      Single Player
                    </button>
                  )}
                </div>
              )}
              {room.error && (
                <div className="error floating-error" role="alert">
                  {room.error}
                  <button aria-label="Dismiss error" onClick={() => room.setError('')}>
                    ×
                  </button>
                </div>
              )}
              {room.checkingReview ? (
                <main className="auth-layout">
                  <div className="panel auth-card">
                    <h1 role="status">Checking match outcome…</h1>
                  </div>
                </main>
              ) : room.state ? (
                room.state.match ? (
                  <Match
                    key={room.state.match.id}
                    reconnecting={room.status !== 'online'}
                    state={room.state}
                    send={room.send}
                    busy={joining || room.busy || room.status !== 'online'}
                  />
                ) : (
                  <Lobby
                    leave={leave}
                    leaving={joining}
                    state={room.state}
                    send={room.send}
                    busy={joining || room.busy || room.status !== 'online'}
                  />
                )
              ) : (
                <main className="auth-layout">
                  <div className="panel auth-card">
                    <span className="eyebrow">CONNECTING</span>
                    <h1>Assembling the ready room…</h1>
                    {room.status === 'offline' && (
                      <button className="secondary" onClick={() => switchMode('home')}>
                        Back to home
                      </button>
                    )}
                  </div>
                </main>
              )}
            </>
          )}
        </>
      ) : (
        <main className="auth-layout">
          <section className="welcome-copy">
            <span className="eyebrow">MULTIPLAYER & SINGLE PLAYER</span>
            <h1 className="landing-brand">Battleships Online</h1>
            <h2 className="landing-tagline">
              Two fleets.
              <br />
              <em>One ocean.</em>
            </h2>
            <p>
              Deploy in secret. Strike with precision.
              <br />
              Victory is earned, one coordinate at a time.
            </p>
            <div className="fleet-duel" aria-hidden="true">
              <span className="duel-axis" />
              <ShipArt id="carrier" className="duel-one" />
              <ShipArt id="battleship" className="duel-two" />
              <span className="duel-caption">OPPOSING ARMADAS / PREPARE FOR ENGAGEMENT</span>
            </div>
            <div className="hero-pills">
              <span>2 captains</span>
              <span>5 vessels</span>
              <span>3-shot salvo</span>
            </div>
          </section>
          <section className="panel auth-card">
            <span className="eyebrow">MULTIPLAYER</span>
            <h2>Take command.</h2>
            <p className="muted">Challenge another captain or watch a live battle.</p>
            <form onSubmit={join}>
              <label htmlFor="callsign">
                Your callsign <span className="muted">(optional)</span>
              </label>
              <input
                id="callsign"
                autoComplete="off"
                minLength={2}
                maxLength={20}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Blank for a random name"
              />
              <small className="muted">Public to everyone in the room. Use a nickname.</small>
              <button className="primary full" disabled={joining}>
                {joining ? 'Joining…' : 'Enter ready room →'}
              </button>
            </form>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="solo-choice">
              <button
                className="secondary full"
                disabled={joining}
                onClick={() => solo(name.trim())}
              >
                Single Player
              </button>
              <small className="muted">
                Play against Mariner, the computer captain. No waiting.
              </small>
            </div>
          </section>
        </main>
      )}
      <footer className="site-footer">
        <span>
          Battleships Online <span className="muted">/ STRATEGY AT SEA</span>
        </span>
        <span className="license-links">
          <a href="/licenses.txt">License</a> · <a href="/browser-licenses.txt">Browser notices</a>
        </span>
      </footer>
    </>
  );
}
