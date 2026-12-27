import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { attachMatchWebSocketServer } from '../services/webSocketHub.js';
import { createMatchEventBus } from '../services/matchEvents.js';

const jwtSecret = 'websocket-auth-tests-use-a-secret-of-at-least-32-bytes';
const fanToken = jwt.sign({ sub: 'fan-id' }, jwtSecret);

function score(seq) {
  return {
    matchId: 'demo', teamA: 'A', teamB: 'B', status: 'live', innings: 1,
    runs: seq, wickets: 0, legalBalls: seq, overs: `${Math.floor(seq / 6)}.${seq % 6}`,
    runRate: 6, lastSeq: seq,
  };
}

function ball(seq) {
  return {
    type: 'ball', matchId: 'demo', seq, innings: 1, over: Math.floor((seq - 1) / 6) + 1,
    ball: ((seq - 1) % 6) + 1, batter: 'A. Sharma', bowler: 'B. Bowler', batterRuns: seq % 4,
    runs: seq % 7, extras: { wide: 0, noBall: 0, bye: 0, legBye: 0 }, isLegal: true,
    wicket: null, createdAt: '2026-12-27T00:00:00.000Z',
    commentary: `Delivery ${seq}`, score: score(seq),
  };
}

function createQuery(value) {
  return { sort() { return this; }, lean: async () => value };
}

