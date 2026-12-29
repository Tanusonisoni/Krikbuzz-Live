import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createAuthenticate } from '../middleware/authenticate.js';
import { createMatchesRouter } from '../routes/matches.js';
import { createDeliveryService, normalizeDelivery } from '../services/deliveries.js';
import { ensureDemoMatch } from '../services/demoMatch.js';
import {
  advancePlayerState,
  applyDelivery,
  deliveryCoordinates,
  deliveryTotal,
  isLegalDelivery,
  nextBowlerSelection,
  runRate,
  scoreSnapshot,
} from '../services/scoring.js';
import { generateDelivery, startSimulator } from '../services/simulator.js';

const testSecret = 'phase-four-tests-use-a-secret-of-at-least-32-bytes';

const matchDocs = [{ matchId: 'demo', teamA: 'A', teamB: 'B', innings: 1, runs: 18, wickets: 1, legalBalls: 8, lastSeq: 4 }];
const ballDocs = [
  { matchId: 'demo', seq: 1, runs: 4 },
  { matchId: 'demo', seq: 2, runs: 1 },
  { matchId: 'demo', seq: 3, runs: 6 },
  { matchId: 'demo', seq: 4, runs: 7 },
];
const noPredictions = {
  find: () => ({ session: () => ({ lean: async () => [] }) }),
  aggregate: async () => [],
};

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
  app.use('/matches', createMatchesRouter({
    MatchModel,
    BallModel,
    authenticate: (request, _response, next) => {
      request.user = { id: 'api-user', role: request.path.endsWith('/simulate') ? 'admin' : 'fan' };
      next();
    },
    simulateDelivery: async () => ({ ball: { seq: 1 }, score: {} }),
  }));
  return app;
}

test('GET /matches returns the seeded demo match', async () => {
  const response = await request(createApp()).get('/matches');
  assert.equal(response.status, 200);
  assert.equal(response.body[0].matchId, 'demo');
  assert.equal(response.body[0].runRate, 13.5);
  assert.deepEqual([
    response.body[0].teamAId, response.body[0].teamBId,
    response.body[0].battingTeam, response.body[0].bowlingTeam, response.body[0].target,
  ], ['a', 'b', 'A', 'B', null]);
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

test('required /api/matches and ball-history paths return the expected shapes', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/matches', createMatchesRouter({
    MatchModel: {
      find: () => query(matchDocs),
      findOne: ({ matchId }) => query(matchDocs.find((match) => match.matchId === matchId) || null),
    },
    BallModel: {
      find: ({ matchId, seq }) => query(ballDocs.filter((ball) => ball.matchId === matchId && ball.seq > seq.$gt).sort((a, b) => a.seq - b.seq)),
    },
    ChatModel: {
      find: () => ({
        sort() { return this; },
        limit() { return this; },
        populate() { return this; },
        lean: async () => [],
      }),
    },
    authenticate: (request, _response, next) => {
      request.user = { id: 'api-user', role: request.path.endsWith('/simulate') ? 'admin' : 'fan' };
      next();
    },
    simulateDelivery: async () => ({ ball: { seq: 5 }, score: {} }),
    placePrediction: async () => ({ saved: true }),
    leaderboardBuilder: async () => [{ rank: 1, name: 'Fan', points: 10 }],
    chatSender: async () => ({ id: 'chat-1', text: 'hello' }),
    askMatch: async () => ({ answer: 'Current score is 18.' }),
  }));
  assert.equal((await request(app).get('/api/matches')).status, 200);
  const history = await request(app).get('/api/matches/demo/balls?since=2');
  assert.equal(history.status, 200);
  assert.deepEqual(history.body.balls.map((ball) => ball.seq), [3, 4]);
  assert.deepEqual((await request(app).get('/api/matches/demo/chat')).body, { chats: [] });
  assert.deepEqual((await request(app).post('/api/matches/demo/predictions').send({ innings: 1, over: 1, bucket: '0-5' })).body, { saved: true });
  assert.deepEqual((await request(app).get('/api/matches/demo/leaderboard')).body, { leaderboard: [{ rank: 1, name: 'Fan', points: 10 }] });
  assert.deepEqual((await request(app).post('/api/matches/demo/chat').send({ text: 'hello' })).body, { chat: { id: 'chat-1', text: 'hello' } });
  assert.deepEqual((await request(app).post('/api/matches/demo/ask').send({ question: 'score?' })).body, { answer: 'Current score is 18.' });
  assert.deepEqual((await request(app).post('/api/matches/demo/simulate')).body, { ball: { seq: 5 }, score: {} });
});

