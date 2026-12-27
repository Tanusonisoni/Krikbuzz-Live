import { createClient } from 'redis';
import { matchEvents } from './matchEvents.js';

const eventChannel = 'krikbuzz:match-events:v1';

export async function connectRedisEventBridge(redisUrl, {
  eventBus = matchEvents,
  createRedisClient = createClient,
  onError = (error) => console.error('Redis match-event bridge error:', error),
} = {}) {
  const publisher = createRedisClient({ url: redisUrl });
  const subscriber = publisher.duplicate();
  publisher.on('error', onError);
  subscriber.on('error', onError);
  await Promise.all([publisher.connect(), subscriber.connect()]);

  const receive = (raw) => {
    try {
      const message = JSON.parse(raw);
      if (typeof message.matchId === 'string' && message.event && typeof message.event.type === 'string') {
        eventBus.publishRemote(message.matchId, message.event);
      }
    } catch (error) {
      onError(error);
    }
  };
  let closed = false;
  const restoreSubscription = () => {
    if (!closed) void subscriber.subscribe(eventChannel, receive).catch(onError);
  };
  subscriber.on('ready', restoreSubscription);
  await subscriber.subscribe(eventChannel, receive);
  const stopObserving = eventBus.observeLocal((matchId, event) => {
    void publisher.publish(eventChannel, JSON.stringify({ matchId, event })).catch(onError);
  });

  return {
    publisher,
    subscriber,
    async close() {
      if (closed) return;
      closed = true;
      stopObserving();
      await Promise.allSettled([subscriber.quit(), publisher.quit()]);
    },
  };
}
