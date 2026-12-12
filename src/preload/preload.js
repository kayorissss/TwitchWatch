const { contextBridge, ipcRenderer } = require('electron');

const api = {
  getAuthState: () => ipcRenderer.invoke('auth:getState'),
  getConfig: () => ipcRenderer.invoke('auth:getConfig'),
  setClientId: (payload) => ipcRenderer.invoke('auth:setClientId', payload),
  login: () => ipcRenderer.invoke('auth:login'),
  logout: () => ipcRenderer.invoke('auth:logout'),
  searchChannels: (query) => ipcRenderer.invoke('search:channels', query),
  channelStatus: (login) => ipcRenderer.invoke('channel:status', login),
  watchStart: (login) => ipcRenderer.invoke('watch:start', login),
  watchStop: (payload) => ipcRenderer.invoke('watch:stop', payload),
  getStats: () => ipcRenderer.invoke('stats:get'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
};

contextBridge.exposeInMainWorld('twitchWatch', api);
