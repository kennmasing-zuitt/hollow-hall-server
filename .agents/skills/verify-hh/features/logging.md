# Safe logging

Tickets: EBS-54. Not a route: what the server writes to its log, and what it must never write. Routes: none (`flow logging` covers it).

## Sub-features

- One request line per request, written when the response ends: `Request finished {"method","route","status","durationMs"}` with the request ID in front (`[<first 8 characters>]` in the dev format, `requestId` in JSON). `route` is the template (`/api/v1/example/:id`), or `(unmatched)` when no route answered (unknown path, unsupported API version). A client that leaves early gets `Request aborted` with `"aborted": true`. Code: `src/core/middleware/requestLogger.ts`.
- No URL, query string, header, body, IP address or user agent is logged.
- `X-Request-Id` from the client is kept only when it matches `^[A-Za-z0-9._-]{1,64}$`; otherwise the server makes a UUID (`src/core/middleware/requestId.ts`).
- Every log entry goes through `src/core/logging/redact.ts` (in the winston format, `src/core/logging/formats.ts`): keys such as password, hash, cookie, set-cookie, csrf, authorization, token, secret, card, cvc, QR, email, mobile, names and address become `[REDACTED]`; whole payloads (`headers`, `body`, `query`, `payload`, `profile`, `enquiry`, `details`, `stack`) are never walked; emails, `HHB1:` QR text, `Bearer ...`, `sk_`/`pk_` keys, MongoDB URI credentials and `hh.sid=` cookie values are removed from any text. Cycles, depth over 6, arrays over 50 items and strings over 2000 characters are cut.
- Errors are logged as `safeError(err)` (`src/core/logging/safeError.ts`): name, stable code, status and up to 10 `file:line` frames. The message is never logged.
- Mongoose query debug is always off (`src/core/loaders/connectToMongo.ts`), also in development.

## How to get to it (user POV)

- Nobody calls it: an operator reads the server log. The server `up` starts writes to `.verify/logs/app.log` (dev format, `NODE_ENV=test`).

## Driving it with verify-hh

```bash
npm run verify -- api POST '/api/v1/auth/register?token=SENTINEL-QS-ebs54' '{"firstName":"Log","lastName":"Probe","email":"sentinel-ebs54@example.com","password":"SENTINEL-PW-ebs54"}' --expect 201
npm run verify -- api POST '/api/v1/auth/register?csrf=SENTINEL-QS2-ebs54' '{"firstName":"L","lastName":"M","email":"bad","password":"SENTINEL-PW2"}' --expect 422
npm run verify -- api POST /api/v1/auth/lookup '{"email":"sentinel-ebs54-probe@example.com"}' --expect 200   # the email of a lookup is never logged (EBS-55)
npm run verify -- api GET '/api/v1/nope?secret=SENTINEL-QS3-ebs54' --expect 404
grep -c 'SENTINEL\|sentinel-ebs54' .verify/logs/app.log      # prints 0
grep 'Request finished' .verify/logs/app.log
npm run verify -- flow logging      # the same calls plus sentinel cookie/authorization/CSRF headers, a rejected CSRF write, a signed-in me and sign-out; then reads the log: no sentinel, and not the real session id, cookie value or CSRF token (EBS-56)
```

## What proves it works

- `grep -c` on the log prints `0`, and every `Request finished` line has the request ID, `method`, `route`, `status` and `durationMs` (the register 201 line has `"route":"/api/v1/auth/register"`, the unknown path `"route":"(unmatched)"`).
- `flow logging` ends with the log checks (`log has none of the sentinel values`, `every request line has requestId, method, route, status and durationMs`, `no request line has a query string`) all `ok`.
- Vitest: `src/core/tests/redact.test.ts`, `safeError.test.ts`, `logOutput.test.ts` (real dev and production output with one sentinel per secret class), `requestLogger.test.ts` (route template, `(unmatched)`, `X-Request-Id`, 500 log), `mongoLogging.test.ts`, and the sign-up gate in `src/mods/auth/tests/register.test.ts`.

## Gotchas

- Release gate: every ticket that handles passwords, sessions, CSRF, reset tokens, QR codes, enquiries, profiles or payments adds a test that calls `captureLogs()` and `expectNoSentinels()` from `src/tests/logCapture.ts` for its success and failure paths (EBS-51, 55-58, 63 and later).
- The verify server runs with `NODE_ENV=test`, so it writes the dev format. The production JSON format is covered by `logOutput.test.ts` only.
- Redaction is by key name and fails closed: a harmless field called `address` or `email` is hidden too. `name` is not on the list (too generic), so log a user by ID, never by name.
- The test env logs errors only (`LOG_LEVEL=error`); `captureLogs()` raises the level to `debug` until `restore()`.
- Retention and a log destination other than the console are not chosen yet.