test('demo match seeding is an idempotent upsert with the required identifier and live defaults', async () => {
  let observed;
  const expected = {
    matchId: 'demo', teamA: 'Australia', teamB: 'India', status: 'live',
    teamAId: 'australia', teamBId: 'india',
    battingTeam: 'Australia', bowlingTeam: 'India', target: null,
    innings: 1, inningsLimit: 0, inningsScores: [], result: null,
    runs: 0, wickets: 0, legalBalls: 0, currentOverRuns: 0,
    lastSeq: 0, lockedInnings: null, lockedOver: null, predictionRevision: 0, oversLimit: 20,
  };
  await ensureDemoMatch({ findOneAndUpdate: async (...args) => { observed = args; return expected; } });
  assert.equal(observed[0].matchId, 'demo');
  const insertDefaults = { ...expected };
  delete insertDefaults.status;
  delete insertDefaults.inningsLimit;
  assert.deepEqual(observed[1].$setOnInsert, insertDefaults);
  assert.deepEqual(observed[1].$set, { inningsLimit: 0 });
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

test('bowler selection is deterministic, skips consecutive overs, and enforces the T20 four-over quota', () => {
  const order = ['A', 'B', 'C', 'D', 'E'];
  assert.deepEqual(nextBowlerSelection(order, 'A', 0, new Map(), 20), { name: 'B', index: 1 });
  assert.deepEqual(nextBowlerSelection(order, 'E', 4, new Map([['A', 4], ['B', 4], ['C', 3], ['D', 2], ['E', 3]]), 20), { name: 'C', index: 2 });
  assert.equal(nextBowlerSelection(order, 'A', 0, new Map(order.map((name) => [name, 4])), 20), null);
  assert.deepEqual(nextBowlerSelection(['A', 'B', 'C'], 'A', 0, new Map([['B', 4], ['C', 4]]), 10), { name: 'B', index: 1 });
  assert.equal(nextBowlerSelection(['A'], 'A', 0, new Map(), 20), null);
});

test('persistent player state rotates, preserves a bowler for the over, and replaces a dismissed batter', () => {
  const base = {
    battingOrder: ['A', 'B', 'C', 'D'], bowlingOrder: ['X', 'Y'],
    striker: 'A', nonStriker: 'B', dismissedBatters: [], nextBatterIndex: 2,
    activeBowler: 'X', bowlingIndex: 0,
    currentPartnership: { striker: 'A', nonStriker: 'B', runs: 0, balls: 0 }, partnerships: [],
  };
  const oneRun = advancePlayerState(base, { batterRuns: 1, runs: 1, extras: {}, isLegal: true, wicket: null });
  assert.deepEqual([oneRun.striker, oneRun.nonStriker, oneRun.activeBowler], ['B', 'A', 'X']);
  const wide = advancePlayerState(base, { batterRuns: 0, runs: 1, extras: { wide: 1 }, isLegal: false, wicket: null });
  assert.deepEqual([wide.striker, wide.nonStriker, wide.currentPartnership.balls], ['A', 'B', 0]);
  const noBall = advancePlayerState(base, { batterRuns: 0, runs: 1, extras: { noBall: 1 }, isLegal: false, wicket: null });
  assert.deepEqual([noBall.striker, noBall.nonStriker, noBall.currentPartnership.balls], ['A', 'B', 1]);
  const byes = advancePlayerState(base, { batterRuns: 0, runs: 2, extras: { bye: 2 }, isLegal: true, wicket: null });
  assert.deepEqual([byes.striker, byes.nonStriker, byes.currentPartnership.balls], ['A', 'B', 1]);
  const legBye = advancePlayerState(base, { batterRuns: 0, runs: 1, extras: { legBye: 1 }, isLegal: true, wicket: null });
  assert.deepEqual([legBye.striker, legBye.nonStriker], ['B', 'A']);
  const boundary = advancePlayerState(base, { batterRuns: 4, runs: 4, extras: {}, isLegal: true, wicket: null });
  assert.deepEqual([boundary.striker, boundary.nonStriker], ['A', 'B']);
  const over = advancePlayerState(base, { batterRuns: 0, runs: 0, extras: {}, isLegal: true, wicket: null }, { overCompleted: true });
  assert.deepEqual([over.striker, over.nonStriker, over.activeBowler], ['B', 'A', 'Y']);
  const wicket = advancePlayerState(base, { batterRuns: 0, runs: 0, extras: {}, isLegal: true, wicket: 'bowled', dismissedBatter: 'A' });
  assert.deepEqual([wicket.striker, wicket.nonStriker, wicket.dismissedBatters, wicket.partnerships[0].runs], ['C', 'B', ['A'], 0]);
  const lastBall = advancePlayerState(base, { batterRuns: 0, runs: 0, extras: {}, isLegal: true, wicket: 'bowled', dismissedBatter: 'A' }, { overCompleted: true });
  assert.deepEqual([lastBall.striker, lastBall.nonStriker, lastBall.dismissedBatters], ['B', 'C', ['A']]);
  const noReplacement = advancePlayerState({ ...base, dismissedBatters: ['C', 'D'] }, { batterRuns: 0, runs: 0, extras: {}, isLegal: true, wicket: 'bowled', dismissedBatter: 'A' });
  assert.equal(noReplacement.striker, null);
});

test('run rate uses legal balls and a completed innings rolls over once without losing its score', () => {
  assert.equal(runRate(0, 0), 0);
  assert.equal(runRate(12, 6), 12);
  const match = { matchId: 'demo', teamA: 'A', teamB: 'B', innings: 1, inningsLimit: 2, runs: 42, wickets: 9, legalBalls: 119, lastSeq: 120, oversLimit: 20 };
  const next = applyDelivery(match, { runs: 5, isLegal: false, wicket: 'run out' });
  assert.deepEqual({ innings: next.innings, runs: next.runs, wickets: next.wickets, legalBalls: next.legalBalls, lastSeq: next.lastSeq }, {
    innings: 2, runs: 0, wickets: 0, legalBalls: 0, lastSeq: 120,
  });
  assert.deepEqual(next.inningsScores, [{ innings: 1, team: 'A', runs: 47, wickets: 10, legalBalls: 119 }]);
  assert.deepEqual([next.battingTeam, next.bowlingTeam, next.target], ['B', 'A', 48]);
  assert.equal(next.status, undefined);
  assert.equal(next.completedInnings, 1);
  const snapshot = scoreSnapshot({ ...match, runs: 28, wickets: 2, legalBalls: 14 });
  assert.equal(snapshot.overs, '2.2');
  assert.equal(snapshot.runRate, 12);
  assert.deepEqual([snapshot.teamAId, snapshot.teamBId], ['a', 'b']);
  assert.deepEqual([snapshot.battingTeam, snapshot.bowlingTeam, snapshot.target], ['A', 'B', null]);
});

test('the final innings persists completion and a cricket result', () => {
  const next = applyDelivery({
    matchId: 'm1', teamA: 'A', teamB: 'B', innings: 2, inningsLimit: 2,
    inningsScores: [{ innings: 1, team: 'A', runs: 150, wickets: 10, legalBalls: 120 }],
    runs: 146, wickets: 9, legalBalls: 119, oversLimit: 20,
  }, { runs: 5, isLegal: true, wicket: 'run out' });
  assert.equal(next.status, 'complete');
  assert.equal(next.result, 'B won by 1 run');
  assert.equal(next.target, 151);
  assert.equal(next.innings, 2);
  assert.deepEqual([next.runs, next.wickets, next.legalBalls], [151, 10, 120]);
  assert.equal(next.completedInnings, 2);
  assert.equal(next.inningsScores.length, 2);
});

test('delivery service allocates increasing sequence numbers and commits ball plus score in one transaction', async () => {
  let match = {
    matchId: 'demo', teamA: 'A', teamB: 'B', status: 'live', innings: 1,
    runs: 4, wickets: 0, legalBalls: 5, currentOverRuns: 4, lastSeq: 7, oversLimit: 20,
    battingOrder: ['A. Sharma', 'R. Patel', 'M. Khan'], bowlingOrder: ['Bowler A', 'Bowler B', 'Bowler C', 'Bowler D', 'Bowler E'],
    striker: 'A. Sharma', nonStriker: 'R. Patel', activeBowler: 'Bowler A', bowlingIndex: 0,
  };
  const savedBalls = [];
  const MatchModel = {
    findOne: () => ({ session: () => ({ lean: async () => ({ ...match }) }) }),
    async findOneAndUpdate(filter, update) {
      assert.equal(filter.lastSeq, match.lastSeq);
      match = { ...match, ...update.$set, lastSeq: match.lastSeq + update.$inc.lastSeq };
      return { ...match };
    },
  };
  const BallModel = {
    find: (filter) => ({
      session() { return this; },
      lean: async () => savedBalls.filter((saved) => saved.matchId === filter.matchId && saved.innings === filter.innings),
    }),
    async create([ball]) {
      const saved = { ...ball, toObject() { return { ...ball }; } };
      savedBalls.push(saved);
      return [saved];
    },
  };
  const service = createDeliveryService({
    MatchModel,
    BallModel,
    PredictionModel: noPredictions,
    leaderboardBuilder: async () => [],
    summaryJobs: { enqueue() {} },
    startSession: async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }),
  });
  const first = await service('demo', {
    batter: 'A. Sharma', batterRuns: 0, extras: { wide: 1 }, wicket: null, commentary: 'A. Sharma bowls a wide.',
  });
  const second = await service('demo', {
    batter: 'R. Patel', batterRuns: 4, extras: {}, wicket: null, commentary: 'R. Patel hits four.',
  });

  assert.deepEqual([first.ball.seq, second.ball.seq], [8, 9]);
  assert.deepEqual([first.ball.over, first.ball.ball, first.ball.isLegal], [1, 6, false]);
  assert.equal(first.score.legalBalls, 5);
  assert.equal(second.score.legalBalls, 6);
  assert.equal(second.score.runs, 9);
  assert.deepEqual(savedBalls.map((ball) => ball.seq), [8, 9]);
  assert.deepEqual(savedBalls.map((ball) => [ball.batter, ball.bowler]), [['A. Sharma', 'Bowler A'], ['A. Sharma', 'Bowler A']]);
  assert.deepEqual([match.striker, match.nonStriker, match.activeBowler], ['R. Patel', 'A. Sharma', 'Bowler B']);
  await service('demo', { batter: 'A. Sharma', batterRuns: 0, extras: {}, wicket: 'bowled', commentary: 'Wicket.' });
  assert.equal(savedBalls[2].batter, 'R. Patel');
  assert.equal(savedBalls[2].dismissedBatter, 'R. Patel');
  assert.deepEqual([match.striker, match.nonStriker, match.dismissedBatters], ['M. Khan', 'A. Sharma', ['R. Patel']]);
  await service('demo', { batter: 'R. Patel', batterRuns: 1, extras: {}, wicket: null, commentary: 'One run.' });
  assert.equal(savedBalls[3].batter, 'M. Khan');
});

