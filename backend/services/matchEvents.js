export function createMatchEventBus() {
  const subscribers = new Map();
  const localObservers = new Set();
  const notify = (matchId, event) => {
    for (const listener of subscribers.get(matchId) || []) {
      try {
        listener(event);
      } catch (error) {
        console.error('Match event subscriber failed:', error);
      }
    }
  };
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
      notify(matchId, event);
      for (const observer of localObservers) {
        try {
          observer(matchId, event);
        } catch (error) {
          console.error('Match event observer failed:', error);
        }
      }
    },
    publishRemote(matchId, event) {
      notify(matchId, event);
    },
    observeLocal(observer) {
      localObservers.add(observer);
      return () => localObservers.delete(observer);
    },
  };
}

export const matchEvents = createMatchEventBus();
