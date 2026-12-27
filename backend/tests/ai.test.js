import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import request from 'supertest';
import { createMatchesRouter } from '../routes/matches.js';
import { createDeliveryService } from '../services/deliveries.js';
import { createAskMatchService } from '../services/askMatch.js';
import { createCommentaryQueue, commentaryPrompt, generateCommentary } from '../services/commentary.js';
import { buildInningsSummary, createInningsSummaryQueue } from '../services/inningsSummary.js';

function query(value) {
  return { sort() { return this; }, lean: async () => value };
}

test('commentary prompt contains only persisted delivery facts and generated output is one line', async () => {
  const delivery = {
    matchId: 'demo', seq: 17, innings: 2, over: 3, ball: 2,
    runs: 7, batterRuns: 6, batter: 'A. Sharma', extras: { noBall: 1 }, wicket: null,
  };
  const prompt = commentaryPrompt(delivery);
  assert.ok(prompt.includes(JSON.stringify({
    innings: 2, over: 3, ball: 2, runs: 7, batterRuns: 6,
    batter: 'A. Sharma', extras: { noBall: 1 }, wicket: null,
  })));
  const line = await generateCommentary(delivery, {
    apiKey: 'test', model: 'test',
    fetchImpl: async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'A. Sharma sends it long.\nSeven from the ball.' }] } }] }) }),
  });
  assert.equal(line, 'A. Sharma sends it long. Seven from the ball.');
});

test('commentary queue persists generated text before publishing a seq-free commentary update', async () => {
  const order = [];
  const queue = createCommentaryQueue({
    generate: async (ball) => { order.push(`generate:${ball.seq}`); return 'Gemini line'; },
    persist: async (job, line) => { order.push(`persist:${job.seq}:${line}`); },
    publish: (job, line) => order.push(`publish:${job.seq}:${line}`),
    onError: assert.fail,
  });
  assert.equal(queue.enqueue({ matchId: 'demo', seq: 3, innings: 1, over: 1, ball: 3, runs: 4 }), true);
  await queue.idle();
  assert.deepEqual(order, ['generate:3', 'persist:3:Gemini line', 'publish:3:Gemini line']);
});

test('commentary failure leaves the persisted template in place and does not publish an AI update', async () => {
  const errors = [];
  let persisted = 'Persisted template line';
  let published = 0;
  const queue = createCommentaryQueue({
    generate: async () => { throw new Error('quota'); },
    persist: async (_job, line) => { persisted = line; },
    publish: () => { published += 1; },
    onError: (error) => errors.push(error.message),
  });
  queue.enqueue({ matchId: 'demo', seq: 1, innings: 1, over: 1, ball: 1 });
  await queue.idle();
  assert.equal(persisted, 'Persisted template line');
  assert.equal(published, 0);
  assert.deepEqual(errors, ['quota']);
});

test('delivery persistence and live publish do not wait for the asynchronous commentary job', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  const previousModel = process.env.GEMINI_MODEL;
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.GEMINI_MODEL = 'test-model';
  let persisted = false;
  const events = [];
  const service = createDeliveryService({
    MatchModel: {
      findOne: () => ({ session: () => ({ lean: async () => ({
        matchId: 'demo', teamA: 'A', teamB: 'B', status: 'live', innings: 1,
        runs: 0, wickets: 0, legalBalls: 0, currentOverRuns: 0, lastSeq: 0, oversLimit: 20,
        battingOrder: ['A. Sharma', 'R. Patel'],
        bowlingOrder: ['Bowler A', 'Bowler B', 'Bowler C', 'Bowler D', 'Bowler E'],
      }) }) }),
      async findOneAndUpdate(_filter, update) {
        return {
          matchId: 'demo', teamA: 'A', teamB: 'B', status: 'live', innings: 1,
          runs: update.$set.runs, wickets: 0, legalBalls: 1, lastSeq: 1,
        };
      },
    },
    BallModel: { async create([ball]) { persisted = true; return [ball]; } },
    PredictionModel: { find: () => ({ session: () => ({ lean: async () => [] }) }), aggregate: async () => [] },
    UserModel: { collection: { name: 'users' } },
    eventBus: { publish: (_matchId, event) => events.push(event.type) },
    leaderboardBuilder: async () => [],
    commentaryJobs: { enqueue() { assert.equal(persisted, true); return new Promise(() => {}); } },
    summaryJobs: { enqueue() {} },
    startSession: async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }),
  });
  try {
    const result = await service('demo', {
      batter: 'A. Sharma', batterRuns: 1, extras: {}, wicket: null, commentary: 'A. Sharma takes one.',
    });
    assert.equal(result.ball.seq, 1);
    assert.deepEqual(events, ['ball']);
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
    if (previousModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previousModel;
  }
});