test('delivery service holds the bowler through wides and no-balls, then selects an eligible bowler after six legal balls', async () => {
  let match = {
    matchId: 'demo', teamA: 'Australia', teamB: 'India', status: 'live', innings: 1,
    inningsLimit: 0, runs: 0, wickets: 0, legalBalls: 4, currentOverRuns: 0, lastSeq: 4, oversLimit: 20,
    battingOrder: ['Steven Smith', 'Matthew Short', 'Josh Inglis'],
    bowlingOrder: ['Arshdeep Singh', 'Prasidh Krishna', 'Mukesh Kumar', 'Ravi Bishnoi', 'Axar Patel'],
    striker: 'Steven Smith', nonStriker: 'Matthew Short', activeBowler: 'Arshdeep Singh', bowlingIndex: 0,
  };
  const savedBalls = [];
  const service = createDeliveryService({
    MatchModel: {
      findOne: () => ({ session: () => ({ lean: async () => ({ ...match }) }) }),
      findOneAndUpdate(filter, update) {
        if (filter.lastSeq !== match.lastSeq) return null;
        match = { ...match, ...update.$set, lastSeq: match.lastSeq + update.$inc.lastSeq };
        return { ...match };
      },
    },
    BallModel: {
      find: (filter) => ({ session() { return this; }, lean: async () => savedBalls.filter((item) => item.matchId === filter.matchId && item.innings === filter.innings) }),
      async create([ball]) { savedBalls.push({ ...ball }); return [ball]; },
    },
    PredictionModel: noPredictions,
    leaderboardBuilder: async () => [],
    summaryJobs: { enqueue() {} },
    startSession: async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }),
  });
  const record = (extras) => service('demo', { batterRuns: 0, extras, wicket: null, commentary: 'Test delivery.' });
  await record({ wide: 1 });
  await record({ noBall: 1 });
  await record({});
  await record({});
  assert.equal(match.legalBalls, 6);
  assert.equal(match.activeBowler, 'Prasidh Krishna');
  await record({});
  assert.deepEqual(savedBalls.map((item) => item.bowler), [
    'Arshdeep Singh', 'Arshdeep Singh', 'Arshdeep Singh', 'Arshdeep Singh', 'Prasidh Krishna',
  ]);
  assert.equal(savedBalls[0].isLegal, false);
  assert.equal(savedBalls[1].isLegal, false);
});

