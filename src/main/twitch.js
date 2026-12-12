// Minimal Twitch Helix API client.
const DEFAULT_BASE = 'https://api.twitch.tv/helix';

class TwitchClient {
  constructor({ clientId, accessToken, baseUrl = DEFAULT_BASE }) {
    this.clientId = clientId;
    this.accessToken = accessToken;
    this.baseUrl = baseUrl;
  }

  async call(path, params = {}) {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [k, v] of Object.entries(params)) {
      if (v == null || v === '') continue;
      url.searchParams.set(k, v);
    }
    const res = await fetch(url.toString(), {
      headers: {
        'Client-Id': this.clientId,
        'Authorization': `Bearer ${this.accessToken}`,
        'Accept': 'application/json',
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.message || `HTTP ${res.status}`;
      throw new Error(`Twitch API: ${msg}`);
    }
    return data;
  }

  getUserByLogin(login) {
    return this.call('/users', { login }).then((d) => d.data?.[0] || null);
  }

  searchChannels(query) {
    return this.call('/search/channels', { query }).then((d) => d.data || []);
  }

  getStream(userId) {
    return this.call('/streams', { user_id: userId }).then((d) => d.data?.[0] || null);
  }
}

module.exports = { TwitchClient };
