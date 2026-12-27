# Krikbuzz Live backend feature inventory

This inventory reflects the checked-in backend implementation. “Implemented” means the route/service logic exists and has automated coverage; “partial” marks explicit behavioral limits or external integrations not verified here. Live Redis, configured Atlas, and live Gemini were not exercised as part of this inventory. The backend suite's latest recorded run was 81 passing tests (see [TEST_REPORT.md](TEST_REPORT.md)).

## API and real-time feature matrix

| Feature | What it does | API Endpoint | WebSocket Events | User Role | Implementation Status |
|---|---|---|---|---|---|
| Health | Returns a minimal process/API health response. | `GET /api/health`; legacy alias `GET /health` | — | Public | Implemented; indicates HTTP process response, not downstream dependency health. |
| Fan signup | Validates inputs, normalizes email, hashes the password, and always creates a fan. | `POST /api/auth/signup`; alias `/auth/signup` | — | Public | Implemented. Client role input is ignored. |
| Login | Checks bcrypt password and issues a JWT with subject and role claims. | `POST /api/auth/login`; alias `/auth/login` | — | Public | Implemented. |
| Current user | Verifies the bearer token and reloads the account from MongoDB. | `GET /api/auth/me`; alias `/auth/me` | — | Fan/Admin | Implemented. Deleted accounts and expired/invalid tokens are rejected. |
| Match snapshots | Lists MongoDB matches with derived team identifiers, batting/bowling team, and second-innings target. | `GET /api/matches`; alias `/matches` | `state` on a new socket without `since` | Public | Implemented. This is also the admin page's simulator-status source; there is no separate simulator status endpoint. |
| Ball history | Reads persisted balls with increasing sequence after a cursor. Supports bounded optional pagination limit. | `GET /api/matches/:id/balls?since=N&limit=N`; alias `/matches/...` | `ball` | Public | Implemented. `since` defaults to 0; `limit` is optional, 1–500. |
| Scorecard | Aggregates innings totals, extras, batting/bowling figures, dismissals, fall of wickets, and saved partnerships from balls and match state. | `GET /api/matches/:id/scorecard` | Live scorecard projection consumes `ball`; there is no scorecard event type | Public | Implemented for available persisted fields; old balls without player/dismissal data cannot yield complete player figures. |
| One-delivery simulator action | Generates one delivery and submits it through the same scoring/persistence service as all other deliveries. | `POST /api/matches/:id/simulate` | `ball`, and after over scoring `leaderboard`; later `commentary` may follow | Admin | Implemented. This does not start or stop the background simulator. |
| Demo team setup | Changes team labels and derived ids before any delivery exists. | `PUT /api/matches/:id/teams` | — | Admin | Implemented; rejects non-pristine matches with `409 MATCH_HAS_HISTORY`. |
| Innings lineup setup | Saves unique batting and bowling order names for the current or next live innings. | `PUT /api/matches/:id/lineup/:innings` | — | Admin | Implemented. Twenty-over innings require at least five bowlers; a current lineup must preserve active and dismissed batters. |
| Prediction placement | Places one bucket prediction for the current next, not-yet-started over. | `POST /api/matches/:id/predictions` | — | Fan | Implemented with transactional match revision and unique-index race protection. |
| Prediction recovery | Returns the authenticated fan's saved bucket, score and lock fields. | `GET /api/matches/:id/predictions/me` | — | Fan | Implemented. |
| Leaderboard | Aggregates points, prediction totals, completed/correct counts, accuracy and tie ranks. | `GET /api/matches/:id/leaderboard` | `leaderboard` after an over is scored | Public | Implemented from prediction and user collections. |
| Chat history | Returns latest persisted messages in chronological order with populated display names. | `GET /api/matches/:id/chat?limit=N` | — | Public | Implemented; default 40, max 100. |
| Send chat | Validates, rate-limits, moderates, persists, then broadcasts a message. | `POST /api/matches/:id/chat` | `chat` | Fan | Implemented with fail-closed moderation. Live Gemini moderation is not verified. |
| Ask the Match | Answers supported current score, wickets, overs, run rate, top scorer, batter runs/sixes, total sixes, partnership, and prior-over questions from persisted facts. | `POST /api/matches/:id/ask` | — | Public | Implemented with deterministic grounded answers/refusal; Gemini is invoked only for score, wicket, overs, and run-rate answer kinds. Live Gemini is unverified. |
| Persistent innings summary job | Computes a summary and exactly three highlights after an innings ends, then upserts it. | No read/write API route | No event published | Internal backend job | Partially exposed: stored in MongoDB, but no API or frontend screen retrieves it. |

