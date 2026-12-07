# Sign-in

Ticket: EBS-51. Checks an email and password and starts the cookie session.

Routes: `POST /api/v1/auth/sign-in` (and its `POST /api/v2/auth/sign-in` twin)

## Sub-features

- `src/mods/auth/`: route with its own `createAuthLimiter` and `validate(SignInInput)`, controller `signIn`, service `signIn`. `src/mods/users/`: `findCredentialsByEmail` (the only query that selects `passwordHash`; the service hands the hash back next to the user, not inside it).
- CSRF: the global `requireCsrf` runs before the router, so a missing, wrong or foreign token is 403 `{ message: "Invalid CSRF token." }` before any password work (a test spies on `bcrypt.compare`: zero calls).
- Body `{ email, password }`. The email is trimmed and lowercased. The password only has to be a non-empty string (no byte rule, so an older password is still checked).
- Password check: `await bcrypt.compare` (async). An unknown email is compared with a fixed dummy hash, so both failures take about the same time. Both give 401 `{ "message": "Wrong email or password." }`, and no session starts.
- 200 `{ "user": { "id", "name", "email", "role" } }` with `Cache-Control: no-store`. No token in the body, no hash. `startUserSession` replaces the session id (the planted anonymous session document is deleted), stores `userId`, and rotates the CSRF token: the client calls `GET /auth/csrf` before its next write.
- 422 `{ "message": "Check the highlighted fields.", "errors": { ... } }` for a bad email or a missing, empty or non-string password.
- Rate limit: failed tries only (401 and 422), `AUTH_RATE_LIMIT_MAX` per 15 minutes per IP (default 10, EBS-105: mobile users share IPs; register and reset-password use the same setting), 429 `{ "message": "Too many requests. Try again later." }`. Sign-in has its own counter: failed sign-ups do not count. The number 10 is confirmed (2026-12-07, EBS-105).
- No `/auth/login` alias and no bearer token.

## How to get to it (user POV)

- The client calls `GET /auth/csrf`, then `POST /auth/sign-in` with `X-CSRF-Token`. On 200 the browser holds the new `hh.sid` cookie; on 401 it shows the message. Either way it calls `GET /auth/csrf` again for the next write.
- The client mock still checks `password` equality in its own code; it needs its own change to call this route.

## Driving it with verify-hh

```bash
npm run verify -- api POST /api/v1/auth/register '{"firstName":"Ana","lastName":"Reyes","email":"v51@example.com","password":"Password123!"}' --expect 201 --fresh
npm run verify -- api POST /api/v1/auth/sign-out --expect 200
npm run verify -- api POST /api/v1/auth/sign-in '{"email":"V51@example.com ","password":"Password123!"}' --expect 200
npm run verify -- api GET /api/v1/auth/me --expect 200
npm run verify -- api POST /api/v1/auth/sign-in '{"email":"v51@example.com","password":"WrongPass1!"}' --expect 401 --jar x --fresh
npm run verify -- api POST /api/v1/auth/sign-in '{"email":"nobody51@example.com","password":"Password123!"}' --expect 401 --jar x
npm run verify -- api POST /api/v1/auth/sign-in '{"email":"bad","password":""}' --expect 422 --jar x
npm run verify -- api POST /api/v1/auth/sign-in '{"email":"v51@example.com","password":"Password123!"}' --csrf none --expect 403 --jar x
npm run verify -- api POST /api/v1/auth/sign-in '{"email":"v51@example.com","password":"Password123!"}' --csrf stale --expect 403 --jar x
npm run verify -- api POST /api/v2/auth/sign-in '{"email":"v51@example.com","password":"Password123!"}' --expect 200 --jar v2 --fresh
npm run verify -- flow signin         # the whole journey, 14 steps
npm run verify -- flow logging        # sign-in with sentinel passwords: nothing in the server log
```

## What proves it works

- 200: body `{ "user": { "id": "<24 hex>", "name": "Ana Reyes", "email": "v51@example.com", "role": "customer" } }` (the email was sent as `V51@example.com `), `setCookie` has `hh.sid=[value]; ... Expires=<7 days>; HttpOnly; Secure; SameSite=Lax`. `GET /auth/me` then answers 200 for that user.
- Wrong password and unknown email: both `"status": 401`, body exactly `{ "message": "Wrong email or password." }`, no `setCookie`.
- `{ "email": "bad", "password": "" }`: 422 with `errors.email` and `errors.password` as strings.
- `--csrf none` and `--csrf stale` with the right password: both 403 `{ "message": "Invalid CSRF token." }`.
- `flow signin`: 14 of 14 steps (new `hh.sid`, planted id gives me 401, token from before sign-in gives 403, v2 twin 200).
- Vitest: `signIn.test.ts` (200 keys and string scan, 401 pair, 422 table, 403 and zero `bcrypt.compare` calls, async compare, dummy-hash compare, admin role), `signInSession.test.ts` (fixation, cookie flags and 7 days, CSRF renewal, persistence, second sign-in), `signInRateLimit.test.ts` (429, successes and failed sign-ups not counted, ten failed tries then 429 on the eleventh, the production default is 10), `signInLogSafety.test.ts` (log gate).

## Gotchas

- `up` sets `AUTH_RATE_LIMIT_MAX` to 10000, so the 429 is proven by Vitest only.
- A browser that signs in gets a new session: a `--csrf` token fetched before the call is 403 afterwards. `api` fetches a fresh token before every write, so this only shows with `--csrf <value>`.
- The 422 messages come from Zod (`Invalid email address`, `Too small: ...`); the client reads `errors.<field>`, not the text.
- Use `--jar x` for the failure cases, so the signed-in jar of the success case stays signed in.
