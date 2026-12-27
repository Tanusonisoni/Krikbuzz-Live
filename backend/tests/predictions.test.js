import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createAuthenticate } from '../middleware/authenticate.js';
import { createMatchesRouter } from '../routes/matches.js';
import { createDeliveryService } from '../services/deliveries.js';
import {
  buildLeaderboard,
  bucketForRuns,
  createPredictionService,
  predictionPoints,
  scoreCompletedOver,
} from '../services/predictions.js';

const secret = 'prediction-tests-use-a-secret-of-at-least-32-bytes';

function session() {
  return { withTransaction: async (work) => work(), endSession: async () => {} };
}

function matchQuery(match) {
  const query = { lean: async () => ({ ...match }) };
  query.session = () => query;
  return query;
}

test('prediction buckets and exact/adjacent/outside scoring use the specified boundaries', () => {
  assert.deepEqual([0, 5, 6, 10, 11, 100].map(bucketForRuns), ['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  assert.equal(predictionPoints('0-5', 5), 10);
  assert.equal(predictionPoints('6-10', 10), 10);
  assert.equal(predictionPoints('11+', 11), 10);
  assert.equal(predictionPoints('0-5', 9), 3);
  assert.equal(predictionPoints('11+', 8), 3);
  assert.equal(predictionPoints('0-5', 11), 0);
});

test('prediction service accepts only the next unlocked over and rejects duplicates', async () => {
  const match = {
    matchId: 'demo', status: 'live', innings: 2, legalBalls: 6,
    lastSeq: 20, lockedInnings: 2, lockedOver: 1, predictionRevision: 3,
  };
  const rows = [];
  const MatchModel = {
    findOne: () => matchQuery(match),
    async findOneAndUpdate(filter, update) {
      assert.equal(filter.lastSeq, match.lastSeq);
      assert.deepEqual(filter.$or, [
        { predictionRevision: match.predictionRevision },
        { predictionRevision: { $exists: false } },
      ]);
      match.predictionRevision += update.$inc.predictionRevision;
      return { ...match };
    },
  };
  const PredictionModel = {
    async create([prediction]) {
      if (rows.some((row) => row.userId === prediction.userId && row.innings === prediction.innings && row.over === prediction.over)) {
        throw Object.assign(new Error('duplicate'), { code: 11000 });
      }
      const row = { ...prediction, _id: `p${rows.length + 1}`, toObject() { return { ...prediction, _id: this._id }; } };
      rows.push(row);
      return [row];
    },
  };
  const place = createPredictionService({ MatchModel, PredictionModel, startSession: async () => session() });
  const prediction = await place({ userId: 'fan-1', matchId: 'demo', innings: 2, over: 2, bucket: '6-10' });
  assert.deepEqual([prediction.userId, prediction.innings, prediction.over, prediction.bucket], ['fan-1', 2, 2, '6-10']);
  await assert.rejects(
    place({ userId: 'fan-1', matchId: 'demo', innings: 2, over: 2, bucket: '11+' }),
    (error) => error.code === 'PREDICTION_EXISTS' && error.status === 409,
  );
  await assert.rejects(
    place({ userId: 'fan-2', matchId: 'demo', innings: 2, over: 1, bucket: '0-5' }),
    (error) => error.code === 'PREDICTION_CLOSED' && error.status === 409,
  );
  match.lockedOver = 2;
  await assert.rejects(
    place({ userId: 'fan-2', matchId: 'demo', innings: 2, over: 2, bucket: '0-5' }),
    (error) => error.code === 'PREDICTION_CLOSED' && error.status === 409,
  );
  await assert.rejects(
    place({ userId: 'fan-2', matchId: 'demo', innings: 2, over: 2, bucket: 'invalid' }),
    (error) => error.code === 'INVALID_PREDICTION' && error.status === 422,
  );
});

test('prediction write is atomically rejected if a delivery starts after the initial read', async () => {
  const match = { matchId: 'demo', status: 'live', innings: 1, legalBalls: 0, lastSeq: 0, predictionRevision: 0 };
  const place = createPredictionService({
    MatchModel: {
      findOne: () => matchQuery(match),
      async findOneAndUpdate() { return null; },
    },
    BallModel: { exists: () => ({ session: async () => null }) },
    PredictionModel: { async create() { assert.fail('prediction must not be saved'); } },
    startSession: async () => session(),
  });
  await assert.rejects(
    place({ userId: 'fan-1', matchId: 'demo', innings: 1, over: 1, bucket: '0-5' }),
    (error) => error.code === 'PREDICTION_CLOSED' && error.status === 409,
  );
});

test('the first wide locks an over and scores that over if the innings ends mid-over', async () => {
  let match = {
    matchId: 'demo', teamA: 'A', teamB: 'B', status: 'live', innings: 1,
    runs: 99, wickets: 9, legalBalls: 35, currentOverRuns: 8, lastSeq: 35,
    oversLimit: 20, lockedInnings: 1, lockedOver: 5, predictionRevision: 2,
    battingOrder: ['A. Sharma', 'R. Patel'],
    bowlingOrder: ['Bowler A', 'Bowler B', 'Bowler C', 'Bowler D', 'Bowler E'],
  };
  const saved = [];
  const updates = [];
  const published = [];
  const predictionRows = [
    { _id: 'p1', bucket: '11+' },
    { _id: 'p2', bucket: '6-10' },
    { _id: 'p3', bucket: '0-5' },
  ];
  const PredictionModel = {
    find: ({ scoredAt }) => ({ session: () => ({ lean: async () => scoredAt === null ? predictionRows : [] }) }),
    async updateOne(filter, update) { updates.push({ filter, update }); return { modifiedCount: 1 }; },
    aggregate: async () => [],
  };
  const service = createDeliveryService({
    MatchModel: {
      findOne: () => matchQuery(match),
      async findOneAndUpdate(_filter, update) {
        match = { ...match, ...update.$set, lastSeq: match.lastSeq + 1 };
        return { ...match };
      },
    },
    BallModel: { async create([ball]) { saved.push(ball); return [ball]; } },
    PredictionModel,
    UserModel: { collection: { name: 'users' } },
    eventBus: { publish: (_matchId, event) => published.push(event) },
    leaderboardBuilder: async () => [{ rank: 1, name: 'Fan', points: 10 }],
    summaryJobs: { enqueue() {} },
    startSession: async () => session(),
  });
  const result = await service('demo', {
    batter: 'A. Sharma', batterRuns: 0, extras: { wide: 1 }, wicket: 'run out', commentary: 'A. Sharma is out run out.',
  });
  assert.deepEqual([result.ball.isLegal, result.ball.over, result.ball.ball], [false, 6, 6]);
  assert.deepEqual([result.score.innings, result.score.runs, result.score.legalBalls], [2, 0, 0]);
  assert.deepEqual(result.completedOver, { innings: 1, over: 6, runs: 9, scoredPredictions: 3 });
  assert.equal(match.lockedInnings, 1);
  assert.equal(match.lockedOver, 6);
  assert.deepEqual(updates.map(({ update }) => update.$set.points), [3, 10, 3]);
  assert.deepEqual(updates.map(({ update }) => update.$set.actualRuns), [9, 9, 9]);
  assert.equal(saved[0].score.innings, 2);
  assert.deepEqual(published.map((event) => event.type), ['ball', 'leaderboard']);
  assert.equal(published[1].leaderboard[0].points, 10);
});

test('over scoring is idempotent and leaderboard ranks tied points consistently', async () => {
  let scored = false;
  let leaderboardPipeline;
  const PredictionModel = {
    find: () => ({ session: () => ({ lean: async () => scored ? [] : [{ _id: 'p1', bucket: '0-5' }] }) }),
    async updateOne() { scored = true; return { modifiedCount: 1 }; },
    aggregate: async (pipeline) => {
      leaderboardPipeline = pipeline;
      return [
        { name: 'Ada', points: 20, totalPredictions: 4, completedPredictions: 2, correctPredictions: 1 },
        { name: 'Bo', points: 20, totalPredictions: 2, completedPredictions: 2, correctPredictions: 2 },
        { name: 'Cal', points: 7, totalPredictions: 3, completedPredictions: 1, correctPredictions: 0 },
        { name: 'Dee', points: 0, totalPredictions: 2, completedPredictions: 0, correctPredictions: 0 },
      ];
    },
  };
  const args = { PredictionModel, matchId: 'demo', innings: 1, over: 1, runs: 4, session: {} };
  assert.equal(await scoreCompletedOver(args), 1);
  assert.equal(await scoreCompletedOver(args), 0);
  const leaderboard = await buildLeaderboard({ PredictionModel, UserModel: { collection: { name: 'users' } }, matchId: 'demo' });
  assert.deepEqual(leaderboard, [
    { rank: 1, name: 'Ada', points: 20, totalPredictions: 4, completedPredictions: 2, correctPredictions: 1, accuracy: 50 },
    { rank: 1, name: 'Bo', points: 20, totalPredictions: 2, completedPredictions: 2, correctPredictions: 2, accuracy: 100 },
    { rank: 3, name: 'Cal', points: 7, totalPredictions: 3, completedPredictions: 1, correctPredictions: 0, accuracy: 0 },
    { rank: 4, name: 'Dee', points: 0, totalPredictions: 2, completedPredictions: 0, correctPredictions: 0, accuracy: null },
  ]);
  const group = leaderboardPipeline.find((stage) => stage.$group).$group;
  assert.equal(group.totalPredictions.$sum, 1);
  assert.ok(group.completedPredictions.$sum.$cond);
  assert.ok(group.correctPredictions.$sum.$cond);
});

test('prediction endpoint is fan-only and leaderboard returns the contract shape', async () => {
  const users = new Map([
    ['fan-id', { _id: 'fan-id', role: 'fan', name: 'Fan', email: 'fan@example.com' }],
    ['admin-id', { _id: 'admin-id', role: 'admin', name: 'Admin', email: 'admin@example.com' }],
  ]);
  const app = express();
  app.use(express.json());
  app.use('/matches', createMatchesRouter({
    MatchModel: {
      find: () => ({ sort() { return this; }, lean: async () => [] }),
      findOne: () => matchQuery({ matchId: 'demo', status: 'live' }),
    },
    BallModel: { find: () => ({ sort() { return this; }, lean: async () => [] }) },
    PredictionModel: {
      aggregate: async () => [],
      find: (filter) => ({
        sort() { return this; },
        lean: async () => filter.userId === 'fan-id' ? [{
          _id: 'prediction-id', matchId: 'demo', innings: 1, over: 1, bucket: '6-10',
          points: 10, actualRuns: 8, scoredAt: new Date('2026-12-27T00:00:00.000Z'), createdAt: new Date('2026-12-26T23:00:00.000Z'),
        }] : [],
      }),
    },
    UserModel: { collection: { name: 'users' }, findById: async (id) => users.get(id) },
    authenticate: createAuthenticate({ UserModel: { findById: async (id) => users.get(id) }, secret }),
    placePrediction: async (prediction) => prediction,
    leaderboardBuilder: async () => [{ rank: 1, name: 'Fan', points: 10 }],
  }));
  const fanToken = jwt.sign({ sub: 'fan-id' }, secret);
  const adminToken = jwt.sign({ sub: 'admin-id' }, secret);
  const fanResponse = await request(app).post('/matches/demo/predictions')
    .set('Authorization', `Bearer ${fanToken}`).send({ innings: 1, over: 1, bucket: '0-5' });
  assert.equal(fanResponse.status, 201);
  assert.deepEqual(fanResponse.body, { userId: 'fan-id', matchId: 'demo', innings: 1, over: 1, bucket: '0-5' });
  const ownPredictions = await request(app).get('/matches/demo/predictions/me').set('Authorization', `Bearer ${fanToken}`);
  assert.equal(ownPredictions.status, 200);
  assert.deepEqual(ownPredictions.body.predictions, [{
    id: 'prediction-id', matchId: 'demo', innings: 1, over: 1, bucket: '6-10', points: 10, actualRuns: 8,
    scoredAt: '2026-12-27T00:00:00.000Z', createdAt: '2026-12-26T23:00:00.000Z',
  }]);
  assert.equal((await request(app).post('/matches/demo/predictions')
    .set('Authorization', `Bearer ${adminToken}`).send({ innings: 1, over: 1, bucket: '0-5' })).status, 403);
  assert.equal((await request(app).get('/matches/demo/predictions/me')
    .set('Authorization', `Bearer ${adminToken}`)).status, 403);
  const leaderboard = await request(app).get('/matches/demo/leaderboard');
  assert.deepEqual(leaderboard.body, { leaderboard: [{ rank: 1, name: 'Fan', points: 10 }] });
});
