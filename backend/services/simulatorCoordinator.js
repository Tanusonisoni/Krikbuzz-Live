import { randomUUID } from 'node:crypto';
import { startSimulator } from './simulator.js';

const lockKey = 'krikbuzz:simulator:demo';
const renewScript = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";
const releaseScript = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

export function startRedisSimulatorCoordinator(redisClient, record, {
  intervalMs = 1500,
  lockTtlMs = 10_000,
  renewEveryMs = 3_000,
  retryEveryMs = 2_000,
  safetyMarginMs = Math.min(1_000, Math.max(5, Math.floor(lockTtlMs * 0.2))),
  makeSimulator = startSimulator,
  onError = (error) => console.error('Redis simulator coordinator error:', error),
} = {}) {
  let stopped = false;
  let token;
  let stopSimulator;
  let timer;
  let wake;
  let leaseWatchdog;

  const armLeaseWatchdog = (leaderToken) => {
    clearTimeout(leaseWatchdog);
    leaseWatchdog = setTimeout(() => {
      if (token !== leaderToken) return;
      onError(new Error('Simulator lease renewal missed its safety deadline'));
      void stopLeadership();
    }, Math.max(1, lockTtlMs - safetyMarginMs));
  };

  const stopLeadership = async () => {
    clearTimeout(leaseWatchdog);
    leaseWatchdog = undefined;
    const currentToken = token;
    token = undefined;
    if (stopSimulator) {
      await stopSimulator();
      stopSimulator = undefined;
    }
    if (currentToken) {
      try {
        await redisClient.eval(releaseScript, { keys: [lockKey], arguments: [currentToken] });
      } catch (error) {
        onError(error);
      }
    }
  };

  const sleep = (delay) => new Promise((resolve) => {
    wake = resolve;
    timer = setTimeout(resolve, delay);
  });

  const loop = async () => {
    while (!stopped) {
      try {
        if (!token) {
          const candidate = randomUUID();
          const result = await redisClient.set(lockKey, candidate, { NX: true, PX: lockTtlMs });
          if (result === 'OK') {
            token = candidate;
            armLeaseWatchdog(candidate);
            stopSimulator = makeSimulator(record, { intervalMs });
          }
          await sleep(result === 'OK' ? renewEveryMs : retryEveryMs);
        } else {
          const renewed = await redisClient.eval(renewScript, { keys: [lockKey], arguments: [token, String(lockTtlMs)] });
          if (Number(renewed) !== 1) {
            await stopLeadership();
            await sleep(retryEveryMs);
          } else {
            armLeaseWatchdog(token);
            await sleep(renewEveryMs);
          }
        }
      } catch (error) {
        onError(error);
        if (token) await stopLeadership();
        await sleep(retryEveryMs);
      }
      timer = undefined;
      wake = undefined;
    }
  };

  const loopPromise = loop();
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    wake?.();
    await loopPromise;
    await stopLeadership();
  };
}
