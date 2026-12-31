'use strict';

const { app, BrowserWindow, ipcMain, clipboard, Menu, powerMonitor, shell } = require('electron');
const path = require('node:path');
const { VaultStore, VaultError } = require('./vault');

app.setName('SecretKeyHelper');

const isMac = process.platform === 'darwin';
const vaultPath = path.join(app.getPath('userData'), 'vault.json');
const vault = new VaultStore(vaultPath);

let mainWindow = null;
let clipboardTimer = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 940,
    minHeight: 620,
    show: false,
    backgroundColor: '#1e1e1e',
    title: 'SecretKeyHelper',
    ...(isMac
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 13 } }
      : {
          titleBarStyle: 'hidden',
          titleBarOverlay: { color: '#1f1f1f', symbolColor: '#cccccc', height: 40 }
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
}

function lockVault() {
  vault.lock();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('vault:locked');
  }
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      if (err instanceof VaultError) return { ok: false, error: err.code };
      return { ok: false, error: 'UNKNOWN_ERROR' };
    }
  });
}

function registerIpc() {
  handle('vault:status', () => ({ exists: vault.exists(), unlocked: vault.isUnlocked() }));

  handle('vault:create', (password) => {
    const payload = vault.create(password);
    return { entries: payload.entries };
  });

  handle('vault:unlock', (password) => {
    const payload = vault.unlock(password);
    return { entries: Array.isArray(payload.entries) ? payload.entries : [] };
  });

  handle('vault:save', (entries) => vault.save(entries));

  handle('vault:lock', () => {
    vault.lock();
    return { locked: true };
  });

  handle('vault:changePassword', (oldPassword, newPassword) => vault.changePassword(oldPassword, newPassword));

  handle('clipboard:copy', (text, clearAfterMs) => {
    if (typeof text !== 'string') return { copied: false };
    clipboard.writeText(text);
    if (clipboardTimer) clearTimeout(clipboardTimer);
    clipboardTimer = null;
    const ms = Number.isFinite(clearAfterMs) ? Math.min(Math.max(clearAfterMs, 0), 120000) : 0;
    if (ms > 0) {
      const copied = text;
      clipboardTimer = setTimeout(() => {
        if (clipboard.readText() === copied) clipboard.clear();
        clipboardTimer = null;
      }, ms);
    }
    return { copied: true };
  });

  handle('app:info', () => ({
    platform: process.platform,
    version: app.getVersion(),
    vaultPath
  }));
}

function buildMenu() {
  if (!isMac) {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: 'about', label: '关于 SecretKeyHelper' },
          { type: 'separator' },
          { role: 'hide', label: '隐藏' },
          { role: 'hideOthers', label: '隐藏其他' },
          { role: 'unhide', label: '全部显示' },
          { type: 'separator' },
          { role: 'quit', label: '退出 SecretKeyHelper' }
        ]
      },
      {
        label: '编辑',
        submenu: [
          { role: 'undo', label: '撤销' },
          { role: 'redo', label: '重做' },
          { type: 'separator' },
          { role: 'cut', label: '剪切' },
          { role: 'copy', label: '复制' },
          { role: 'paste', label: '粘贴' },
          { role: 'selectAll', label: '全选' }
        ]
      },
      {
        label: '窗口',
        submenu: [
          { role: 'minimize', label: '最小化' },
          { role: 'zoom', label: '缩放' },
          { role: 'close', label: '关闭窗口' }
        ]
      }
    ])
  );
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    registerIpc();
    buildMenu();
    createWindow();

    powerMonitor.on('lock-screen', lockVault);
    powerMonitor.on('suspend', lockVault);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    vault.lock();
    if (!isMac) app.quit();
  });

  app.on('before-quit', () => vault.lock());
}
