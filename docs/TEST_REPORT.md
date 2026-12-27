# Test report

## Latest implementation verification

Executed on the current working tree after the scorecard and next-innings lineup changes:

- `npm.cmd test --prefix backend` — **75 passed, 0 failed**.
- `VITE_API_URL=https://api.example.test npm.cmd run build --prefix frontend` — **passed** (108 modules transformed).
- `node --check` — **42 backend JavaScript files passed**.
- `git diff --check` — **passed**.

The build value was set in the process environment only and removed after the command. It did not modify `.env`.

Backend tests use the Node test runner and Supertest. Some Redis tests inject clients; those are unit tests and are not evidence of live Redis fan-out.

The WebSocket suite also opened 50 concurrent authenticated local clients and verified that each received sequences 4 and 5 once, in order, within the one-second assertion. A separate disconnect/reconnect test replayed two missed persisted deliveries and then verified the next live delivery. Those tests use an in-process match event bus and test fixtures; they do not replace the MongoDB-backed Locust run.

## Service-dependent checks

- Live 50-client fan-out, one-second delivery bound, and exact reconnect scenario: run `loadtest/locustfile.py` against a running backend/database with a seeded admin. The README records a prior single-instance 50-client run; it must not be represented as a current rerun.
- Real Redis two-instance fan-out and simulator lease: pending; TCP port 6379 was closed during this pass.
- MongoDB transaction, persisted lineup and restart: pending; TCP port 27018 was closed during this pass.
- Gemini provider behavior with live credentials: pending; no live provider request was made.
- Browser accessibility and deployed smoke checks: pending.

## Realtime load command

```powershell
python -m locust -f loadtest/locustfile.py --headless -H http://localhost:3000 -u 50 -r 50 --run-time 60s
```

Set `ADMIN_TOKEN` and the required allowed origin in the environment before running the project’s Locust harness. Use a disposable local database; the harness creates simulated deliveries.
