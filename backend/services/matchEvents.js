export function createMatchEventBus() {
  const subscribers = new Map();
  return {
    subscribe(matchId, listener) {
      if (!subscribers.has(matchId)) subscribers.set(matchId, new Set());
      const listeners = subscribers.get(matchId);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) subscribers.delete(matchId);
      };
    },
    publish(matchId, event) {
      for (const listener of subscribers.get(matchId) || []) {
        try {
          listener(event);
        } catch (error) {
          console.error('Match event subscriber failed:', error);
        }
      }
    },
  };
}

export const matchEvents = createMatchEventBus();
