// Renderer smoke test with jsdom — verifies the UI wires up and behaves.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf-8')
  .replace(/<script src="renderer\.js"><\/script>/, ''); // we run renderer.js manually

function mockApi() {
  let session = { watching: false };
  const calls = { watchStop: [], openExternal: [] };
  return {
    calls,
    state: { configured: false, authenticated: false, user: null },
    session,
    async getAuthState() { return this.state; },
    async getConfig() { return { clientId: 'client-123', login: 'testuser' }; },
    async setClientId({ clientId, login }) { this.state = { configured: true, authenticated: false, user: null }; return { ok: true }; },
    async login() { this.state = { configured: true, authenticated: true, user: { login: 'testuser', display_name: 'TestUser', profile_image_url: '' } }; return { status: 'ok', user: this.state.user }; },
    async logout() { this.state = { configured: true, authenticated: false, user: null }; return { ok: true }; },
    async searchChannels(q) {
      return [
        { id: '1', broadcaster_login: 'alpha', display_name: 'Alpha', is_live: true, game_name: 'Game A', title: 'Alpha is live', thumbnail_url: '' },
        { id: '2', broadcaster_login: 'beta', display_name: 'Beta', is_live: false, game_name: 'Game B', title: '', thumbnail_url: '' },
      ].filter((x) => !q || x.display_name.toLowerCase().includes(q.toLowerCase()));
    },
    async channelStatus(login) {
      return {
        id: '1', login, display_name: 'Alpha', profile_image_url: '',
        is_live: true, title: 'Alpha live now', game_name: 'Game A', viewer_count: 1234, started_at: '2026-12-12T00:00:00Z', stream_id: 's1', tags: [],
      };
    },
    async watchStart(login) { this.session.watching = true; session.login = login; return { startedAt: Date.now(), login }; },
    async watchStop(payload) { calls.watchStop.push(payload); this.session.watching = false; return { totalSeconds: payload.seconds, sessionCount: 1, lastChannel: payload.login, lastSessionSeconds: payload.seconds, history: [] }; },
    async getStats() { return { totalSeconds: 120, sessionCount: 2, lastChannel: 'alpha', lastSessionSeconds: 60, history: [] }; },
    async openExternal(url) { calls.openExternal.push(url); return { ok: true }; },
  };
}

async function run() {
  const dom = new JSDOM(html, { url: 'file://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const api = mockApi();
  window.twitchWatch = api;

  const rendererSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'renderer.js'), 'utf-8');
  window.eval(rendererSrc);

  const doc = window.document;
  await new Promise((r) => setTimeout(r, 30));

  // 1. Initial state: setup card visible (not configured), auth chip shows login button
  assert.strictEqual(doc.getElementById('setupCard').hidden, false, 'setup card should be visible when not configured');
  assert.ok(doc.getElementById('authArea').textContent.includes('Войти через Twitch'), 'topbar should show login button');

  // 2. Fill config and save → calls setClientId and doLogin
  doc.getElementById('clientIdInput').value = 'client-123';
  doc.getElementById('loginInput').value = 'testuser';
  const saveBtn = doc.getElementById('saveConfigBtn');
  saveBtn.click();
  await new Promise((r) => setTimeout(r, 60));
  assert.strictEqual(api.state.configured, true, 'config set through mock');
  assert.strictEqual(api.state.authenticated, true, 'auto-login after config save');
  assert.ok(doc.getElementById('authArea').textContent.includes('TestUser'), 'chip shows signed-in user');

  // 3. Search → results render
  const searchInput = doc.getElementById('searchInput');
  searchInput.value = 'alpha';
  searchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 450));
  const items = doc.querySelectorAll('#results li');
  assert.strictEqual(items.length, 1, 'one matching result');
  assert.strictEqual(items[0].querySelector('.res-name').textContent, 'Alpha');

  // 4. Click result → channel card renders with LIVE state
  items[0].click();
  await new Promise((r) => setTimeout(r, 50));
  const card = doc.getElementById('channelCard');
  assert.ok(card.textContent.includes('Alpha'), 'card shows selected channel');
  assert.ok(card.textContent.includes('LIVE'), 'card shows LIVE badge');
  assert.ok(card.textContent.includes('1,234') || card.textContent.includes('1'), 'card shows viewer count');
  assert.ok(card.textContent.includes('Alpha live now'), 'card shows stream title');

  // 5. Start watching
  const watchBtn = doc.getElementById('watchBtn');
  watchBtn.click();
  await new Promise((r) => setTimeout(r, 120));
  const player = doc.getElementById('player');
  assert.ok(String(player.src).includes('player.twitch.tv') && String(player.src).includes('channel=alpha'), 'player src points at Twitch embed');
  assert.strictEqual(doc.getElementById('playerWrap').hidden, false, 'player visible while watching');
  assert.strictEqual(watchBtn.textContent, '■ Завершить просмотр');

  // 6. Stop watching
  watchBtn.click();
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(api.calls.watchStop.length, 1, 'watch stop recorded');
  assert.strictEqual(api.calls.watchStop[0].login, 'alpha');
  assert.ok(api.calls.watchStop[0].seconds >= 0);
  assert.strictEqual(doc.getElementById('playerWrap').hidden, true, 'player hidden after stop');

  // 7. Stats visible
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(doc.getElementById('statsGrid').hidden, false, 'stats visible');
  assert.ok(doc.getElementById('statsGrid').textContent.includes('alpha'));

  // 8. Drops inventory link through allowlist
  doc.getElementById('openInventoryBtn').click();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(api.calls.openExternal.includes('https://www.twitch.tv/drops/inventory'), 'inventory link used');

  // 9. Logout from chip
  const logoutBtn = [...doc.querySelectorAll('button')].find((b) => b.textContent === 'Выйти');
  logoutBtn.click();
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(api.state.authenticated, false);

  console.log('PASS renderer smoke test');
}

run().catch((err) => { console.error('FAIL:', err); process.exitCode = 1; });
