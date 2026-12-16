import {
  memo,
  useId,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEventHandler,
} from 'react';
import { cells, coordinate, SHIPS, type Fleet, type Placement, type Shot } from '../shared/game';
import { ShipArt } from './ShipArt';
import { publicSunkFleet } from './publicSunkFleet';
type Props = {
  title: string;
  subtitle?: string;
  fleet?: Fleet;
  fleetLabel?: string;
  shots?: Shot[];
  targets?: number[];
  interactive?: boolean;
  preview?: Placement | null;
  validPreview?: boolean;
  onCell?: (cell: number) => void;
  onPointerDown?: PointerEventHandler<HTMLDivElement>;
  boardRef?: React.RefObject<HTMLDivElement | null>;
  placement?: boolean;
};
export const Board = memo(function Board({
  title,
  subtitle,
  fleet = [],
  fleetLabel = 'Your fleet',
  shots = [],
  targets = [],
  interactive = false,
  preview,
  validPreview,
  onCell,
  onPointerDown,
  boardRef,
  placement,
}: Props) {
  const previewCells = preview ? cells(preview) : [];
  const sunkFleet = !fleet.length && !placement ? publicSunkFleet(shots) : [];
  const visibleFleet = fleet.length ? fleet : sunkFleet;
  const [focusCell, setFocusCell] = useState(0);
  const helpId = useId();
  function navigate(event: KeyboardEvent<HTMLButtonElement>, cell: number) {
    const col = cell % 10;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
        next = col > 0 ? cell - 1 : cell;
        break;
      case 'ArrowRight':
        next = col < 9 ? cell + 1 : cell;
        break;
      case 'ArrowUp':
        next = cell >= 10 ? cell - 10 : cell;
        break;
      case 'ArrowDown':
        next = cell < 90 ? cell + 10 : cell;
        break;
      case 'Home':
        next = event.ctrlKey ? 0 : cell - col;
        break;
      case 'End':
        next = event.ctrlKey ? 99 : cell - col + 9;
        break;
      default:
        return;
    }
    event.preventDefault();
    const active = event.currentTarget
      .closest('[role="grid"]')
      ?.querySelector<HTMLButtonElement>(`[data-cell="${next}"]`);
    active?.focus({ preventScroll: true });
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  return (
    <section className="board-panel" aria-label={title}>
      <div className="board-heading">
        <div>
          <span className="eyebrow">{subtitle ?? 'TACTICAL GRID'}</span>
          <h2>{title}</h2>
        </div>
        <span className="grid-code">10 × 10</span>
      </div>
      <div className="board-frame">
        <div className="column-labels" aria-hidden="true">
          {'ABCDEFGHIJ'.split('').map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
        <div className="row-labels" aria-hidden="true">
          {Array.from({ length: 10 }, (_, i) => (
            <span key={i}>{i + 1}</span>
          ))}
        </div>
        <div
          ref={boardRef}
          className={`grid ${placement ? 'placement-grid' : ''}`}
          role="grid"
          aria-label={title}
          aria-describedby={helpId}
          onPointerDown={onPointerDown}
        >
          {Array.from({ length: 10 }, (_, row) => (
            <div key={row} role="row" className="board-row">
              {Array.from({ length: 10 }, (_, col) => {
                const cell = row * 10 + col;
                const shot = shots.find((s) => s.cell === cell);
                const selected = targets.indexOf(cell);
                const ship = visibleFleet.find((s) => cells(s).includes(cell));
                const isPreview = previewCells.includes(cell);
                return (
                  <div key={cell} role="gridcell" className="board-square">
                    <button
                      type="button"
                      data-cell={cell}
                      data-ship={ship?.id}
                      className={`cell ${shot ? (shot.result === 'MISS' ? 'miss' : 'hit') : ''} ${shot?.result === 'HIT & SINK' ? 'sink' : ''} ${!fleet.length && ship ? 'public-sunk' : ''} ${selected >= 0 ? 'targeted' : ''} ${isPreview ? (validPreview ? 'preview-valid' : 'preview-invalid') : ''}`}
                      aria-label={`${coordinate(cell)}${shot ? ` ${shot.result}` : ''}${selected >= 0 ? ` target ${selected + 1}` : ''}${ship ? ` ${SHIPS.find((s) => s.id === ship.id)!.name}` : ''}`}
                      tabIndex={focusCell === cell ? 0 : -1}
                      onFocus={() => setFocusCell(cell)}
                      onKeyDown={(event) => navigate(event, cell)}
                      aria-disabled={!interactive || !!shot}
                      aria-pressed={interactive && !placement ? selected >= 0 : undefined}
                      onClick={() => {
                        if (interactive && !shot) onCell?.(cell);
                      }}
                    >
                      {selected >= 0 ? (
                        <span className="target-marker">{selected + 1}</span>
                      ) : shot ? (
                        <span className="shot-mark" aria-hidden="true">
                          {shot.result === 'MISS' ? null : '×'}
                        </span>
                      ) : null}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
          <div className="fleet-overlay" aria-hidden="true">
            {visibleFleet.map((ship) => {
              const length = SHIPS.find((s) => s.id === ship.id)!.length;
              return (
                <div
                  key={ship.id}
                  className={`board-ship ${ship.vertical ? 'vertical' : ''} ${!fleet.length ? 'sunk-public' : ''}`}
                  data-ship={ship.id}
                  style={
                    {
                      left: `${ship.x * 10}%`,
                      top: `${ship.y * 10}%`,
                      width: `${length * 10}%`,
                      height: '10%',
                      '--ship-length': length,
                    } as CSSProperties
                  }
                >
                  <ShipArt id={ship.id} variant={!fleet.length ? 'sunk-public' : undefined} />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <small id={helpId} className="board-keyboard-help">
        Arrow keys explore the board. Home and End move across a row.{' '}
        {interactive && 'Press Enter or Space to select.'}
      </small>
      <div className="board-legend">
        <span>
          <i className="legend-dot water" /> Uncharted
        </span>
        <span>
          <i className="legend-dot miss-dot" /> Miss
        </span>
        <span>
          <i className="legend-dot hit-dot" /> Hit
        </span>
        {fleet.length > 0 && (
          <span>
            <i className="legend-dot fleet-dot" /> {fleetLabel}
          </span>
        )}
      </div>
    </section>
  );
});
