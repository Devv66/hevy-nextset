// NextSet Agent server. Zero dependencies, plain Node http.
//
// Demo mode works with labelled sample data and no account. The Hevy OAuth
// routes activate once the env vars in .env.example are set, which happens
// after the developer app exists in the Hevy portal. Tokens stay server
// side; the browser only ever holds an opaque session cookie.
//
// Sessions and tokens live in lib/secure-store.js: AES-256-GCM encrypted
// at rest when SESSION_ENCRYPTION_KEY is set in the hosting dashboard,
// memory-only (and reported as such on /api/health) when it is not. A
// token is never written to disk in plain text. Disconnect deletes the
// stored record.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { mockWorkouts, mockRoutines } = require('./lib/mock-data');
const { analyze } = require('./lib/analysis');
const { buildNextRoutine, snapshotRoutine } = require('./lib/plan');
const { createHevyClient, refreshTokens } = require('./lib/hevy-client');
const { createSecureStore } = require('./lib/secure-store');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const MAX_BODY_BYTES = 64 * 1024;

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.length) return {};
  return JSON.parse(raw.toString('utf8'));
}

function sessionIdFrom(req) {
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/(?:^|;\s*)session=([a-f0-9]+)/);
  return match ? match[1] : null;
}

function createServer(config = {}) {
  const port = config.port || process.env.PORT || 3000;
  const clientId = config.clientId ?? process.env.HEVY_CLIENT_ID ?? '';
  const clientSecret = config.clientSecret ?? process.env.HEVY_CLIENT_SECRET ?? '';
  const redirectUri =
    config.redirectUri || process.env.HEVY_REDIRECT_URI || `http://localhost:${port}/oauth/callback`;
  const fetchImpl = config.fetchImpl || fetch;

  const pendingStates = new Map(); // state -> createdAt
  const sessions = createSecureStore({
    key: config.sessionEncryptionKey ?? process.env.SESSION_ENCRYPTION_KEY ?? '',
    filePath:
      config.sessionStorePath ??
      process.env.SESSION_STORE_PATH ??
      path.join(__dirname, '.data', 'sessions.json'),
  });
  const seenWebhooks = new Map(); // workoutId -> seenAt, bounded below

  function pruneWebhooks() {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const [id, seenAt] of seenWebhooks) {
      if (seenAt < cutoff) seenWebhooks.delete(id);
    }
    while (seenWebhooks.size > 1000) {
      seenWebhooks.delete(seenWebhooks.keys().next().value);
    }
  }

  function pruneStates() {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [state, createdAt] of pendingStates) {
      if (createdAt < cutoff) pendingStates.delete(state);
    }
  }

  // Access tokens live one hour. Refresh is single-flight per session
  // because each refresh token works exactly once.
  async function freshClient(sessionId, session) {
    if (Date.now() < session.expiresAt - 60 * 1000) {
      return createHevyClient({ accessToken: session.accessToken, fetchImpl });
    }
    if (!session.refreshing) {
      session.refreshing = refreshTokens({
        refreshToken: session.refreshToken,
        clientId,
        clientSecret,
        fetchImpl,
      })
        .then((tokens) => {
          session.accessToken = tokens.access_token;
          session.refreshToken = tokens.refresh_token;
          session.expiresAt = Date.now() + tokens.expires_in * 1000;
          // Refresh tokens are single use: persist the rotated bundle
          // (encrypted) before it is used, or a restart loses the account.
          sessions.set(sessionId, session);
        })
        .finally(() => {
          session.refreshing = null;
        });
    }
    await session.refreshing;
    return createHevyClient({ accessToken: session.accessToken, fetchImpl });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    try {
      if (url.pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          oauthConfigured: Boolean(clientId && clientSecret),
          encryptedStorage: sessions.encrypted,
          persistentStorage: sessions.persistent,
          webhookConfigured: Boolean(clientSecret),
          webhookDebriefWired: false,
        });
      }

      if (url.pathname === '/api/demo/analysis') {
        return sendJson(res, 200, { demo: true, ...analyze(mockWorkouts), routines: mockRoutines });
      }

      // Preview the routine that approved decisions would produce, with the
      // diff. Works in demo mode; writes nothing anywhere.
      if (url.pathname === '/api/plan/preview' && req.method === 'POST') {
        const body = await readJson(req);
        const analysis = analyze(mockWorkouts);
        const plan = buildNextRoutine({
          proposals: analysis.proposals,
          decisions: body.decisions || {},
          existingRoutine: mockRoutines[0],
        });
        return sendJson(res, 200, { demo: true, ...plan });
      }

      // The real write. Needs a connected session, re-derives proposals from
      // the user's own history server side, and only writes what the user
      // approved. A snapshot of the replaced routine is kept for undo.
      if (url.pathname === '/api/routines/write' && req.method === 'POST') {
        const session = sessions.get(sessionIdFrom(req));
        if (!session) {
          return sendJson(res, 401, {
            error: 'No Hevy account connected. In demo mode nothing is written; connect Hevy to write a routine.',
          });
        }
        const body = await readJson(req);
        const client = await freshClient(sessionIdFrom(req), session);
        const workouts = await client.getRecentWorkouts();
        const routines = await client.getRoutines();
        const existing = routines.find((r) => r.id === body.routineId) || null;
        const plan = buildNextRoutine({
          proposals: analyze(workouts).proposals,
          decisions: body.decisions || {},
          existingRoutine: existing,
        });
        if (!plan.canWrite) {
          return sendJson(res, 400, { error: 'No approved changes to write.', ...plan });
        }
        session.undoSnapshot = snapshotRoutine(existing);
        sessions.set(sessionIdFrom(req), session);
        const result = existing
          ? await client.updateRoutine(existing.id, plan.routine)
          : await client.createRoutine(plan.routine);
        return sendJson(res, 200, { written: true, diff: plan.diff, approved: plan.approved, result });
      }

      // Undo the last write by putting the snapshot back.
      if (url.pathname === '/api/routines/undo' && req.method === 'POST') {
        const session = sessions.get(sessionIdFrom(req));
        if (!session || !session.undoSnapshot) {
          return sendJson(res, 400, { error: 'Nothing to undo for this session.' });
        }
        const client = await freshClient(sessionIdFrom(req), session);
        const snapshot = session.undoSnapshot;
        session.undoSnapshot = null;
        sessions.set(sessionIdFrom(req), session);
        const result = await client.updateRoutine(snapshot.id, snapshot);
        return sendJson(res, 200, { restored: true, result });
      }

      // Connected user's own analysis, straight from the Hevy API.
      if (url.pathname === '/api/me/analysis') {
        const session = sessions.get(sessionIdFrom(req));
        if (!session) return sendJson(res, 401, { error: 'No Hevy account connected.' });
        const client = await freshClient(sessionIdFrom(req), session);
        const [workouts, routines] = await Promise.all([
          client.getRecentWorkouts(),
          client.getRoutines(),
        ]);
        return sendJson(res, 200, {
          demo: false,
          username: session.username || null,
          ...analyze(workouts),
          routines,
        });
      }

      // Disconnect deletes everything held for the session. The user can
      // also revoke access from Hevy settings, which stops the token at
      // Hevy's side immediately.
      if (url.pathname === '/api/disconnect' && req.method === 'POST') {
        const id = sessionIdFrom(req);
        if (id) sessions.delete(id);
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': 'session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0',
        });
        return res.end(JSON.stringify({ disconnected: true, dataDeleted: true }));
      }

      if (url.pathname === '/privacy' || url.pathname === '/terms') {
        const page = url.pathname === '/privacy' ? 'privacy.html' : 'terms.html';
        res.writeHead(200, {
          'Content-Type': 'text/html',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(fs.readFileSync(path.join(__dirname, 'public', page)));
      }

      // Step 1 of OAuth: send the user to Hevy with a random state.
      if (url.pathname === '/oauth/start') {
        if (!clientId) {
          return sendJson(res, 501, {
            error: 'Hevy OAuth app is not configured yet. Create the app in the developer portal, then set HEVY_CLIENT_ID and HEVY_CLIENT_SECRET. Demo mode works without it.',
          });
        }
        pruneStates();
        const state = crypto.randomBytes(16).toString('hex');
        pendingStates.set(state, Date.now());
        const authorize = new URL('https://hevy.com/oauth/authorize');
        authorize.searchParams.set('client_id', clientId);
        authorize.searchParams.set('redirect_uri', redirectUri);
        authorize.searchParams.set('state', state);
        res.writeHead(302, { Location: authorize.toString() });
        return res.end();
      }

      // Step 2 and 3: Hevy returns a code, the server exchanges it for tokens.
      if (url.pathname === '/oauth/callback') {
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        if (url.searchParams.get('error')) {
          return sendJson(res, 400, { error: 'User declined the Hevy connection.' });
        }
        pruneStates();
        if (!code || !pendingStates.has(state)) {
          return sendJson(res, 400, { error: 'Invalid or expired OAuth state.' });
        }
        pendingStates.delete(state);
        const tokenRes = await fetchImpl('https://hevy.com/api/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            client_id: clientId,
            client_secret: clientSecret,
          }),
        });
        if (!tokenRes.ok) return sendJson(res, 502, { error: 'Token exchange with Hevy failed.' });
        const tokens = await tokenRes.json();
        const sessionId = crypto.randomBytes(16).toString('hex');
        sessions.set(sessionId, {
          userId: tokens.user_id,
          username: tokens.username,
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          expiresAt: Date.now() + tokens.expires_in * 1000,
          undoSnapshot: null,
          refreshing: null,
        });
        const secure = redirectUri.startsWith('https://') ? '; Secure' : '';
        res.writeHead(302, {
          Location: '/?connected=1',
          'Set-Cookie': `session=${sessionId}; HttpOnly; Path=/; SameSite=Lax${secure}`,
        });
        return res.end();
      }

      // App webhook: Hevy posts here when a connected user saves a workout.
      // Signature is HMAC-SHA256 over the raw body with the client secret.
      // Must answer 200 within 5 seconds; retries can repeat the same id,
      // so processing is idempotent.
      if (url.pathname === '/webhook/hevy' && req.method === 'POST') {
        const raw = await readBody(req);
        if (!clientSecret) {
          // Without the client secret a signature cannot be verified, so
          // the event is refused instead of trusted. Nothing is queued
          // and no debrief is claimed.
          return sendJson(res, 501, {
            error: 'Webhook is not configured: Hevy OAuth credentials are not set, so signatures cannot be verified.',
            debriefWired: false,
          });
        }
        {
          const expected = 'sha256=' + crypto.createHmac('sha256', clientSecret).update(raw).digest('hex');
          const received = req.headers['hevy-signature'] || '';
          const valid =
            received.length === expected.length &&
            crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected));
          if (!valid) return sendJson(res, 401, { error: 'Bad webhook signature.' });
        }
        let event = {};
        try {
          event = JSON.parse(raw.toString('utf8') || '{}');
        } catch {
          return sendJson(res, 400, { error: 'Webhook body is not JSON.' });
        }
        pruneWebhooks();
        if (event.workoutId && seenWebhooks.has(event.workoutId)) {
          return sendJson(res, 200, { ok: true, duplicate: true, debriefWired: false });
        }
        if (event.workoutId) seenWebhooks.set(event.workoutId, Date.now());
        // Debrief generation needs the user's stored session and a fresh
        // history fetch; that wiring lands with persistent storage. The
        // event is acknowledged and deduplicated here so Hevy does not
        // retry, and no debrief is claimed until it really exists.
        return sendJson(res, 200, { ok: true, queued: Boolean(event.workoutId), debriefWired: false });
      }

      // Static files from public/.
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const filePath = path.join(__dirname, 'public', file);
      if (!filePath.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(filePath)) {
        return sendJson(res, 404, { error: 'Not found' });
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath)] || 'text/plain',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
      });
      return res.end(fs.readFileSync(filePath));
    } catch (err) {
      const status = err && err.status ? err.status : 500;
      return sendJson(res, status, { error: err.message || 'Server error' });
    }
  });

  return { server, sessions, port };
}

if (require.main === module) {
  const { server, port } = createServer();
  server.listen(port, () => {
    console.log(`NextSet Agent on http://localhost:${port}`);
    console.log(
      process.env.HEVY_CLIENT_ID
        ? 'OAuth configured.'
        : 'Demo mode only, OAuth env vars not set.'
    );
  });
}

module.exports = { createServer };
