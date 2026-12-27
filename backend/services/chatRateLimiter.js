import { randomUUID } from 'node:crypto';
import { AppError } from './errors.js';

const consumeScript = "local now = tonumber(ARGV[1]); local window = tonumber(ARGV[3]); redis.call('zremrangebyscore', KEYS[1], '-inf', now - window); local count = redis.call('zcard', KEYS[1]); if count >= tonumber(ARGV[4]) then return {0, count} end; redis.call('zadd', KEYS[1], now, ARGV[2]); redis.call('pexpire', KEYS[1], window); return {1, count + 1}";

export function createInMemoryChatRateLimiter({ limit = 5, windowMs = 10_000, now = Date.now, cleanupEveryMs = 60_000 } = {}) {
  const users = new Map();
  const cleanup = setInterval(() => {
    const cutoff = now() - windowMs;
    for (const [userId, hits] of users) {
      const recent = hits.filter((timestamp) => timestamp > cutoff);
      if (recent.length === 0) users.delete(userId);
      else users.set(userId, recent);
    }
  }, cleanupEveryMs);
  cleanup.unref?.();

  return {
    async consume(userId) {
      const timestamp = now();
      const recent = (users.get(userId) || []).filter((hit) => timestamp - hit < windowMs);
      if (recent.length >= limit) throw new AppError(429, 'CHAT_RATE_LIMITED', 'You can send up to 5 messages every 10 seconds');
      recent.push(timestamp);
      users.set(userId, recent);
    },
    close() { clearInterval(cleanup); users.clear(); },
  };
}

export function createRedisChatRateLimiter(redisClient, { limit = 5, windowMs = 10_000, prefix = 'krikbuzz:chat-rate:', now = Date.now, makeId = randomUUID } = {}) {
  return {
    async consume(userId) {
      try {
        const result = await redisClient.eval(consumeScript, {
          keys: [`${prefix}${userId}`],
          arguments: [String(now()), makeId(), String(windowMs), String(limit)],
        });
        const allowed = Number(Array.isArray(result) ? result[0] : result);
        if (allowed !== 1) throw new AppError(429, 'CHAT_RATE_LIMITED', 'You can send up to 5 messages every 10 seconds');
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(503, 'CHAT_RATE_LIMIT_UNAVAILABLE', 'Chat rate limiting is temporarily unavailable');
      }
    },
  };
}

let activeRateLimiter = createInMemoryChatRateLimiter();

export const sharedChatRateLimiter = {
  consume(userId) { return activeRateLimiter.consume(userId); },
};

export function configureSharedChatRateLimiter(rateLimiter) {
  const previous = activeRateLimiter;
  activeRateLimiter = rateLimiter;
  previous.close?.();
}

export function closeSharedChatRateLimiter() {
  activeRateLimiter.close?.();
}
