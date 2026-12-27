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

Configure bowling orders from the opposing XI’s bowling-capable players. The simulator selects bowlers deterministically from the configured order, skips the previous over's bowler, and enforces four overs per bowler when the innings limit is 20 overs. Wides and no-balls keep the assigned bowler and do not finish an over. For the perpetual demo, the five-bowler T20 quota is applied independently to each 20-over innings; saved innings 1 and 2 rosters recur for later odd and even demo innings unless an exact future innings roster is saved.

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

The backend team/lineup API was run against a disposable local one-node MongoDB replica set. Admin login, both lineup saves, lineup retrieval, backend restart persistence, persisted delivery identities, and simulator resume all passed. This did not write to the configured Atlas database. Fresh demo inserts use Australia and India with a zero score. Existing records are not relabeled automatically; an admin can set team names only before the first delivery, so existing history is not misattributed. The API integration used temporary credentials and a disposable database, then stopped and removed the temporary database data.

## Evaluation walkthrough

Use the local project with its own MongoDB replica set and a seeded admin. Do not run the simulate request against a database whose history must be preserved. Replace `<admin-token>` with a token obtained by logging in; do not paste secrets into a report.

1. **Authentication and role security.** Create a fan through `POST /api/auth/signup` and sign in the seeded admin through `POST /api/auth/login`. Public signup creates a fan regardless of any client-supplied role. Open `/admin` as a fan to see the route guard; independently verify protected admin endpoints reject the fan token.
2. **Live match simulation.** In the admin page, set Australia as team A and India as team B before the first delivery, save each innings' roster, then use “Simulate one delivery.” The background simulator also resumes from the persisted live match. It waits rather than inventing a player if a usable lineup is unavailable.
3. **Correct scorecard.** Open the match centre and inspect the persisted scorecard. Batting/bowling totals come from stored deliveries; old deliveries without player identities do not get invented figures. Check striker, non-striker, bowler, partnership, legal balls, extras, and run rate.
4. **Reconnect and missed-ball replay.** Open the WebSocket documentation and use the browser's live match view. On reconnect the client supplies its last contiguous `seq`; the server buffers live traffic, queries MongoDB for later balls in ascending order, repairs gaps, de-duplicates the buffer, then continues live delivery. The local test suite covers two missed balls followed by a new live ball.
5. **Prediction locking and scoring.** As a fan, submit one bucket for an upcoming innings/over. Submit a second request for the same user/match/innings/over and verify it is rejected. When the over completes, inspect the persisted prediction result/points: exact = 10, adjacent = 3, otherwise = 0. Refresh and confirm the user's prediction state is recovered.
6. **Leaderboard.** Read `/api/matches/demo/leaderboard` after scoring. Compare the rows with persisted user predictions and points; no client-supplied score is trusted.
7. **Fan chat and moderation.** As a fan, open chat history and send an allowed message. Confirm it is stored and broadcast after moderation. When the moderation provider cannot complete, the API fails closed and does not store or broadcast that message. The five-per-ten-second limit is enforced server-side.
8. **AI commentary.** Inspect delivery commentary after a ball. It is generated asynchronously from that persisted ball; the live score event does not wait for Gemini. With no Gemini credentials, the deterministic delivery template is used.
9. **Grounded Ask the Match.** Ask for supported match or partnership facts. The service calculates numerical facts from MongoDB delivery/match records; unknown players and unsupported questions are refused. Gemini wording cannot add unsupported numbers. Live Gemini provider behavior is pending because no provider call was made for this verification.
10. **Admin lineup configuration.** On the admin page, save team names only before the first delivery, choose the current or next innings, and save its batting and bowling orders. The API requires admin role and validates unique names and enough bowlers for the configured over limit. The actual save/restart/read flow passed against the disposable local replica set.
11. **Horizontal scaling design.** With `REDIS_URL`, committed delivery events are published across API instances and an expiring Redis lease selects a simulator owner. MongoDB remains authoritative and Redis Pub/Sub is not durable. Unit tests cover the bridge/lease; live two-instance Redis verification is pending.
12. **What breaks first at 100,000 fans.** The likely first limit is per-process socket memory and serialized per-socket fan-out, followed by Redis broadcast volume and replay bursts. The existing evidence is a prior 50-client single-instance run, not a 100,000-client benchmark. Plan managed/partitioned fan-out, backpressure and replay controls, then measure before claiming capacity.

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
PUT /api/matches/demo/teams
PUT /api/matches/demo/lineup/1
PUT /api/matches/demo/lineup/2
```

Use only a disposable local database for evaluation because simulator requests create persisted deliveries.
