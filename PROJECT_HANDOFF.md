# Battleships Online operations guide

[Live game](https://battleships-omp-v1.dcprojects.workers.dev/) · [Technical specification](SPEC.md) · [Open checks](TASKS.md)

## Production

The public game went live on 17 December 2026, India time. Guests can play immediately. The invitation and approval service is retired. The current owner console is read-only.

| Resource        | Configuration                                                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| GitHub          | [Battleships-OMP](https://github.com/dchatterjee1597/Battleships-OMP), branch `main`                       |
| Cloudflare      | Worker `battleships-omp-v1` on `dcprojects.workers.dev`                                                    |
| Assets          | Vite output in `dist/`, headers from [public/_headers](public/_headers), Worker-first routing for `/api/*` |
| Multiplayer     | Binding `ROOM`, SQLite Durable Object class `BattleshipsRoom`, migration `v1`                              |
| Room identities | `public-room-v1` for live play and `private-community-v1` for isolated legacy data                         |

The [root configuration](wrangler.jsonc) targets production. A GitHub push runs [CI](.github/workflows/ci.yml). Deployment is a separate step. Use Cloudflare’s active version and traffic allocation to identify the running build.

## Owner access

Open `/#admin` on the game origin. Only HTTPS and loopback hosts accept owner authentication. For local use, set `ADMIN_PASSPHRASE` in the ignored `.dev.vars` file before starting Wrangler. Use a unique random secret of at least 16 characters. Configure the production value separately in Cloudflare Secrets. Keep it out of source code, URLs, logs and the browser bundle.

The Worker verifies each read. Sign out when finished. The console clears the in-memory credential on page exit or after ten minutes without a successful read. If sign-in fails, check the origin, secret binding and rate limits. Rotate a compromised secret in Cloudflare.

### Reading the log

The selected date uses India Standard Time. The usage panel always shows the current UTC day. The console covers today and the previous 13 India calendar days. Each category uses 14 rotating slots. An older slot may remain stored until reused.

| Panel          | Meaning                                                                                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Callsigns      | Up to 1,500 normalized names per day. A multiplayer connection or solo entry records a visit. Reused names share a row. Unnamed solo visits share the Anonymous row.                                       |
| Match counts   | Both captains receive a start when the second fleet locks. A later forfeit still counts. Spectating does not. Solo starts are client-reported on fleet lock. Reloading a saved round does not count again. |
| Player reports | Up to 100 per day. A guest without an active multiplayer identity may appear as Guest.                                                                                                                     |
| Server errors  | Up to 100 sanitized entries per day. Check the operation, endpoint when available, time and bundle location against the corresponding deployment.                                                          |
| Usage          | Room reservations and estimates. Compare them with Cloudflare analytics before changing limits.                                                                                                            |

Visits and starts are approximate. Network loss or exhausted allowances can prevent recording. For failures outside the room or during a storage outage, check Cloudflare logs. The Worker samples logs, so individual events may be absent. A client disconnect alone does not establish a server fault.

## Capacity and usage

The room supports 64 places and 12 concurrent matches, including paused matches. At full match capacity, 24 captains leave 40 places for spectators and lobby guests. Finished matches release their match slots. Connected reviewers still occupy guest places.

The [room ledger](src/server/storage.ts) reserves small blocks in SQLite and resets at midnight UTC. Unused credit is discarded on eviction. Reaching any pause threshold restricts new joins, readiness changes, challenges, acceptances and new spectators. Existing matches can use the remaining reserve. At a ceiling, recovery, reports or owner reads may also fail. Single Player remains playable locally.

| UTC daily counter             | Pause new activity | Local ceiling |
| ----------------------------- | -----------------: | ------------: |
| Room HTTP events              |             10,000 |        12,000 |
| Socket commands               |             48,000 |        60,000 |
| Alarms                        |              3,000 |         4,000 |
| Estimated awake seconds       |             18,500 |        23,500 |
| Estimated SQLite rows read    |            900,000 |     1,100,000 |
| Estimated SQLite rows written |             17,500 |        24,000 |

Additional daily limits allow 1,000 metered join attempts and 1,500 solo statistics events. Block reservations can stop work earlier. The duration estimate merges 12-second activity windows. Read estimates include room reloads, API work and rate-limit cleanup.

The operating target is 25% of each Cloudflare Free allowance. The room cannot enforce a provider-wide cap. Rejected traffic, automatic probes, resource use per invocation and other applications on the account can affect actual consumption. Compare measured account and Worker usage with [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/). Raw WebSocket event counts and billable request units differ.

### Traffic controls

Cloudflare bindings apply approximate limits per location. The API allows 240 requests per minute overall and 90 per source. Reports and owner reads each have a separate five-per-minute source limit. The room also enforces burst limits and the following windows.

- Per source IP hash, allow 12 join attempts, two reports and eight solo statistics events per minute.
- Per guest, allow 20 socket admissions per minute.
- Per socket, allow 40 commands in ten seconds, including rejected frames. Challenges have a two-second cooldown.

Shared networks can reach source limits. When investigating a rejection, distinguish a full room, a short rate limit and a daily pause. Check [the room handler](src/server/room.ts) for the admission sequence.

## Validate and deploy

1. Use a clean checkout of the intended commit and Node.js 24. Follow the [README checks](README.md#development). Keep source and build output stable during browser tests. Run app suites serially. Use `BATTLESHIPS_TEST_TMP` for a short writable temporary path if Windows SQLite paths are too long.
2. Check the authenticated Cloudflare account, subdomain, current traffic allocation, bindings, secret names and migration history. Record the known-good version for rollback. Review dashboard changes against the root configuration.
3. For an authorized deployment, run `npm run deploy -- --keep-vars` from the repository root. Never deploy test configurations or fixtures. Confirm the returned hostname, version and traffic allocation.
4. Check public entry without a cookie, the static headers, Single Player, independent multiplayer sessions, spectating, reconnects and outcome dismissal. Label any live test reports clearly. Verify owner authentication, report visibility and guest departure.
5. Check analytics after ingestion. Compare CPU, errors, duration and SQLite activity with the pre-release baseline. Record any gaps in [TASKS.md](TASKS.md).

## Rollback and legacy retirement

For an incident, record the affected version and timing. If necessary, pause dynamic traffic and let matches drain when safe. Prefer a known-good public version. Check binding and migration compatibility before rollback. Restoring Worker code does not rewind stored data. Repeat the live checks after recovery.

The former private room remains isolated. Its approvals, credentials, matches and recovery copies were not migrated. Restoring the private build would require its original secrets, restore approval gating and strand public sessions. Keep private backups and credentials out of GitHub.

Retain the private rollback option for at least seven healthy days after cutover. Extend the window while incidents remain unresolved. Retirement requires separate owner authorization. Scope any maintenance operation to `private-community-v1` alone. Clear that object’s alarm, records and recovery data. Preserve the shared namespace, public room and active owner secret. Verify public access and owner reporting afterward, remove obsolete invitation credentials and maintenance code, and record any remaining backup retention.
