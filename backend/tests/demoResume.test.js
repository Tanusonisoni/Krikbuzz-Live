import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ensureDemoMatch } from '../services/demoMatch.js';
import { createDeliveryService } from '../services/deliveries.js';

const legacy = {
  matchId: 'demo', teamA: 'Chennai Comets', teamB: 'Mumbai Meteors',
  inningsLimit: 0, status: 'live', innings: 30, lastSeq: 3430,
  runs: 8, wickets: 1, legalBalls: 8, oversLimit: 20, currentOverRuns: 0,
};

test('legacy demo resumes, retains its wicket and cycles through both sample XIs', async () => {
  let match = { ...legacy };
  const query = rows => ({ select() { return this; }, session() { return this; }, lean: async () => rows });
  const saved = [];
  const MatchModel = {
    findOne: () => query(match),
    findOneAndUpdate(filter, update, options) {
      if (options.upsert) return match;
      assert.equal(filter.lastSeq, match.lastSeq);
      if (update.$set.inningsRosters) {
        assert.deepEqual(filter['inningsRosters.0'], { $exists: false });
        assert.deepEqual(Object.keys(update.$set).sort(), ['dismissedBatters', 'inningsRosters']);
      }
      match = { ...match, ...update.$set, lastSeq: match.lastSeq + (update.$inc?.lastSeq ?? 0) };
      return match;
    },
  };
  const BallModel = {
    find: f => query(f.wicket ? [{ batter: 'M. Khan' }] : saved.filter(b => b.innings === f.innings)),
    create: async ([ball]) => { saved.push(ball); return [ball]; },
  };
  await ensureDemoMatch(MatchModel, BallModel);
  assert.deepEqual(match.dismissedBatters, ['M. Khan']);
  assert.equal(match.runs, 8);
  const record = createDeliveryService({
    MatchModel, BallModel, PredictionModel: { find: () => query([]) },
    leaderboardBuilder: async () => [], summaryJobs: { enqueue() {} }, commentaryJobs: { enqueue() {} },
    eventBus: { publish() {} },
    startSession: async () => ({ withTransaction: fn => fn(), endSession() {} }),
  });
  for (let i = 0; i < 233; i++) {
    await record('demo', { batterRuns: 0, extras: {}, wicket: null, commentary: 'Dot ball.' });
  }
  assert.equal(saved[0].seq, 3431);
  assert.equal(saved[0].score.wickets, 1);
  assert.equal(saved[0].score.runs, 8);
  assert.equal(saved[232].innings, 32);
  assert.ok(saved.every(ball => ball.bowler && ball.batter && ball.batter !== 'M. Khan'));
  assert.notEqual(saved[112].bowler, saved[0].bowler);
});

test('existing admin lineups and completed demos are untouched', async () => {
  for (const patch of [{ inningsRosters: [{ innings: 30 }] }, { battingOrder: ['A'] }, { status: 'complete' }]) {
    let calls = 0;
    await ensureDemoMatch({ findOneAndUpdate() { calls++; return { ...legacy, ...patch }; } });
    assert.equal(calls, 1);
  }
});
