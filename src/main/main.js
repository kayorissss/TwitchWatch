const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const store = require('./store');
const oauth = require('./oauth');
const { TwitchClient } = require('./twitch');

const SCOPES = ['user:read:email', 'channel:read:subscriptions'];
const CONFIG_FILE = 'config.json';
const AUTH_FILE = 'auth.json';
const STATS_FILE = 'stats.json';
const ALLOWED_OPEN_URL_HOSTS = ['www.twitch.tv', 'dashboard.twitch.tv', 'dev.twitch.tv'];

let mainWindow = null;

function configPath(file) {
  return file;
}

function configFile() {
  return store.loadJSON(CONFIG_FILE, { clientId: '', login: '' });
}

function clientFrom(auth) {
  return new TwitchClient({ clientId: auth.clientId, accessToken: auth.accessToken });
}

async function getValidAuth() {
  const auth = store.loadJSON(AUTH_FILE, null);
  if (!auth || !auth.accessToken) return null;
  if (auth.expiresAt && auth.expiresAt - Date.now() > 60 * 1000) return auth;
  if (!auth.refreshToken) return null;
  try {
    const refreshed = await oauth.refreshAccessToken({
      clientId: auth.clientId,
      refreshToken: auth.refreshToken,
    });
    const next = {
      ...auth,
      accessToken: refreshed.access_token,
      refreshToken: refreshed.refresh_token || auth.refreshToken,
      expiresAt: Date.now() + (refreshed.expires_in || 3600) * 1000,
      scope: refreshed.scope || auth.scope,
    };
    store.saveJSON(AUTH_FILE, next);
    return next;
  } catch (err) {
    store.deleteJSON(AUTH_FILE);
    return null;
  }
}

async function displayUser() {
  const config = configFile();
  if (!config.login) return null;
  const auth = await getValidAuth();
  if (!auth) return null;
  try {
    const user = await clientFrom(auth).getUserByLogin(config.login);
    if (!user) return { login: config.login, display_name: config.login, profile_image_url: '' };
    return {
      id: user.id,
      login: user.login,
      display_name: user.display_name,
      profile_image_url: user.profile_image_url,
    };
  } catch (_) {
    return { login: config.login, display_name: config.login, profile_image_url: '' };
  }
}

async function getAuthState() {
  const config = configFile();
  if (!config.clientId) return { configured: false, authenticated: false, user: null };
  const auth = await getValidAuth();
  const user = auth ? await displayUser() : null;
  return { configured: true, authenticated: !!auth, user };
}

