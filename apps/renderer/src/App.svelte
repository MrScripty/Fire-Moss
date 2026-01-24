<script>
  import { createBackend } from './lib/backend.js';

  const config = window.backendConfig ?? {};

  const mode = config.mode ?? import.meta.env.VITE_BACKEND_MODE ?? 'native';
  const wsUrl = config.wsUrl ?? import.meta.env.VITE_BACKEND_WS_URL ?? 'ws://127.0.0.1:3210/ws';
  const room = config.room ?? import.meta.env.VITE_ROOM ?? 'default';

  let status = $state('starting');
  let peerId = $state('');
  let cursors = $state({});
  let local = $state({ x: 0, y: 0 });
  let backend = null;
  let rafId = 0;
  let lastPoint = { x: 0, y: 0 };
  let cleanupTimer;
  let textValue = $state('');
  let initialized = false;

  const STALE_MS = 3000;

  function handlePointer(event) {
    lastPoint = { x: event.clientX, y: event.clientY };
    if (!rafId) {
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        local = { ...lastPoint };
        backend?.sendCursor(lastPoint.x, lastPoint.y);
      });
    }
  }

  function handleMessage(message) {
    if (message.type === 'hello') {
      peerId = message.peer_id;
      return;
    }

    if (message.type === 'cursor') {
      if (message.peer_id === peerId) return;
      const existing = cursors[message.peer_id];
      const color = existing?.color ?? colorFromId(message.peer_id);
        cursors = {
          ...cursors,
          [message.peer_id]: {
            x: message.x,
            y: message.y,
            ts: message.ts || Date.now(),
            color
          }
        };
    }

    if (message.type === 'doc_update' || message.type === 'doc_state') {
      if (typeof message.text === 'string' && message.text !== textValue) {
        textValue = message.text;
      }
    }
  }

  function colorFromId(id) {
    let hash = 0;
    for (let i = 0; i < id.length; i += 1) {
      hash = (hash * 31 + id.charCodeAt(i)) | 0;
    }
    const hue = Math.abs(hash) % 360;
    return `hsl(${hue} 70% 60%)`;
  }

  $effect(() => {
    if (initialized) {
      return;
    }
    initialized = true;

    (async () => {
      backend = await createBackend({
        mode,
        wsUrl,
        room,
        onMessage: handleMessage,
        onStatus: (next) => {
          status = next;
        }
      });
    })();

    window.addEventListener('pointermove', handlePointer);
    window.addEventListener('pointerdown', handlePointer);

    cleanupTimer = setInterval(() => {
      const now = Date.now();
      const next = {};
      for (const [id, cursor] of Object.entries(cursors)) {
        if (now - cursor.ts < STALE_MS) {
          next[id] = cursor;
        }
      }
      if (Object.keys(next).length !== Object.keys(cursors).length) {
        cursors = next;
      }
    }, 800);

    return () => {
      window.removeEventListener('pointermove', handlePointer);
      window.removeEventListener('pointerdown', handlePointer);
      if (cleanupTimer) clearInterval(cleanupTimer);
      backend?.close();
    };
  });

  function handleTextInput(event) {
    const next = event.currentTarget.value;
    backend?.sendDocUpdate(next);
  }
</script>

<div class="app">
  <header>
    <div class="title">Fire Moss — P2P Cursor Mesh</div>
    <div class="meta">
      <span class="badge">{mode}</span>
      <span class="badge">room: {room}</span>
      <span class="badge">status: {status}</span>
      <span class="badge">ws: {wsUrl.replace('ws://', '')}</span>
      {#if peerId}
        <span class="badge">peer: {peerId.slice(0, 8)}</span>
      {/if}
    </div>
    <div class="hint">Open a second instance to watch cursors sync in real time.</div>
  </header>

  <div class="stage">
    <div class="editor">
      <div class="editor-title">Shared Text</div>
      <textarea
        class="editor-input"
        bind:value={textValue}
        oninput={handleTextInput}
        placeholder="Type here to broadcast CRDT text..."
      ></textarea>
    </div>

    {#each Object.entries(cursors) as [id, cursor]}
      <div
        class="cursor"
        style={`transform: translate(${cursor.x}px, ${cursor.y}px); --color: ${cursor.color};`}
      >
        <div class="dot"></div>
        <div class="label">{id.slice(0, 6)}</div>
      </div>
    {/each}

    <div
      class="cursor self"
      style={`transform: translate(${local.x}px, ${local.y}px);`}
    >
      <div class="ring"></div>
    </div>
  </div>
</div>

<style>
  :global(body) {
    margin: 0;
    background: #0b0b12;
    color: #ecebff;
    font-family: 'Space Grotesk', 'Segoe UI', sans-serif;
    overflow: hidden;
  }

  :global(*) {
    box-sizing: border-box;
  }

  .app {
    position: relative;
    width: 100vw;
    height: 100vh;
    background:
      radial-gradient(1200px 800px at 10% 10%, rgba(114, 78, 255, 0.18), transparent 60%),
      radial-gradient(900px 600px at 90% 20%, rgba(0, 180, 220, 0.18), transparent 60%),
      radial-gradient(1000px 700px at 50% 90%, rgba(12, 220, 160, 0.12), transparent 70%),
      #0b0b12;
  }

  header {
    position: absolute;
    top: 24px;
    left: 24px;
    z-index: 10;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 14px 18px;
    border-radius: 14px;
    background: rgba(12, 12, 20, 0.68);
    border: 1px solid rgba(255, 255, 255, 0.08);
    backdrop-filter: blur(12px);
  }

  .title {
    font-size: 18px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #f7f5ff;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 12px;
    color: rgba(240, 240, 255, 0.75);
  }

  .badge {
    padding: 4px 8px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
  }

  .hint {
    font-size: 12px;
    color: rgba(240, 240, 255, 0.6);
  }

  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }

  .editor {
    position: absolute;
    right: 24px;
    top: 24px;
    width: min(420px, 90vw);
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px;
    border-radius: 16px;
    background: rgba(10, 10, 18, 0.75);
    border: 1px solid rgba(255, 255, 255, 0.08);
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
    backdrop-filter: blur(14px);
    z-index: 5;
  }

  .editor-title {
    font-size: 12px;
    letter-spacing: 0.22em;
    text-transform: uppercase;
    color: rgba(240, 240, 255, 0.6);
  }

  .editor-input {
    min-height: 160px;
    resize: vertical;
    border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    padding: 12px 14px;
    font-size: 14px;
    font-family: 'Space Grotesk', 'Segoe UI', sans-serif;
    background: rgba(9, 9, 16, 0.7);
    color: #f3f1ff;
    outline: none;
  }

  .editor-input:focus {
    border-color: rgba(120, 200, 255, 0.5);
    box-shadow: 0 0 0 2px rgba(120, 200, 255, 0.25);
  }

  .cursor {
    position: absolute;
    left: 0;
    top: 0;
    transform: translate(-9999px, -9999px);
    pointer-events: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }

  .cursor .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--color);
    box-shadow: 0 0 16px var(--color);
  }

  .cursor .label {
    font-size: 10px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    padding: 2px 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.12);
    color: #f1f1ff;
  }

  .cursor.self .ring {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    border: 2px solid rgba(255, 255, 255, 0.7);
    box-shadow: 0 0 18px rgba(120, 200, 255, 0.65);
  }

  @media (max-width: 720px) {
    header {
      left: 16px;
      right: 16px;
    }
  }
</style>
