# Architecture

## Runtime

- `backend/server.js` validates configuration, connects Mongoose, upserts the `demo` match, starts the HTTP/WebSocket server, and starts the Redis simulator coordinator when `REDIS_URL` is configured.
- Express routes live under `/api`; Mongoose is the source of truth for users, matches, deliveries, predictions, and chat.
- `backend/services/deliveries.js` validates a delivery and uses a MongoDB transaction plus a `lastSeq` compare-and-set to persist match state and a uniquely sequenced ball. It publishes only after the transaction commits.
- `backend/services/scoring.js` owns extras, legal-ball, innings, batter/bowler, and partnership state transitions.
- For 20-over innings, the delivery service requires at least five unique configured bowlers, keeps one bowler through the over, and derives completed overs per bowler from persisted balls before choosing the next eligible name. It skips consecutive overs and enforces four overs per bowler. Non-20-over innings keep deterministic no-consecutive-over rotation without imposing the T20 quota. The perpetual demo alternates 20-over innings; its bowling quota resets for each innings.
- `backend/services/scorecards.js` aggregates persisted balls. Match-level partnership state is persisted because it is updated in the same delivery transaction.
- The native `ws` service authenticates the fan, subscribes before history replay, buffers concurrent live events, repairs gaps, and de-duplicates by `seq`.
- Redis Pub/Sub carries persisted events between backend instances. An expiring Redis lease elects one simulator process. Redis is not score storage.
- Gemini is an optional backend provider. Official scores and Ask the Match facts come from MongoDB; generated text cannot replace computed statistics.
- The React/Vite client calls the `/api` routes and uses the WebSocket feed for live delivery state.

## Delivery transaction

1. Read live match state and current or configured innings roster in a transaction.
2. Resolve the persisted striker and bowler; reject deliveries when no real batter is configured.
3. Compute cricket score and player state.
4. Update match state only if `lastSeq` still matches, incrementing it atomically.
5. Insert the ball with the allocated sequence in the same transaction.
6. Commit, then publish to the local event bus / Redis bridge.

The unique `{ matchId, seq }` index is the final duplicate guard. Transactions require a MongoDB replica set. A disposable local replica set verified persisted lineup retrieval and simulator resume after restarting the backend; the configured Atlas database was not accessed.

## Current demo setup limitation

Fresh demo-match inserts use Australia as team A and India as team B, with zero score state. The source repository does not seed player names; the admin configures the current and next innings. Existing persisted demo records are not renamed automatically. An admin may set team names before the first delivery; after that, the endpoint refuses to relabel history. Real local API integration against a disposable one-node replica set verified admin login, both roster writes, restart persistence, and simulator resumption. The configured Atlas database was not accessed. The reference lineups and exact admin commands are in [EVALUATION_WALKTHROUGH.md](EVALUATION_WALKTHROUGH.md).

## Scaling

At 100,000 fans, per-process WebSocket memory and serialized per-socket fan-out are likely to saturate first. Redis Pub/Sub broadcasts to all API instances and does not provide durable per-client delivery. Reconnect replay depends on MongoDB and can create expensive read bursts. The 50-client result recorded in the README is a historical single-instance local measurement, not a 100,000-client benchmark or multi-instance Redis measurement.
