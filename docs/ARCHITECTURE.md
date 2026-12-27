# Architecture

## Runtime

- `backend/server.js` validates configuration, connects Mongoose, upserts the `demo` match, starts the HTTP/WebSocket server, and starts the Redis simulator coordinator when `REDIS_URL` is configured.
- Express routes live under `/api`; Mongoose is the source of truth for users, matches, deliveries, predictions, and chat.
- `backend/services/deliveries.js` validates a delivery and uses a MongoDB transaction plus a `lastSeq` compare-and-set to persist match state and a uniquely sequenced ball. It publishes only after the transaction commits.
- `backend/services/scoring.js` owns extras, legal-ball, innings, batter/bowler, and partnership state transitions.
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

The unique `{ matchId, seq }` index is the final duplicate guard. Transactions require a MongoDB replica set. Live MongoDB restart behavior was not re-run for this submission because no local server was listening and no external service was supplied.

## Current demo setup limitation

Fresh demo-match inserts use Australia as team A and India as team B, with zero score state. The source repository does not seed player names; the admin configures the current and next innings. Existing persisted demo records are not renamed automatically, because doing so could relabel historical records. The local MongoDB service was not running during this pass, so no persistent demo roster was written. The reference lineups and exact admin commands are in [EVALUATION_WALKTHROUGH.md](EVALUATION_WALKTHROUGH.md).

## Scaling

At 100,000 fans, per-process WebSocket memory and serialized per-socket fan-out are likely to saturate first. Redis Pub/Sub broadcasts to all API instances and does not provide durable per-client delivery. Reconnect replay depends on MongoDB and can create expensive read bursts. The 50-client result recorded in the README is a historical single-instance local measurement, not a 100,000-client benchmark or multi-instance Redis measurement.
