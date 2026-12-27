import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import request from 'supertest';
import { createMatchesRouter } from '../routes/matches.js';
import { applyBallToScorecards } from '../../frontend/src/services/scorecards.mjs';

test('scorecard endpoint derives innings, extras, and batter figures from persisted deliveries', async () => {
  let pipeline;
  const app = express();
  app.use('/api/matches', createMatchesRouter({
    MatchModel: {
      findOne: () => ({ lean: async () => ({
        matchId: 'demo', teamA: 'Comets', teamB: 'Meteors', innings: 2,
        runs: 7, wickets: 1, legalBalls: 3, lastSeq: 12,
        striker: 'R. Patel', nonStriker: 'B. Singh',
        currentPartnership: { striker: 'R. Patel', nonStriker: 'B. Singh', runs: 7, balls: 3 },
        inningsScores: [{ innings: 1, team: 'Comets', runs: 145, wickets: 8, legalBalls: 120 }],
        partnerships: [{ innings: 1, batter1: 'A. Sharma', batter2: 'R. Patel', runs: 82, balls: 61, wicket: 'caught' }],
      }) }),
    },
    BallModel: {
      aggregate: async (value) => {
        pipeline = value;
        return [{
          innings: [
            { _id: 1, runs: 145, wickets: 8, legalBalls: 120, wides: 3, noBalls: 1, byes: 2, legByes: 0 },
            { _id: 2, runs: 7, wickets: 1, legalBalls: 3, wides: 1, noBalls: 0, byes: 0, legByes: 0 },
          ],
          batters: [
            { _id: { innings: 1, name: 'A. Sharma' }, runs: 82, ballsFaced: 61, fours: 8, sixes: 3 },
            { _id: { innings: 2, name: 'R. Patel' }, runs: 6, ballsFaced: 3, fours: 1, sixes: 0 },
          ],
          dismissals: [{ _id: { innings: 1, name: 'A. Sharma' }, dismissal: 'caught' }],
          fallOfWickets: [{ innings: 1, batter: 'A. Sharma', dismissal: 'caught', runs: 145, over: 20, ball: 6 }],
          bowlers: [{ _id: { innings: 2, name: 'M. Khan' }, runs: 6, legalBalls: 3, wickets: 1, overs: [{ legalBalls: 3, runs: 6 }] }],
        }];
      },
    },
    authenticate: (_request, _response, next) => next(),
    simulateDelivery: async () => ({}),
  }));

  const response = await request(app).get('/api/matches/demo/scorecard');
  assert.equal(response.status, 200);
  assert.equal(pipeline[0].$match.matchId, 'demo');
  assert.deepEqual(response.body.scorecards.map(({ innings, battingTeam, runs, wickets, overs }) => ({ innings, battingTeam, runs, wickets, overs })), [
    { innings: 1, battingTeam: 'Comets', runs: 145, wickets: 8, overs: '20.0' },
    { innings: 2, battingTeam: 'Meteors', runs: 7, wickets: 1, overs: '0.3' },
  ]);
  assert.deepEqual(response.body.scorecards[0].extras, { wides: 3, noBalls: 1, byes: 2, legByes: 0 });
  assert.deepEqual(response.body.scorecards[0].batters[0], {
    name: 'A. Sharma', runs: 82, ballsFaced: 61, fours: 8, sixes: 3, strikeRate: 134.4,
    dismissal: { type: 'caught' }, notOut: false,
  });
  assert.deepEqual(response.body.scorecards[1].batters.map(({ name, notOut }) => ({ name, notOut })), [
    { name: 'R. Patel', notOut: true }, { name: 'B. Singh', notOut: true },
  ]);
  assert.equal(response.body.lastSeq, 12);
  assert.deepEqual(response.body.scorecards[1].bowlers[0], {
    name: 'M. Khan', overs: '0.3', maidens: 0, runs: 6, wickets: 1, economy: 12,
  });
  assert.deepEqual(response.body.scorecards[0].partnerships, [
    { batter1: 'A. Sharma', batter2: 'R. Patel', runs: 82, balls: 61, wicket: 'caught' },
  ]);
  assert.deepEqual(response.body.scorecards[0].fallOfWickets, [
    { wicket: 1, batter: 'A. Sharma', dismissal: 'caught', score: 145, over: '19.5' },
  ]);
  assert.deepEqual(response.body.scorecards[1].currentPartnership, {
    striker: 'R. Patel', nonStriker: 'B. Singh', runs: 7, balls: 3,
  });
});