test('delivery service derives the T20 quota from persisted over assignments and skips exhausted bowlers', async () => {
  let match = {
    matchId: 'demo', teamA: 'Australia', teamB: 'India', status: 'live', innings: 1, inningsLimit: 0,
    runs: 0, wickets: 0, legalBalls: 29, currentOverRuns: 0, lastSeq: 29, oversLimit: 20,
    battingOrder: ['Steven Smith', 'Matthew Short'],
    bowlingOrder: ['Arshdeep Singh', 'Prasidh Krishna', 'Mukesh Kumar', 'Ravi Bishnoi', 'Axar Patel'],
    striker: 'Steven Smith', nonStriker: 'Matthew Short', activeBowler: 'Axar Patel', bowlingIndex: 4,
  };
  const history = [];
  for (let over = 1; over <= 4; over += 1) for (let ball = 1; ball <= 6; ball += 1) history.push({ matchId: 'demo', innings: 1, over, bowler: 'Arshdeep Singh' });
  for (let ball = 1; ball <= 5; ball += 1) history.push({ matchId: 'demo', innings: 1, over: 5, bowler: 'Axar Patel' });
  const service = createDeliveryService({
    MatchModel: {
      findOne: () => ({ session: () => ({ lean: async () => ({ ...match }) }) }),
      findOneAndUpdate(filter, update) {
        if (filter.lastSeq !== match.lastSeq) return null;
        match = { ...match, ...update.$set, lastSeq: match.lastSeq + update.$inc.lastSeq };
        return { ...match };
      },
    },
    BallModel: {
      find: (filter) => ({ session() { return this; }, lean: async () => history.filter((item) => item.matchId === filter.matchId && item.innings === filter.innings) }),
      async create([ball]) { history.push(ball); return [ball]; },
    },
    PredictionModel: noPredictions,
    leaderboardBuilder: async () => [],
    summaryJobs: { enqueue() {} },
    startSession: async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }),
  });
  const result = await service('demo', { batterRuns: 0, extras: {}, wicket: null, commentary: 'Over ends.' });
  assert.equal(result.ball.bowler, 'Axar Patel');
  assert.equal(match.activeBowler, 'Prasidh Krishna');
});

