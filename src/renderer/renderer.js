(function () {
  'use strict';

  const api = window.twitchWatch;

  const els = {
    authArea: document.getElementById('authArea'),
    setupCard: document.getElementById('setupCard'),
    openConsoleBtn: document.getElementById('openConsoleBtn'),
    clientIdInput: document.getElementById('clientIdInput'),
    loginInput: document.getElementById('loginInput'),
    saveConfigBtn: document.getElementById('saveConfigBtn'),
    searchInput: document.getElementById('searchInput'),
    searchBtn: document.getElementById('searchBtn'),
    results: document.getElementById('results'),
    resultsHint: document.getElementById('resultsHint'),
    channelCard: document.getElementById('channelCard'),
    playerWrap: document.getElementById('playerWrap'),
    player: document.getElementById('player'),
    sessionTime: document.getElementById('sessionTime'),
    statsGrid: document.getElementById('statsGrid'),
    openInventoryBtn: document.getElementById('openInventoryBtn'),
    toast: document.getElementById('toast'),
  };

  let authState = null;
  let current = null;          // live channel status object (from /channel:status)
  let watching = false;
  let sessionStart = null;
  let sessionElapsed = 0;
  let sessionTimer = null;
  let searchTimer = null;
  let selectedLogin = null;

  /* ---------------- helpers ---------------- */

  function fmtTime(totalSeconds) {
    const s = Math.max(0, Math.floor(totalSeconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
  }

  function toast(message, ms = 3600) {
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => els.toast.classList.remove('show'), ms);
  }

  function embedUrl(login) {
    return `https://player.twitch.tv/?channel=${encodeURIComponent(login)}`;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /* ---------------- auth rendering ---------------- */

  function renderAuthChip() {
    els.authArea.innerHTML = '';
    if (authState?.authenticated) {
      const user = authState.user || {};
      const chip = el('div', 'auth-chip');
      if (user.profile_image_url) {
        const img = document.createElement('img');
        img.src = user.profile_image_url;
        img.alt = '';
        chip.appendChild(img);
      } else {
        const ph = el('span', 'chip-avatar-placeholder', (user.display_name || '?').trim().charAt(0).toUpperCase());
        chip.appendChild(ph);
      }
      const text = el('span', '');
      text.appendChild(el('b', 'chip-name', user.display_name || user.login || 'Аккаунт'));
      text.appendChild(el('span', 'chip-sub', 'Аккаунт Twitch'));
      chip.appendChild(text);

      const logout = el('button', 'btn danger', 'Выйти');
      logout.onclick = async () => {
        await api.logout().catch(() => {});
        await refreshAuth();
        toast('Вы вышли из аккаунта Twitch');
      };
      els.authArea.appendChild(chip);
      els.authArea.appendChild(logout);
    } else {
      const btn = el('button', 'btn primary', 'Войти через Twitch');
      btn.onclick = doLogin;
      els.authArea.appendChild(btn);
    }
  }

  async function refreshAuth() {
    try {
      authState = await api.getAuthState();
    } catch (_) {
      authState = { configured: false, authenticated: false, user: null };
    }
    renderAuthChip();
    renderSetupVisibility();
  }

  function renderSetupVisibility() {
    const needsSetup = !authState?.configured;
    els.setupCard.hidden = !needsSetup;
  }

  async function doLogin() {
    els.saveConfigBtn.disabled = true;
    els.searchBtn.disabled = true;
    els.searchInput.disabled = true;
    els.authArea.querySelector('.btn')?.setAttribute('disabled', '');
    try {
      const res = await api.login();
      if (res?.status === 'needs-config') {
        renderSetupVisibility();
        toast('Сначала укажите Client ID из Twitch Console');
        return;
      }
      toast(`Вы вошли: ${res?.user?.display_name || res?.user?.login || 'аккаунт Twitch'}`);
    } catch (err) {
      toast(err.message || 'Ошибка входа');
    } finally {
      await refreshAuth();
      els.saveConfigBtn.disabled = false;
      els.searchBtn.disabled = false;
      els.searchInput.disabled = false;
    }
  }

  /* ---------------- search ---------------- */

  function renderResults(items) {
    els.results.innerHTML = '';
    if (!items || items.length === 0) {
      els.resultsHint.textContent = 'Ничего не найдено.';
      return;
    }
    els.resultsHint.textContent = `Найдено: ${items.length}`;
    for (const item of items) {
      const li = el('li');
      li.dataset.login = (item.broadcaster_login || '').toLowerCase();
      if (item.is_live) li.dataset.status = 'live';
      if (item.thumbnail_url) {
        const img = document.createElement('img');
        img.src = item.thumbnail_url;
        img.alt = '';
        img.onerror = () => img.replaceWith(noAvatar());
        li.appendChild(img);
      } else {
        li.appendChild(noAvatar());
      }
      const info = el('div', 'res-info');
      info.appendChild(el('div', 'res-name', item.display_name || item.broadcaster_login || '?'));
      const meta = [item.is_live ? 'В эфире' : 'Не в эфире', item.game_name || '—']
        .filter(Boolean).join(' · ');
      info.appendChild(el('div', 'res-meta', meta));
      li.appendChild(info);
      li.appendChild(el('span', item.is_live ? 'live-dot' : 'off-dot'));
      li.onclick = () => selectChannel(item.broadcaster_login);
      els.results.appendChild(li);
    }
  }

  function noAvatar() {
    const span = el('span', 'no-avatar', '👤');
    return span;
  }

  function debounceSearch(value) {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => doSearch(value), 320);
  }

  async function doSearch(value) {
    const query = String(value || '').trim();
    if (query.length < 2) { renderResults([]); return; }
    if (!authState?.authenticated) {
      toast('Сначала войдите в Twitch (кнопка «Войти через Twitch»)');
      return;
    }
    els.resultsHint.textContent = 'Ищем…';
    let items;
    try {
      items = await api.searchChannels(query);
    } catch (err) {
      toast(err.message || 'Не удалось найти каналы');
      renderResults([]);
      return;
    }
    renderResults(items);
  }

  /* ---------------- channel + watch ---------------- */

  async function selectChannel(loginRaw) {
    const login = String(loginRaw || '').toLowerCase().trim();
    if (!login) return;
    selectedLogin = login;
    document.querySelectorAll('#results li').forEach((li) => {
      li.classList.toggle('active', li.dataset.login === login);
    });
    els.channelCard.innerHTML = '';
    const skeleton = el('div', 'empty-state');
    skeleton.appendChild(el('div', 'empty-state-mark', '⏳'));
    skeleton.appendChild(el('p', '', `Загружаем «${login}»…`));
    els.channelCard.appendChild(skeleton);

    try {
      const status = await api.channelStatus(login);
      current = status;
      renderChannelCard(status);
    } catch (err) {
      current = null;
      els.channelCard.innerHTML = '';
      const errBox = el('div', 'empty-state');
      errBox.appendChild(el('div', 'empty-state-mark', '⚠️'));
      errBox.appendChild(el('p', '', err.message || 'Канал не найден'));
      els.channelCard.appendChild(errBox);
      if (watching) stopWatch();
    }
  }

  function avatarPlaceholder(name) {
    const ph = el('div', 'selected-avatar avatar-ph', (name || '?').trim().charAt(0).toUpperCase());
    return ph;
  }

  function renderChannelCard(status) {
    els.channelCard.classList.add('selected');
    els.channelCard.innerHTML = '';

    const head = el('div', 'selected-head');

    if (status.profile_image_url) {
      const img = document.createElement('img');
      img.src = status.profile_image_url;
      img.alt = '';
      img.className = 'selected-avatar';
      head.appendChild(img);
    } else {
      head.appendChild(el('div', 'selected-avatar no-avatar-round', (status.display_name || '?')[0].toUpperCase()));
    }

    const identity = el('div');
    identity.appendChild(el('h3', 'selected-name', status.display_name || status.login));
    identity.appendChild(el('div', 'selected-sub', status.is_live ? 'В эфире прямо сейчас' : 'Не в эфире'));
    head.appendChild(identity);

    head.appendChild(el('span', status.is_live ? 'badge-live' : 'badge-off', status.is_live ? 'LIVE' : 'оффлайн'));
    els.channelCard.appendChild(head);

    if (status.is_live && status.title) {
      const titleBox = el('div', 'selected-title');
      titleBox.textContent = `“${status.title}”`;
      els.channelCard.appendChild(titleBox);
    }

    const foot = el('div', 'selected-foot');
    const viewers = status.is_live && status.viewer_count != null
      ? `${new Intl.NumberFormat('ru-RU').format(status.viewer_count)} зрителей`
      : (status.game_name ? `Игра: ${status.game_name}` : '');
    if (viewers) foot.appendChild(el('span', 'selected-viewers', viewers));

    const watchBtn = el('button', 'btn primary', watching ? '■ Завершить просмотр' : '▶ Смотреть');
    watchBtn.id = 'watchBtn';
    watchBtn.onclick = toggleWatch;
    foot.appendChild(watchBtn);
    els.channelCard.appendChild(foot);
  }

  function updateWatchBtn() {
    const btn = document.getElementById('watchBtn');
    if (btn) btn.textContent = watching ? '■ Завершить просмотр' : '▶ Смотреть';
  }

  async function toggleWatch() {
    if (!current) { toast('Сначала выберите канал слева'); return; }
    if (watching) {
      stopWatch();
      return;
    }
    startWatch();
  }

  function startWatch() {
    watching = true;
    sessionStart = Date.now();
    sessionElapsed = 0;
    api.watchStart(current.login).catch(() => {});
    els.player.src = embedUrl(current.login);
    els.playerWrap.hidden = false;
    updateWatchBtn();
    tick();
    sessionTimer = setInterval(tick, 1000);
  }

  function stopWatch() {
    clearInterval(sessionTimer);
    sessionTimer = null;
    const seconds = sessionElapsed;
    watching = false;
    els.player.src = 'about:blank';
    els.playerWrap.hidden = true;
    updateWatchBtn();
    if (current) {
      api.watchStop({ seconds, login: current.login, startedAt: sessionStart }).catch(() => {});
    }
    sessionStart = null;
    sessionElapsed = 0;
    els.sessionTime.textContent = '0:00';
    refreshStats();
  }

  function tick() {
    if (!sessionStart) return;
    sessionElapsed = Math.floor((Date.now() - sessionStart) / 1000);
    els.sessionTime.textContent = fmtTime(sessionElapsed);
  }

  /* ---------------- stats ---------------- */

  async function refreshStats() {
    let stats;
    try { stats = await api.getStats(); } catch (_) { return; }
    if (!stats || (!stats.sessionCount && !stats.totalSeconds)) {
      els.statsGrid.hidden = true;
      return;
    }
    els.statsGrid.hidden = false;
    els.statsGrid.innerHTML = '';
    const tiles = [
      { value: fmtTime(stats.totalSeconds), label: 'Всего просмотрено' },
      { value: String(stats.sessionCount), label: 'Сессий' },
      { value: stats.lastSessionSeconds ? fmtTime(stats.lastSessionSeconds) : '—', label: 'Последняя сессия' },
      { value: stats.lastChannel || '—', label: 'Последний канал' },
    ];
    for (const t of tiles) {
      const tile = el('div', 'stat-tile');
      tile.appendChild(el('div', 'stat-value', t.value));
      tile.appendChild(el('div', 'stat-label', t.label));
      els.statsGrid.appendChild(tile);
    }
  }

  /* ---------------- event wiring ---------------- */

  els.saveConfigBtn.onclick = async () => {
    const clientId = els.clientIdInput.value.trim();
    if (!clientId) { toast('Вставьте Client ID из Twitch Console'); return; }
    try {
      await api.setClientId({ clientId, login: els.loginInput.value.trim() });
      toast('Конфигурация сохранена');
      await refreshAuth();
      doLogin();
    } catch (err) {
      toast(err.message || 'Не удалось сохранить');
    }
  };

  els.openConsoleBtn.onclick = () => api.openExternal('https://dev.twitch.tv/console/apps').catch(() => {});

  els.clientIdInput.addEventListener('input', () => { /* reserved for future validation */ });

  els.searchInput.addEventListener('input', (e) => debounceSearch(e.target.value));
  els.searchBtn.onclick = () => doSearch(els.searchInput.value);
  els.searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doSearch(els.searchInput.value);
  });

  els.openInventoryBtn.onclick = () => api.openExternal('https://www.twitch.tv/drops/inventory').catch(() => {});

  /* ---------------- init ---------------- */

  (async function init() {
    await refreshAuth();
    refreshStats();
    try {
      const cfg = await api.getConfig();
      if (cfg?.clientId) els.clientIdInput.value = cfg.clientId;
      if (cfg?.login) els.loginInput.value = cfg.login;
    } catch (_) {}
  })();
})();
