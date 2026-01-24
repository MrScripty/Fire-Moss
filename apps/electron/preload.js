const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('backendConfig', {
  mode: process.env.BACKEND_MODE || 'native',
  wsUrl: process.env.BACKEND_WS_URL || 'ws://127.0.0.1:3210/ws',
  room: process.env.APP_ROOM || 'default'
});
