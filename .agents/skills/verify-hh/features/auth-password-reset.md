# Password reset

Ticket: EBS-73. A user who forgot the password asks for a one-time link by email, then sets a new password with the token from that link. Every session of the user ends.

Routes: `POST /api/v1/auth/forgot-password`, `POST /api/v1/auth/reset-password` (and their `POST /api/v2/auth/...` twins)

## Sub-features

- `src/mods/auth/`: model `passwordReset.model.ts` (ERD `passwordResets`: `userId`, `tokenHash`, `expiresAt`, `usedAt`, `createdAt`), repository (`createPasswordReset`, `findResetByTokenHash`, `claimPasswordReset`, `deleteOpenResetsExcept`), service folder `service/passwordReset/` (`resetToken`, `requestPasswordReset`, `issueResetLink`, `resetPassword`, `background`), controllers `forgotPassword` and `resetPassword`. `src/mods/users/`: `setPasswordHash`. The mail is the `passwordReset` template of the email module (EBS-72).
- Forgot-password `{ email }`: the email is trimmed and lowercased. The answer is always 200 `{ "message": "We've sent a reset link." }` for a valid email, known or not. The route only schedules one background task and answers; the task looks the user up, saves the document, and sends the mail. So the answer and its timing do not depend on the account. A mail failure is logged in safe form (template and code) and never changes the answer. A crash between the answer and the send loses that mail (the user asks again).
- The token is 32 random bytes as base64url (43 characters). Only its SHA-256 (64 hex) is stored. The raw token exists in the email link `${CLIENT_URL}/reset-password#token=<token>` only. `expiresAt` is exactly `createdAt` + 30 minutes. The TTL index (migration 0001) removes old documents; the API refuses an expired one before that.
- Limits (per hour): 3 per email (key is a hash of the normalized email, counts known and unknown the same) and 10 per IP. 429 `{ "message": "Too many requests. Try again later." }`. Settings: `FORGOT_PASSWORD_EMAIL_LIMIT`, `FORGOT_PASSWORD_IP_LIMIT`.
- Reset-password `{ token, password }` in the body. Order: token format (43 base64url characters) else 400; password 8 to 72 UTF-8 bytes else 422 `errors.password`; a missing, used or expired link is 410, before any bcrypt work. Then bcrypt (outside any transaction) and one transaction: claim the link with a conditional write (only one caller wins), save the hash, delete the user's other unused links, end every session of the user. All or nothing. 200 `{ "message": "Your password has been reset. Sign in with your new password." }`. No sign-in happens. When the caller is signed in as the same user, its session cookie is cleared too.
- CSRF applies to both routes (global middleware): 403 `{ "message": "Invalid CSRF token." }` before any work. The reset route counts failed tries with the auth limiter (`AUTH_RATE_LIMIT_MAX`).
- Migration `0004-password-resets-user-index.js` adds the `passwordResets.userId` index (ERD).
- TODO(EBS-73): Kenneth confirms the production `CLIENT_URL` (default `https://hollowhall.masings.com`).

## How to get to it (user POV)

- On the sign-in page the user chooses "Forgot password", types the email, and the client calls `GET /auth/csrf` then `POST /auth/forgot-password`. The page always says the link was sent.
- The email holds the link `/reset-password#token=...`. The client reads the token from the fragment, removes it from the address bar (client work, EBS-104), and calls `POST /auth/reset-password` with `{ token, password }`. On 200 it sends the user to sign-in. On 410 it offers "ask for a new link".
- The client mock does not call these routes yet.

## Driving it with verify-hh

```bash
npm run verify -- api POST /api/v1/auth/register '{"firstName":"Ana","lastName":"Reyes","email":"v73@example.com","password":"OldPass123!"}' --expect 201 --fresh
npm run verify -- api POST /api/v1/auth/forgot-password '{"email":"v73@example.com"}' --expect 200 --jar f1 --fresh
npm run verify -- api POST /api/v1/auth/forgot-password '{"email":"nobody73@example.com"}' --expect 200 --jar f1
npm run verify -- api POST /api/v1/auth/forgot-password '{"email":"bad"}' --expect 422 --jar f1
npm run verify -- api POST /api/v1/auth/forgot-password '{"email":"v73@example.com"}' --csrf none --expect 403 --jar f1
npm run verify -- api POST /api/v1/auth/reset-password '{"token":"short","password":"NewPass123!"}' --expect 400 --jar f1
npm run verify -- api POST /api/v1/auth/reset-password '{"token":"<43 x A>","password":"NewPass123!"}' --expect 410 --jar f1
npm run verify -- api POST /api/v1/auth/reset-password '{"token":"<43 x A>","password":"short"}' --expect 422 --jar f1
npm run verify -- api POST /api/v1/auth/reset-password '{"token":"<43 x A>","password":"NewPass123!"}' --csrf none --expect 403 --jar f1
npm run verify -- api POST /api/v2/auth/forgot-password '{"email":"v73@example.com"}' --expect 200 --jar f1
npm run verify -- api POST /api/v2/auth/reset-password '{"token":"<43 x A>","password":"NewPass123!"}' --expect 410 --jar f1
npm run verify -- flow reset          # the whole journey, 22 steps
npm run verify -- flow logging        # nothing secret in the server log
```

## What proves it works

- Forgot-password, known and unknown email: both `"status": 200`, body exactly `{ "message": "We've sent a reset link." }`. `bad`: 422 with `errors.email`. `--csrf none`: 403.
- Reset-password: `short` token 400, a well-formed token nobody issued 410, a valid token with password `short` 422, `--csrf none` 403. The v2 twins answer 200 and 410.
- `flow reset`: 22 of 22 steps. It registers and signs in on two browsers, asks for a link (200), reads the database (one document, `tokenHash` 64 hex, `expiresAt` = `createdAt` + 30 minutes, `usedAt` null, no other field), asks for an unknown email (same body, document count unchanged), plants a known token and an expired one (the verify stack has no mail server to read the link from), resets (200), then both browsers get 401 on `/me`, the old password gets 401, the new one 200, the same token 410, the expired token 410, and the other open link is gone.
- Server log after the flows: no new password, no old password, no email address, no `reset-password#` link. The mail failures there are `Email send failed {"template":"passwordReset","error":{"name":"AggregateError","code":"ESOCKET",...}}` (the verify stack has no SMTP server).
- Vitest: `forgotPassword.test.ts` (same status, body and header names; the mail through an in-process SMTP server; only the hash stored; 30 minutes exactly; unknown email makes nothing; answer before the send ends; refused mail still 200), `forgotPasswordRateLimit.test.ts` (4th per email 429 for known and unknown, 11th per IP), `resetPassword.test.ts` (200, 400, 422, 410, other links, CSRF, no bcrypt work on 400, 410 and 422), `resetPasswordConcurrency.test.ts` (five at once: one 200, four 410; rollback), `resetSessions.test.ts` (all devices, the caller's own session, other users kept), `passwordResetLogSafety.test.ts` (log gate), `migrations.test.ts` (0004).

## Gotchas

- `up` sets `FORGOT_PASSWORD_EMAIL_LIMIT` and `FORGOT_PASSWORD_IP_LIMIT` to 10000, so the 429 is proven by Vitest only.
- The verify stack has no SMTP server, so the emailed link is proven by Vitest only. `flow reset` plants its tokens in the verify database.
- The reset document is saved and the mail sent after the answer. Right after a forgot-password call the document may not exist yet: poll the database (the flow waits up to 3 seconds).
- Use `--jar f1` for the failure cases, so the signed-in jar of the register call stays signed in.
- A used link stays in the database until its TTL; only the user's other unused links are deleted.