test('Ask the Match builds facts from match and ball data, grounds numeric answers, and refuses unsupported questions', async () => {
  let generated = 0;
  const match = { matchId: 'demo', innings: 2, runs: 27, wickets: 1, legalBalls: 14 };
  const service = createAskMatchService({
    MatchModel: { findOne: () => ({ lean: async () => match }) },
    BallModel: { aggregate: async () => [{ _id: 'A. Sharma', runs: 18 }] },
    answerGenerator: async (_question, kind, facts) => {
      generated += 1;
      assert.equal(kind, 'score');
      assert.deepEqual(facts.topScorer, { name: 'A. Sharma', runs: 18 });
      return 'The score is 27 for 1 after 2.2 overs, run rate 11.57.';
    },
    onFallback: assert.fail,
  });
  const response = await service({ matchId: 'demo', question: 'What is the score?' });
  assert.equal(response.answer, 'The score is 27 for 1 after 2.2 overs, run rate 11.57.');
  const unsupported = await service({ matchId: 'demo', question: 'Who will win?' });
  assert.match(unsupported.answer, /current score, wickets, overs, run rate, top scorer, batter runs and sixes, and the previous over/);
  assert.equal(generated, 1);
});

test('Ask the Match rejects unsupported numeric claims and falls back to computed facts', async () => {
  const fallbacks = [];
  const service = createAskMatchService({
    MatchModel: { findOne: () => ({ lean: async () => ({ matchId: 'demo', innings: 1, runs: 8, wickets: 0, legalBalls: 6 }) }) },
    BallModel: { aggregate: async () => [] },
    answerGenerator: async () => 'The score is 88 for 0 after 1.0 overs.',
    onFallback: (error) => fallbacks.push(error.message),
  });
  const response = await service({ matchId: 'demo', question: 'Tell me the score' });
  assert.equal(response.answer, 'Current score: 8/0 after 1.0 overs (run rate 8.00).');
  assert.deepEqual(fallbacks, ['Gemini answer contained unsupported facts']);
});

test('Ask the Match answers top scorer from persisted batter totals and refuses when no scorer exists', async () => {
  const match = { matchId: 'demo', innings: 1, runs: 0, wickets: 0, legalBalls: 0 };
  const service = createAskMatchService({
    MatchModel: { findOne: () => ({ lean: async () => match }) },
    BallModel: { aggregate: async () => [{ _id: 'R. Patel', runs: 13 }] },
    answerGenerator: async () => 'R. Patel is top scorer with 13 batter runs.',
    onFallback: assert.fail,
  });
  assert.equal((await service({ matchId: 'demo', question: 'Who is the top scorer?' })).answer, 'R. Patel is the top scorer with 13 batter runs.');

  const empty = createAskMatchService({
    MatchModel: { findOne: () => ({ lean: async () => match }) },
    BallModel: { aggregate: async () => [] },
    answerGenerator: async () => 'Invented batter scored 44 runs.',
    onFallback: () => {},
  });
  assert.equal((await empty({ matchId: 'demo', question: 'Who is the top scorer?' })).answer, 'No batter has a recorded scoring contribution in this innings yet.');
});