test('delivery service refuses missing batting or bowling rosters without persisting a delivery', async () => {
  let creates = 0;
  const match = { matchId: 'demo', status: 'live', innings: 1, runs: 0, wickets: 0, legalBalls: 0, lastSeq: 0, oversLimit: 20 };
  const service = createDeliveryService({
    MatchModel: { findOne: () => ({ session: () => ({ lean: async () => match }) }) },
    BallModel: { async create() { creates += 1; return []; } },
    PredictionModel: noPredictions,
    startSession: async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }),
  });
  await assert.rejects(service('demo', { batter: 'Unconfigured', bowler: 'Unconfigured', batterRuns: 0, extras: {}, wicket: null, commentary: 'No roster.' }), (error) => error.code === 'BATTING_ROSTER_UNAVAILABLE');
  assert.equal(creates, 0);
});

test('perpetual demo reuses the saved roster for the matching innings parity after restart', async () => {
  let match = {
    matchId: 'demo', status: 'live', innings: 3, inningsLimit: 0, runs: 0, wickets: 0,
    legalBalls: 0, currentOverRuns: 0, lastSeq: 24, oversLimit: 20,
    inningsRosters: [
      { innings: 1, battingOrder: ['Australia opener', 'Australia partner'], bowlingOrder: ['India A', 'India B', 'India C', 'India D', 'India E'] },
      { innings: 2, battingOrder: ['India opener', 'India partner'], bowlingOrder: ['Australia A', 'Australia B', 'Australia C', 'Australia D', 'Australia E'] },
    ],
  };
  const savedBalls = [];
  const service = createDeliveryService({
    MatchModel: {
      findOne: () => ({ session: () => ({ lean: async () => ({ ...match }) }) }),
      findOneAndUpdate(filter, update) {
        if (filter.lastSeq !== match.lastSeq) return null;
        match = { ...match, ...update.$set, lastSeq: match.lastSeq + update.$inc.lastSeq };
        return { ...match };
      },
    },
    BallModel: {
      async create([ball]) { savedBalls.push({ ...ball }); return [ball]; },
    },
    PredictionModel: noPredictions,
    leaderboardBuilder: async () => [],
    summaryJobs: { enqueue() {} },
    startSession: async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }),
  });
  await service('demo', { batterRuns: 0, extras: {}, wicket: null, commentary: 'Third innings.' });
  assert.equal(savedBalls[0].batter, 'Australia opener');
  assert.equal(savedBalls[0].bowler, 'India A');
  assert.equal(match.striker, 'Australia opener');
  assert.equal(match.nonStriker, 'Australia partner');
});

