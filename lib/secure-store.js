// Encrypted session storage for OAuth token bundles.
//
// Sessions hold Hevy access and refresh tokens, so they are never written
// to disk in plain text. When SESSION_ENCRYPTION_KEY is set (32 bytes,
// base64 or hex, from the hosting dashboard only), each session record is
// sealed with AES-256-GCM under a fresh random IV and stored in a JSON
// file whose keys are SHA-256 hashes of the session id, so the file alone
// reveals neither tokens nor usable session ids. Without a key the store
// is memory-only and says so: the server health endpoint reports
// encryptedStorage false, and no token ever touches disk unencrypted.
//
// A record that fails authentication (tampered file, wrong key) is
// dropped, not trusted. Disconnect deletes the record. Records expire
// after 30 days without use.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function parseKey(raw) {
  if (!raw) return null;
  const text = String(raw).trim();
  const buf = /^[0-9a-fA-F]{64}$/.test(text)
    ? Buffer.from(text, 'hex')
    : Buffer.from(text, 'base64');
  if (buf.length !== 32) {
    throw new Error(
      'SESSION_ENCRYPTION_KEY must decode to 32 bytes (base64 or hex). Refusing to store sessions with a weak or malformed key.',
    );
  }
  return buf;
}

function createSecureStore({ key, filePath, now = () => Date.now() } = {}) {
  const encryptionKey = parseKey(key);
  const memory = new Map(); // hashedId -> sealed record or plain object
  const persistent = Boolean(encryptionKey && filePath);

  function hashId(id) {
    return crypto.createHash('sha256').update(String(id)).digest('hex');
  }

  function seal(value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
    const data = Buffer.concat([
      cipher.update(JSON.stringify(value), 'utf8'),
      cipher.final(),
    ]);
    return {
      v: 1,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
    };
  }

  function unseal(record) {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      encryptionKey,
      Buffer.from(record.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(record.data, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(plain.toString('utf8'));
  }

  function persist() {
    if (!persistent) return;
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(memory)), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  }

  function load() {
    if (!persistent || !fs.existsSync(filePath)) return;
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      return; // A corrupt store means everyone reconnects; never crash boot.
    }
    for (const [hashedId, record] of Object.entries(parsed || {})) {
      if (record && record.v === 1 && record.iv && record.tag && record.data) {
        memory.set(hashedId, record);
      }
    }
  }
  load();

  return {
    encrypted: Boolean(encryptionKey),
    persistent,

    set(id, value) {
      const record = { ...value, storedAt: now() };
      // The refreshing promise and other runtime-only fields never persist.
      delete record.refreshing;
      memory.set(hashId(id), encryptionKey ? seal(record) : record);
      persist();
    },

    get(id) {
      const hashedId = hashId(id);
      const record = memory.get(hashedId);
      if (!record) return null;
      let value;
      try {
        value = encryptionKey ? unseal(record) : record;
      } catch {
        // Tampered record or wrong key: refuse it, but do not delete the
        // stored record, so booting once with a wrong key cannot wipe
        // every session. The user simply reconnects.
        return null;
      }
      if (value.storedAt && now() - value.storedAt > MAX_AGE_MS) {
        memory.delete(hashedId);
        persist();
        return null;
      }
      return value;
    },

    delete(id) {
      const existed = memory.delete(hashId(id));
      if (existed) persist();
      return existed;
    },

    get size() {
      return memory.size;
    },
  };
}

module.exports = { createSecureStore, parseKey };
