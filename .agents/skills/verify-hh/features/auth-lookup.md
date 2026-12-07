# Email lookup

Tickets: EBS-55. Tells the sign-up form whether an email already has an account.

Routes: `POST /api/v1/auth/lookup` (and its `POST /api/v2/auth/lookup` twin)

## Sub-features

- `src/mods/auth/`: route with `lookupLimiter` and `validate(LookupInput)`, controller, service (`lookup`). It asks `usersService.existsByEmail`, which reads no document.
- Body `{ email }`: trimmed, lowercased, at most 254 characters, valid format. Other keys are dropped.
- 200 `{ "exists": true | false }` with `Cache-Control: no-store`. The answer is the same shape for a hit and a miss.
- 422 `{ "message": "Check the highlighted fields.", "errors": { "email": "..." } }` for a missing or bad email.
- It reveals whether an email exists (the ticket accepts this). `lookupLimiter` counts every request, answers of every kind (200 and 422), 30 per 15 minutes per IP (`LOOKUP_RATE_LIMIT_MAX`), then 429 `{ "message": "Too many requests. Try again later." }`. The threshold of 30 is confirmed (2026-12-07, EBS-105). `authLimiter` counts failures only, so it could not slow this down.
- The email is never logged (the request line has the route template, no body).

## How to get to it (user POV)

- The sign-up form calls it when the user leaves the email field, to say "this email already has an account" before the password step. It needs the `X-CSRF-Token` header like every write ([Cookie session and CSRF](auth-session.md)): 403 without it.

## Driving it with verify-hh

```bash
npm run verify -- api POST /api/v1/auth/lookup '{"email":"v55@example.com"}' --expect 200 --fresh   # { exists: false }
npm run verify -- api POST /api/v1/auth/register '{"firstName":"Ana","lastName":"Reyes","email":"v55@example.com","password":"Password123!"}' --expect 201
npm run verify -- api POST /api/v1/auth/lookup '{"email":"V55@Example.com"}' --expect 200            # { exists: true }
npm run verify -- api POST /api/v1/auth/lookup '{"email":"bad"}' --expect 422
npm run verify -- api POST /api/v1/auth/lookup '{"email":"v55@example.com"}' --csrf none --expect 403
npm run verify -- api POST /api/v2/auth/lookup '{"email":"v55@example.com"}' --expect 200
npm run verify -- flow smoke      # steps "lookup unknown email", "lookup registered email, other case and spaces", "lookup bad email", "lookup with no CSRF token", "v2 falls back to v1 lookup"
npm run verify -- flow logging    # lookup with a sentinel in the query and headers: nothing reaches the log
```

## What proves it works

- Unknown email: `"status": 200`, body `{ "exists": false }`. After register, the same email in another case or with spaces: `{ "exists": true }`.
- `email: "bad"`: `"status": 422`, `body.errors.email` is a string. `--csrf none` and `--csrf stale`: `"status": 403`, `Invalid CSRF token.`.
- Vitest: `src/mods/auth/tests/lookup.test.ts` (hit in another case, miss, 422 table, 403, 429 after the limit counting 200 and 422 answers, log gate with the email as sentinel).

## Gotchas

- `up` sets `LOOKUP_RATE_LIMIT_MAX=10000` so repeated flows do not get 429. The real default is 30 per 15 minutes per IP.
- v1 and v2 share one router, so they share one limit counter.
