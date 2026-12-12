// Smoke test: OAuth PKCE flow (loopback server) + Twitch client against a local stub.
const http = require('http');
const assert = require('assert');
const oauth = require('../src/main/oauth');
const { TwitchClient } = require('../src/main/twitch');

async function testLoopback() {
  const verifier = oauth.generateCodeVerifier();
  const state = oauth.generateState();
  const challenge = oauth.generateCodeChallenge(verifier);
  assert.ok(verifier.length >= 43, 'verifier too short');
  assert.ok(challenge.length >= 43, 'challenge too short');

  const url = oauth.authorizeUrl({ clientId: 'testclientid', scopes: ['user:read:email', 'channel:read:subscriptions'], state, codeChallenge: challenge });
  const u = new URL(url);
  assert.strictEqual(u.hostname, 'id.twitch.tv');
  assert.strictEqual(u.pathname, '/oauth2/authorize');
  assert.strictEqual(u.searchParams.get('response_type'), 'code');
  assert.strictEqual(u.searchParams.get('client_id'), 'testclientid');
  assert.strictEqual(u.searchParams.get('redirect_uri'), 'http://127.0.0.1:8765/callback');
  assert.strictEqual(u.searchParams.get('scope'), 'user:read:email channel:read:subscriptions');
  assert.strictEqual(u.searchParams.get('state'), state);
  assert.strictEqual(u.searchParams.get('code_challenge_method'), 'S256');
  assert.strictEqual(u.searchParams.get('code_challenge'), challenge);

  const codePromise = oauth.waitForCallback(state, 3000);
  // Simulate the browser hitting the loopback callback.
  setTimeout(() => {
    fetch('http://127.0.0.1:8765/callback?code=fakecode123&state=' + state)
      .catch(() => {})
      .then(() => {});
  }, 120);
  const code = await codePromise;
  assert.strictEqual(code, 'fakecode123');
  console.log('PASS loopback + PKCE authorizeUrl');
}

async function testTwitchClient() {
  const calls = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://stub');
    calls.push({ url: u.toString(), auth: req.headers.authorization, cid: req.headers['client-id'] });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const rel = u.pathname.replace(/^\/helix/, ''); if (rel === '/users') {
      res.end(JSON.stringify({ data: [{ id: '123', login: 'test', display_name: 'Test', profile_image_url: 'https://img/x.png' }] }));
    } else if (rel === '/streams') {
      res.end(JSON.stringify({ data: [{ id: 's1', user_id: '123', title: 'Hello', viewer_count: 42, game_name: 'Game' }] }));
    } else if (rel === '/search/channels') {
      res.end(JSON.stringify({ data: [
        { id: '123', broadcaster_login: 'test', display_name: 'Test', broadcaster_language: 'en', game_id: 'g1', game_name: 'Game', is_live: true, tags: [], thumbnail_url: 'https://img/x.png', title: 'Hello', started_at: '2026-12-12T00:00:00Z' }
      ] }));
    } else {
      res.end('{}');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const client = new TwitchClient({ clientId: 'CID', accessToken: 'TOK', baseUrl: `http://127.0.0.1:${port}/helix` });
  assert.deepStrictEqual(await client.getUserByLogin('test'), { id: '123', login: 'test', display_name: 'Test', profile_image_url: 'https://img/x.png' });
  assert.deepStrictEqual((await client.searchChannels('test'))[0].is_live, true);
  const stream = await client.getStream('123');
  assert.strictEqual(stream.viewer_count, 42);
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  const authCalls = calls.filter(c => c.auth === 'Bearer TOK' && c.cid === 'CID');
  assert.strictEqual(authCalls.length, 3, 'each call should carry auth headers');
  console.log('PASS Twitch client (headers, params, responses)');
}

(async () => {
  try {
    await testLoopback();
    await testTwitchClient();
    console.log('ALL SMOKE TESTS PASSED');
  } catch (err) {
    console.error('FAIL:', err);
    process.exitCode = 1;
  }
})();
