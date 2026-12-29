# Krikbuzz Live

Krikbuzz Live is a mobile-first cricket match centre. MongoDB stores match state
and deliveries, a native `ws` feed delivers updates, Redis coordinates simulator
leadership and cross-instance broadcast, and Gemini is used by backend-only AI
features.

## Local development

Requirements: Node.js 20 or newer, MongoDB, and (for multi-instance behavior)
Redis.

```sh
cp .env.example .env
# Set MONGODB_URI and a random JWT_SECRET of at least 32 bytes.
npm ci --prefix backend
npm ci --prefix frontend
npm run dev --prefix backend
npm run dev --prefix frontend
```

The backend reads the project-root `.env` even when launched with
`npm run dev --prefix backend`. MongoDB must be a replica set because delivery
scoring uses transactions. For local development, a single-node replica set is
enough; otherwise use an Atlas replica-set URI. Redis is optional for one local
backend process.

If using local MongoDB, start a one-node replica set once (the data directory
is ignored by Git), then initialize it once:

```sh
mkdir -p .local-mongo
mongod --dbpath .local-mongo --bind_ip 127.0.0.1 --port 27018 --replSet rs0 --fork --logpath /tmp/krikbuzz-mongo.log
mongosh 'mongodb://127.0.0.1:27018/admin?directConnection=true' --eval "rs.initiate({_id:'rs0',members:[{_id:0,host:'127.0.0.1:27018'}]})"
```

Set `MONGODB_URI=mongodb://127.0.0.1:27018/krikbuzz_live?replicaSet=rs0` in
the project-root `.env` for this local setup. The backend’s startup error names
the required variables if `.env` is missing or incomplete.

The frontend runs at `http://localhost:5173`; the API defaults to
`http://localhost:3000`. Set `VITE_API_URL` to the API origin before a
production frontend build. The Vite build fails if this value is missing, so a
deployed client cannot silently point back to localhost. `GEMINI_API_KEY` and
`GEMINI_MODEL` enable Gemini features; without them, delivery commentary stays
on the persisted template. By default, chat returns 503 if Gemini is unavailable.
Set `CHAT_MODERATION_FALLBACK=local` to run a limited English and Hindi
keyword filter during outages or missing configuration. It can miss contextual
abuse and can flag harmless text. Gemini rejections still block the message. The
backend requires `MONGODB_URI` and `JWT_SECRET`; production also requires
`CLIENT_URL` and `REDIS_URL`.

Run the tests and frontend production build:

```sh
npm test --prefix backend
VITE_API_URL=http://localhost:3000 npm run build --prefix frontend
```

## Admin account

Set `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `MONGODB_URI` in the
environment, then run:

```sh
npm run seed:admin --prefix backend
```

The seed creates an admin with a bcrypt password hash. It is repeatable for an
existing admin and refuses to promote a fan account. Public signup continues to
create fan accounts only. Never commit `.env` or production secrets.

## API and live feed

- `GET /api/health` returns `{"status":"ok"}`.
- `POST /api/auth/signup` and `POST /api/auth/login` return a JWT and public user.
- `GET /api/matches` includes the `demo` match; `GET /api/matches/:id/balls?since=N`
  returns ascending deliveries with `seq > N`.
- Fan-only endpoints: `POST /api/matches/:id/predictions`,
  `POST /api/matches/:id/chat`. `GET /api/matches/:id/leaderboard` and
  `POST /api/matches/:id/ask` are available without a session.
- `POST /api/matches/:id/simulate`, `PUT /api/matches/:id/teams`, and
  `PUT /api/matches/:id/lineup/:innings` require an admin token. Team changes
  are accepted only before the first delivery. A 20-over innings needs at
  least five configured bowlers; no player identities are generated.
- WebSocket endpoint: `/ws/matches/:id?since=N`. Production clients must use
  `wss://` through the HTTPS API origin.

### Replay and reconnect

On a connection with `since`, the server subscribes and buffers live events
before reading MongoDB history. It sends persisted balls after that sequence in
ascending order, repairs a sequence gap from MongoDB, drains buffered events
while skipping any sequence already sent, then switches to live delivery. If
`since` is omitted, it sends one current score snapshot and then buffered/live
deliveries without dumping old history. The browser client keeps the latest
ball sequence, rejects duplicates, and reconnects with exponential backoff from
that cursor. After a gap it reconnects so the server can replay the missing
range. Commentary, chat, and leaderboard updates use separate message types;
commentary does not consume a delivery sequence.

MongoDB is the source of truth. A delivery and its score update commit before
the event is broadcast. Redis is used for cross-instance Pub/Sub, shared chat
rate limiting, and an expiring simulator lease; Redis is not the score or ball
history store.

### Grounded AI