async function createHub({ matchQuery, ballDocs, customBallQuery, users = new Map([['fan-id', { _id: 'fan-id', role: 'fan' }]]) } = {}) {
  const eventBus = createMatchEventBus();
  const server = createServer();
  const hub = attachMatchWebSocketServer(server, {
    eventBus,
    pingIntervalMs: 60_000,
    jwtSecret,
    UserModel: { findById: async (id) => users.get(String(id)) || null },
    MatchModel: {
      findOne: () => ({ lean: matchQuery || (async () => ({
        matchId: 'demo', teamA: 'A', teamB: 'B', status: 'live', innings: 1,
        runs: 3, wickets: 0, legalBalls: 3, lastSeq: 3,
      })) }),
    },
    BallModel: {
      find: (filter) => customBallQuery
        ? customBallQuery(filter)
        : createQuery((ballDocs || []).filter((entry) => entry.seq > filter.seq.$gt && entry.seq <= filter.seq.$lte).sort((a, b) => a.seq - b.seq)),
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { eventBus, server, hub, url: `ws://127.0.0.1:${server.address().port}/ws/matches/demo` };
}

function connectFan(url, token = fanToken) {
  return new WebSocket(url, token ? ['krikbuzz-live', `bearer.${token}`] : ['krikbuzz-live']);
}

function collect(socket) {
  const messages = [];
  const waiters = [];
  socket.on('message', (raw) => {
    messages.push(JSON.parse(raw.toString()));
    for (const resolve of waiters.splice(0)) resolve();
  });
  return {
    messages,
    async until(count) {
      while (messages.length < count) await new Promise((resolve) => waiters.push(resolve));
    },
  };
}

async function cleanup({ socket, hub, server }) {
  if (socket && socket.readyState === WebSocket.OPEN) socket.close();
  await hub.close();
  await new Promise((resolve) => server.close(resolve));
}

test('replay subscribes before history, buffers live traffic, repairs gaps, and de-duplicates out-of-order events', async () => {
  let releaseHistory;
  let historyRequested;
  const historyStarted = new Promise((resolve) => { historyRequested = resolve; });
  const history = new Promise((resolve) => { releaseHistory = resolve; });
  const allBalls = [3, 4, 5, 6, 7, 8, 9].map(ball);
  const context = await createHub({
    ballDocs: allBalls,
    customBallQuery: (filter) => ({
      sort() { return this; },
      lean() {
        if (filter.seq.$gt === 2) {
          historyRequested();
          return history;
        }
        return Promise.resolve(allBalls.filter((entry) => entry.seq > filter.seq.$gt && entry.seq <= filter.seq.$lte));
      },
    }),
  });
  const socket = connectFan(`${context.url}?since=2`);
  context.socket = socket;
  const received = collect(socket);
  try {
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    await historyStarted;
    context.eventBus.publish('demo', ball(4));
    context.eventBus.publish('demo', ball(5));
    releaseHistory([ball(3), ball(4)]);
    await received.until(3);
    context.eventBus.publish('demo', ball(7));
    await received.until(5);
    context.eventBus.publish('demo', ball(9));
    context.eventBus.publish('demo', ball(8));
    await received.until(7);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(received.messages.map((message) => message.seq), [3, 4, 5, 6, 7, 8, 9]);
    assert.equal(received.messages.every((message) => message.type === 'ball' && message.score.lastSeq === message.seq), true);
    assert.deepEqual({
      batter: received.messages[0].batter,
      bowler: received.messages[0].bowler,
      batterRuns: received.messages[0].batterRuns,
      extras: received.messages[0].extras,
      isLegal: received.messages[0].isLegal,
      wicket: received.messages[0].wicket,
      dismissedBatter: received.messages[0].dismissedBatter,
      createdAt: received.messages[0].createdAt,
    }, {
      batter: 'A. Sharma',
      bowler: 'B. Bowler',
      batterRuns: 3,
      extras: { wide: 0, noBall: 0, bye: 0, legBye: 0 },
      isLegal: true,
      wicket: null,
      dismissedBatter: null,
      createdAt: '2026-12-27T00:00:00.000Z',
    });
  } finally {
    await cleanup(context);
  }
});

test('connection without since sends current state, then only buffered and future live balls', async () => {
  let releaseMatch;
  let matchRequested;
  const matchStarted = new Promise((resolve) => { matchRequested = resolve; });
  const matchState = new Promise((resolve) => { releaseMatch = resolve; });
  const context = await createHub({ matchQuery: () => { matchRequested(); return matchState; } });
  const socket = connectFan(context.url);
  context.socket = socket;
  const received = collect(socket);
  try {
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    await matchStarted;
    context.eventBus.publish('demo', ball(4));
    context.eventBus.publish('demo', { type: 'leaderboard', leaderboard: [{ rank: 1, name: 'Fan', points: 10 }] });
    releaseMatch({ matchId: 'demo', teamA: 'A', teamB: 'B', status: 'live', innings: 1, runs: 3, wickets: 0, legalBalls: 3, lastSeq: 3 });
    await received.until(3);
    assert.deepEqual(received.messages.map((message) => message.type), ['state', 'ball', 'leaderboard']);
    assert.deepEqual(received.messages.slice(0, 2).map((message) => message.score.lastSeq), [3, 4]);
  } finally {
    await cleanup(context);
  }
});

test('a disconnected fan replays multiple missed balls in order and then resumes live delivery', async () => {
  let currentSeq = 4;
  const storedBalls = [ball(4)];
  const context = await createHub({
    matchQuery: async () => ({ matchId: 'demo', teamA: 'A', teamB: 'B', status: 'live', innings: 1, runs: currentSeq, wickets: 0, legalBalls: currentSeq, lastSeq: currentSeq }),
    ballDocs: storedBalls,
  });
  const first = connectFan(`${context.url}?since=3`);
  const firstReceived = collect(first);
  try {
    await new Promise((resolve, reject) => { first.once('open', resolve); first.once('error', reject); });
    await firstReceived.until(1);
    assert.deepEqual(firstReceived.messages.map((message) => message.seq), [4]);
    const firstClosed = new Promise((resolve) => first.once('close', resolve));
    first.close();
    await firstClosed;

    currentSeq = 6;
    storedBalls.push(ball(5), ball(6));
    const resumed = connectFan(`${context.url}?since=4`);
    const resumedReceived = collect(resumed);
    try {
      await new Promise((resolve, reject) => { resumed.once('open', resolve); resumed.once('error', reject); });
      await resumedReceived.until(2);
      assert.deepEqual(resumedReceived.messages.map((message) => message.seq), [5, 6]);
      context.eventBus.publish('demo', ball(7));
      await resumedReceived.until(3);
      assert.deepEqual(resumedReceived.messages.map((message) => message.seq), [5, 6, 7]);
    } finally {
      if (resumed.readyState === WebSocket.OPEN) resumed.close();
    }
  } finally {
    await cleanup({ hub: context.hub, server: context.server });
  }
});

test('50 concurrent WebSocket fans each receive ordered unique live balls within one second', async () => {
  const context = await createHub();
  const clients = Array.from({ length: 50 }, () => connectFan(`${context.url}?since=3`));
  const collectors = clients.map(collect);
  try {
    await Promise.all(clients.map((client) => new Promise((resolve, reject) => {
      client.once('open', resolve);
      client.once('error', reject);
    })));
    const startedAt = performance.now();
    context.eventBus.publish('demo', ball(4));
    context.eventBus.publish('demo', ball(5));
    await Promise.race([
      Promise.all(collectors.map((collector) => collector.until(2))),
      new Promise((_, reject) => setTimeout(() => reject(new Error('50-client delivery exceeded one second')), 1_000)),
    ]);
    assert.ok(performance.now() - startedAt < 1_000);
    for (const collector of collectors) assert.deepEqual(collector.messages.map((message) => message.seq), [4, 5]);
  } finally {
    for (const client of clients) if (client.readyState === WebSocket.OPEN) client.close();
    await cleanup({ hub: context.hub, server: context.server });
  }
});

test('required /ws query path replays missed deliveries and validates one matchId', async () => {
  const context = await createHub({ ballDocs: [ball(3)] });
  const url = new URL(context.url);
  url.pathname = '/ws';
  url.searchParams.set('matchId', 'demo');
  url.searchParams.set('since', '2');
  const socket = connectFan(url.toString());
  context.socket = socket;
  const received = collect(socket);
  try {
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    await received.until(1);
    assert.deepEqual(received.messages.map((message) => message.seq), [3]);

    const invalidUrl = new URL(context.url);
    invalidUrl.pathname = '/ws';
    invalidUrl.search = '?matchId=demo&matchId=other';
    const invalidSocket = connectFan(invalidUrl.toString());
    const status = await new Promise((resolve, reject) => {
      invalidSocket.once('unexpected-response', (_request, response) => { response.resume(); resolve(response.statusCode); });
      invalidSocket.once('open', () => reject(new Error('duplicate matchId unexpectedly opened')));
      invalidSocket.once('error', () => {});
    });
    assert.equal(status, 400);
  } finally {
    await cleanup(context);
  }
});

test('future since is rejected with a clear websocket error', async () => {
  const context = await createHub();
  const socket = connectFan(`${context.url}?since=4`);
  context.socket = socket;
  const received = collect(socket);
  try {
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    await received.until(1);
    assert.equal(received.messages[0].type, 'error');
    assert.equal(received.messages[0].error.code, 'INVALID_SINCE');
  } finally {
    await cleanup(context);
  }
});

test('WebSocket rejects missing, invalid, and expired bearer tokens without putting tokens in the URL', async () => {
  const context = await createHub();
  const expiredToken = jwt.sign({ sub: 'fan-id' }, jwtSecret, { expiresIn: -1 });
  try {
    const missingSubjectToken = jwt.sign({}, jwtSecret);
    for (const [token, expectedStatus] of [[null, 401], ['not-a-jwt', 401], [expiredToken, 401], [missingSubjectToken, 401]]) {
      const socket = connectFan(context.url, token);
      assert.equal(new URL(context.url).searchParams.has('token'), false);
      const status = await new Promise((resolve, reject) => {
        socket.once('unexpected-response', (_request, response) => { response.resume(); resolve(response.statusCode); });
        socket.once('open', () => reject(new Error('unauthorized WebSocket unexpectedly opened')));
        socket.once('error', () => {});
      });
      assert.equal(status, expectedStatus);
    }
  } finally {
    await cleanup(context);
  }
});

test('WebSocket verifies the database user and permits fans only', async () => {
  const context = await createHub({ users: new Map([
    ['fan-id', { _id: 'fan-id', role: 'fan' }],
    ['admin-id', { _id: 'admin-id', role: 'admin' }],
  ]) });
  const adminToken = jwt.sign({ sub: 'admin-id' }, jwtSecret);
  const missingUserToken = jwt.sign({ sub: 'deleted-id' }, jwtSecret);
  try {
    for (const [token, expectedStatus] of [[adminToken, 403], [missingUserToken, 401]]) {
      const socket = connectFan(context.url, token);
      const status = await new Promise((resolve, reject) => {
        socket.once('unexpected-response', (_request, response) => { response.resume(); resolve(response.statusCode); });
        socket.once('open', () => reject(new Error('unauthorized WebSocket unexpectedly opened')));
        socket.once('error', () => {});
      });
      assert.equal(status, expectedStatus);
    }
    const fan = connectFan(context.url);
    try {
      await new Promise((resolve, reject) => { fan.once('open', resolve); fan.once('error', reject); });
    } finally {
      fan.terminate();
    }
  } finally {
    await cleanup(context);
  }
});
