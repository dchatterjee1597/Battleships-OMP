# Battleships Online changelog

Dates use India Standard Time. The public launch and subsequent fix are identified by commit because the package version remains 1.1.0.

## 2026-12-17 · Interrupted uploads · [c977c66](https://github.com/dchatterjee1597/Battleships-OMP/commit/c977c66)

- Handle interrupted JSON reads as incomplete requests. Preserve the size-limit response when cancelling an oversized body fails.
- Label unexpected backend failures with the recognized API endpoint. Exclude query strings and arbitrary paths from the label.
- Add regression tests for interrupted uploads, unrelated errors, cancellation and diagnostic labels.

## 2026-12-17 · Public launch · [c2d79e3](https://github.com/dchatterjee1597/Battleships-OMP/commit/c2d79e3)

- Open guest access with optional callsigns and a separate public room. Retire invitation links and approval management.
- Expand to 64 places and 12 simultaneous matches. Start guests Not Ready, preserve readiness on reconnect and release inactive lobby places after an hour.
- Add Single Player against Mariner, with same-tab recovery and replay. Allow local play during multiplayer outages.
- Improve touch placement, keyboard navigation, challenge visibility and mobile firing controls.
- Reveal both fleets after combat. Give each captain independent control of their outcome screen and dismiss spectators when the last viewing captain leaves.
- Add plaintext reports, a read-only owner console, daily usage reservations and admission limits.

## 2026-10-04 · 1.1.0 · Private multiplayer

- Support four simultaneous battles in a private community with 25 connected or reserved places.
- Add spectator selection, match-specific snapshots, a 90-second reconnect window, persistent fleet drafts and a compact lobby.

## 2026-10-03 · Tabletop redesign

- Introduce the ivory, navy and brass interface, linen and chart backgrounds, original ship pieces, combat markers and reduced-motion support.
- Archive design studies and screenshots in [design-review](design-review/).

## 2026-10-02 · 1.0.0 · Initial private game

- Launch a single match with device approval, two captains and spectators.
- Add server-validated deployment, firing, salvo cooldowns and victory, with SQLite persistence and hibernating WebSockets.
- Support responsive layouts, pointer and touch placement, keyboard controls and automated testing.