All API paths above are mounted both under `/api` and legacy unprefixed `/auth` and `/matches` paths. The frontend uses both styles: its API client calls legacy `/matches` routes for most match operations and `/api/auth/me` for account recovery. Health is available in both forms.

## Request and response contracts

| Method and path | Request | Success response / behavior | Data stores / notes |
|---|---|---|---|
| `GET /api/health` | None | `200 {"status":"ok"}` | No database check is performed. |
| `POST /api/auth/signup` | `{ "name": string, "email": string, "password": string }` | `201 { token, user: { _id, name, email, role } }`; role is `fan` | MongoDB `User`; password bcrypt hash, never returned. Name 1–80 chars; password 8–72 bytes. |
| `POST /api/auth/login` | `{ "email": string, "password": string }` | `200 { token, user: { _id, name, email, role } }` | Reads MongoDB user and bcrypt hash. |
| `GET /api/auth/me` | `Authorization: Bearer <JWT>` | `{ user: { _id, name, email, role } }` | JWT verified, then current user/role loaded from MongoDB. |
| `GET /api/matches` | None | Array of persisted match documents with derived ids/team/target fields | MongoDB `Match`. It returns current roster/player/score state as stored. |
| `GET /api/matches/:id/balls` | `since` nonnegative safe integer; optional `limit` 1–500 | `{ balls: [...] }`, ascending by `seq`, each `seq > since` | MongoDB `Ball`; match must exist. |
| `GET /api/matches/:id/scorecard` | None | `{ matchId, lastSeq, scorecards: [...] }` | MongoDB aggregation over `Ball`, plus current/innings match state. |
| `POST /api/matches/:id/simulate` | No body required | `201` delivery result containing `ball` and `score`; may include `completedOver` and/or `completedInnings` | Admin JWT; generated ball is passed through the normal Mongo transaction and then broadcast. |
| `PUT /api/matches/:id/teams` | `{ "teamA": string, "teamB": string }` | `{ matchId, teamA, teamB }` | Admin JWT; MongoDB update only if live, innings 1, seq/score zero and no innings score history. |
| `PUT /api/matches/:id/lineup/:innings` | `{ "battingOrder": string[], "bowlingOrder": string[] }` | `{ matchId, innings, battingOrder, bowlingOrder }` | Admin JWT; MongoDB `inningsRosters`; 2–11 unique batters, 1–11 unique bowlers before the format-specific minimum check. |
| `POST /api/matches/:id/predictions` | `{ "innings": positive integer, "over": positive integer, "bucket": "0-5" | "6-10" | "11+" }` | `201` persisted prediction document | Fan JWT; transaction reads/locks match revision, then creates MongoDB prediction. |
| `GET /api/matches/:id/predictions/me` | Fan JWT | `{ predictions: [{ id, matchId, innings, over, bucket, points, actualRuns, scoredAt, createdAt }] }` | MongoDB `Prediction`. |
| `GET /api/matches/:id/leaderboard` | None | `{ leaderboard: [{ rank, name, points, totalPredictions, completedPredictions, correctPredictions, accuracy }] }` | MongoDB aggregation and user lookup. `accuracy` is null until a prediction is scored. |
| `GET /api/matches/:id/chat` | Optional `limit` 1–100 (default 40) | `{ chats: [{ id, userId, name, matchId, text, createdAt }] }` | MongoDB `Chat` populated from `User`. Public read. |
| `POST /api/matches/:id/chat` | `{ "text": string }`, 1–280 trimmed chars | `201 { chat: { id, userId, name, matchId, text, createdAt } }` | Fan JWT; limiter then Gemini moderation then MongoDB save then local/Redis broadcast. |
| `POST /api/matches/:id/ask` | `{ "question": string }`, 1–500 chars | `{ answer: string }` | Public; reads MongoDB `Match` and `Ball`; optionally calls Gemini for a supported subset. |