test('Ask the Match returns batter runs, sixes, and previous-over totals from persisted deliveries', async () => {
  let previousOverQuery;
  const service = createAskMatchService({
    MatchModel: { findOne: () => ({ lean: async () => ({ matchId: 'demo', innings: 2, runs: 27, wickets: 1, legalBalls: 14 }) }) },
    BallModel: {
      aggregate: async (pipeline) => {
        if (pipeline[0].$match.over !== undefined) {
          previousOverQuery = pipeline[0].$match;
          return [{ runs: 12 }];
        }
        return [
          { _id: 'A. Sharma', runs: 18, sixes: 2 },
          { _id: 'R. Patel', runs: 9, sixes: 0 },
        ];
      },
    },
    answerGenerator: assert.fail,
  });
  assert.equal((await service({ matchId: 'demo', question: 'How many runs did A. Sharma score?' })).answer,
    'A. Sharma has scored 18 batter runs in innings 2.');
  assert.equal((await service({ matchId: 'demo', question: 'How many sixes has A. Sharma hit?' })).answer,
    'A. Sharma has hit 2 sixes in innings 2.');
  assert.equal((await service({ matchId: 'demo', question: 'How many sixes have been hit?' })).answer,
    '2 sixes have been hit in innings 2.');
  assert.equal((await service({ matchId: 'demo', question: 'How many sixes did the team hit?' })).answer,
    '2 sixes have been hit in innings 2.');
  assert.equal((await service({ matchId: 'demo', question: 'How many runs were scored in the previous over?' })).answer,
    'Over 2 added 12 runs in innings 2.');
  assert.deepEqual(previousOverQuery, { matchId: 'demo', innings: 2, over: 2 });
});

test('Ask the Match reports unavailable partnership data without guessing', async () => {
  const service = createAskMatchService({
    MatchModel: { findOne: () => ({ lean: async () => ({ matchId: 'demo', innings: 1, runs: 0, wickets: 0, legalBalls: 0 }) }) },
    BallModel: { aggregate: async () => [] },
    answerGenerator: assert.fail,
  });
  const response = await service({ matchId: 'demo', question: 'What is the current partnership?' });
  assert.match(response.answer, /No active partnership is available/);
  const unknownBatter = await service({ matchId: 'demo', question: 'How many runs did an unknown batter score?' });
  assert.match(unknownBatter.answer, /I can answer questions/);
});

test('Ask the Match answers partnership runs and balls from persisted match state', async () => {
  const service = createAskMatchService({
    MatchModel: { findOne: () => ({ lean: async () => ({
      matchId: 'demo', innings: 1, runs: 23, wickets: 0, legalBalls: 8,
      currentPartnership: { striker: 'A', nonStriker: 'B', runs: 23, balls: 8 },
    }) }) },
    BallModel: { aggregate: async () => [] },
    answerGenerator: assert.fail,
  });
  assert.equal((await service({ matchId: 'demo', question: 'What is the current partnership?' })).answer,
    'A and B have added 23 runs from 8 balls in this partnership.');
});

test('Ask the Match route returns the { answer } contract and validates questions', async () => {
  const app = express();
  app.use(express.json());
  app.use('/matches', createMatchesRouter({
    MatchModel: {
      find: () => ({ sort() { return this; }, lean: async () => [] }),
      findOne: () => ({ lean: async () => ({ matchId: 'demo' }) }),
    },
    BallModel: { aggregate: async () => [] },
    authenticate: (_request, _response, next) => next(),
    simulateDelivery: async () => ({}),
    placePrediction: async () => ({}),
    leaderboardBuilder: async () => [],
    chatSender: async () => ({}),
    askMatch: async ({ question }) => ({ answer: `Answered: ${question}` }),
  }));
  const response = await request(app).post('/matches/demo/ask').send({ question: 'What is the score?' });
  assert.deepEqual(response.body, { answer: 'Answered: What is the score?' });
});

test('innings summary contains exactly three highlights derived from persisted deliveries and saves once', async () => {
  const balls = [
    { seq: 1, batter: 'A. Sharma', batterRuns: 4, runs: 4, isLegal: true, wicket: null },
    { seq: 2, batter: 'R. Patel', batterRuns: 0, runs: 1, isLegal: false, wicket: 'run out' },
    { seq: 3, batter: 'A. Sharma', batterRuns: 2, runs: 2, isLegal: true, wicket: null },
  ];
  const summary = buildInningsSummary('demo', 1, balls);
  assert.equal(summary.summary, 'Innings 1 finished at 7/1 in 0.2 overs.');
  assert.equal(summary.highlights.length, 3);
  assert.match(summary.highlights[1], /A\. Sharma with 6 batter runs/);
  const writes = [];
  const queue = createInningsSummaryQueue({
    BallModel: { find: () => query(balls) },
    SummaryModel: { async findOneAndUpdate(...args) { writes.push(args); } },
    onError: assert.fail,
  });
  assert.equal(queue.enqueue('demo', 1), true);
  await queue.idle();
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0].matchId, 'demo');
  assert.equal(writes[0][1].$setOnInsert.highlights.length, 3);
});
