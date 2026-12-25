# NextSet Agent

An independent companion agent for Hevy. It reads your workout history,
works out what changed and what stalled, proposes your next session with
the receipts behind every suggestion, and writes the routine back to Hevy
only after you approve the diff.

It is not a chat box with Hevy bolted on. The loop is the product:
observe, analyse, propose, wait for approval, act, debrief.

## The problem

Hevy is great at logging. What it does not tell you is what to do next.
Most lifters hit the same wall: bench stuck at the same weight for a
month, rows quietly dropped, legs skipped twice, and no clear answer to
"should I add weight, add reps, or back off today?" The data to answer
that is already in the account. Nobody reads it back to you properly.

## How it works

1. **Connect.** Hevy OAuth with minimal scopes: read workouts, read and
   modify routines, read exercise templates, read profile basics. No body
   measurements, no workout editing.
2. **Observe.** Recent history is fetched page by page and normalised
   through one adapter layer (`lib/adapter.js`).
3. **Analyse.** A deterministic engine (`lib/analysis.js`) computes
   estimated 1RM trends (Epley), plateau / progressing / declining /
   steady labels, consistency and gaps, push/pull/legs balance, neglected
   exercises, and a deload signal that only fires when several signals
   line up. No external AI provider receives your workouts by default.
4. **Propose.** Each exercise gets one next-session change with receipts
   (the actual sessions and numbers), a confidence level, and an honest
   note about what the data cannot say: sleep, food, pain, technique.
   Thin history gets conservative low-confidence proposals instead of
   confident guesses.
5. **Approve.** You approve, edit (weight, sets, reps), or reject each
   change, then see a line-by-line diff against the routine that would be
   replaced, including removals.
6. **Act.** Only then is the routine written to Hevy. A snapshot of the
   old routine is kept so the write can be undone.
7. **Debrief.** The webhook endpoint verifies signed workout events and
   deduplicates them today; generating a debrief from a webhook is not
   wired yet (see Honest limitations), so the next analysis currently
   runs when you open the app.

Demo mode runs on clearly labelled sample data, so the full flow can be
seen without an account. Demo data is never presented as real training,
and nothing is written anywhere in demo mode.

## Architecture

Zero dependencies, plain Node 18+. Small enough to run anywhere and to
audit in an afternoon.

```
server.js            http server, OAuth flow, API routes, webhook
lib/analysis.js      deterministic analysis engine and proposals
lib/plan.js          approved decisions -> routine payload + diff
lib/adapter.js       Hevy payload normalisation (one place to fix shapes)
lib/hevy-client.js   Hevy API client, pagination, token refresh
lib/secure-store.js  AES-256-GCM encrypted session/token storage
lib/mock-data.js     labelled demo data
public/              homepage, app UI, privacy and terms pages
test/                node:test suites, no test framework needed
```

Tokens live server side only. The browser holds an opaque session
cookie. Sessions are stored through `lib/secure-store.js`: AES-256-GCM
encrypted at rest when `SESSION_ENCRYPTION_KEY` (32 bytes, base64 or hex)
is set in the hosting dashboard, memory-only when it is not, and
`/api/health` reports which mode is live (`encryptedStorage`,
`persistentStorage`). A token is never written to disk in plain text, and
session ids are hashed in the stored file. Refresh tokens are single use,
so refresh is single-flight per session and the rotated bundle is
persisted (encrypted) before use. Webhook signatures are HMAC-SHA256 over
the raw body, compared timing-safe, repeat deliveries are deduplicated
(bounded, 24h), and without OAuth credentials the webhook refuses events
with 501 instead of trusting unsigned input; health reports
`webhookDebriefWired: false` until debrief generation really exists.

## Running it

```
cd app
npm test     # full test suite, offline
npm start    # http://localhost:3000, then "See demo data"
```

For a real Hevy connection, create an OAuth app in the Hevy developer
portal and set the values from `.env.example` (`HEVY_CLIENT_ID`,
`HEVY_CLIENT_SECRET`, `HEVY_REDIRECT_URI`) in the environment. The
secret belongs in server environment variables only, never in the repo,
the browser, or a screenshot. Without them the app runs in demo mode and
the Connect button explains what is missing.

## Privacy

Your data is used only to produce the recommendations you ask for. It is
not sold, not compared with other users, not used for benchmarking, and
not used to train AI models. Disconnecting deletes the stored session
and tokens; revoking access in Hevy settings stops the token at Hevy's
side immediately. The full text is on the `/privacy` page.

## Honest limitations

- Live Hevy integration is **not verified yet**. The Hevy account exists
  and the developer portal offers app creation, but the OAuth app is
  deliberately not created yet: only one app per account is allowed and
  its name cannot be changed, so the live domain is finalised first.
  Until then the exact live response shapes and the routine write
  payload are modelled from the official docs and marked UNKNOWN where
  they are unconfirmed. The adapter layer exists so aligning shapes is
  a one-file change after the first live call.
- Encrypted session storage is built and tested, but it only persists
  where the host gives a persistent disk and `SESSION_ENCRYPTION_KEY` is
  set. On an ephemeral free-tier filesystem sessions still end on restart
  and users reconnect; `/api/health` states the live mode instead of
  hiding it.
- The webhook endpoint verifies signatures and deduplicates events, but
  debrief generation from a webhook is not wired yet. It acknowledges
  events with `debriefWired: false` instead of pretending, and refuses
  unsigned events entirely when credentials are not configured.
- Estimated 1RM is an estimate. It is useful for trends, not a promise
  about what you can lift today.
- The developer portal shows app creation without a Hevy Pro prompt on
  the free plan (checked 18 Dec 2026), even though the developer terms
  and competition rules word this differently. No subscription has been
  bought.

## Status

Built for Hevy Labs (deadline 17 Jan 2027, 12:59 PKT), entered in Best
AI & Agents Project. Analysis engine, proposal and approval flow, diff
preview, Hevy client, OAuth flow, webhook verification, privacy and terms pages and
demo mode are working and covered by tests. Live account verification,
deployment, and screenshots are the remaining steps, listed with dates
in `../REMAINING.md`.
