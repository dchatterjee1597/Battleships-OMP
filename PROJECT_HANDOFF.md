# Battleships Online public release handoff

## What changes on release

The Worker name `battleships-omp-v1`, binding `ROOM`, class `BattleshipsRoom` and migration tag `v1` stay in place. The public API opens `public-room-v1` with its own tables and session cookie. The old `private-community-v1` stays isolated. Its approvals, names, matches, recovery copies and credentials are neither migrated nor erased. Existing guests enter from the root URL. Old invitation links and the former approval console return 404. The new read-only owner console is at `/#admin`.

Static assets use `public/_headers`. Only `/api/*` is configured Worker-first. The same-origin JSON and WebSocket paths enforce the game rules in the room. Hibernating sockets carry the controlling connection ID. Match turns usually update one SQLite row and send snapshots only within that match. The Worker keeps an earlier alarm when a later deadline replaces it, then checks current deadlines on wake.

## Capacity and operating budget

The public room admits 64 people including reconnect reservations. At 12 simultaneous battles, 24 captains leave 40 places for spectators and lobby guests. New guests start Not Ready. Lobby inactivity clears readiness at 20 minutes, warns everyone affected at 55 minutes and releases the place at 60 minutes. Reconnecting does not restart this clock. The deployment timer starts on acceptance. Each fleet lock or shot resets it to five minutes. Expiry cancels deployment or awards combat to the waiting opponent. The 90-second disconnect rule takes priority, with at least one minute to act after both return.

Cloudflare documents 100,000 Worker requests per day on Free in [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/). [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) lists daily free allowances of 100,000 requests, 13,000 GB-s of duration and 100,000 SQLite row writes. Recheck these and the account’s other workloads at release. [Static asset routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/) keeps normal page loads out of the game Worker.

### Operating limits

The target is under one quarter of each Free allowance. The room pre-reserves small blocks in SQLite, resets on UTC midnight and discards unused credit on eviction. It starts refusing new multiplayer activity at any of 17,500 estimated writes, 900,000 estimated reads, 10,000 HTTP arrivals, 48,000 socket commands, 3,000 alarms or 18,500 estimated awake seconds. An ongoing game gets the remaining reserve where possible. Local ceilings per UTC day are as follows.

| Resource                     |            Local ceiling |                   Quarter of Free |
| ---------------------------- | -----------------------: | --------------------------------: |
| HTTP events admitted by room |                   12,000 |            25,000 Worker requests |
| Metered socket commands      |                   60,000 | 3,000 DO request units at 20 to 1 |
| Alarm handlers               |                    4,000 |          Shared DO request budget |
| Estimated awake time         | 23,500 seconds at 128 MB |                        3,250 GB-s |
| Estimated SQLite reads       |                1,100,000 |                         1,250,000 |
| Estimated SQLite writes      |                   24,000 |                            25,000 |

With 64 constantly visible sockets, regular automatic probes every 90 seconds add about 3,072 request units if fully counted. Including the HTTP, command and alarm ceilings gives roughly 22,072 units against a 25,000-unit target. Focus, initial and review checks can add traffic. The duration estimate merges 12-second tails after events. Reads estimate room reload, API and limit sweep costs. Both estimates can differ from billing. The application also limits daily join attempts to 1,000 and solo statistics events to 1,500. The block allocator can stop earlier. At the hard limit even recovery, reports and owner reads can fail until reset.

This is an admission budget, not a provider billing guarantee. Traffic is counted before code runs, including rejected traffic. Hibernation timing, platform overhead, automatic probes, retries, other account workloads, per-invocation CPU and memory are outside the ledger. Use the Cloudflare dashboard to check actual usage before opening access. Configure upstream traffic controls and alerts. If a strict 25% guarantee is a condition of launch, hold public multiplayer until enforceable upstream quotas are available. A static-only release can avoid dynamic game requests only if API routes are disabled upstream and optional telemetry is disabled in the build.

## Guest lifecycle and abuse limits

The application uses a temporary session cookie and a non-secret local resume flag. A separate browser profile gets a separate guest. No recovery is possible after losing the cookie. Callsigns are public, reusable and unverified. The player may leave from the lobby, which invalidates the credential and releases the name. Unclaimed and disconnected records expire after three minutes. Each captain dismisses the result independently. The match retains both names and final boards until both captains dismiss it or their guest sessions expire. Only existing spectators can see the reveal, and only while a captain remains connected to the result. No moderator accounts or moderation history are created.

