# Final submission audit

This is a self-audit of repository and local evidence, not a result from an external evaluator. A source file or mock test alone is not treated as proof of a live service. The original rubric names category weights but does not provide subcriterion scoring rules, so marks below are conservative evidence-based estimates.

| Rubric category | Status | Evidence | Self-assessed marks |
|---|---|---|---:|
| Authentication and roles (10) | PASS | Auth/API contract, role and WebSocket authorization tests; real local admin login API integration. | 9/10 |
| Live feed and data model (12) | PASS | Persist-before-broadcast, scoring, sequence, player state and scorecard tests; real local MongoDB API run verified roster persistence, delivery identities and restart resume. Atlas remains untested. | 10/12 |
| Realtime (20) | PARTIAL | Local 50-client tests check order, uniqueness and one-second delivery; reconnect test checks two missed balls then live delivery. Live Redis two-instance propagation/lease remains unverified. | 12/20 |
| Predictions and leaderboard (15) | PASS | Automated locking, uniqueness, duplicate request, scoring bucket, idempotency, recovery and leaderboard tests. No external production integration was run. | 12/15 |
| Fan chat (10) | PASS | Automated persistence/history/rate limit/order/fail-closed moderation and role tests. Live Gemini moderation was not called. | 8/10 |
| AI features (18) | PARTIAL | Grounded fact extraction, numeric validation/refusal, commentary fallback and partnership tests. Live Gemini was not called; provider behavior is covered through deterministic test doubles. | 10/18 |
| Engineering (15) | PARTIAL | Full backend suite, frontend build, syntax checks and diff check; local replica set integration. Atlas, browser accessibility and deployed smoke checks remain pending. | 11/15 |
| Bonus (+30) | PARTIAL | Project includes reconnect replay, local 50-client evidence, Redis coordination design, lineup management, scorecards and documented evaluation workflow. Live Redis horizontal scale and deployment evidence are missing. | 12/30 |
| **Evidence-based self-assessment** |  | Rubric total is 100 base points plus up to 30 bonus. | **84/130** |

## Required status details

- **T20 bowler constraints:** deterministic configured-order selection, no consecutive overs, four-over quota for a 20-over innings, and actual persisted over assignments are tested. Wides/no-balls do not count as legal balls or change the bowler mid-over.
- **Perpetual demo lineups:** when no exact roster exists for a later demo innings, the saved odd/even innings roster recurs. A local disposable MongoDB API run saved both actual reference XIs, restarted the backend, retrieved the rosters, resumed the simulator, and observed persisted identities.
- **Existing demo migration:** existing score/history is never renamed. Admin team-name changes are allowed only before the first delivery. The configured Atlas instance was not accessed.
- **Historical scorecards:** figures unavailable in older deliveries (such as bowler identity or dismissal detail) remain unavailable; the application does not invent them.
- **Redis multi-instance:** **BLOCKED/PENDING** until an actual Redis service is available and two independent backend instances are exercised.
- **Configured Atlas, live Gemini, browser accessibility, deployment smoke tests:** **BLOCKED/PENDING** until the services/browser/deployment are available and tested.
- **100,000-fan claim:** not measured. Per-socket memory/fan-out, Redis broadcast volume and replay bursts are identified as likely bottlenecks. The prior local 50-client test is not extrapolated into a capacity claim.

## Security and performance limits

- Keep JWT secrets, provider keys and database credentials out of source control and reports. `.env` was not modified; `.env.example` uses placeholders.
- HTTP admin routes require an admin role; fan WebSockets require a valid JWT and database-backed fan. Deployment must use HTTPS/WSS and a stable secret.
- MongoDB is authoritative. Redis Pub/Sub is transient; persisted sequence history repairs reconnect gaps.
- Per-instance socket memory and event serialization are not benchmarked beyond the historical local 50-client run. No public deployment or 100,000-client result is claimed.
