import { WebSocket, WebSocketServer } from 'ws';
import jwt from 'jsonwebtoken';
import { scoreSnapshot } from './scoring.js';
import { matchEvents } from './matchEvents.js';

const matchIdPattern = /^[a-zA-Z0-9_-]{1,64}$/;
const maximumBufferedBytes = 256 * 1024;

function send(socket, payload) {
  if (socket.readyState !== WebSocket.OPEN) return false;
  if (socket.bufferedAmount > maximumBufferedBytes) {
    socket.close(1013, 'Client cannot keep up with the live feed');
    return false;
  }
  try {
    socket.send(JSON.stringify(payload));
    return true;
  } catch {
    socket.terminate();
    return false;
  }
}

function rejectUpgrade(socket, status, message) {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`);
  socket.destroy();
}

export function attachMatchWebSocketServer(server, {
  MatchModel,
  BallModel,
  UserModel,
  jwtSecret = process.env.JWT_SECRET,
  eventBus = matchEvents,
  allowedOrigin = process.env.CLIENT_URL || 'http://localhost:5173',
  pingIntervalMs = 30_000,
} = {}) {
  const webSocketServer = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    perMessageDeflate: false,
    handleProtocols: (protocols) => protocols.has('krikbuzz-live') ? 'krikbuzz-live' : false,
  });

  server.on('upgrade', (request, socket, head) => {
    void (async () => {
      if (typeof request.url !== 'string' || request.url.length > 2048) return rejectUpgrade(socket, '400 Bad Request', 'Invalid websocket URL');
      let url;
      try {
        url = new URL(request.url, 'http://localhost');
      } catch {
        return rejectUpgrade(socket, '400 Bad Request', 'Invalid websocket URL');
      }
      let matchId;
      if (url.pathname === '/ws') {
        const matchIds = url.searchParams.getAll('matchId');
        if (matchIds.length !== 1) return rejectUpgrade(socket, '400 Bad Request', 'matchId must be supplied exactly once');
        matchId = matchIds[0];
      } else {
        const match = /^\/ws\/matches\/([^/]+)$/.exec(url.pathname);
        if (!match) return rejectUpgrade(socket, '404 Not Found', 'Unknown websocket path');
        if (url.searchParams.has('matchId')) return rejectUpgrade(socket, '400 Bad Request', 'matchId must be supplied in the path or query, not both');
        try {
          matchId = decodeURIComponent(match[1]);
        } catch {
          return rejectUpgrade(socket, '400 Bad Request', 'Invalid matchId');
        }
      }
      if (!matchIdPattern.test(matchId)) return rejectUpgrade(socket, '400 Bad Request', 'Invalid matchId');
      const sinceValues = url.searchParams.getAll('since');
      if (sinceValues.length > 1 || (sinceValues.length === 1 && (!/^\d+$/.test(sinceValues[0]) || !Number.isSafeInteger(Number(sinceValues[0]))))) {
        return rejectUpgrade(socket, '400 Bad Request', 'since must be a non-negative safe integer');
      }
      const origin = request.headers.origin;
      if (origin && allowedOrigin && origin !== allowedOrigin) return rejectUpgrade(socket, '403 Forbidden', 'Origin is not allowed');

      const protocols = (request.headers['sec-websocket-protocol'] || '').split(',').map((value) => value.trim());
      const tokenProtocols = protocols.filter((value) => value.startsWith('bearer.'));
      if (!protocols.includes('krikbuzz-live') || tokenProtocols.length !== 1) {
        return rejectUpgrade(socket, '401 Unauthorized', 'A fan bearer token is required');
      }
      if (!jwtSecret || !UserModel) return rejectUpgrade(socket, '503 Service Unavailable', 'WebSocket authentication is unavailable');

      let claims;
      try {
        claims = jwt.verify(tokenProtocols[0].slice('bearer.'.length), jwtSecret);
      } catch {
        return rejectUpgrade(socket, '401 Unauthorized', 'The bearer token is invalid or expired');
      }
      if (!claims || typeof claims.sub !== 'string' || claims.sub.length === 0) {
        return rejectUpgrade(socket, '401 Unauthorized', 'The bearer token is invalid or expired');
      }
      let user;
      try {
        user = await UserModel.findById(claims.sub);
      } catch {
        return rejectUpgrade(socket, '503 Service Unavailable', 'WebSocket authentication is unavailable');
      }
      if (!user) return rejectUpgrade(socket, '401 Unauthorized', 'The account is not available');
      if (user.role !== 'fan') return rejectUpgrade(socket, '403 Forbidden', 'Only fans can subscribe to match feeds');

      const since = sinceValues.length === 0 ? null : Number(sinceValues[0]);
      webSocketServer.handleUpgrade(request, socket, head, (client) => {
        webSocketServer.emit('connection', client, request, { matchId, since });
      });
    })().catch(() => {
      if (!socket.destroyed) rejectUpgrade(socket, '503 Service Unavailable', 'WebSocket authentication is unavailable');
    });
  });

  webSocketServer.on('connection', (client, _request, { matchId, since }) => {
    let phase = 'replay';
    let cursor = since ?? 0;
    let pending = [];
    let deliveryQueue = Promise.resolve();
    const deliverEvent = async (event) => {
      if (event.type === 'ball') return sendOrdered(event);
      send(client, event);
    };
    const unsubscribe = eventBus.subscribe(matchId, (event) => {
      if (phase === 'replay') {
        pending.push(event);
        if (pending.length > 10_000) client.close(1013, 'Replay buffer exceeded');
      }
      else {
        deliveryQueue = deliveryQueue
          .then(() => deliverEvent(event))
          .catch((error) => fail(error));
      }
    });

    const fail = (error) => {
      if (client.readyState !== WebSocket.OPEN) return;
      send(client, { type: 'error', error: { code: error.code || 'REPLAY_FAILED', message: error.message || 'Unable to replay match history' } });
      client.close(error.status >= 400 && error.status < 500 ? 1008 : 1011, 'Match feed unavailable');
    };

    const sendBall = (ball) => {
      if (ball.seq <= cursor) return;
      if (ball.seq !== cursor + 1) throw new Error(`Missing persistent ball sequence ${cursor + 1}`);
      const score = ball.score || ball.scoreSnapshot;
      if (!score) throw new Error(`Ball sequence ${ball.seq} has no persisted score snapshot`);
      const delivered = send(client, {
        type: 'ball',
        seq: ball.seq,
        innings: ball.innings,
        over: ball.over,
        ball: ball.ball,
        batter: ball.batter,
        bowler: ball.bowler ?? null,
        batterRuns: ball.batterRuns,
        runs: ball.runs,
        extras: ball.extras,
        isLegal: ball.isLegal,
        wickets: ball.wicket ? 1 : 0,
        wicket: ball.wicket || null,
        dismissedBatter: ball.dismissedBatter ?? null,
        commentary: ball.commentary,
        createdAt: ball.createdAt,
        score,
      });
      if (delivered) cursor = ball.seq;
    };

    const readBalls = async (after, through = Number.MAX_SAFE_INTEGER) => BallModel
      .find({ matchId, seq: { $gt: after, $lte: through } })
      .sort({ seq: 1 })
      .lean();

    const sendOrdered = async (ball) => {
      if (!Number.isSafeInteger(ball.seq) || ball.seq < 1 || ball.seq <= cursor) return;
      if (ball.seq > cursor + 1) {
        const missing = await readBalls(cursor, ball.seq);
        for (const stored of missing) {
          if (stored.seq <= cursor) continue;
          sendBall(stored);
        }
      }
      if (ball.seq > cursor) sendBall(ball);
    };

    const replay = async () => {
      const matchState = await MatchModel.findOne({ matchId }).lean();
      if (!matchState) {
        const error = new Error('Match not found');
        error.status = 404;
        error.code = 'MATCH_NOT_FOUND';
        throw error;
      }
      if (since === null) {
        cursor = matchState.lastSeq;
        send(client, { type: 'state', score: scoreSnapshot(matchState) });
      } else {
        if (since > matchState.lastSeq) {
          const error = new Error('since cannot be greater than the current match sequence');
          error.status = 400;
          error.code = 'INVALID_SINCE';
          throw error;
        }
        cursor = since;
        const history = await readBalls(since);
        for (const ball of history) await sendOrdered(ball);
      }

      while (pending.length > 0) {
        const batch = pending;
        pending = [];
        const balls = batch.filter((event) => event.type === 'ball').sort((left, right) => left.seq - right.seq);
        const otherEvents = batch.filter((event) => event.type !== 'ball');
        for (const event of balls) await sendOrdered(event);
        for (const event of otherEvents) await deliverEvent(event);
      }
      phase = 'live';
    };

    client.isAlive = true;
    client.on('pong', () => { client.isAlive = true; });
    client.on('message', () => client.close(1008, 'The match feed is read only'));
    client.once('close', unsubscribe);
    client.once('error', unsubscribe);
    void replay().catch(fail);
  });

  const heartbeat = setInterval(() => {
    for (const client of webSocketServer.clients) {
      if (!aliveFor(client)) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      try { client.ping(); } catch { client.terminate(); }
    }
  }, pingIntervalMs);
  heartbeat.unref?.();

  function aliveFor(client) {
    if (client.isAlive === undefined) client.isAlive = true;
    return client.isAlive;
  }

  return {
    webSocketServer,
    async close() {
      clearInterval(heartbeat);
      for (const client of webSocketServer.clients) client.terminate();
      await new Promise((resolve) => webSocketServer.close(resolve));
    },
  };
}