Malformed request data normally returns `422` with `{ error: { code, message } }`; invalid ids/query values return `400`, missing match returns `404`, failed auth returns `401`, wrong role returns `403`, conflicts/locks return `409`, provider/rate limiter unavailability returns `503`. Unexpected exceptions are converted to a generic `500 INTERNAL_ERROR` response.

## Frontend-relevant backend capabilities

| Frontend screen/flow | Backend calls or events | Current connection |
|---|---|---|
| Login/signup | `POST /auth/login`, `POST /auth/signup`; subsequent `GET /api/auth/me` | Connected. Token and public user are stored client-side; `/me` refreshes/validates them. |
| Match centre/scoreboard | `GET /matches`; WebSocket state/ball events | Connected. Initial state and live score are rendered. |
| Ball-by-ball | `GET /matches/:id/balls`; `ball` plus `commentary` WS updates | Connected. Fetches recent history and consumes updates. |
| Full scorecard and partnerships | `GET /matches/:id/scorecard`; local scorecard projection on `ball` events | Connected. Bowling figures and partnerships appear when source data supports them. |
| Predictions | `POST /matches/:id/predictions`, `GET /matches/:id/predictions/me`; refresh at over boundaries | Connected. Current prediction, lock/result/points and recent predictions are displayed. |
| Leaderboard | `GET /matches/:id/leaderboard`, `leaderboard` event | Connected. |
| Fan chat | `GET /matches/:id/chat`, `POST /matches/:id/chat`, `chat` event | Connected. History is fetched on load and duplicate events are filtered by message id. |
| Ask the Match | `POST /matches/:id/ask` | Connected. |
| Admin dashboard | `GET /api/matches`, `PUT /api/matches/demo/teams`, `PUT /api/matches/demo/lineup/:innings`, `POST /api/matches/demo/simulate` | Connected. Client route hides page from non-admins; backend independently enforces authorization. |
| Simulator start/stop | No API exists | Not connected; the page can request one delivery, but the automatic simulator is started/stopped by backend lifecycle/Redis lease, not by an admin button. |

## WebSocket protocol

The server accepts either `/ws?matchId=<id>&since=<seq>` or `/ws/matches/<id>?since=<seq>`. The client must negotiate subprotocol `krikbuzz-live` and exactly one `bearer.<JWT>` protocol. The JWT is verified and the account is looked up in MongoDB; only a current `fan` may subscribe. Invalid, expired, missing-user and admin tokens are rejected. Client messages close the read-only feed.

| Event type | Payload (principal fields) | Source |
|---|---|---|
| `state` | `{ type, score }` | Server's current `scoreSnapshot`; sent only when `since` is absent. |
| `ball` | `seq`, innings/over/ball, batter/bowler, batterRuns/runs/extras/isLegal, wicket/dismissedBatter, commentary, createdAt, score | Persisted ball after transaction commit. `score.wickets` is the innings total; event `wickets` is 1 for this ball or 0. |
| `commentary` | `{ type, seq, commentary }` | Async Gemini replacement after it is saved. Existing template remains on provider failure. |
| `chat` | `{ type, chat }` | A moderated message after MongoDB persistence. |
| `leaderboard` | `{ type, leaderboard }` | Built after an over completes and prediction points are scored. |
| `error` | `{ type, error: { code, message } }` | Replay/feed failure before close. |

Replay subscribes/buffers before querying MongoDB, sends history in sequence order, repairs gaps from persisted balls, de-duplicates already sent sequence ids, drains buffered live events, and then switches to live mode. A connection without `since` receives one score snapshot and only future buffered/live balls. Backpressure closes a client once its queued output exceeds 256 KiB; replay buffering is capped at 10,000 events. A 30-second ping/pong heartbeat removes dead connections. Redis bridges the same events between instances when configured; MongoDB, not Redis, is replay authority.

## Models and persistence

There is no separate controller directory: request/controller logic lives in `backend/routes/auth.js` and `backend/routes/matches.js`.

