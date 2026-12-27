# WebSocket documentation

Endpoint: `ws(s)://<api-origin>/ws/matches/:matchId?since=<last-seq>` (the `/ws?matchId=...` form is also supported). A valid fan JWT is sent in the `bearer.<JWT>` WebSocket subprotocol alongside `krikbuzz-live`; tokens are not put in query strings. Missing, invalid, expired, deleted-user, and non-fan identities are rejected.

## Message types

- `state`: current persisted score snapshot when no replay cursor was provided.
- `ball`: persisted delivery with monotonically increasing per-match `seq`, player/delivery fields, and score snapshot.
- `commentary`: asynchronous commentary tied to a persisted delivery sequence.
- `chat`: a persisted moderated chat message.
- `leaderboard`: current persisted prediction points.
- `error`: a protocol or cursor error.

## Replay and reconnect

The server attaches the live subscription and buffers events before reading MongoDB history. It sends the persisted range after `since`, repairs sequence gaps, then drains buffered/future live events while skipping duplicate sequences. Clients reconnect using their last contiguous received `seq`; a gap causes a reconnect from the last contiguous cursor. The frontend client also rejects duplicate/out-of-order deliveries.

Example: after receiving sequence 42, reconnect to `/ws/matches/demo?since=42`. If balls 43–46 were missed, those persisted balls are replayed in order, followed by live ball 47. Service-level tests cover interleaving, gap repair, de-duplication, a disconnect/reconnect with two missed balls, and continued live delivery. Another test opens 50 authenticated local clients and checks ordered unique delivery within one second. These tests use local test fixtures; the API and MongoDB were not running for a new end-to-end Locust run in this environment. The historical Locust run is documented in the README.

Redis-enabled deployments publish each committed event to Redis Pub/Sub so other backend instances can forward it to their local sockets. Redis Pub/Sub itself is not durable; MongoDB replay repairs client gaps. Existing injected-client tests cover bridge and lease behavior, but a real two-instance Redis run remains pending.
