// Persistent storage in electron userData, with OS-level encryption when available.
const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

function userDataPath(file) {
  return path.join(app.getPath('userData'), file);
}

function loadJSON(file, fallback) {
  let raw;
  try {
    raw = fs.readFileSync(userDataPath(file), 'utf-8');
  } catch (_) {
    return fallback;
  }
  try {
    if (raw.startsWith('enc:')) {
      const buf = Buffer.from(raw.slice(4), 'base64');
      return JSON.parse(safeStorage.decryptString(buf));
    }
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function saveJSON(file, data) {
  const p = userDataPath(file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const raw = JSON.stringify(data);
  if (safeStorage.isEncryptionAvailable()) {
    const enc = safeStorage.encryptString(raw);
    fs.writeFileSync(p, 'enc:' + enc.toString('base64'), {
      encoding: 'utf-8',
      mode: 0o600,
    });
  } else {
    fs.writeFileSync(p, raw, { encoding: 'utf-8', mode: 0o600 });
  }
}

function deleteJSON(file) {
  try { fs.unlinkSync(userDataPath(file)); } catch (_) {}
}

module.exports = { loadJSON, saveJSON, deleteJSON, userDataPath };