| Model | Schema responsibility | Important indexes/constraints |
|---|---|---|
| `backend/models/user.js` — `User` | Name, unique lowercase email, hidden password hash, `fan`/`admin` role, timestamps. | Unique email. Password is excluded from normal queries. |
| `backend/models/match.js` — `Match` | Team names/ids; live/complete state; innings/overs; batting/bowling orders by innings; striker/non-striker, dismissed list, active bowler; current/completed partnerships; innings score summaries; result; current score; atomic sequence and prediction lock/revision. | Unique matchId. Embedded roster, state and score arrays. |
| `backend/models/ball.js` — `Ball` | Immutable delivery facts, extras, player names, wicket/dismissed batter, commentary and score snapshot. | Unique `{ matchId, seq }`; compound match/innings/seq index. |
| `backend/models/prediction.js` — `Prediction` | User/match/innings/over bucket, points, actual runs and scoredAt. | Unique user/match/innings/over; match/innings/over/scoredAt index. |
| `backend/models/chat.js` — `Chat` | User reference, match, bounded text and creation timestamp. | User and match indexes; match/createdAt index. |
| `backend/models/summary.js` — `Summary` | Internal summary text and exactly three highlights per innings. | Unique match/innings. No API exposes it. |

## Internal modules and business logic

| File | Implemented responsibility |
|---|---|
| `backend/app.js` | Loads project `.env`, sets Helmet/CORS/JSON body limit, mounts both legacy and `/api` routes, health endpoints, not-found and generic error middleware. |
| `backend/server.js` | Validates config, connects Mongoose, ensures demo record, starts Redis bridge if configured, HTTP/WS server, simulator (Redis-leased in configured mode), and graceful signal shutdown. |
| `backend/config/env.js` | Requires Mongo URI/JWT secret, enforces at least 32-byte JWT secret, requires client origin and Redis URL in production, returns port/runtime config. |
| `backend/middleware/authenticate.js` | Verifies Bearer JWT, reloads account/role from DB, attaches public identity; `requireRole` returns 401/403. |
| `backend/services/errors.js` | AppError and stable JSON error envelope. |
| `backend/services/scoring.js` | Delivery totals/legality, over coordinate, run rate, team id, batter/strike/dismissal/partnership state, bowler assignment, innings transition and regular-match result/snapshot. |
| `backend/services/deliveries.js` | Validates extras/dismissals/commentary and lineup, transactionally computes state, CAS increments sequence, inserts ball, scores predictions; only after transaction publishes ball and schedules commentary/summary. |
| `backend/services/demoMatch.js` | Idempotent upsert for id `demo`, Australia/India zero-score defaults on insert, `inningsLimit: 0`; does not overwrite existing team/history or revive complete status. |
| `backend/services/simulator.js` | Generates generic delivery outcome distributions and runs demo delivery loop at 1.5-second default interval; waits on missing/invalid roster rather than creating player names. |
| `backend/services/simulatorCoordinator.js` | Redis NX/PX lease with unique ownership token, renewal, watchdog and release; stops local simulator on lease loss. |
| `backend/services/matchEvents.js` | In-process per-match subscriptions plus local observers; remote delivery path does not echo to Redis observer. |
| `backend/services/redisEvents.js` | Redis Pub/Sub publisher/subscriber bridge for local match events; resubscribes on ready and closes clients at shutdown. |
| `backend/services/predictions.js` | Bucket validation, transactional locking/creation, 10/3/0 exact/adjacent/outside scoring and Mongo aggregation leaderboard with accuracy/tie ranks. |
| `backend/services/chatRateLimiter.js` | In-memory sliding-window limiter in single-process mode; Redis sorted-set sliding window in configured multi-instance mode. Redis limiter failures return 503, not an unbounded fallback. |
| `backend/services/moderation.js` | Gemini JSON classifier with timeout; missing credentials, bad response, HTTP/network failure all fail closed with 503. |
| `backend/services/chat.js` | Validates text/match id; consumes rate limit, moderates, checks match, stores, then broadcasts. |
| `backend/services/gemini.js` | Gemini REST call with model/key from environment, timeout and text extraction. |
| `backend/services/commentary.js` | Constructs delivery-only prompt and serial async queue; persists generated line before WS publish; template survives failure/queue overflow. |
| `backend/services/askMatch.js` | Classifies supported questions, calculates facts using match and ball Mongo data, refuses unknown/unsupported player requests, checks numeric claims in Gemini answer and falls back to deterministic answer. |
| `backend/services/scorecards.js` | Mongo aggregation to compute totals, extras, batter figures, dismissal, not-out, fall of wickets, bowler overs/maidens/runs/wickets/economy; joins persisted partnership state from Match. |
| `backend/services/inningsSummary.js` | Deterministically computes summary and exactly three highlights from persisted innings balls and upserts once; not exposed by API. |
| `backend/scripts/seedAdmin.js` | Validates ADMIN_NAME/EMAIL/PASSWORD, hashes password, creates admin idempotently, refuses to promote a fan account. |

