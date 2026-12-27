# API documentation

Base path: `/api`. JSON error responses have an `error` object with a stable code and message. Tokens are sent as `Authorization: Bearer <JWT>`; never place a token in a URL.

## Health and auth

| Method and path | Access | Behavior |
|---|---|---|
| `GET /api/health` | Public | Exactly `{ "status": "ok" }`. |
| `POST /api/auth/signup` | Public | Creates a fan account. Body: `{ "name", "email", "password" }`. |
| `POST /api/auth/login` | Public | Body: `{ "email", "password" }`; returns token and public user including `_id`. |
| `GET /api/auth/me` | Authenticated | Returns the authenticated public user. |

## Matches

| Method and path | Access | Behavior |
|---|---|---|
| `GET /api/matches` | Public | Current persisted match snapshots. |
| `GET /api/matches/:id/balls?since=0&limit=100` | Public | Ascending persisted deliveries with `seq > since`; optional `limit` is 1–500. |
| `GET /api/matches/:id/scorecard` | Public | Innings, extras, batting, dismissal/not-out, fall-of-wicket, available bowling, and partnership figures derived from persisted records. Unavailable historical fields remain absent or empty. |
| `POST /api/matches/:id/simulate` | Admin | Requests one simulator delivery. Requires a configured real batter roster. |
| `PUT /api/matches/:id/teams` | Admin | Sets two distinct team names only while the match is pristine, before delivery one. It returns `409 MATCH_HAS_HISTORY` rather than relabeling old deliveries. |
| `PUT /api/matches/:id/lineup/:innings` | Admin | Saves unique batting and bowling names for the current or next live innings. Current active and dismissed batter state must be preserved. |
| `POST /api/matches/:id/predictions` | Fan | Body: `{ "innings", "over", "bucket" }`; one prediction per fan/match/innings/over. |
| `GET /api/matches/:id/predictions/me` | Fan | Recovers that fan’s persisted predictions, lock/result and points fields. |
| `GET /api/matches/:id/leaderboard` | Public | Ranked prediction points derived from persisted predictions. |
| `GET /api/matches/:id/chat?limit=100` | Public | Recent persisted and populated chat history. |
| `POST /api/matches/:id/chat` | Fan | Body: `{ "text" }`; validates, limits, moderates, persists, then broadcasts. |
| `POST /api/matches/:id/ask` | Public | Body: `{ "question" }`; returns a grounded answer or refusal. |

## Example requests

```http
GET /api/matches/demo/balls?since=40&limit=100
```

```http
POST /api/matches/demo/predictions
Authorization: Bearer <fan-token>
Content-Type: application/json

{"innings":1,"over":4,"bucket":"6-10"}
```

```http
PUT /api/matches/demo/teams
Authorization: Bearer <admin-token>
Content-Type: application/json

{"teamA":"Australia","teamB":"India"}
```

```http
PUT /api/matches/demo/lineup/2
Authorization: Bearer <admin-token>
Content-Type: application/json

{"battingOrder":["confirmed batter 1","confirmed batter 2"],"bowlingOrder":["confirmed bowler 1","confirmed bowler 2","confirmed bowler 3","confirmed bowler 4","confirmed bowler 5"]}
```

The names above are placeholders for API shape documentation, not configured demo players. A 20-over innings requires at least five distinct configured bowlers. For the verified reference lineup, use the walkthrough. API route behavior is covered by backend tests. A disposable local MongoDB replica-set run verified lineup save/read, restart persistence and simulator resume; the configured Atlas database was not accessed.
