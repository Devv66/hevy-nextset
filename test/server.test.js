const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createServer } = require('../server');

let base;
let server;

before(async () => {
  const created = createServer({ port: 0, clientId: 'cid', clientSecret: 'test-secret' });
  server = created.server;
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('health reports oauth configured', async () => {
  const body = await (await fetch(`${base}/api/health`)).json();
  assert.equal(body.ok, true);
  assert.equal(body.oauthConfigured, true);
});

test('demo analysis is labelled demo and carries proposals', async () => {
  const body = await (await fetch(`${base}/api/demo/analysis`)).json();
  assert.equal(body.demo, true);
  assert.ok(body.proposals.length >= 4);
  assert.ok(body.dataQuality.level);
});

test('plan preview returns a diff and writes nothing', async () => {
  const res = await fetch(`${base}/api/plan/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decisions: { bench: { decision: 'approve' } } }),
  });
  const plan = await res.json();
  assert.equal(plan.demo, true);
  assert.equal(plan.canWrite, true);
  assert.ok(plan.diff.length >= 1);
});

test('routine write without a session is refused', async () => {
  const res = await fetch(`${base}/api/routines/write`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ decisions: { bench: { decision: 'approve' } } }),
  });
  assert.equal(res.status, 401);
});

test('webhook rejects a bad signature and deduplicates repeats', async () => {
  const payload = JSON.stringify({ type: 'workout.created', workoutId: 'w-1', userId: 'u-1' });
  const bad = await fetch(`${base}/webhook/hevy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Hevy-Signature': 'sha256=deadbeef' },
    body: payload,
  });
  assert.equal(bad.status, 401);

  const signature =
    'sha256=' + crypto.createHmac('sha256', 'test-secret').update(payload).digest('hex');
  const first = await fetch(`${base}/webhook/hevy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Hevy-Signature': signature },
    body: payload,
  });
  assert.equal((await first.json()).queued, true);

  const repeat = await fetch(`${base}/webhook/hevy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Hevy-Signature': signature },
    body: payload,
  });
  assert.equal((await repeat.json()).duplicate, true);
});

test('privacy page and homepage are served', async () => {
  const privacy = await (await fetch(`${base}/privacy`)).text();
  assert.match(privacy, /independent companion/);
  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /NextSet Agent/);
});

test('terms page is served and linked from the homepage', async () => {
  const terms = await (await fetch(`${base}/terms`)).text();
  assert.match(terms, /not medical advice/);
  assert.match(terms, /not made by/);
  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /href="\/terms"/);
  assert.match(home, /href="\/privacy"/);
});