/* ------------------------------------------------- IPC handlers */
function registerIpc() {
  ipcMain.handle('auth:getState', async () => getAuthState());

  ipcMain.handle('auth:getConfig', async () => {
    const c = configFile();
    return { clientId: c.clientId || '', login: c.login || '' };
  });

  ipcMain.handle('auth:setClientId', async (_event, payload) => {
    const config = configFile();
    const clientId = String(payload?.clientId || '').trim();
    const login = String(payload?.login || '').trim().toLowerCase().replace(/^@/, '');
    if (!clientId) throw new Error('Client ID не указан.');
    const oldLogin = config.login;
    config.clientId = clientId;
    if (login || oldLogin === '') config.login = login || oldLogin;
    store.saveJSON(CONFIG_FILE, config);
    return { ok: true };
  });

  ipcMain.handle('auth:login', async () => {
    const config = configFile();
    if (!config.clientId) return { status: 'needs-config' };
    const verifier = oauth.generateCodeVerifier();
    const state = oauth.generateState();
    const challenge = oauth.generateCodeChallenge(verifier);
    const url = oauth.authorizeUrl({ clientId: config.clientId, scopes: SCOPES, state, codeChallenge: challenge });
    await shell.openExternal(url);
    const code = await oauth.waitForCallback(state);
    const token = await oauth.exchangeCodeForToken({
      clientId: config.clientId,
      code,
      codeVerifier: verifier,
    });
    const auth = {
      clientId: config.clientId,
      accessToken: token.access_token,
      refreshToken: token.refresh_token,
      expiresAt: Date.now() + (token.expires_in || 3600) * 1000,
      scope: token.scope || SCOPES.join(' '),
    };
    store.saveJSON(AUTH_FILE, auth);
    return { status: 'ok', user: await displayUser() };
  });

  ipcMain.handle('auth:logout', async () => {
    store.deleteJSON(AUTH_FILE);
    return { ok: true };
  });

  ipcMain.handle('search:channels', async (_event, query) => {
    const q = String(query || '').trim();
    if (q.length < 2) return [];
    const auth = await getValidAuth();
    if (!auth) throw new Error('Сначала войдите в аккаунт Twitch.');
    const channels = await clientFrom(auth).searchChannels(q);
    return channels.slice(0, 12).map((c) => ({
      id: c.id,
      broadcaster_login: c.broadcaster_login,
      display_name: c.display_name,
      broadcaster_language: c.broadcaster_language,
      game_name: c.game_name,
      is_live: c.is_live,
      title: c.title,
      started_at: c.started_at,
      thumbnail_url: c.thumbnail_url,
      tags: c.tags,
    }));
  });

  ipcMain.handle('channel:status', async (_event, login) => {
    const auth = await getValidAuth();
    if (!auth) throw new Error('Сначала войдите в аккаунт Twitch.');
    const client = clientFrom(auth);
    // Find user id / profile by login.
    const user = await client.getUserByLogin(login).catch(() => null);
    if (!user) throw new Error(`Канал «${login}» не найден.`);
    const stream = await client.getStream(user.id).catch(() => null);
    return {
      id: user.id,
      login: user.login,
      display_name: user.display_name,
      profile_image_url: user.profile_image_url,
      is_live: !!stream,
      title: stream?.title || '',
      game_name: stream?.game_name || '',
      viewer_count: stream?.viewer_count ?? null,
      started_at: stream?.started_at || null,
      stream_id: stream?.id || null,
      tags: stream?.tags || [],
    };
  });

  ipcMain.handle('watch:start', async (_event, login) => {
    return { startedAt: Date.now(), login: String(login || '').toLowerCase() };
  });

  ipcMain.handle('watch:stop', async (_event, payload) => {
    const seconds = Math.max(0, Math.floor(Number(payload?.seconds) || 0));
    const login = String(payload?.login || '');
    const stats = store.loadJSON(STATS_FILE, { totalSeconds: 0, sessionCount: 0, history: [] });
    stats.totalSeconds = (stats.totalSeconds || 0) + seconds;
    stats.sessionCount = (stats.sessionCount || 0) + 1;
    stats.lastChannel = login;
    stats.lastSessionSeconds = seconds;
    stats.lastStartedAt = payload?.startedAt || null;
    stats.history = Array.isArray(stats.history) ? stats.history : [];
    stats.history.unshift({
      channel: login,
      seconds,
      startedAt: payload?.startedAt || null,
      endedAt: Date.now(),
    });
    stats.history = stats.history.slice(0, 20);
    store.saveJSON(STATS_FILE, stats);
    return getStructuredStats();
  });

  ipcMain.handle('stats:get', async () => getStructuredStats());

  ipcMain.handle('app:openExternal', async (_event, url) => {
    const u = new URL(String(url || ''));
    if (!ALLOWED_OPEN_URL_HOSTS.includes(u.hostname) || u.protocol !== 'https:') {
      throw new Error('Ссылка не разрешена в этом приложении.');
    }
    await shell.openExternal(u.toString());
    return { ok: true };
  });
}

function getStructuredStats() {
  const s = store.loadJSON(STATS_FILE, { totalSeconds: 0, sessionCount: 0, history: [] });
  return {
    totalSeconds: s.totalSeconds || 0,
    sessionCount: s.sessionCount || 0,
    lastChannel: s.lastChannel || null,
    lastSessionSeconds: s.lastSessionSeconds || 0,
    history: Array.isArray(s.history) ? s.history : [],
  };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 900,
    minWidth: 1080,
    minHeight: 720,
    backgroundColor: '#0e0e10',
    title: 'TwitchWatch',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
