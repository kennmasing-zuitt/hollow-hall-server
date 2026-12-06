# Cookie session and CSRF

Tickets: EBS-56. Routes: `GET /api/v1/auth/csrf`, `GET /api/v1/auth/me`, `POST /api/v1/auth/sign-out` (and their `/api/v2` twins). Sign-in is a cookie session. Register (EBS-55) and [Sign-in](auth-sign-in.md) (EBS-51) start it (`startUserSession`).

## Sub-features

- Session: `express-session` + `connect-mongo`, collection `sessions` (`stringify: false`: `{ _id: sid, expires: Date, session: { cookie, userId, csrfToken } }`). Cookie `hh.sid`, 7 days from sign-in (no rolling), httpOnly, Secure, SameSite=Lax. No JWT. Code: `src/core/config/session.ts`, `src/core/session/store.ts`.
- Migration 0002: TTL index on `sessions.expires`, index on `sessions.session.userId`. The API treats an expired session as signed out before the TTL deletes it.
- `GET /auth/csrf`: anonymous visitors get a session; answer `{ token }` (the same token for the whole session). `Cache-Control: no-store`.
- Every POST/PUT/PATCH/DELETE under `/api` needs `X-CSRF-Token` equal to the session's token (`src/core/middleware/csrf.ts`), auth routes included. Missing, wrong or no session: 403 `{ message: "Invalid CSRF token." }`, before input is checked.
- Origin guard: a write whose `Origin` is not in `CORS_ORIGINS` is 403 `{ message: "Origin not allowed." }`. CORS is credentialed, trusted origins only, `X-CSRF-Token` allowed; an untrusted origin gets no CORS headers.
- `GET /auth/me`: 200 `{ user: { id, name, email, role, createdAt } }` (no password; `name` is first + last name), or 401 `{ message: "Sign in required." }`. A deleted user: 401 and the session document is removed. Mobile and city are not part of this answer: the profile page reads them from `GET /account/profile` ([Own profile and photo](account-profile.md), EBS-57).
- `POST /auth/sign-out`: destroys the session (signed in or anonymous, CSRF token required), clears the cookie, 200 `{ ok: true }`. Afterwards the client calls `GET /auth/csrf` again for a new anonymous session.
- `authService.startUserSession(req, userId)` regenerates the session id (old document removed), stores `userId` and a new CSRF token. `authService.endAllUserSessions(userId, { session? })` deletes every session of a user (for EBS-73), also inside a transaction.
- Access helpers for later tickets: `authenticate`, `requireAdmin` (403 `Administrators only.`), `currentUser(req)`, `assertOwner(req, ownerId)` (another user's resource is 404) in `src/core/middleware/` and `src/core/auth/identity.ts`.
- Start-up refuses (production only): `SESSION_COOKIE_SECURE=false`, `TRUST_PROXY<1`, the development `SESSION_SECRET`, a `CORS_ORIGINS` entry that is `*` or not `https://`. Secret rotation: put the old secret in `SESSION_SECRET_PREVIOUS` (verifies only).

## How to get to it (user POV)

- The client calls `GET /auth/csrf` when it starts, keeps the token in memory, sends it as `X-CSRF-Token` on every write, and uses `credentials: include`. `GET /auth/me` tells it who is signed in. Sign-out sends the token, then fetches a new one.

## Driving it with verify-hh

```bash
npm run verify -- api GET /api/v1/auth/csrf --fresh --expect 200
npm run verify -- api GET /api/v1/auth/me --expect 401
npm run verify -- api POST /api/v1/auth/register '{"firstName":"V","lastName":"W","email":"v56@example.com","password":"Password123!"}' --csrf none --expect 403
npm run verify -- api POST /api/v1/auth/register '{"firstName":"V","lastName":"W","email":"v56@example.com","password":"Password123!"}' --csrf stale --expect 403
npm run verify -- api POST /api/v1/auth/register '{"firstName":"V","lastName":"W","email":"v56@example.com","password":"Password123!"}' --expect 201
npm run verify -- api POST /api/v1/auth/sign-out --origin https://evil.example --expect 403
npm run verify -- sign-in-as v56@example.com
npm run verify -- api GET /api/v1/auth/me --expect 200
npm run verify -- api POST /api/v1/auth/sign-out --expect 200
npm run verify -- api GET /api/v1/auth/me --expect 401
npm run verify -- api POST /api/v1/auth/sign-out --fresh --expect 200
npm run verify -- api GET /api/v2/auth/me --expect 401
npm run verify -- flow session
```

## What proves it works

- `GET /auth/csrf`: `body.token` is 43 characters (shown as `[43 chars]`), `setCookie` has `hh.sid=[value]; Path=/; Expires=<7 days>; HttpOnly; Secure; SameSite=Lax`.
- `me` signed out: `"status": 401`, `{ "message": "Sign in required." }`. After `sign-in-as`: 200 with `user.email` and no password or hash.
- Register with `--csrf none` or `--csrf stale`: `"status": 403`, `{ "message": "Invalid CSRF token." }`; with the session token: 201 `{ user }` and a new `hh.sid` (register starts the session; the old token is then 403, see [Registration](auth-register.md)).
- Sign-out from `https://evil.example`: 403 `{ "message": "Origin not allowed." }`. Sign-out: 200 `{ "ok": true }` and `setCookie` has `Expires=Thu, 01 Jan 1970`. A copy of the old cookie gets 401 (flow step "the destroyed session").
- `flow session`: every step ok, including "the sessions document is an object with a string userId". `flow logging`: no session id, cookie value or CSRF token in the server log.
- Vitest: `src/mods/auth/tests/` (`sessionStore`, `csrf`, `rotation`, `me`, `signOut`, `endAllUserSessions`, `access`, `sessionLogSafety`), `src/core/tests/cors.test.ts`, `sessionConfig.test.ts`, `migrations.test.ts` (0002).

## Gotchas

- The cookie is Secure and the verify server speaks http. The server only sets it when the request says `X-Forwarded-Proto: https` (TRUST_PROXY=1); `api` and the Supertest client add it. A plain `curl` over http gets no cookie.
- Supertest's agent never sends a Secure cookie back over http: tests use `src/tests/sessionClient.ts`, which keeps the cookie and token itself.
- `sign-in-as` (verify only) is no longer the only way in: `POST /auth/sign-in` is real (EBS-51). It stays for flows that need a user with a role or a session without a password. It writes into the `users` collection (`firstName`, `lastName`, `role`) and its `passwordHash` is not a valid hash, so nobody can sign in with a password as that user.
- A request stopped by the CSRF check or the origin guard is logged with route `(unmatched)`: it never reached the router.
