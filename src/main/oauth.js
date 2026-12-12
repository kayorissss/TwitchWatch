// Twitch OAuth2 with PKCE for the desktop app (loopback redirect).
const crypto = require('crypto');
const http = require('http');

// Desktop app flow: the app's redirect URI must be registered
// exactly once in the Twitch developer console (dev.twitch.tv/console/apps).
// The path and port must match this constant.
const REDIRECT_PORT = 8765;
const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/callback`;
const AUTH_URL = 'https://id.twitch.tv/oauth2/authorize';
const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';

function generateCodeVerifier() {
  return crypto.randomBytes(32).toString('base64url');
}

function generateCodeChallenge(verifier) {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

function generateState() {
  return crypto.randomBytes(24).toString('hex');
}

function authorizeUrl({ clientId, scopes, state, codeChallenge }) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    scope: scopes.join(' '),
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${AUTH_URL}?${params.toString()}`;
}

function waitForCallback(expectedState, timeoutMs = 5 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let server;
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Время ожидания входа через Twitch истекло. Попробуйте ещё раз.'));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      if (server) { try { server.close(); } catch (_) {} }
    };

    server = http.createServer((req, res) => {
      try {
        const u = new URL(req.url, REDIRECT_URI);
        if (u.pathname !== '/callback') {
          res.writeHead(404);
          res.end();
          return;
        }
        const code = u.searchParams.get('code');
        const state = u.searchParams.get('state');
        const error = u.searchParams.get('error');
        const errorDesc = u.searchParams.get('error_description');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<!doctype html><html><head><meta charset="utf-8"><title>TwitchWatch</title></head>' +
          '<body style="background:#0e0e10;color:#fff;font-family:system-ui,sans-serif;text-align:center;padding-top:18vh;">' +
          '<h2>TwitchWatch</h2><p>Авторизация обработана. Можете закрыть эту вкладку.</p></body></html>'
        );
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(new Error(`Twitch вернул ошибку: ${error}${errorDesc ? ` (${errorDesc})` : ''}`));
        else if (state !== expectedState) reject(new Error('Неожиданный state в ответе Twitch.'));
        else if (!code) reject(new Error('В ответе Twitch не найден код авторизации.'));
        else resolve(code);
      } catch (e) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(e);
      }
    });
    server.on('error', (e) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          `Не удалось открыть локальный сервер на порту ${REDIRECT_PORT} (${e.message}). ` +
            'Закройте другие программы, которые используют этот порт.'
        )
      );
    });
    server.listen(REDIRECT_PORT, '127.0.0.1');
  });
}

async function exchangeCodeForToken({ clientId, code, codeVerifier }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: codeVerifier,
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Обмен кода на токен не удался (${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

async function refreshAccessToken({ clientId, refreshToken }) {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: refreshToken,
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Обновление токена не удалось (${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

module.exports = {
  REDIRECT_URI,
  generateCodeVerifier,
  generateCodeChallenge,
  generateState,
  authorizeUrl,
  waitForCallback,
  exchangeCodeForToken,
  refreshAccessToken,
};
