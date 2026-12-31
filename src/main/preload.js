'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  status: () => ipcRenderer.invoke('vault:status'),
  createVault: (password) => ipcRenderer.invoke('vault:create', password),
  unlock: (password) => ipcRenderer.invoke('vault:unlock', password),
  save: (entries) => ipcRenderer.invoke('vault:save', entries),
  lock: () => ipcRenderer.invoke('vault:lock'),
  changePassword: (oldPassword, newPassword) => ipcRenderer.invoke('vault:changePassword', oldPassword, newPassword),
  copy: (text, clearAfterMs) => ipcRenderer.invoke('clipboard:copy', text, clearAfterMs),
  appInfo: () => ipcRenderer.invoke('app:info'),
  onLocked: (callback) => ipcRenderer.on('vault:locked', () => callback())
});