Gemini runs only in backend services. Commentary prompts contain facts from the
persisted delivery and save the generated line before a commentary update is
published. The base template is stored with every delivery, so Gemini latency
does not hold up the ball feed. Ask the Match derives score, wickets, overs,
run rate, and top scorer from MongoDB; unsupported questions are refused, and
generated numeric claims are checked against those facts before returning.
Gemini is optional and no live Gemini credentials are included in this repo.

## Deployment

The repo includes a Vercel SPA rewrite in `frontend/vercel.json` and a Render
Blueprint in `render.yaml`. Deployment has not been run from this workspace;
the provider accounts and production secrets were not supplied.

### Frontend on Vercel

Create a Vercel project with the project root set to `frontend`. Use the Vite
build command `npm ci && npm run build` and output directory `dist`. Set
`VITE_API_URL` to the full HTTPS origin of the deployed API before the first
build. Vercel serves the SPA rewrite for client-side routes.

### API on Render

Create the Blueprint from `render.yaml`. It selects Render's paid `starter`
compute for the API, sets `/health` as its health check, and leaves database,
Redis, client origin, and Gemini values for secure entry in Render. Configure:

- `MONGODB_URI`: MongoDB Atlas connection string with network access for Render.
- `REDIS_URL`: reachable Redis URL. Production startup requires it for the
  simulator lease and cross-instance delivery.
- `CLIENT_URL`: exact Vercel origin, with no path or trailing slash.
- `GEMINI_API_KEY` and `GEMINI_MODEL`: optional; set both to enable Gemini.
- `JWT_SECRET`: the Blueprint generates one. Keep it private and stable across
  restarts.

Render's [**Free** web services](https://render.com/docs/free) spin down after
15 minutes without inbound traffic. This app's demo simulator only sends
server-to-client updates, and WebSocket clients do not send application messages,
so that traffic does not
keep a free instance awake. Free compute cannot meet the always-running demo
requirement. The paid Render plan in the Blueprint avoids idle spin-down; a
provider restart can still restart the simulator, which resumes from MongoDB's
persisted sequence. Do not move the API to a short-lived function runtime: the
simulator and its lease need a continuously running process. The Vercel
frontend is static; the API remains on Render.

After deploy, check `GET /health`, create the admin using the seed command with
production environment access, then verify login, fan signup, `wss://` upgrade,
reconnect/replay, one prediction, and one chat message. Confirm the Render
service uses a paid non-sleeping compute plan before relying on continuous
simulation.

## 50-client WebSocket load test

`loadtest/locustfile.py` opens one WebSocket per Locust user, checks replay
against the HTTP history endpoint, and has one user trigger admin deliveries.
It prints `KRIKBUZZ_LOAD_RESULT` with trigger-to-client delivery p50/p95/max,
missing and duplicate message counts, and replay success. The latency starts
just before the admin simulation request and ends when each target client reads
that ball event.

Run against a deployed or locally running API with a seeded admin and enough
persisted demo balls to exercise replay:

```sh
python3 -m venv .venv
. .venv/bin/activate
pip install -r loadtest/requirements.txt
export ADMIN_EMAIL='admin@example.com'
export ADMIN_PASSWORD='your-admin-password'
export LOCUST_USERS=50
export LOCUST_ORIGIN='https://YOUR-FRONTEND.vercel.app' # exact CLIENT_URL allowed by the API
locust -f loadtest/locustfile.py --headless -H https://YOUR-API.onrender.com \
  -u 50 -r 50 --run-time 60s --csv loadtest/results
```

For a deployed API, set `LOCUST_ORIGIN` to the exact deployed frontend origin
configured as the backend's `CLIENT_URL`. Alternatively provide `ADMIN_TOKEN`
instead of email/password. A local run used 50 users at a 50-user-per-second
spawn rate for 20 seconds against one API process and a temporary single-node
MongoDB replica set. It produced 450 delivery/client latency samples: p50
**23.50 ms**, p95 **30.74 ms**, maximum **34.50 ms**; **0 missing**, **0
duplicate** delivery messages; replay succeeded for **50/50 clients**. All
measured deliveries reached all connected clients within one second in this
local run. This run had no Redis and does not verify multi-instance fan-out or
a cloud deployment. Do not use the Locust driver against production data
without intending to create simulated balls.

## Evaluation documents

- [Architecture](docs/ARCHITECTURE.md)
- [API documentation](docs/API_DOCUMENTATION.md)
- [WebSocket replay and reconnect](docs/WEBSOCKET_DOCUMENTATION.md)
- [Test report and service-dependent checks](docs/TEST_REPORT.md)
- [Evaluation walkthrough and verified reference XI](docs/EVALUATION_WALKTHROUGH.md)
- [Final submission audit](docs/FINAL_SUBMISSION_AUDIT.md)

## Scaling note: 100,000 fans

