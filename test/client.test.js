const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHevyClient, refreshTokens, HevyError } = require('../lib/hevy-client');

function fakeResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  };
}

function workoutPage(count, startId) {
  return {
    workouts: Array.from({ length: count }, (_, i) => ({
      id: `w${startId + i}`,
      title: 'Session',
      start_time: `2027-01-${String(1 + ((startId + i) % 27)).padStart(2, '0')}T17:00:00Z`,
      exercises: [
        {
          exercise_template_id: 'bench',
          title: 'Bench Press',
          sets: [{ type: 'normal', weight_kg: 80, reps: 5 }],
        },
      ],
    })),
  };
}

test('client paginates workouts and stops on a short page', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, auth: options.headers.Authorization });
    if (url.includes('page=1')) return fakeResponse(200, workoutPage(10, 0));
    if (url.includes('page=2')) return fakeResponse(200, workoutPage(3, 10));
    return fakeResponse(200, workoutPage(0, 99));
  };
  const client = createHevyClient({ accessToken: 'token-123', fetchImpl });
  const workouts = await client.getRecentWorkouts();
  assert.equal(workouts.length, 13);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].auth, 'Bearer token-123');
});

test('client surfaces 401 and 429 as typed errors', async () => {
  const unauthorized = createHevyClient({
    accessToken: 'x',
    fetchImpl: async () => fakeResponse(401, {}),
  });
  await assert.rejects(() => unauthorized.getUserInfo(), (err) => err instanceof HevyError && err.status === 401);

  const limited = createHevyClient({
    accessToken: 'x',
    fetchImpl: async () => fakeResponse(429, {}),
  });
  await assert.rejects(() => limited.getUserInfo(), (err) => err instanceof HevyError && err.status === 429);
});

test('routine write posts the approved payload only', async () => {
  let sent = null;
  const fetchImpl = async (url, options) => {
    sent = { url, method: options.method, body: JSON.parse(options.body) };
    return fakeResponse(201, { id: 'r-new' });
  };
  const client = createHevyClient({ accessToken: 'x', fetchImpl });
  const routine = { title: 'Next session', exercises: [] };
  await client.createRoutine(routine);
  assert.equal(sent.method, 'POST');
  assert.match(sent.url, /\/routines$/);
  assert.deepEqual(sent.body, { routine });
});

test('refresh sends grant_type and returns the rotated tokens', async () => {
  let sentBody = null;
  const fetchImpl = async (url, options) => {
    sentBody = options.body;
    return fakeResponse(200, { access_token: 'a2', refresh_token: 'r2', expires_in: 3600 });
  };
  const tokens = await refreshTokens({
    refreshToken: 'r1',
    clientId: 'cid',
    clientSecret: 'secret',
    fetchImpl,
  });
  assert.equal(tokens.refresh_token, 'r2');
  assert.equal(sentBody.get('grant_type'), 'refresh_token');
  assert.equal(sentBody.get('refresh_token'), 'r1');
});
