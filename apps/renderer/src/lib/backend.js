export async function createBackend({ mode, wsUrl, room, onMessage, onStatus }) {
  if (mode === 'wasm') {
    throw new Error('Wasm mode is no longer supported. Use native mode with Iroh.');
  }
  return createNativeBackend({ wsUrl, onMessage, onStatus });
}

function createNativeBackend({ wsUrl, onMessage, onStatus }) {
  let socket = null;
  let closed = false;
  let reconnectTimer = null;

  const connect = () => {
    if (closed) return;
    onStatus?.('connecting');
    socket = new WebSocket(wsUrl);

    socket.addEventListener('open', () => {
      onStatus?.('connected');
    });

    socket.addEventListener('close', () => {
      if (closed) return;
      onStatus?.('disconnected');
      scheduleReconnect();
    });

    socket.addEventListener('error', () => {
      if (closed) return;
      onStatus?.('error');
      scheduleReconnect();
    });

    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      const parsed = safeJson(event.data);
      if (parsed) {
        onMessage?.(parsed);
      }
    });
  };

  const scheduleReconnect = () => {
    if (closed || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, 1000);
  };

  connect();

  return {
    sendCursor(x, y) {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'cursor', x, y }));
      }
    },
    sendDocUpdate(text) {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'doc_update', text }));
      }
    },
    close() {
      closed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (socket) {
        socket.close();
      }
    }
  };
}

function safeJson(payload) {
  try {
    return JSON.parse(payload);
  } catch (error) {
    console.warn('Failed to parse message', error);
    return null;
  }
}
