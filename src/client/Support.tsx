import { useEffect, useRef, useState } from 'react';
import { calendarDay, type Dashboard } from '../shared/usage';
import { api } from './network';

export function Report() {
  const [floating, setFloating] = useState(false);
  useEffect(() => {
    const header = document.querySelector('.topbar');
    if (!header || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => setFloating(!entry.isIntersecting));
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button
        className={floating ? 'report-button report-floating' : 'report-button'}
        aria-label="Report Bug/Problem"
        title="Report Bug/Problem"
        onClick={() => {
          setError('');
          setSent(false);
          dialog.current?.showModal();
        }}
      >
        <span>Report Bug/Problem</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="21"
          height="21"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M3 4h18v13H9l-6 4zM12 7v5m0 1v2" />
        </svg>
      </button>
      <dialog ref={dialog} className="report-dialog panel" aria-labelledby="report-heading">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            setError('');
            try {
              await api('/report', { text });
              setText('');
              setSent(true);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2 id="report-heading">Report Bug/Problem</h2>
          {sent ? (
            <p role="status">Thank you. Your report was received.</p>
          ) : (
            <>
              <label>
                What happened?
                <textarea
                  required
                  maxLength={1000}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
              <small className="muted">
                {text.length} / 1000 · Leave out passwords and personal details.
              </small>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
          <div className="button-row">
            {!sent && (
              <button className="primary" disabled={!text.trim() || busy}>
                {busy ? 'Sending…' : 'Submit report'}
              </button>
            )}
            <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
              {sent ? 'Close' : 'Cancel'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

export function Owner() {
  const [data, setData] = useState<Dashboard>();
  const [day, setDay] = useState(calendarDay);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pass = useRef('');
  const generation = useRef(0);
  function signOut() {
    generation.current++;
    pass.current = '';
    setData(undefined);
    setError('');
    setBusy(false);
  }
  useEffect(() => {
    const timer = setTimeout(signOut, 10 * 60000);
    window.addEventListener('pagehide', signOut);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', signOut);
    };
  }, [data]);
  return (
    <main className="owner">
      <a href="/">← Battleships Online</a>
      <h1>Captain’s log</h1>
      <form
        className="panel"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const id = ++generation.current;
          const passphrase = pass.current || String(new FormData(form).get('passphrase'));
          setBusy(true);
          setError('');
          try {
            const result = await api<Dashboard>('/owner', { passphrase, day });
            if (id === generation.current) {
              pass.current = passphrase;
              setData(result);
            }
          } catch (e) {
            if (id === generation.current) {
              signOut();
              setError((e as Error).message);
            }
          } finally {
            if (id === generation.current) setBusy(false);
          }
        }}
      >
        {!data && (
          <label>
            Admin passphrase
            <input name="passphrase" type="password" autoComplete="current-password" required />
          </label>
        )}
        <label>
          Calendar day (IST)
          <input
            type="date"
            required
            min={calendarDay(Date.now() - 13 * 86400000)}
            max={calendarDay()}
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
        <button className="primary" disabled={busy}>
          {data ? 'Load day' : 'Sign in'}
        </button>
        {data && (
          <button className="secondary" type="button" onClick={signOut}>
            Sign out
          </button>
        )}
        {error && <p role="alert">{error}</p>}
      </form>
      {data && (
        <>
          <section className="panel">
            <h2>
              {data.day} · {data.visits.length} callsigns
            </h2>
            <p>
              Matches started by callsign. Reused names are grouped. Solo counts are best effort.
            </p>
            {data.truncated && <p>Daily visitor list limit reached.</p>}
            <table>
              <thead>
                <tr>
                  <th>Callsign</th>
                  <th>Mariner</th>
                  <th>Multiplayer</th>
                </tr>
              </thead>
              <tbody>
                {data.visits.map((v) => (
                  <tr key={v.name}>
                    <td>{v.name}</td>
                    <td>{v.solo}</td>
                    <td>{v.multi}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          {(['reports', 'errors'] as const).map((key) => (
            <section className="panel" key={key}>
              <h2>
                {key === 'reports' ? 'Player reports' : 'Server errors'} · {data[key].length}
              </h2>
              {[...data[key]].reverse().map((v, i) => (
                <article key={i}>
                  <strong>
                    {new Date(v.at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata' })} IST ·{' '}
                    {v.name}
                  </strong>
                  <p>{v.text}</p>
                </article>
              ))}
            </section>
          ))}
          <section className="panel">
            <h2>Current UTC day</h2>
            <p>
              Local reservations and estimates, including unused blocks. Check Cloudflare for
              measured usage.
            </p>
            {Object.entries(data.usage).map(([k, v]) => (
              <div key={k}>
                {k} · {v}
              </div>
            ))}
          </section>
        </>
      )}
    </main>
  );
}
