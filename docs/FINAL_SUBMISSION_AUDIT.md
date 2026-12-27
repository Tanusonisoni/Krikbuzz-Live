# Final submission audit

Status is based on repository evidence and actual verification. A route or test file alone is not proof of a live external service.

| Area | Status | Evidence / limitation |
|---|---|---|
| Auth, role guards, API validation, health and user profile | PASS | Backend auth, health, route contract, and WebSocket authorization tests. |
| Delivery scoring, extras, wickets, innings transitions, atomic sequence | PASS in automated tests | `matches.test.js`; MongoDB service integration/restart was not available in this pass. |
| Batter/bowler lifecycle and partnerships | PARTIAL | Configured-roster lifecycle tests and persisted fields exist. Demo roster could not be persisted because MongoDB/API were unavailable. Round-robin bowler order is not a historical over plan and does not enforce the T20 four-over limit. |
| Batting/bowling scorecards | PARTIAL | Persisted delivery aggregation, not-out, partnership and fall-of-wicket projection are covered by tests. Older records lacking bowler/dismissal details remain incomplete. |
| Admin simulate and roster controls | PASS in backend/UI tests | Admin authorization and current/next lineup persistence tests; live API use not run here. |
| Predictions/leaderboard | PASS in automated tests | Locking, duplicate prevention, scoring buckets, idempotency, API recovery, and leaderboard tests. |
| Chat and AI | PASS in automated tests; live provider pending | Persistence/order/moderation failure tests and grounded Ask/refusal tests. Gemini was not called live. |
| WebSocket replay/reconnect and 50-client local fan-out | PASS in automated tests | Race/gap repair, exact disconnect/reconnect with missed balls, continued live delivery, and 50 authenticated local clients receiving ordered unique events within one second. MongoDB-backed end-to-end Locust run was not repeated because the API/database were unavailable. |
| Live Redis multi-instance | BLOCKED/PENDING | Redis port 6379 was closed. Injected-client tests are not a substitute. |
| Real MongoDB/Atlas restart | BLOCKED/PENDING | MongoDB port 27018 was closed; no Atlas credentials/service were used. |
| Demo India/Australia roster persistence | BLOCKED/PENDING | Fresh demo inserts now default to Australia batting first and India second with zero score. XI identities were verified and admin commands documented; no local MongoDB/API was running, so no lineup was written. Existing demo team metadata was not rewritten. |
| Accessibility and deployment smoke tests | BLOCKED/PENDING | No browser review or deployment was performed. |
| `.env.example` | PASS | Existing sample variable names and placeholders are present; `.env` was not read into output or modified. |

## Security and performance notes

- JWT secrets, API keys and database credentials must remain private; no secret values belong in this report.
- Admin simulator routes require the persisted admin role. Fan WebSockets require a valid JWT and a database-backed fan identity.
- Production requires HTTPS/WSS, secure stable JWT configuration, MongoDB replica-set support, and reachable Redis for the configured multi-instance mode.
- At 100,000 clients, per-socket memory/fan-out, cross-instance broadcast volume, and replay bursts are the main unbenchmarked risks. A 50-client single-instance run does not prove that scale.
