export async function createBackend({ mode, wsUrl, room, onMessage, onStatus }) {
  if (mode === 'wasm') {
    return await createWasmBackend({ room, onMessage, onStatus });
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

async function createWasmBackend({ room, onMessage, onStatus }) {
  const wasmUrl = import.meta.env.VITE_WASM_PKG_URL;
  if (!wasmUrl) {
    throw new Error('VITE_WASM_PKG_URL is not set. Build wasm and set the env var.');
  }

  const wasmModule = await import(/* @vite-ignore */ wasmUrl);
  if (wasmModule.default) {
    await wasmModule.default();
  }

  const backend = new wasmModule.WasmBackend(room, (payload) => {
    const parsed = safeJson(payload);
    if (parsed) {
      onMessage?.(parsed);
    }
  });

  onStatus?.('connected');

  return {
    sendCursor(x, y) {
      backend.sendCursor(x, y);
    },
    close() {}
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