test('delivery normalization accepts legal extra and dismissal combinations', () => {
  assert.deepEqual(normalizeDelivery({
    batter: 'A. Sharma', batterRuns: 4, extras: { noBall: 1 }, wicket: null, commentary: 'Four off a no-ball.',
  }), {
    batter: 'A. Sharma', batterRuns: 4, extras: { wide: 0, noBall: 1, bye: 0, legBye: 0 },
    runs: 5, isLegal: false, wicket: null, commentary: 'Four off a no-ball.',
  });
  const noBallBye = normalizeDelivery({
    batter: 'A. Sharma', batterRuns: 0, extras: { noBall: 1, bye: 2 }, wicket: 'run out', commentary: 'Run out on a no-ball.',
  });
  assert.equal(noBallBye.runs, 3);
  assert.equal(noBallBye.isLegal, false);
  assert.equal(noBallBye.wicket, 'run out');
  const wideStumping = normalizeDelivery({
    batter: 'A. Sharma', batterRuns: 0, extras: { wide: 1 }, wicket: 'stumped', commentary: 'Stumped off a wide.',
  });
  assert.equal(wideStumping.runs, 1);
  assert.equal(wideStumping.wicket, 'stumped');
  assert.equal(wideStumping.isLegal, false);
});

test('delivery normalization rejects impossible extras and illegal dismissals', () => {
  const delivery = (changes) => normalizeDelivery({
    batter: 'A. Sharma', batterRuns: 0, extras: {}, wicket: null, commentary: 'Delivery.', ...changes,
  });
  for (const changes of [
    { batterRuns: 1, extras: { wide: 1 } },
    { extras: { wide: 1, bye: 1 } },
    { extras: { bye: 1, legBye: 1 } },
    { batterRuns: 1, extras: { legBye: 1 } },
    { extras: { noBall: 1 }, wicket: 'bowled' },
    { extras: { wide: 1 }, wicket: 'lbw' },
    { extras: { penalty: 5 } },
  ]) assert.throws(() => delivery(changes), (error) => error.code === 'INVALID_DELIVERY');
});

test('delivery service transitions once, keeps sequence history, and final delivery completes the match', async () => {
  let match = {
    matchId: 'm1', teamA: 'A', teamB: 'B', status: 'live', innings: 1, inningsLimit: 2,
    runs: 96, wickets: 9, legalBalls: 119, currentOverRuns: 0, lastSeq: 400, oversLimit: 20,
    battingOrder: ['Batter A', 'Batter B'], bowlingOrder: ['Bowler A', 'Bowler B', 'Bowler C', 'Bowler D', 'Bowler E'],
    inningsScores: [], result: null,
  };
  const savedBalls = [];
  let transitionEvents = 0;
  const service = createDeliveryService({
    MatchModel: {
      findOne: () => ({ session: () => ({ lean: async () => ({ ...match }) }) }),
      async findOneAndUpdate(filter, update) {
        assert.equal(filter.status, 'live');
        match = { ...match, ...update.$set, lastSeq: match.lastSeq + 1 };
        return { ...match };
      },
    },
    BallModel: { async create([ball]) { savedBalls.push(ball); return [ball]; } },
    PredictionModel: noPredictions,
    leaderboardBuilder: async () => [],
    summaryJobs: { enqueue() { transitionEvents += 1; } },
    startSession: async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }),
  });
  const result = await service('m1', {
    batter: 'K. Rao', batterRuns: 5, extras: {}, wicket: 'run out', commentary: 'K. Rao is out run out.',
  });
  assert.equal(savedBalls[0].innings, 1);
  assert.equal(savedBalls[0].seq, 401);
  assert.deepEqual([result.score.innings, result.score.runs, result.score.wickets, result.score.legalBalls, result.score.status], [2, 0, 0, 0, 'live']);
  assert.equal(result.score.lastSeq, 401);
  assert.equal(transitionEvents, 1);
  assert.deepEqual(match.inningsScores, [{ innings: 1, team: 'A', runs: 101, wickets: 10, legalBalls: 120 }]);

  match = { ...match, runs: 149, wickets: 9, legalBalls: 119, currentOverRuns: 0, innings: 2 };
  const final = await service('m1', {
    batter: 'K. Rao', batterRuns: 1, extras: {}, wicket: 'run out', commentary: 'K. Rao is out run out.',
  });
  assert.equal(final.score.status, 'complete');
  assert.equal(final.score.result, 'B won by 49 runs');
  assert.equal(match.status, 'complete');
  assert.equal(match.result, 'B won by 49 runs');
  await assert.rejects(service('m1', {
    batter: 'K. Rao', batterRuns: 0, extras: {}, wicket: null, commentary: 'No further delivery.',
  }), (error) => error.code === 'MATCH_NOT_LIVE');
  assert.equal(savedBalls.length, 2);
});

