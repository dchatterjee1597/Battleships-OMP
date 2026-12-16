# Battleships Online

**[Play Battleships Online](https://battleships-omp-v1.dcprojects.workers.dev/)** · [Game rules](SPEC.md) · [Run locally](#run-locally) · [Operations](PROJECT_HANDOFF.md)

Hide five ships on a 10 × 10 board and find your opponent’s fleet before they find yours. Play in a desktop or mobile browser. No account, invitation or approval is required.

| I want to…        | Where to start                                                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Play immediately  | Choose **Single Player**. You fire first against Mariner, a computer opponent that reacts to hits and misses.                                                        |
| Challenge someone | Enter an optional callsign and choose **Enter ready room**. Select **Not Ready** to switch to **Ready**, then challenge another ready captain or accept a challenge. |
| Watch a match     | Enter the room and choose **Spectate** beside a battle. You can stay **Not Ready** while watching.                                                                   |

The public room has **64 places** and supports **12 simultaneous matches**. If the room is full or multiplayer is temporarily unavailable, you can still play Mariner.

## Play a round

1. **Deploy.** Place ships manually or select **Randomize Fleet**. Ships may touch but cannot overlap or extend beyond the board. Lock your fleet when you’re happy with it.
2. **Fire.** Select a target on the opposing board and press **Fire**. Captains alternate turns. Multiplayer randomly chooses the first captain.
3. **Use a salvo.** Starting on your third turn, select three different untried cells and fire at all three in one turn. Two normal turns recharge the salvo.
4. **Review.** Sink all five opposing ships to win. The outcome screen reveals both fleets. In multiplayer, each captain returns to the lobby independently. Existing spectators can review the boards until the last viewing captain leaves, hides the result or disconnects.

On a touchscreen, tap a ship and then its destination, or hold briefly to drag. Swipe to scroll. With a keyboard, use the arrow keys to move across the grid and Enter or Space to select a cell.

## Leaving and returning

- **Lobby.** Guests start Not Ready. After 20 minutes of inactivity, ready guests become Not Ready. At 55 minutes you can choose **Stay in room**. After an inactive hour the room releases your place.
- **Multiplayer.** Each fleet lock or firing turn resets a five-minute clock. Running out of time cancels deployment or forfeits the turn holder’s match. If a connection drops, return in the same browser profile within 90 seconds of server detection. Opening another multiplayer tab in that profile transfers control.
- **Single Player.** There is no turn clock. When tab storage is available, refreshing the same tab restores the round. **Play again** gives Mariner a new deployment. Returning home clears the saved round.

Callsigns are public, temporary and reusable. Leave the field blank for an automatic multiplayer name. Use **Leave room** to release your guest identity.

## Report a problem

Select **Report Bug/Problem** or the speech-bubble icon on a small screen. In up to 1,000 characters, describe what you did, what you expected and what happened. Include your device and browser if relevant. Leave out passwords and personal details.

## Run locally

Use Node.js 24 and npm. From the repository root, run

```sh
npm ci
npm run dev
```

Open [localhost:8787](http://localhost:8787/). Use separate browser profiles for two captains. Wrangler runs the Worker, SQLite storage, WebSockets and alarms locally. For frontend hot reload, leave that server running and run `npm run dev:ui` in a second terminal.

The owner console is optional for gameplay. See [owner access](PROJECT_HANDOFF.md#owner-access) for local configuration.

## Development

The React client and Cloudflare Worker share a TypeScript rules engine. The browser runs Single Player locally. A SQLite-backed Durable Object coordinates public multiplayer and sends each browser only the information it may see.

| Location                        | Responsibility                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| [src/client](src/client/)       | Boards, touch and keyboard controls, Mariner, reconnects, reports and owner views  |
| [src/shared](src/shared/)       | Ships, placement rules, protocol validation and usage types                        |
| [src/server](src/server/)       | Rules engine, guest sessions, live room, storage, limits and owner log             |
| [tests](tests/)                 | Unit tests, Playwright scenarios and local Worker integration tests                |
| [design-review](design-review/) | Historical design studies and screenshots, including the retired private interface |

Install browsers once, then run the checks in sequence.

```sh
npx playwright install chromium firefox webkit
npm run check
npm run format:check
npm audit
npm audit --omit=dev
npm run deploy:check
```

`npm run check` includes type checking, unit tests, production builds, browser scenarios, persistence and a full-room test with a real 90-second timeout. The deployment check is a dry run. [GitHub Actions](.github/workflows/ci.yml) runs validation on pushes and pull requests. Cloudflare deployment is separate.

See the [technical specification](SPEC.md), [operations guide](PROJECT_HANDOFF.md), [remaining checks](TASKS.md) and [changelog](CHANGELOG.md).

## License

The project uses the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled dependencies and generated declarations.
