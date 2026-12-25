const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSecureStore } = require('../lib/secure-store');
const { createServer } = require('../server');

function tempStore(key) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextset-store-'));
  return { dir, filePath: path.join(dir, 'sessions.json'), key };
}

test('sessions are encrypted at rest and survive a restart', () => {
  const key = crypto.randomBytes(32).toString('base64');
  const { filePath } = tempStore(key);
  const store = createSecureStore({ key, filePath });
  assert.equal(store.encrypted, true);
  assert.equal(store.persistent, true);
  store.set('session-abc', {
    accessToken: 'access-token-value',
    refreshToken: 'refresh-token-value',
    expiresAt: Date.now() + 3600000,
    refreshing: Promise.resolve(),
  });
  const onDisk = fs.readFileSync(filePath, 'utf8');
  assert.equal(onDisk.includes('access-token-value'), false);
  assert.equal(onDisk.includes('refresh-token-value'), false);
  assert.equal(onDisk.includes('session-abc'), false);

  const reopened = createSecureStore({ key, filePath });
  const session = reopened.get('session-abc');
  assert.equal(session.accessToken, 'access-token-value');
  assert.equal(session.refreshToken, 'refresh-token-value');
  assert.equal('refreshing' in session, false);

  reopened.delete('session-abc');
  assert.equal(createSecureStore({ key, filePath }).get('session-abc'), null);
});

test('a tampered record or wrong key is dropped, never trusted', () => {
  const key = crypto.randomBytes(32).toString('hex');
  const { filePath } = tempStore(key);
  const store = createSecureStore({ key, filePath });
  store.set('s1', { accessToken: 'a', refreshToken: 'r', expiresAt: 1 });

  const wrongKey = crypto.randomBytes(32).toString('hex');
  assert.equal(createSecureStore({ key: wrongKey, filePath }).get('s1'), null);

  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const record = Object.values(parsed)[0];
  record.data = Buffer.from('tampered').toString('base64');
  fs.writeFileSync(filePath, JSON.stringify(parsed));
  assert.equal(createSecureStore({ key, filePath }).get('s1'), null);
});

test('without a key nothing persists and the store says so', () => {
  const { filePath } = tempStore('');
  const store = createSecureStore({ key: '', filePath });
  assert.equal(store.encrypted, false);
  assert.equal(store.persistent, false);
  store.set('s1', { accessToken: 'a' });
  assert.equal(store.get('s1').accessToken, 'a');
  assert.equal(fs.existsSync(filePath), false);
});

test('a malformed encryption key is refused at startup', () => {
  assert.throws(
    () => createSecureStore({ key: 'too-short', filePath: '/tmp/x.json' }),
    /32 bytes/,
  );
});

test('webhook without OAuth credentials is refused, not trusted', async () => {
  const { server } = createServer({ port: 0, clientId: '', clientSecret: '' });
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.oauthConfigured, false);
    assert.equal(health.webhookConfigured, false);
    assert.equal(health.webhookDebriefWired, false);
    assert.equal(health.encryptedStorage, false);

    const res = await fetch(`${base}/webhook/hevy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'workout.created', workoutId: 'w-9' }),
    });
    assert.equal(res.status, 501);
    assert.equal((await res.json()).debriefWired, false);
  } finally {
    server.close();
  }
});
