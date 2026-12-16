import { useEffect, useState } from 'react';
import { applyAction, snapshot } from '../server/engine';
import type { Action } from '../shared/protocol';
import { BOT, HUMAN, computerTurn, newGame, replaySolo, clearSolo, SOLO_SAVE } from './solo';
import { api } from './network';
import { Match } from './Match';

function loadGame() {
  try {
    const saved = sessionStorage.getItem(SOLO_SAVE);
    if (saved) return replaySolo(saved);
  } catch {
    clearSolo();
  }
  return newGame(1);
}

export function SinglePlayer({ exit }: { exit: () => void }) {
  const [{ round, room, actions }, setGame] = useState(loadGame);
  const [error, setError] = useState('');
  const [canSave, setCanSave] = useState(true);
  const state = snapshot(room, HUMAN);
  const match = state.match!;
  useEffect(() => {
    try {
      sessionStorage.setItem(SOLO_SAVE, JSON.stringify({ round, actions }));
    } catch {
      clearSolo();
      setCanSave(false);
    }
  }, [round, actions]);
  useEffect(() => {
    if (match.phase !== 'playing' || match.turn !== BOT) return;
    const timer = setTimeout(() => {
      const next = structuredClone(room);
      computerTurn(next);
      setGame({ round, room: next, actions });
    }, 850);
    return () => clearTimeout(timer);
  }, [round, room, actions, match.phase, match.turn]);
  function leave() {
    clearSolo();
    try {
      sessionStorage.removeItem('solo-callsign');
    } catch {
      /* optional */
    }
    exit();
  }
  function send(action: Action) {
    if (action.type === 'lobby') return leave();
    try {
      const next = structuredClone(room);
      applyAction(next, HUMAN, action);
      if (action.type === 'fleet') {
        let name = '';
        try {
          name = sessionStorage.getItem('solo-callsign') ?? '';
        } catch {
          /* optional */
        }
        void api('/solo', { name, started: true }).catch(() => {});
      }
      if (!next.matches[match.id]) return leave();
      setGame({ round, room: next, actions: [...actions, action] });
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <>
      {!canSave && (
        <div className="connection-banner" role="status">
          This tab can’t save your progress. Refreshing will end this game.
        </div>
      )}
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <Match
        key={match.id}
        state={state}
        send={send}
        busy={false}
        rematch={() => {
          clearSolo();
          setGame(newGame(round + 1));
        }}
      />
    </>
  );
}
