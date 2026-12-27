# Test report

## Latest implementation verification

Final commands on this working tree:

- `node --test backend/tests/matches.test.js backend/tests/scorecards.test.js backend/tests/webSocket.test.js` — **38 passed, 0 failed**.
- `npm.cmd test --prefix backend` — **81 passed, 0 failed**.
- `$env:VITE_API_URL='https://api.example.test'; npm.cmd run build --prefix frontend` — **passed**, 108 modules transformed.
- `node --check` over all backend `.js` files — **42 passed**.
- `git diff --check` — **passed**.

The first full-suite run after tightening delivery roster validation exposed two stale test fixtures without configured batter/bowler names. The fixtures were updated to model the required match configuration and the full suite then passed. The first sandboxed focused run was denied localhost sockets (`EACCES`); rerunning with loopback permission passed. Build environment values were process-local; `.env` was not modified.

Backend tests use the Node test runner and Supertest. Some Redis tests inject clients; those are unit tests and are not evidence of live Redis fan-out.

The WebSocket suite also opened 50 concurrent authenticated local clients and verified that each received sequences 4 and 5 once, in order, within the one-second assertion. A separate disconnect/reconnect test replayed two missed persisted deliveries and then verified the next live delivery. Those tests use an in-process match event bus and test fixtures; they do not replace the MongoDB-backed Locust run.

## Real local MongoDB API integration

A separate disposable one-node MongoDB replica set was started on loopback using the already-installed MongoDB binaries. The integration used a separate database and temporary runtime credentials, not `.env` or the configured Atlas database. Actual API results:

- Admin seed and API startup: **PASS**.
- Admin login: **PASS**.
- Save both innings' lineups and retrieve them: **PASS**.
- Verify configured player identities in persisted deliveries: **PASS**.
- Restart the backend and retrieve saved rosters: **PASS**.
- Resume simulator and observe persisted delivery: **PASS**.
- Disposable MongoDB stopped and temporary data removed: **PASS**.

This verified local replica-set transaction and restart behavior for this flow. It is not an Atlas integration result. During the first run, MongoDB rejected the demo upsert because `inningsLimit` appeared in both `$set` and `$setOnInsert`; the duplicate operator was removed. The run then exposed an innings lineup compare-and-set predicate using the requested roster number rather than the match's current innings; that filter was corrected and the integration passed on rerun.

## Service-dependent checks

- Full automated 50-client test: **PASS**, 50 authenticated local sockets received each ordered unique delivery within its one-second assertion. Exact reconnect with multiple missed balls then a live ball: **PASS** in the WebSocket suite. The README also records a prior Locust run; neither is a current deployed test.
- Live MongoDB-backed Locust run: not rerun during this closure pass; the prior run is explicitly historical in README.
- Real Redis two-instance fan-out and simulator lease: **BLOCKED/PENDING**; no Redis service was available. Injected-client tests do not substitute for this check.
- Configured MongoDB Atlas integration: **BLOCKED/PENDING**; the configured external database was not accessed. Disposable local MongoDB persistence/restart is covered by the API integration above.
- Gemini provider behavior with live credentials: pending; no live provider request was made.
- Browser accessibility and deployed smoke checks: pending.

## Realtime load command

```powershell
python -m locust -f loadtest/locustfile.py --headless -H http://localhost:3000 -u 50 -r 50 --run-time 60s
```

Set `ADMIN_TOKEN` and the required allowed origin in the environment before running the project’s Locust harness. Use a disposable local database; the harness creates simulated deliveries.
