import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMatchEventBus } from '../services/matchEvents.js';
import { connectRedisEventBridge } from '../services/redisEvents.js';
import { startRedisSimulatorCoordinator } from '../services/simulatorCoordinator.js';

class FakePubSubBroker {
  constructor() {
    this.clients = new Set();
  }
}

class FakePubSubClient {
  constructor(broker) {
    this.broker = broker;
    this.listeners = new Map();
    this.errors = [];
    broker.clients.add(this);
  }

  duplicate() { return new FakePubSubClient(this.broker); }
  on(event, callback) { if (event === 'error') this.errors.push(callback); return this; }
  async connect() {}
  async subscribe(channel, callback) { this.listeners.set(channel, callback); }
  async publish(channel, message) {
    let delivered = 0;
    for (const client of this.broker.clients) {
      const listener = client.listeners.get(channel);
      if (listener) { listener(message); delivered += 1; }
    }
    return delivered;
  }
  async quit() { this.broker.clients.delete(this); }
}

class FakeRedisLock {
  constructor(lockState) { this.lockState = lockState; }

  async set(_key, token, options) {
    const active = this.lockState.expiresAt > Date.now();
    if (options.NX && active) return null;
    this.lockState.token = token;
    this.lockState.expiresAt = Date.now() + options.PX;
    return 'OK';
  }

  async eval(script, { arguments: args }) {
    const [token, ttl] = args;
    if (this.lockState.expiresAt <= Date.now() || this.lockState.token !== token) return 0;
    if (script.includes('pexpire')) {
      this.lockState.expiresAt = Date.now() + Number(ttl);
      return 1;
    }
    this.lockState.token = undefined;
    this.lockState.expiresAt = 0;
    return 1;
  }
}

test('Redis event bridge broadcasts persisted events across instance-local buses without echo loops', async () => {
  const broker = new FakePubSubBroker();
  const createRedisClient = () => new FakePubSubClient(broker);
  const firstBus = createMatchEventBus();
  const secondBus = createMatchEventBus();
  const received = [];
  secondBus.subscribe('demo', (event) => received.push(event));
  const first = await connectRedisEventBridge('redis://test', { eventBus: firstBus, createRedisClient });
  const second = await connectRedisEventBridge('redis://test', { eventBus: secondBus, createRedisClient });
  try {
    firstBus.publish('demo', { type: 'ball', seq: 9 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(received, [{ type: 'ball', seq: 9 }]);
    secondBus.publishRemote('demo', { type: 'commentary', seq: 9 });
    assert.deepEqual(received, [{ type: 'ball', seq: 9 }, { type: 'commentary', seq: 9 }]);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test('Redis lease allows one simulator leader and hands leadership off after release', async () => {
  const lock = { token: undefined, expiresAt: 0 };
  const redisClient = new FakeRedisLock(lock);
  let active = 0;
  let starts = 0;
  const makeSimulator = () => {
    starts += 1;
    active += 1;
    assert.equal(active, 1, 'simulators must not overlap');
    return async () => { active -= 1; };
  };
  const options = { lockTtlMs: 100, renewEveryMs: 20, retryEveryMs: 5, makeSimulator, onError: (error) => { throw error; } };
  const stopFirst = startRedisSimulatorCoordinator(redisClient, async () => {}, options);
  const stopSecond = startRedisSimulatorCoordinator(redisClient, async () => {}, options);
  try {
    await new Promise((resolve) => setTimeout(resolve, 12));
    assert.equal(starts, 1);
    assert.equal(active, 1);
    await stopFirst();
    await new Promise((resolve) => setTimeout(resolve, 12));
    assert.equal(starts, 2);
    assert.equal(active, 1);
  } finally {
    await Promise.all([stopFirst(), stopSecond()]);
  }
  assert.equal(active, 0);
});

test('losing Redis lease stops the current simulator before retrying', { timeout: 1_000 }, async () => {
  let stopCalls = 0;
  let renewal = 0;
  let resolveStopped;
  const stopped = new Promise((resolve) => { resolveStopped = resolve; });
  const redisClient = {
    async set() { return 'OK'; },
    async eval(script) {
      if (script.includes('pexpire')) return ++renewal === 1 ? 1 : 0;
      return 1;
    },
  };
  const stop = startRedisSimulatorCoordinator(redisClient, async () => {}, {
    lockTtlMs: 50, renewEveryMs: 4, retryEveryMs: 4,
    makeSimulator: () => async () => { stopCalls += 1; resolveStopped(); },
    onError: (error) => { throw error; },
  });
  try {
    await stopped;
    assert.equal(stopCalls, 1);
  } finally {
    await stop();
  }
});
