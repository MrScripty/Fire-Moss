const { app, BrowserWindow } = require('electron');
const path = require('path');

const devServerUrl = process.env.ELECTRON_DEV_SERVER_URL;
const userDataDir = process.env.ELECTRON_USER_DATA_DIR;

const backendMode = process.env.BACKEND_MODE || 'native';
const backendWsUrl = process.env.BACKEND_WS_URL || 'ws://127.0.0.1:3210/ws';
const room = process.env.APP_ROOM || 'default';

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 700,
    backgroundColor: '#0c0b10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  if (devServerUrl) {
    win.loadURL(devServerUrl);
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadFile(path.join(__dirname, '../renderer/dist/index.html'));
  }
}

if (userDataDir) {
  app.setPath('userData', userDataDir);
}

app.whenReady().then(() => {
  process.env.BACKEND_MODE = backendMode;
  process.env.BACKEND_WS_URL = backendWsUrl;
  process.env.APP_ROOM = room;

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
