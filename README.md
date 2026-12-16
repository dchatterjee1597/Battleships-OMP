# Battleships Online

Play a live 1v1 match, spectate a battle, or choose **Single Player** to face Mariner in your browser. There are no invitations, accounts or approvals.

## Start locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open [the game](http://localhost:8787/). For owner access, set `ADMIN_PASSPHRASE` in the ignored `.dev.vars` file to a unique, randomly generated secret of at least 16 characters. Only the console requires this credential. Open `/#admin` on localhost or over HTTPS. Use different browser profiles for multiple captains. A second multiplayer tab in one profile takes control of the same guest. Keep the hostname consistent for cookies.

The development server builds the UI and runs the Worker, SQLite Durable Object, WebSockets and alarms locally. For frontend hot reload, also run `npm run dev:ui`. Local state lives under `.wrangler/state`.

## How to play

- Choose **Enter ready room** with a nickname or leave it blank for an automatic callsign. You start **Not Ready**. Click the status button to become ready. After 20 minutes of lobby inactivity you become Not Ready. A warning after 55 minutes gives you five minutes to keep your place before removal. Challenge another ready player, accept an incoming challenge or select **Spectate**. Choose **Not Ready** to hang out without receiving challenges.
- Place five ships on the 10 × 10 board manually or randomize your fleet. On a touchscreen, swipe to scroll, tap a ship and then an empty cell to move it, or hold a ship briefly to drag. Rotate before placement as needed. Lock the fleet when ready. On the keyboard, use arrows to move and Enter or Space to select.
- Fire one shot per turn. From your third turn you can fire a three-target salvo. Two normal turns recharge it. Sink all five ships to win.
- **Single Player** starts immediately, even if the lobby is full. You fire first. Mariner uses only confirmed shot results to work out likely ship positions. Replays change its deployment. Refreshing the same tab restores the game when session storage is available. Returning home clears that save. Switching from the lobby to solo releases your multiplayer place.
- Multiplayer has 64 places shared by players, spectators, idle guests and reconnect reservations. Up to 12 matches may be in deployment or combat. Return in the same browser within 90 seconds of a detected disconnect to resume an active match. Five minutes without a fleet lock or shot cancels setup or forfeits the inactive player’s match. After combat, both fleets are revealed. Each captain can review the match for as long as they like and return to the lobby independently. Spectators return automatically when the last captain leaves, hides the outcome screen or disconnects. A captain who switches apps can still return to their own result.

When the room is full, new guests can still play Single Player. During exceptionally busy days the server can pause new multiplayer activity until midnight UTC to preserve capacity for ongoing games. Single Player remains available.

## Guest data

Use a nickname you are comfortable showing publicly. Callsigns are temporary and can be reused. They do not verify anyone’s identity. Visitors can see presence and watch confirmed shots. During play, only the owner receives their fleet coordinates. At the end, both captains and anyone still spectating see both fleets. Single Player sends a best-effort visit and match start with a callsign or Anonymous. It sends no boards or shots.

The browser stores a session cookie for multiplayer, a local resume flag and a same-tab placement draft. Single Player stores the round and your moves in that tab to reconstruct the game on reload. The public room stores a credential hash, guest name, presence and live game state. **Leave room** removes the guest record. Otherwise the name expires three minutes after disconnect, subject to alarm delivery and active match cleanup. The application uses a short-lived hash of the joining IP for rate limiting. The read-only owner log groups visits and starts by callsign and India calendar day. A report button opens a 1,000-character form. There is no chat, account recovery or match archive. Hosting logs and platform backups are separate from live application data.

## Verification

Install the browser binaries once with `npx playwright install chromium firefox webkit`.

| Command                    | Coverage                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------- |
| `npm run check`            | Typecheck, unit tests, build, browser matrix, persistence and runtime tests                 |
| `npm test`                 | Game rules, solo strategy, privacy, lifecycle, deadlines and capacity                       |
| `npm run test:e2e`         | Chromium desktop and phone, Firefox desktop and WebKit phone                                |
| `npm run test:persistence` | Private room isolation, guest identity and removal across Worker restarts                   |
| `npm run test:runtime`     | Full room, 12 live matches, spectator isolation, takeover, real 90-second alarm and restart |
| `npm run format:check`     | Prettier checks                                                                             |
| `npm run deploy:check`     | Production build and Wrangler dry-run                                                       |

Run app suites serially. Each uses disposable local storage. Use `BATTLESHIPS_TEST_TMP` to set a short writable test path if necessary. Browser screenshots and traces are in ignored `test-results/`. Never deploy test configurations or fixtures.

See [the specification](SPEC.md) and [release handoff](PROJECT_HANDOFF.md) for architecture, capacity estimates and rollout. The material in `design-review/` includes historical private versions.

## License

Project code, documentation and original artwork use the [MIT License](LICENSE). Third-party materials retain their [upstream notices](THIRD_PARTY_NOTICES.md).
