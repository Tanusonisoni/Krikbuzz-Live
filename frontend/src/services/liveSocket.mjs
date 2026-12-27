export function connectLiveMatch({
  url,
  token,
  WebSocketImpl = globalThis.WebSocket,
  initialSeq = null,
  onEvent = () => {},
  onStatus = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  random = Math.random,
  baseDelayMs = 500,
  maxDelayMs = 15_000,
}) {
  if (typeof WebSocketImpl !== 'function') throw new Error('WebSocket is not available in this environment');
  let cursor = initialSeq;
  let attempt = 0;
  let socket;
  let reconnectTimer;
  let disposed = false;

  const socketUrl = () => {
    const parsed = new URL(url);
    if (cursor === null) parsed.searchParams.delete('since');
    else parsed.searchParams.set('since', String(cursor));
    return parsed.toString();
  };

  const scheduleReconnect = () => {
    if (disposed || reconnectTimer) return;
    onStatus('reconnecting');
    const exponential = Math.min(maxDelayMs, baseDelayMs * (2 ** attempt));
    const delay = Math.round(exponential * (0.8 + random() * 0.4));
    attempt += 1;
    reconnectTimer = setTimer(() => {
      reconnectTimer = undefined;
      open();
    }, delay);
  };

  const open = () => {
    if (disposed) return;
    onStatus(attempt === 0 ? 'connecting' : 'reconnecting');
    try {
      const protocols = token ? ['krikbuzz-live', `bearer.${token}`] : ['krikbuzz-live'];
      socket = new WebSocketImpl(socketUrl(), protocols);
    } catch {
      scheduleReconnect();
      return;
    }
    socket.onopen = () => onStatus('connected');
    socket.onmessage = (message) => {
      let event;
      try {
        event = JSON.parse(typeof message.data === 'string' ? message.data : String(message.data));
      } catch {
        onStatus('error');
        return;
      }
      if (event.type === 'state' && Number.isSafeInteger(event.score?.lastSeq)) {
        if (cursor === null || event.score.lastSeq >= cursor) cursor = event.score.lastSeq;
        onEvent(event);
        return;
      }
      if (event.type === 'ball') {
        if (!Number.isSafeInteger(event.seq) || event.seq < 1 || (cursor !== null && event.seq <= cursor)) return;
        if (cursor !== null && event.seq !== cursor + 1) {
          socket.close(4001, 'Sequence gap; reconnecting for replay');
          return;
        }
        cursor = event.seq;
        attempt = 0;
      }
      onEvent(event);
    };
    socket.onclose = () => {
      if (socket && socket.readyState !== 3) return;
      scheduleReconnect();
    };
    socket.onerror = () => {};
  };

  open();
  return {
    get lastSeq() { return cursor; },
    close() {
      disposed = true;
      if (reconnectTimer) clearTimer(reconnectTimer);
      reconnectTimer = undefined;
      socket?.close(1000, 'Client disconnected');
      onStatus('disconnected');
    },
  };
}
