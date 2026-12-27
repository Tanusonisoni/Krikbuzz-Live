# Evaluation walkthrough

## Reference India vs Australia T20 XI

For a concrete, verified reference, use the 1st T20I at Visakhapatnam on 23 November 2023. Australia batted first. The playing XIs are documented by [Business Standard](https://www.business-standard.com/amp/cricket/news/india-vs-australia-1st-t20-playing-11-live-match-time-live-streaming-123112200529_1.html) and [Cricbuzz](https://www.cricbuzz.com/cricket-match-squads/82441/india-vs-australia-1st-t20i); the match identity/result is in the [BCCI match centre](https://www.bcci.tv/matches/cbf53eaa-b69d-40eb-8174-5fb84ba66bc7/india-vs-australia). The opening pairs were Steve Smith / Matthew Short for Australia and Yashasvi Jaiswal / Ruturaj Gaikwad for India; [Mint’s match coverage](https://www.livemint.com/sports/cricket-news/india-vs-australia-live-score-updates-1st-t20-cricket-match-23-nov-2023-ind-vs-aus-gaikwad-suryakumar-axar-ishan-warner-11700727752267-page-2.html) identifies the Indian openers. No historical score or event is loaded into the live demo.

Australia batting order:

```text
Steven Smith
Matthew Short
Josh Inglis
Aaron Hardie
Marcus Stoinis
Tim David
Matthew Wade
Sean Abbott
Nathan Ellis
Jason Behrendorff
Tanveer Sangha
```

India batting order:

```text
Yashasvi Jaiswal
Ruturaj Gaikwad
Ishan Kishan
Suryakumar Yadav
Tilak Varma
Rinku Singh
Axar Patel
Ravi Bishnoi
Arshdeep Singh
Mukesh Kumar
Prasidh Krishna
```

Configure bowling orders from the opposing XI’s bowling-capable players. The existing simulator advances through the configured order round-robin by over; it does not reproduce a historical over-by-over bowling plan or enforce a bowler’s four-over T20 limit. That is a documented simulator limitation.

The admin interface can save the current and next innings. The endpoint is admin-authorized:

```powershell
$headers = @{ Authorization = "Bearer $env:ADMIN_TOKEN" }
$aus = @{
  battingOrder = @('Steven Smith','Matthew Short','Josh Inglis','Aaron Hardie','Marcus Stoinis','Tim David','Matthew Wade','Sean Abbott','Nathan Ellis','Jason Behrendorff','Tanveer Sangha')
  bowlingOrder = @('Arshdeep Singh','Prasidh Krishna','Mukesh Kumar','Ravi Bishnoi','Axar Patel')
} | ConvertTo-Json -Depth 4
Invoke-RestMethod -Method Put -Uri 'http://localhost:3000/api/matches/demo/lineup/1' -Headers $headers -ContentType 'application/json' -Body $aus
$india = @{
  battingOrder = @('Yashasvi Jaiswal','Ruturaj Gaikwad','Ishan Kishan','Suryakumar Yadav','Tilak Varma','Rinku Singh','Axar Patel','Ravi Bishnoi','Arshdeep Singh','Mukesh Kumar','Prasidh Krishna')
  bowlingOrder = @('Marcus Stoinis','Jason Behrendorff','Nathan Ellis','Tanveer Sangha','Matthew Short','Sean Abbott')
} | ConvertTo-Json -Depth 4
Invoke-RestMethod -Method Put -Uri 'http://localhost:3000/api/matches/demo/lineup/2' -Headers $headers -ContentType 'application/json' -Body $india
```

**This environment did not have MongoDB, Redis, or the API listening. These commands were not run and the roster was not persisted.** Do not claim the demo is configured until both calls have succeeded against the intended local demo database and `GET /api/matches` shows the two `inningsRosters` entries. Fresh demo-match inserts now use Australia and India with a zero score. An existing persisted demo retains its current team metadata; it is not automatically relabeled because that could misattribute old deliveries.

## Evaluation topics

1. **Reconnect:** a fan connects with the last contiguous sequence in `since`; MongoDB replay supplies missed balls and the subscribed buffer carries later live events. See [WebSocket documentation](WEBSOCKET_DOCUMENTATION.md).
2. **Grounded AI statistics:** Ask the Match computes facts from MongoDB match and ball records. Gemini may phrase supported facts but is not the official statistics source. Unsupported questions are refused.
3. **100,000 fans:** socket memory and per-socket fan-out are expected to saturate before simple MongoDB reads. Redis Pub/Sub is broadcast, not durable; replay read spikes and backpressure are key risks.
4. **Redis instances:** a Redis event bridge forwards committed events between local instance buses; an expiring lease elects one simulator leader. Unit tests use injected clients; real two-instance verification is pending.
5. **Predictions:** a unique user/match/innings/over index and match revision compare-and-set prevent duplicate/racing writes. Completed-over scoring is idempotent and persisted.
6. **Chat moderation:** authentication, validation, rate limiting, moderation, persistence, then broadcast. Moderation provider failure is fail-closed; no unmoderated message is stored or broadcast.
7. **Admin simulator:** an admin can request one delivery and configure current/next innings rosters. Fans are rejected by role middleware. The background simulator runs under the Redis lease when configured.

## Demo APIs

```http
GET /api/health
GET /api/matches
GET /api/matches/demo/scorecard
GET /api/matches/demo/balls?since=0&limit=100
POST /api/matches/demo/simulate
Authorization: Bearer <admin-token>
```

Use only a disposable local database for evaluation because simulator requests create persisted deliveries.
