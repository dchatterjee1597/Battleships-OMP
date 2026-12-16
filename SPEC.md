# Battleships Online technical specification

[Player guide](README.md) · [Operations and limits](PROJECT_HANDOFF.md) · [Release history](CHANGELOG.md)

## Request flow

Cloudflare serves the built site from `dist/`. The [Worker](src/server/index.ts) handles `/api/*` first. It checks the route, method, origin, request size and rate limits before forwarding requests to the [room](src/server/room.ts). Mutations and WebSocket upgrades require a matching origin.

| Endpoint           | Purpose                                                                     |
| ------------------ | --------------------------------------------------------------------------- |
| `GET /api/session` | Return the current guest, if any, and available capacity                    |
| `POST /api/join`   | Resume a valid guest or create a temporary identity                         |
| `GET /api/ws`      | Upgrade to the controlling WebSocket for that identity                      |
| `POST /api/leave`  | Release the guest and clear the cookie after leaving any match or outcome   |
| `POST /api/solo`   | Record a best-effort solo visit or combat start                             |
| `POST /api/report` | Record a nonblank plaintext report of up to 1,000 characters                |
| `POST /api/owner`  | Authenticate and retrieve one day of owner data and current usage estimates |

JSON bodies are limited to 4 KiB, or 8 KiB for reports. The [body reader](src/server/auth.ts) handles interrupted reads and invalid JSON as HTTP 400 and oversized requests as 413. Unexpected failures retain a sanitized route label. The Worker strips the owner passphrase before forwarding the selected day.

## Guest and lobby state

The [protocol](src/shared/protocol.ts) accepts a 2–20 character callsign or generates one on blank multiplayer entry. The server normalizes names and compares them case-insensitively. The browser receives an HttpOnly, SameSite=Strict session cookie with Secure on HTTPS. The room stores a token hash. A local resume flag records the intent to reconnect.

One guest controls one socket. A replacement tab takes over, and messages or close events from the old socket cannot affect the replacement. A guest who leaves releases their name. Unclaimed or disconnected guest records expire after three minutes, subject to active match cleanup and alarm delivery.

- Capacity includes up to 64 connected guests and active reconnect reservations combined. The room also limits temporary records to 192, including recent disconnects and incomplete joins. Returning guests blocked by capacity retry every 30 seconds.
- New guests start Not Ready. A reconnect preserves readiness. Lobby activity resets the inactivity clock. Automatic probes do not. At 20 minutes the guest becomes Not Ready, at 55 minutes a warning appears, and at 60 minutes the server removes the guest. Deployment, combat, spectating and outcome review are exempt.
- A ready captain may have one outgoing and three incoming challenges. Each lasts 60 seconds. Acceptance rechecks readiness, connections, participation and the 12-match limit. It clears challenges involving either captain and leaves unrelated invitations intact.
- A spectator chooses one deploying or active match. Spectating cancels pending challenges and prevents new ones. Leaving restores the previous readiness setting. A disconnected spectator returns to the lobby.

## Rules and state transitions

The [engine](src/server/engine.ts) validates actions against the selected match, membership, phase and turn. The [fleet rules](src/shared/game.ts) require five ships on a 10 × 10 grid. The carrier occupies five cells, battleship four, cruiser and submarine three each, and destroyer two. Ships may touch. Each occupies a straight horizontal or vertical line without overlap.

| Phase      | Behaviour                                                                                                                                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployment | Acceptance creates the match and randomly chooses the first multiplayer captain. Each captain locks a valid fleet once. Both locks start combat. Cancelling setup returns the players to the lobby.                                                                                         |
| Combat     | The server checks the revision to reject stale shots. A captain fires at one untried cell or uses a charged salvo on three distinct untried cells. Salvos unlock on the third firing turn, recharge after two normal turns and never stack. All three shots resolve even on a winning turn. |
| Outcome    | Sinking the final ship, forfeiting or reaching a combat deadline ends play. The match slot becomes available immediately. The room preserves both names and boards while either captain retains the result. Each returns independently and becomes ready again.                             |

### Deadlines and recovery

The five-minute timer starts at acceptance and resets after each fleet lock or firing turn. Expiry cancels deployment or awards combat to the waiting opponent. The server checks deadlines before actions as well as on alarm delivery.

A detected captain disconnect pauses deployment or combat and reserves that place for 90 seconds. Returning with the same session restores locks, shots, turn, revision and salvo charge. Unlocked drafts remain in the original tab. When both captains reconnect, the current step has at least one minute left.

At the first expired reconnect deadline, deployment is cancelled. In combat the connected captain wins, or the match ends without a winner if both are absent. A hidden tab alone does not start the disconnect clock.

### Visibility

The server constructs a separate snapshot for each viewer. Lobby summaries omit boards and combat logs. During play, captains receive their own fleet. Opponents and spectators see confirmed shots and the positions of fully sunk ships. Shots in another match do not broadcast its board to unrelated viewers.

Both captains and existing spectators see both final boards. No new spectator can enter a completed match. A hidden captain retains their outcome but does not keep spectators there. Once the last visible captain leaves, hides the result or disconnects, spectators return to the lobby.

While an audience remains, visible reviewers send confirmations every four seconds. A spectator hides the reveal on suspension or lost contact and waits for confirmation on return. Twelve seconds without confirmation triggers departure or reconnection.

## Single Player

[Mariner](src/client/solo.ts) runs the same rules locally without multiplayer deadlines. The human fires first. Each round seeds a reproducible deployment. The opponent scores possible ship placements from confirmed misses, unresolved hits and sunk cells, breaking ties by cell index. It uses a charged salvo whenever three targets remain.

The browser stores the round, human commands and a separate placement draft in session storage when available. Reloading reconstructs play by validating commands and replaying Mariner’s decisions. Leaving clears the save. The optional statistics requests contain no board or shot history and do not block play.

## Persistence

The SQLite-backed Durable Object stores changed guest, challenge and match records transactionally before broadcasting. Socket attachments preserve connection identity through hibernation. A cold start reconciles stored connections with surviving sockets. One alarm coordinates the next deadline, including guest expiry and rate-limit cleanup. See [storage](src/server/storage.ts) and the [owner journal](src/server/journal.ts) for separate usage reservations and daily summaries.