test('scorecard leaves unavailable historical bowler and fall-of-wicket figures unknown', async () => {
  const app = express();
  app.use('/api/matches', createMatchesRouter({
    MatchModel: { findOne: () => ({ lean: async () => ({
      matchId: 'old', teamA: 'A', teamB: 'B', innings: 1, runs: 4, wickets: 1, legalBalls: 1,
      lastSeq: 1, status: 'complete', inningsScores: [],
    }) }) },
    BallModel: { aggregate: async () => [{
      innings: [{ _id: 1, runs: 4, wickets: 1, legalBalls: 1, wides: 0, noBalls: 0, byes: 0, legByes: 0 }],
      batters: [{ _id: { innings: 1, name: 'A. Batter' }, runs: 4, ballsFaced: 1, fours: 1, sixes: 0 }],
      dismissals: [{ _id: { innings: 1, name: 'A. Batter' }, dismissal: 'caught' }],
      fallOfWickets: [{ innings: 1, batter: 'A. Batter', dismissal: 'caught', over: 1, ball: 1 }],
      bowlers: [],
    }] },
    authenticate: (_request, _response, next) => next(), simulateDelivery: async () => ({}),
  }));
  const response = await request(app).get('/api/matches/old/scorecard');
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.scorecards[0].bowlers, []);
  assert.equal(response.body.scorecards[0].batters[0].notOut, false);
  assert.deepEqual(response.body.scorecards[0].fallOfWickets, [
    { wicket: 1, batter: 'A. Batter', dismissal: 'caught', over: '0.0' },
  ]);
});

test('scorecard endpoint returns 404 for an unknown match', async () => {
  const app = express();
  app.use('/matches', createMatchesRouter({
    MatchModel: { findOne: () => ({ lean: async () => null }) },
    BallModel: { aggregate: async () => [] },
    authenticate: (_request, _response, next) => next(),
    simulateDelivery: async () => ({}),
  }));
  app.use((error, _request, response, _next) => response.status(error.status || 500).json({ error: error.code }));
  const response = await request(app).get('/matches/missing/scorecard');
  assert.equal(response.status, 404);
  assert.equal(response.body.error, 'MATCH_NOT_FOUND');
});

test('frontend scorecard projection updates only from persisted live ball fields', () => {
  const updated = applyBallToScorecards([], {
    innings: 1, batter: 'A. Sharma', batterRuns: 4, runs: 5,
    extras: { wide: 0, noBall: 1, bye: 0, legBye: 0 }, isLegal: false, wicket: null,
    score: { teamA: 'Comets', teamB: 'Meteors' },
  });
  assert.deepEqual(updated[0], {
    innings: 1, battingTeam: 'Comets', runs: 5, wickets: 0, legalBalls: 0, overs: '0.0',
    extras: { wides: 0, noBalls: 1, byes: 0, legByes: 0 },
    batters: [{ name: 'A. Sharma', runs: 4, ballsFaced: 1, fours: 1, sixes: 0, strikeRate: 400, dismissal: null, notOut: true }],
    fallOfWickets: [], partnerships: [], currentPartnership: null,
  });
});

test('live scorecard projection marks the dismissed player out and records supported fall-of-wicket details', () => {
  const updated = applyBallToScorecards([], {
    innings: 1, over: 2, ball: 3, batter: 'A. Sharma', dismissedBatter: 'R. Patel',
    batterRuns: 0, runs: 0, extras: { wide: 0, noBall: 0, bye: 0, legBye: 0 },
    isLegal: true, wicket: 'run out', score: { teamA: 'Comets', teamB: 'Meteors', runs: 16, currentPartnership: { runs: 0, balls: 0 } },
  });
  assert.equal(updated[0].batters.find((batter) => batter.name === 'R. Patel').notOut, false);
  assert.deepEqual(updated[0].fallOfWickets, [{ wicket: 1, batter: 'R. Patel', dismissal: 'run out', score: 16, over: '1.2' }]);
});
