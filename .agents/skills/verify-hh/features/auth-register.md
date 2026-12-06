# Registration

Tickets: EBS-52 (error shapes, duplicate 409, duplicate-key race). The full contract (firstName/lastName, roles, cookie sign-in) comes with EBS-51. Creates an account.

Routes: `POST /api/v1/auth/register`

## Sub-features

- `src/mods/auth/`: route with `authLimiter` and `validate(RegisterInput)`, controller, service (`register`).
- Body `{ name, email, password }`. Zod trims the name and lowercases the email. The password has 8 to 72 characters.
- 201 `{ "message": "Registered! You can now log in." }`. The response never has the password or its hash.
- 409 `{ "message", "errors": { "email": "An account with this email already exists." } }` when the email exists. The service also turns a MongoDB duplicate-key error (two sign-ups at once) into the same 409.
- 422 `{ "message": "Check the highlighted fields.", "errors": { ... } }` for bad input.

## How to get to it (user POV)

- The client sign-up form sends the body as JSON with the `X-CSRF-Token` header (from `GET /auth/csrf`, see [Cookie session and CSRF](auth-session.md)). No sign-in. Without a valid token the answer is 403 before the input is checked. TODO(EBS-55, EBS-51): register starts a session (`startUserSession`).

## Driving it with verify-hh

```bash
npm run verify -- api POST /api/v1/auth/register '{"name":"V User","email":"v1@example.com","password":"Password123!"}' --expect 201
npm run verify -- api POST /api/v1/auth/register '{"name":"V User","email":"v1@example.com","password":"Password123!"}' --expect 409
npm run verify -- api POST /api/v1/auth/register '{"name":"V","email":"bad","password":"x"}' --expect 422
# `api` fetches the CSRF token itself for a write (use --csrf none to see the 403)
npm run verify -- flow smoke          # steps "register", "register same email: 409", "register bad email and short password: 422"
```

## What proves it works

- First call: `"status": 201`, body `{ "message": "Registered! You can now log in." }`.
- Same email again: `"status": 409`, `body.errors.email` is a string, and the body has no `error` key.
- `email: "bad"`, `password: "x"`: `"status": 422`, `body.errors.email` and `body.errors.password` are strings.
- Vitest: `src/mods/auth/tests/register.test.ts` (201, 409, 422 email, 422 password, two simultaneous sign-ups give one 201 and one 409 and one user, duplicate-key mapping).

## Gotchas

- The database keeps users between flows in one instance, so the flow makes a new email each run (`verify-<time>@example.com`). `down` then `up` starts with an empty database.
- The sign-up rate limit counts failed attempts (409 and 422). `up` sets it to 10000 so that repeated flows do not get 429.