test('admin simulate route rejects fans and lets an authenticated admin create a delivery', async () => {
  const users = new Map([
    ['fan-id', { _id: 'fan-id', role: 'fan', name: 'Fan', email: 'fan@example.com' }],
    ['admin-id', { _id: 'admin-id', role: 'admin', name: 'Admin', email: 'admin@example.com' }],
  ]);
  const app = express();
  app.use('/matches', createMatchesRouter({
    MatchModel: { find: () => query(matchDocs), findOne: () => query(matchDocs[0]) },
    BallModel: { find: () => query([]) },
    authenticate: createAuthenticate({ UserModel: { findById: async (id) => users.get(id) }, secret: testSecret }),
    simulateDelivery: async (matchId) => ({ ball: { matchId, seq: 5 }, score: { lastSeq: 5 } }),
  }));
  const fanToken = jwt.sign({ sub: 'fan-id' }, testSecret);
  const adminToken = jwt.sign({ sub: 'admin-id' }, testSecret);
  assert.equal((await request(app).post('/matches/demo/simulate')).status, 401);
  const forbidden = await request(app).post('/matches/demo/simulate').set('Authorization', `Bearer ${fanToken}`);
  assert.equal(forbidden.status, 403);
  const success = await request(app).post('/matches/demo/simulate').set('Authorization', `Bearer ${adminToken}`);
  assert.equal(success.status, 201);
  assert.equal(success.body.ball.seq, 5);
});

test('admin can set demo teams only before the first delivery and cannot relabel match history', async () => {
  let match = { matchId: 'demo', teamA: 'Old A', teamB: 'Old B', status: 'live', innings: 1, lastSeq: 0, runs: 0, wickets: 0, legalBalls: 0, inningsScores: [] };
  const app = express();
  app.use(express.json());
  app.use('/api/matches', createMatchesRouter({
    MatchModel: {
      findOne: () => query({ ...match }),
      findOneAndUpdate: (filter, update) => {
        if (match.lastSeq !== filter.lastSeq || match.status !== filter.status) return { lean: async () => null };
        match = { ...match, ...update.$set };
        return { lean: async () => ({ ...match }) };
      },
    },
    BallModel: { find: () => query([]) },
    authenticate: (request, _response, next) => { request.user = { id: 'admin', role: request.headers['x-role'] || 'admin' }; next(); },
    simulateDelivery: async () => ({}),
  }));
  const teams = { teamA: 'Australia', teamB: 'India' };
  assert.equal((await request(app).put('/api/matches/demo/teams').set('x-role', 'fan').send(teams)).status, 403);
  const saved = await request(app).put('/api/matches/demo/teams').send(teams);
  assert.equal(saved.status, 200);
  assert.deepEqual([match.teamA, match.teamB, match.battingTeam, match.bowlingTeam], ['Australia', 'India', 'Australia', 'India']);
  match = { ...match, lastSeq: 1, runs: 1 };
  const rejected = await request(app).put('/api/matches/demo/teams').send({ teamA: 'Other A', teamB: 'Other B' });
  assert.equal(rejected.status, 409);
  assert.deepEqual([match.teamA, match.teamB], ['Australia', 'India']);
});

test('admin lineup route persists validated current or next innings rosters and rejects fans', async () => {
  let match = { matchId: 'demo', status: 'live', innings: 1, lastSeq: 4, inningsRosters: [], dismissedBatters: [], oversLimit: 20 };
  const app = express();
  app.use(express.json());
  app.use('/api/matches', createMatchesRouter({
    MatchModel: {
      findOne: () => query({ ...match }),
      findOneAndUpdate: (filter, update) => {
        if (filter.innings !== match.innings || filter.lastSeq !== match.lastSeq || filter.status !== match.status) return { lean: async () => null };
        match = { ...match, ...update.$set };
        return { lean: async () => ({ ...match }) };
      },
    },
    BallModel: { find: () => query([]) },
    authenticate: (request, _response, next) => { request.user = { id: 'user', role: request.headers['x-role'] || 'fan' }; next(); },
    simulateDelivery: async () => ({}),
  }));
  const body = { battingOrder: ['Confirmed Batter A', 'Confirmed Batter B'], bowlingOrder: ['Confirmed Bowler A', 'Confirmed Bowler B', 'Confirmed Bowler C', 'Confirmed Bowler D', 'Confirmed Bowler E'] };
  assert.equal((await request(app).put('/api/matches/demo/lineup/1').set('x-role', 'fan').send(body)).status, 403);
  assert.equal((await request(app).put('/api/matches/demo/lineup/1').set('x-role', 'admin').send({ ...body, battingOrder: ['A', 'A'] })).status, 422);
  assert.equal((await request(app).put('/api/matches/demo/lineup/1').set('x-role', 'admin').send({ ...body, bowlingOrder: body.bowlingOrder.slice(0, 4) })).status, 422);
  const saved = await request(app).put('/api/matches/demo/lineup/1').set('x-role', 'admin').send(body);
  assert.equal(saved.status, 200);
  assert.deepEqual(match.inningsRosters[0], { innings: 1, ...body });
  const nextBody = { battingOrder: ['Confirmed Australian A', 'Confirmed Australian B'], bowlingOrder: ['Confirmed Indian A', 'Confirmed Indian B', 'Confirmed Indian C', 'Confirmed Indian D', 'Confirmed Indian E'] };
  const next = await request(app).put('/api/matches/demo/lineup/2').set('x-role', 'admin').send(nextBody);
  assert.equal(next.status, 200);
  assert.deepEqual(match.inningsRosters.find((item) => item.innings === 2), { innings: 2, ...nextBody });
  assert.equal((await request(app).put('/api/matches/demo/lineup/3').set('x-role', 'admin').send(nextBody)).status, 409);
});

