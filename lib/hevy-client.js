// Thin Hevy API client. Fetch is injectable so tests run offline with a
// fake transport; the server passes the global fetch.
//
// Endpoints and auth come from developers.hevy.com (see ../API-OAUTH.md).
// Response shapes are normalised in lib/adapter.js because the exact live
// JSON has not been captured yet.

const { normaliseWorkouts, normaliseRoutines } = require('./adapter');

const API_BASE = 'https://api.hevyapp.com/v1';
const TOKEN_URL = 'https://hevy.com/api/token';

class HevyError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createHevyClient({ accessToken, fetchImpl = fetch, apiBase = API_BASE }) {
  if (!accessToken) throw new Error('accessToken is required');

  async function request(path, options = {}) {
    const res = await fetchImpl(`${apiBase}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    if (res.status === 429) {
      throw new HevyError(429, 'Hevy rate limit hit. Wait a few minutes and try again.');
    }
    if (res.status === 401) {
      throw new HevyError(401, 'Hevy access token expired or was revoked. Reconnect the account.');
    }
    if (!res.ok) {
      throw new HevyError(res.status, `Hevy API request failed (${res.status}) for ${path}`);
    }
    if (res.status === 204) return null;
    return res.json();
  }

  return {
    getUserInfo() {
      return request('/user/info');
    },

    getWorkoutCount() {
      return request('/workouts/count');
    },

    // Pages through recent history. pageSize stays small because the
    // workouts endpoint is capped (exact cap UNKNOWN until live access,
    // community docs say 10). Stops early on a short page.
    async getRecentWorkouts({ maxWorkouts = 60, pageSize = 10 } = {}) {
      const collected = [];
      for (let page = 1; collected.length < maxWorkouts; page += 1) {
        const payload = await request(`/workouts?page=${page}&pageSize=${pageSize}`);
        const batch = normaliseWorkouts(payload);
        if (!batch.length) break;
        collected.push(...batch);
        if (batch.length < pageSize) break;
      }
      return collected.slice(0, maxWorkouts);
    },

    async getRoutines() {
      return normaliseRoutines(await request('/routines?page=1&pageSize=10'));
    },

    getExerciseTemplates() {
      return request('/exercise_templates?page=1&pageSize=100');
    },

    // Only ever called after the user approved the diff. The payload shape
    // mirrors the routine shape in the docs; confirm against the live API
    // before the first real write.
    createRoutine(routine) {
      return request('/routines', { method: 'POST', body: JSON.stringify({ routine }) });
    },

    updateRoutine(routineId, routine) {
      return request(`/routines/${encodeURIComponent(routineId)}`, {
        method: 'PUT',
        body: JSON.stringify({ routine }),
      });
    },
  };
}

// Refresh tokens are single use: the response carries a new one and the old
// one stops working. The caller must persist the new token before using it,
// and must never refresh the same token from two places at once.
async function refreshTokens({ refreshToken, clientId, clientSecret, fetchImpl = fetch }) {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });
  if (!res.ok) {
    throw new HevyError(res.status, 'Token refresh failed. The user needs to reconnect.');
  }
  return res.json();
}

module.exports = { createHevyClient, refreshTokens, HevyError, API_BASE, TOKEN_URL };
