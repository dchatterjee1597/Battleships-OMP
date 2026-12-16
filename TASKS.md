# Battleships Online verification and follow-up

## Public launch · 17 December 2026 IST

The game is [live on Cloudflare](https://battleships-omp-v1.dcprojects.workers.dev/). These results describe launch testing. For current service health, check Cloudflare analytics and the owner log.

| Environment        | Verified                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local Worker       | 64 occupied places, 12 simultaneous matches, spectator isolation, connection takeover, real disconnect deadline and restart recovery                                      |
| Browser automation | Chromium desktop and phone layouts, desktop Firefox and phone WebKit. Touch-only scenarios run on phone layouts.                                                          |
| Production         | Two simultaneous games, live spectator updates, normal and salvo turns, reload, disconnect forfeit, fleet reveal, independent returns and spectator dismissal             |
| Owner console      | Authentication, report retrieval, daily match counts, sign-out and rejection of unauthorized reads                                                                        |
| Upload fix         | Interrupted uploads produced no new owner-log error during live verification. Invalid JSON and oversize requests returned 400 and 413. Valid join and leave still worked. |

## Outstanding checks

- [ ] On physical iPhone Safari and Android Chrome, verify touch placement, pinch zoom, rotation, browser bars, keyboard visibility and report entry.
- [ ] Lock the screen, switch apps and change networks. Check recovery before and after the 90-second window. Background the last outcome reviewer and confirm the spectator returns to the lobby.
- [ ] Verify the full lobby inactivity cycle on a real device, including the warning and **Stay in room** action.
- [ ] Compare sustained production traffic and storage with the [operating budgets](PROJECT_HANDOFF.md#capacity-and-usage). The initial sample was brief, storage size was unavailable and Worker P99 CPU exceeded the quarter-budget target. The full-capacity test ran locally.
- [ ] Review [legacy room retirement](PROJECT_HANDOFF.md#rollback-and-legacy-retirement) after the rollback window. No deletion is scheduled.
