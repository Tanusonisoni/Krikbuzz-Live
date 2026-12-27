import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectLiveMatch } from '../../frontend/src/services/liveSocket.mjs';

class FakeWebSocket {
  static instances = [];

  constructor(url, protocols) {
    this.url = url;
    this.protocols = protocols;
    this.readyState = 0;
    this.closed = [];
    FakeWebSocket.instances.push(this);
  }

  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  receive(event) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }

  close(code = 1000, reason = '') {
    this.closed.push({ code, reason });
    this.readyState = 3;
    this.onclose?.();
  }
}

test('client deduplicates balls, resumes from the last seq with backoff, and catches up after a gap', () => {
  FakeWebSocket.instances = [];
  const timers = [];
  const received = [];
  const connection = connectLiveMatch({
    url: 'ws://localhost:3000/ws/matches/demo',
    token: 'signed-test-token',
    WebSocketImpl: FakeWebSocket,
    onEvent: (event) => received.push(event),
    setTimer: (callback, delay) => { const timer = { callback, delay }; timers.push(timer); return timer; },
    clearTimer: () => {},
    random: () => 0.5,
    baseDelayMs: 100,
  });

  const first = FakeWebSocket.instances[0];
  assert.deepEqual(first.protocols, ['krikbuzz-live', 'bearer.signed-test-token']);
  first.open();
  first.receive({ type: 'state', score: { lastSeq: 5 } });
  first.receive({ type: 'ball', seq: 5 });
  first.receive({ type: 'ball', seq: 6 });
  assert.equal(connection.lastSeq, 6);
  assert.deepEqual(received.map((event) => event.type === 'ball' ? event.seq : event.type), ['state', 6]);

  first.close(1006, 'network lost');
  assert.equal(timers[0].delay, 100);
  timers[0].callback();
  const second = FakeWebSocket.instances[1];
  assert.equal(new URL(second.url).searchParams.get('since'), '6');
  second.open();
  second.receive({ type: 'ball', seq: 8 });
  assert.equal(second.closed[0].code, 4001);
  second.close(4001, 'gap');
  assert.equal(timers[1].delay, 200);
  timers[1].callback();
  const third = FakeWebSocket.instances[2];
  assert.equal(new URL(third.url).searchParams.get('since'), '6');
  third.open();
  third.receive({ type: 'ball', seq: 7 });
  third.receive({ type: 'ball', seq: 7 });
  assert.equal(connection.lastSeq, 7);
  assert.deepEqual(received.filter((event) => event.type === 'ball').map((event) => event.seq), [6, 7]);
  connection.close();
});