Per-minute limits allow 12 join attempts per source IP hash and 20 socket admissions per guest. The room expires the limit records after their windows. Each socket has a 40-command limit per ten seconds and a two-second challenge cooldown. A captain may have one outgoing and three incoming challenges. Decline or switch to Not Ready to stop accepting invitations. Shared networks can hit the join limit. There is no human review of nicknames or durable ban list. Worker bindings also limit valid API traffic to 240 per minute per location, 90 per source per minute and five per minute per source for each sensitive endpoint. These edge counters are approximate. The room separately restricts bursts and accepts at most two reports per source per minute.

## Owner log

Use the existing ADMIN_PASSPHRASE binding for the read-only hash route /#admin. Configure a fresh high-entropy secret of at least 16 characters via Cloudflare Secrets before release. Never place it in the repository, URL or client build. Use .dev.vars locally. Authentication requires HTTPS except on loopback. Every read is verified by the Worker, which removes the credential before forwarding. The browser forgets the in-memory credential after ten minutes without a successful read, sign-out or page exit. If access is lost or exposed, rotate the binding.

The console covers today and 13 preceding calendar days in India. Each of the 14 storage slots per category is overwritten when reused, so inaccessible older records can remain in unused slots. The log groups normalized public names, including reused names. A visit means connecting to multiplayer or opening solo play. Anonymous solo entries share a row. Both locked fleets count as one start for each captain, even if someone forfeits. Solo starts are client-reported when the human locks their fleet. Reloading a saved game does not count it again. Missing connectivity or exhausted limits can prevent recording. These counts are indicative only. Per day the console holds at most 1,500 names, 100 reports and 100 sanitized server errors. Use provider logs for Worker failures outside the room, severe storage failures, and further diagnostics.

## Private room retirement and rollback

1. Before cutover, record the current private Worker version ID, binding, migration tag and secret names in restricted operations notes. Verify rollback availability and retained credentials. Keep the private room and all its data intact. Let existing matches finish. Never publish private backups or historical credentials.
2. Publish only after authorization. The public code opens public-room-v1. Do not migrate private identities, restore private tables into public storage or delete the shared namespace. Confirm a previous cookie gives no access, and verify new sessions, isolated matches, report handling and owner access.
3. For a serious outage, incorrect authorization or board disclosure, pause dynamic routes at the edge. Record the incident without collecting credentials. Allow games to drain if safe. Restore the saved private Worker version with its original bindings and credentials if compatible. Verify approval gating, old identity recovery and private-room isolation. Public matches cannot transfer and will be stranded. Preserve public data until recovery is decided.
4. Keep the rollback option for seven healthy days after cutover. Extend this window if any unresolved incident remains. With separate owner authorization, retire only private-community-v1 using a reviewed, temporary maintenance operation scoped to that exact object. Clear its alarm and storage, including legacy recovery rows. Confirm the public room and owner log still work. Remove the maintenance code and obsolete invitation secrets, retain the active owner secret, and document remaining platform backups and their expiry. After erasure, use forward fixes or a known-good public version for recovery.

## Release checklist

1. Use a clean checkout and Node 24. Install dependencies and Playwright browsers as described in [README](README.md). Run `npm run check`, `npm run format:check`, both full and production-only npm audits, then `npm run deploy:check`. Keep the build and source stable throughout the real-browser tests.
2. Confirm the account, intended Worker URL and other free-plan consumers. Check for an external access policy that could still require sign-in. Finish old games before cutover. Keep historical credentials and private backup branches out of publication.
3. For an authorized release, use the root production configuration and `npm run deploy`. Never deploy test fixtures. Refresh old tabs. Check public entry without a cookie, two independent games, spectator visibility, disconnect recovery, guest removal, solo replay, static response headers and retired routes.
4. On a physical iPhone, switch away from Safari and return within and beyond the reconnect window. The server starts its timer when it detects a lost socket. Emulation cannot establish physical OS suspension behavior.
5. After confirming the rollout, decide how long to keep the old isolated room for rollback. Retire unused provider secrets and private data separately with the owner’s authorization. A rollback to the private build would restore its access model, require its credentials and strand public matches. It cannot convert guests into private identities.

For restricted Windows sessions, local logs can be directed into the workspace.

```powershell
$env:XDG_CONFIG_HOME = Join-Path (Get-Location) '.wrangler/config'
$env:WRANGLER_LOG_PATH = '.wrangler/logs'
$env:WRANGLER_SEND_METRICS = 'false'
```