## Cricket lifecycle behavior and limits

- Wides/no-balls add configured extras and are illegal; byes/leg-byes are legal. A delivery cannot mix wide/no-ball, wide batter runs or bye types, or bye runs with batter runs. Supported wicket strings: bowled, caught, lbw, run out, stumped; no-ball permits only run out; wide permits run out or stumped. Only a run out may dismiss the non-striker.
- Deliveries resolve actual configured striker and active bowler, persist identities, rotate strike based on physical runs and completed-over change, remove a dismissed batter and insert next eligible batting-order name. A 20-over innings requires five configured bowlers, never bowls the same bowler in consecutive overs and caps a bowler at four completed overs based on stored ball assignments. Other over limits use deterministic rotation without applying the T20 quota.
- A normal match defaults to two innings; innings ends at its over limit or ten wickets; final match state/result persists and rejects later balls. `demo` uses `inningsLimit: 0`; it continues across innings and reuses saved roster 1 for odd and roster 2 for even innings unless an exact future innings roster is configured. Sequence remains increasing across innings/restarts.
- Scorecard data is calculated at read time from Ball documents and match state. Historical records that lack bowler/dismissal/player data remain incomplete; the system does not backfill identities. Maidens are counted only when stored per-over deliveries show exactly six legal balls and zero bowler-conceded runs.
- The simulator's *outcomes* are stochastic synthetic demo events, not historical match data. Player identities come only from the configured XI. The simulator is not an official scoring feed. Without Redis, each backend process starts its own demo loop; multi-instance use requires configured Redis (and production startup requires `REDIS_URL`).

## Authorization, security and errors

- Public: health, match list, ball history, scorecard, leaderboard, chat history, Ask Match, signup/login.
- Fan only: prediction write/recovery and chat send; WebSocket feed requires a valid current database-backed fan account.
- Admin only: one-delivery simulate, pre-delivery team configuration, current/next lineup save. Public signup never creates admins; admin creation is by seed script.
- Helmet is applied, `X-Powered-By` disabled, CORS is limited to configured `CLIENT_URL`, JSON body limit is 16 KiB, match ids/query ranges and payload fields are validated, unexpected error details are hidden. JWTs are not accepted in WS URLs; they are carried in the negotiated subprotocol. WebSocket origin is rejected when an Origin header is present and mismatches configured origin.
- Chat has a five-message/ten-second per-user limiter; it is shared between backend instances only with Redis configured. Signup/login and general read/Ask endpoints do not have an app-level rate limiter in the inspected code. There is no admin user-management, manual moderation queue, match CRUD API, simulator scheduler API, or summary retrieval endpoint. Oversized JSON body-parser errors are not explicitly mapped to HTTP 413 and may be returned as generic 500 errors.

## Features not connected to a frontend/API

- Persisted innings summaries are internal-only: no `GET /summary`/summary route or WS summary event exists.
- There is no manual background simulator start/stop or scheduler-status API. `/simulate` requests one delivery; automatic loop starts with the server and is coordinated by Redis only when `REDIS_URL` is configured.
- No admin user management, manual chat moderation interface, match creation/editing, or deletion endpoints exist.
- Legacy unprefixed aliases are supported by Express but are compatibility routes, not separate product screens.

## Evidence and verification boundary

Automated coverage lives in `backend/tests/{auth,chat,health,matches,predictions,scorecards,seedAdmin,webSocket,redis,ai,liveSocketClient}.test.js`. The most recent recorded complete run was 81/81 tests; it includes in-process/fake Redis tests and a 50-authenticated-client WebSocket test. A separate disposable local replica-set API integration verified admin login, both roster writes/reads, restart persistence, persisted player identities and simulator resume. It did not access configured Atlas. Live Redis two-instance propagation, live Gemini, configured Atlas, deployment, and browser accessibility remain unverified. A local 50-client test does not establish production or 100,000-client capacity.
