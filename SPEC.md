# Battleships Online specification

The public root offers one-click guest entry or Single Player. No invitation or approval is required. The separate owner log at `/#admin` has no admission or gameplay controls. Keep the tabletop artwork, palette, original boards and mobile controls.

## Access and capacity

An optional 2–20 character callsign is validated, Unicode-normalized and compared case-insensitively for uniqueness. Generate a name if blank. Use a separate HttpOnly, SameSite=Strict browser session cookie, Secure over HTTPS. Persist only the token hash. Reject cross-origin mutations and socket upgrades. Bound request bodies, join and connection attempts, socket commands and challenge frequency.

Allow 64 connected guests or reserved players. Count each guest once. Reserve a place only during an active match reconnect window. Keep at most 192 temporary guest records, including recent disconnects and incomplete joins. Release the record on leaving the room or expire it three minutes after disconnect. Returning guests who cannot connect retry every 30 seconds. Fresh arrivals can play solo if the room is full.

## Single Player

The same rules engine runs locally. The human deploys normally and fires first. Mariner deploys using a reproducible seed per round. It scores legal placements of remaining vessels using misses, sunk cells and unresolved hits, then breaks ties by cell index. It uses a salvo whenever charged with at least three valid targets. It sees no unhit human positions. Debrief remains until replay or exit. Save only the solo round, validated human actions and a separate deployment draft in session storage. On reload rebuild the match using the deterministic opponent. Exit clears the save. The client sends best-effort visit and combat-start statistics. No online session or spectator place is required.

## Lobby and independent matches

Presence identifies readiness, deployment, battle, reconnecting, result review, or spectating a named pairing. At most 12 matches in placement/playing, including paused matches; finished results immediately free match capacity. No player participates in two matches. Acceptance rechecks both connected/ready/unassigned captains and capacity, then cancels only challenges involving that pair. Unrelated challenges persist for their normal 60-second lifetime. Each guest can send one and receive three challenges at a time.

A lobby user may watch a selected live or deploying match. Spectating cancels their challenges and makes them unavailable for new ones. Return to lobby before changing matches or challenging; previous readiness is restored. Spectator disconnect returns them to the lobby. Spectators cannot issue gameplay commands. One device has one controlling socket; old sockets cannot mutate or disconnect its replacement.

Both captains can inspect the revealed boards on the match outcome screen without a timer. Each returns to the lobby independently and becomes ready again. A new match for one captain must leave the other’s result and the names on both boards intact. Current spectators can leave at any time and keep their readiness preference. They return to the lobby automatically as soon as the last captain viewing the result leaves or disconnects. New spectators cannot join a completed match. A disconnected captain can resume a result until the guest session expires. A backgrounded captain keeps their result but does not count as a viewer. While spectators remain, visible reviewers send a confirmation every four seconds. These renewals do not write to the database. A spectator hides revealed boards on loss of contact or page suspension and waits for confirmation on resume. If no reviewer confirms within twelve seconds the spectator leaves the result.

Multiplayer allows five minutes per deployment step or firing turn. Inactivity cancels setup or forfeits combat. Reconnect grace takes priority with at least a minute to act on resumption. Solo games are untimed. Guests join Not Ready and retain their choice on reconnect. In the lobby, server deadlines clear readiness at 20 inactive minutes, warn at 55 and remove the guest at 60. Only deliberate activity renews the deadline. Matches, spectators and outcome reviewers are exempt. The daily room write allowance is described in [the handoff](PROJECT_HANDOFF.md).

## Operations

The public report form accepts up to 1,000 characters of plaintext. The owner authenticates with the configured secret on every read. The daily log includes callsigns, multiplayer and Mariner starts, reports and sanitized errors. See PROJECT_HANDOFF.md for retention, admission budgets and rollback.

## Reconnection

A controlling captain's detected disconnect persists a 90-second deadline and reserves their community place. Placement and combat pause while either captain is absent. Timely return with the same guest session preserves fleet locks, turn, revision, shots and salvo state. Unlocked placement drafts remain in that tab's session storage.

At the first expired deadline: cancel placement; in combat, award the connected opponent a forfeit, or abandon without a winner when both are absent. Deadline expiry is authoritative even if the alarm has not fired yet. Explicit forfeits remain immediate. Hidden-page events alone do not disconnect. Foreground health checks replace stale sockets. Grace begins at server detection, not necessarily at the instant of physical network loss.

## Rules and secrecy

Preserve 10x10 boards, the five standard ships (5/4/3/3/2), legal touching, manual/random placement, locked fleets, random first turn in multiplayer, one-shot normal turns, and three-shot salvos. Salvo first unlocks on own third firing turn, recharges with two normal turns, never stacks, and resolves all three validated shots even on the winning turn.

Match ID and membership scope every gameplay action; revision prevents stale firing. Public snapshots whitelist fields. During combat only owners receive their full fleet, and other viewers see ship identities and geometry only for fully sunk vessels. At the end both fleets are sent to the two captains and current spectators. Lobby summaries expose no boards or logs. Detailed state goes only to the selected match's participants/spectators; unrelated shots do not trigger match updates elsewhere.

## Persistence and presentation

Use the existing Worker, class, binding and migration tag. Route only the public API to the new named room. Store changed users, matches and challenges transactionally before broadcasting. Keep one alarm for guest and limiter cleanup, challenge deadlines, reconnects and results. Resume sockets from hibernation attachments. Reconcile missing sockets on cold start.

Keep incoming challenges visible while scrolling, with time left and a live announcement. Show ready guests first, live spectator counts and available places. Match snapshots show the selected roster. Desktop boards stack between sticky, bounded sidebars. Mobile placement supports scrolling, tapping a ship to select it, and a quarter-second hold to drag. Keep turn status, remaining time, salvo control and firing together on phones. Release fixed panels during pinch zoom.