At 100,000 connected fans, WebSocket fan-out and per-instance socket memory
will fail before MongoDB reads for ordinary reconnects are likely to be the
only bottleneck. The current service serializes each event to each local socket
and Redis Pub/Sub broadcasts each event to every API instance. Redis Pub/Sub
does not provide per-client durable delivery; MongoDB replay repairs gaps but
large reconnect bursts can become expensive. The first practical steps are a
load-tested horizontal API tier, partitioned/managed realtime fan-out, Redis
capacity and channel sharding, backpressure monitoring, and replay throttling.
The 50-client target has only been measured in a single-instance local run, so
this is an architectural risk assessment rather than a 100,000-client benchmark
claim. A disposable local MongoDB replica-set API integration verified admin
login, saving/retrieving both XI rosters, backend restart persistence, and
simulator resumption. It did not access the configured Atlas database. The
saved first and second innings rosters recur for odd/even innings in the
perpetual demo unless an exact future innings roster is set.

## Verification checklist

Results below are from repository tests/builds run in this workspace unless
marked manual or not run. Test names refer to the files in `backend/tests/`.

| Requirement | Evidence / check | Result |
| --- | --- | --- |
| Health contract | `health.test.js` exact JSON assertion | PASS |
| Signup/login, password hash, public signup role, JWT role check | `auth.test.js` | PASS |
| Admin seed hash/idempotency/refuses fan promotion | `seedAdmin.test.js` | PASS |
| Demo match and ascending `seq > since` history | `matches.test.js` | PASS |
| MongoDB demo-match upsert and API startup | Disposable local replica set; admin login, roster save/read, backend restart, delivery identity and simulator resume integration | PASS locally; configured Atlas pending |
| Extras, legal balls, overs, run rate, innings rollover, sequence persistence | `matches.test.js` scoring and delivery tests | PASS |
| Simulator output, repeat interval and stop | `matches.test.js` | PASS |
| Persistent striker/non-striker rotation, dismissal handling, active bowler rotation, T20 quota and innings roster changes | `matches.test.js` lifecycle tests; admin-only lineup API/UI; disposable MongoDB restart integration | PASS for configured roster behavior; existing history is not relabeled |
| Batting dismissals, persisted bowling figures and completed partnerships | `scorecards.test.js`, persisted match/ball projection | PASS for available persisted data; old records without player identities remain incomplete |
| Ask the Match partnership answer/refusal | `ai.test.js` persisted partnership facts | PASS for available persisted match data; unsupported or missing data is refused |
| Admin simulator control, lineup configuration and role authorization | Admin page reads status, changes pre-delivery team names, configures lineups and calls protected simulate endpoint; tests and local API integration | PASS |
| Prediction lock, duplicate, all bucket scores, idempotent scoring and leaderboard | `predictions.test.js` | PASS |
| Chat validation, rate limit, moderation fallback, persist-before-broadcast, fan role | `chat.test.js` | PASS |
| WebSocket replay/live interleaving, gap repair, order, de-duplication and state-only connect | `webSocket.test.js`, `liveSocketClient.test.js` | PASS |
| Redis Pub/Sub bridge and simulator lease handoff/loss | `redis.test.js` with injected Redis clients | PASS in unit tests; live two-instance check BLOCKED/PENDING |
| AI prompt grounding, numeric validation, refusal, async commentary fallback, summary | `ai.test.js` with injected generators/models | PASS (no live Gemini/MongoDB run) |
| Frontend compile and production bundle | `VITE_API_URL=https://api.example.test npm run build --prefix frontend` | PASS (108 modules) |
| Dependency advisories | `npm audit` in frontend | PASS, 0 known vulnerabilities at check time |
| Locust harness imports and registers a user class | `locust -f loadtest/locustfile.py --list` with Locust 2.48.0 | PASS |
| Keyboard/accessibility and live status UI | Source includes labels, focus-visible styles, and polite status regions | BLOCKED/PENDING browser review |
| 50-client load target (p50/p95/max, missing/duplicate, replay) | 20-second Locust run; 450 delivery/client samples | PASS locally: p50 23.50 ms, p95 30.74 ms, max 34.50 ms; 0 missing, 0 duplicate; replay 50/50 |
| Render/Vercel deployment and non-sleeping runtime | Blueprint/config review only | BLOCKED/PENDING; not deployed |

The reference XI and setup commands are documented in the evaluation walkthrough. Both rosters were saved and retrieved through the admin API against a disposable local MongoDB replica set; backend restart persistence and simulator resumption passed. The configured Atlas database was not accessed. Historical records cannot gain bowling or partnership details that were never stored. Live two-instance Redis, configured Atlas, live Gemini, browser accessibility, and deployment smoke checks remain BLOCKED/PENDING until tested against those services. The 50-client test result above is local only. No service has been published.
