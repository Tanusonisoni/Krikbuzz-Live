import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import request from 'supertest';
import { createMatchesRouter } from '../routes/matches.js';
import { ensureDemoMatch } from '../services/demoMatch.js';
import {
  applyDelivery,
  deliveryCoordinates,
  deliveryTotal,
  isLegalDelivery,
  runRate,
  scoreSnapshot,
} from '../services/scoring.js';

const matchDocs = [{ matchId: 'demo', teamA: 'A', teamB: 'B', innings: 1, runs: 18, wickets: 1, legalBalls: 8, lastSeq: 4 }];
const ballDocs = [
  { matchId: 'demo', seq: 1, runs: 4 },
  { matchId: 'demo', seq: 2, runs: 1 },
  { matchId: 'demo', seq: 3, runs: 6 },
  { matchId: 'demo', seq: 4, runs: 7 },
];

function query(value) {
  return { sort() { return this; }, lean: async () => value };
}

function createApp() {
  const MatchModel = {
    find: () => query(matchDocs),
    findOne: ({ matchId }) => query(matchDocs.find((match) => match.matchId === matchId) || null),
  };
  const BallModel = {
    find: ({ matchId, seq }) => query(ballDocs.filter((ball) => ball.matchId === matchId && ball.seq > seq.$gt).sort((a, b) => a.seq - b.seq)),
  };
  const app = express();
  app.use('/matches', createMatchesRouter({ MatchModel, BallModel }));
  return app;
}

test('GET /matches returns the seeded demo match', async () => {
  const response = await request(createApp()).get('/matches');
  assert.equal(response.status, 200);
  assert.equal(response.body[0].matchId, 'demo');
});

test('ball history returns ascending sequence numbers strictly after since', async () => {
  const response = await request(createApp()).get('/matches/demo/balls?since=2');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.balls.map((ball) => ball.seq), [3, 4]);
});

test('ball history rejects malformed match IDs and since values and returns 404 for unknown matches', async () => {
  const app = createApp();
  const invalidMatchId = await request(app).get('/matches/demo!/balls');
  assert.equal(invalidMatchId.status, 400);
  assert.equal(invalidMatchId.body.error.code, 'INVALID_MATCH_ID');
  const invalidSince = await request(app).get('/matches/demo/balls?since=-1');
  assert.equal(invalidSince.status, 400);
  assert.equal(invalidSince.body.error.code, 'INVALID_SINCE');
  const missing = await request(app).get('/matches/unknown/balls');
  assert.equal(missing.status, 404);
});

test('demo match seeding is an idempotent upsert with the required identifier and live defaults', async () => {
  let observed;
  const expected = {
    matchId: 'demo', teamA: 'Chennai Comets', teamB: 'Mumbai Meteors', status: 'live',
    innings: 1, runs: 0, wickets: 0, legalBalls: 0, lastSeq: 0, oversLimit: 20,
  };
  await ensureDemoMatch({ findOneAndUpdate: async (...args) => { observed = args; return expected; } });
  assert.equal(observed[0].matchId, 'demo');
  assert.deepEqual(observed[1].$setOnInsert, expected);
  assert.deepEqual(observed[1].$set, { status: 'live' });
  assert.equal(observed[2].upsert, true);
});

test('scoring counts extras in total runs while wides and no-balls do not advance legal balls', () => {
  assert.equal(deliveryTotal(2, { wide: 0, noBall: 1, bye: 0, legBye: 0 }), 3);
  assert.equal(isLegalDelivery({ noBall: 1 }), false);
  assert.equal(isLegalDelivery({ wide: 1 }), false);
  assert.equal(isLegalDelivery({ bye: 2 }), true);
  assert.throws(() => deliveryTotal(0, { wide: 1, noBall: 1 }), /both a wide and a no-ball/);
  assert.deepEqual(deliveryCoordinates(14), { over: 3, ball: 3 });
});

test('run rate uses legal balls and innings roll over at ten wickets or the over limit', () => {
  assert.equal(runRate(0, 0), 0);
  assert.equal(runRate(12, 6), 12);
  const match = { matchId: 'demo', innings: 1, runs: 42, wickets: 9, legalBalls: 119, lastSeq: 120, oversLimit: 20 };
  const next = applyDelivery(match, { runs: 5, isLegal: false, wicket: 'run out' });
  assert.deepEqual({ innings: next.innings, runs: next.runs, wickets: next.wickets, legalBalls: next.legalBalls, lastSeq: next.lastSeq }, {
    innings: 2, runs: 0, wickets: 0, legalBalls: 0, lastSeq: 120,
  });
  const snapshot = scoreSnapshot({ ...match, runs: 28, wickets: 2, legalBalls: 14 });
  assert.equal(snapshot.overs, '2.2');
  assert.equal(snapshot.runRate, 12);
});