test('simulator output contains scoring inputs without fabricating a batter identity', () => {
  const delivery = generateDelivery(() => 0.5);
  assert.equal(Object.hasOwn(delivery, 'batter'), false);
  assert.equal(typeof delivery.batterRuns, 'number');
  assert.equal(typeof delivery.commentary, 'string');
});

test('background simulator starts immediately, repeats, and stops cleanly', async () => {
  let deliveries = 0;
  const stop = startSimulator(async (matchId, delivery) => {
    assert.equal(matchId, 'demo');
    assert.ok(delivery.commentary);
    deliveries += 1;
  }, { intervalMs: 2, random: () => 0.5 });
  await new Promise((resolve) => setTimeout(resolve, 12));
  await stop();
  const stoppedAt = deliveries;
  await new Promise((resolve) => setTimeout(resolve, 8));
  assert.ok(stoppedAt >= 2);
  assert.equal(deliveries, stoppedAt);
});

test('simulator stops after the match is complete and demo startup does not revive completion', async () => {
  let attempts = 0;
  const stop = startSimulator(async () => {
    attempts += 1;
    throw Object.assign(new Error('Match is not live'), { code: 'MATCH_NOT_LIVE' });
  }, { intervalMs: 1 });
  await stop();
  assert.equal(attempts, 1);

  let configured = false;
  let rosterAttempts = 0;
  let resolveRosterRecorded;
  const rosterRecorded = new Promise((resolve) => { resolveRosterRecorded = resolve; });
  const rosterStop = startSimulator(async () => {
    if (!configured) throw Object.assign(new Error('No configured batter is available'), { code: 'BATTER_UNAVAILABLE' });
    rosterAttempts += 1;
    resolveRosterRecorded();
  }, { intervalMs: 1 });
  setTimeout(() => { configured = true; }, 5);
  await rosterRecorded;
  await rosterStop();
  assert.ok(rosterAttempts > 0);

  let update;
  await ensureDemoMatch({ findOneAndUpdate: async (...args) => { update = args; return { status: 'complete' }; } });
  assert.deepEqual(update[1].$set, { inningsLimit: 0 });
  assert.equal(update[1].$set.status, undefined);
});

test('concurrent final-innings ticks cannot persist a delivery after completion', async () => {
  let match = {
    matchId: 'm2', teamA: 'A', teamB: 'B', status: 'live', innings: 2, inningsLimit: 2,
    inningsScores: [{ innings: 1, team: 'A', runs: 100, wickets: 10, legalBalls: 120 }],
    runs: 99, wickets: 9, legalBalls: 119, currentOverRuns: 0, lastSeq: 9, oversLimit: 20,
    battingOrder: ['Batter A', 'Batter B'], bowlingOrder: ['Bowler A', 'Bowler B', 'Bowler C', 'Bowler D', 'Bowler E'],
  };
  const savedBalls = [];
  const service = createDeliveryService({
    MatchModel: {
      findOne: () => ({ session: () => ({ lean: async () => ({ ...match }) }) }),
      findOneAndUpdate(filter, update) {
        if (filter.status !== match.status || filter.lastSeq !== match.lastSeq) return null;
        match = { ...match, ...update.$set, lastSeq: match.lastSeq + update.$inc.lastSeq };
        return { ...match };
      },
    },
    BallModel: { async create([ball]) { savedBalls.push(ball); return [ball]; } },
    PredictionModel: noPredictions,
    leaderboardBuilder: async () => [],
    summaryJobs: { enqueue() {} },
    startSession: async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }),
  });
  const delivery = {
    batter: 'A. Sharma', batterRuns: 1, extras: {}, wicket: 'run out', commentary: 'Final ball.',
  };
  const results = await Promise.allSettled([service('m2', delivery), service('m2', delivery)]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(match.status, 'complete');
  assert.equal(match.lastSeq, 10);
  assert.equal(savedBalls.length, 1);
});
