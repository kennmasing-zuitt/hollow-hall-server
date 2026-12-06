# Registration

Tickets: EBS-52 (error shapes, duplicate 409, duplicate-key race), EBS-55 (users model, firstName/lastName, `{ user }` answer, session start). Creates an account and signs it in.

Routes: `POST /api/v1/auth/register`

## Sub-features

- `src/mods/auth/`: route with `authLimiter` and `validate(RegisterInput)`, controller, service (`register`). `src/mods/users/`: model (collection `users`, ERD v7), repository, service.
- Body `{ firstName, lastName, email, password }`. Zod trims both names (1 to 50 characters each; no one-word names), trims and lowercases the email (at most 254, valid format) and counts the password in UTF-8 bytes (8 to 72, never cut). Unknown keys such as `name` and `role` are dropped, so public input cannot set a role.
- The user is stored as `firstName`, `lastName`, `email`, `passwordHash` (bcrypt, cost 10, async), `role: customer`, `createdAt`, `updatedAt`. No `name` and no `password` are stored: `name` is computed (`firstName lastName`).
- 201 `{ "user": { "id", "name", "email", "role" } }` with `Cache-Control: no-store`. The response never has the password or its hash. Register starts the session (`startUserSession`): a new `hh.sid` replaces the anonymous one and the CSRF token rotates (the client calls `GET /auth/csrf` before its next write).
- 409 `{ "message", "errors": { "email": "An account with this email already exists." } }` when the email exists (also in another case or with spaces). The service also turns a MongoDB duplicate-key error (two sign-ups at once) into the same 409. No session is started.
- 422 `{ "message": "Check the highlighted fields.", "errors": { ... } }` for bad input, naming each bad field.
- Mobile (`+639XXXXXXXXX`, `normalizePhMobile` in `src/mods/users/db/mobile.ts`), `address.city` and `photoUrl` are set by the profile routes ([Own profile and photo](account-profile.md), EBS-57); register does not take them.
- Administrators: no HTTP route can grant admin. The person registers normally, then an operator with database access runs `npm run admin:grant -- --email <email>` (`--revoke` makes the user a customer again). It refuses an unknown email and a missing `--email`, and logs only the user id. The role is read from the database on every request, so open sessions follow it at once.
- Migration `0003-users-collection.js` moves a legacy `User` collection (`name`, `password`, `roles`) into `users`: `name` is split at its last space; a one-word name stops the migration and lists the `_id` values. `down` copies back.

## How to get to it (user POV)

- The client sign-up form first asks [Email lookup](auth-lookup.md), then sends the body as JSON with the `X-CSRF-Token` header (from `GET /auth/csrf`, see [Cookie session and CSRF](auth-session.md)). Without a valid token the answer is 403 before the input is checked. After a 201 the user is signed in.
- The client mock still sends `{ name, email, password }`: it needs its own change to send `firstName` and `lastName`.

## Driving it with verify-hh

```bash
npm run verify -- api POST /api/v1/auth/register '{"firstName":"Ana","lastName":"Reyes","email":"v55@example.com","password":"Password123!"}' --expect 201
npm run verify -- api GET /api/v1/auth/me --expect 200     # the new user is signed in
npm run verify -- api POST /api/v1/auth/register '{"firstName":"Ana","lastName":"Reyes","email":"v55@example.com","password":"Password123!"}' --expect 409
npm run verify -- api POST /api/v1/auth/register '{"firstName":"Ana","email":"x55@example.com","password":"Password123!"}' --expect 422
npm run verify -- api POST /api/v1/auth/register '{"name":"Ana Reyes","email":"x55@example.com","password":"Password123!"}' --expect 422
npm run verify -- api POST /api/v1/auth/register '{"firstName":"Ana","lastName":"Reyes","email":"x55@example.com","password":"<73 a>"}' --expect 422
npm run verify -- api POST /api/v1/auth/register '{"firstName":"Ben","lastName":"Cruz","email":"r55@example.com","password":"Password123!","role":"admin"}' --expect 201 --fresh   # role is customer
npm run verify -- api POST /api/v1/auth/register '{"firstName":"V","lastName":"W","email":"bad","password":"x"}' --expect 422
# `api` fetches the CSRF token itself for a write (use --csrf none to see the 403)
npm run verify -- flow smoke          # lookup + register steps: 201, me, 409, one-word 422, name-only 422, 73-byte 422, role admin, bad input 422
npm run verify -- flow session        # register starts a session: new cookie, old CSRF token 403, me 200
```

## What proves it works

- First call: `"status": 201`, body `{ "user": { "id": "<24 hex>", "name": "Ana Reyes", "email": "v55@example.com", "role": "customer" } }`, `setCookie` has `hh.sid=[value]; ... HttpOnly; Secure; SameSite=Lax`. `GET /auth/me` then answers 200 for that user.
- Same email again: `"status": 409`, `body.errors.email` is a string, no `error` key.
- No `lastName`: 422 with `errors.lastName` only. Only `name`: 422 with `errors.firstName` and `errors.lastName`. A 73-byte password: 422 with `errors.password`.
- `"role":"admin"` in the body: 201 and `role: "customer"`.
- `email: "bad"`, `password: "x"`: 422, `body.errors.email` and `body.errors.password` are strings.
- Vitest: `src/mods/auth/tests/register.test.ts` (201 shape, stored document, trimming, role ignored, 254-character email, 72-byte passwords, 422 table, 409 with case variants, two simultaneous sign-ups give one 201 and one 409 and one user, 403 without CSRF, log gate), `registerSession.test.ts`, `src/mods/users/tests/` (`user.model`, `mobile`), `src/scripts/tests/adminRole.test.ts`, `src/core/tests/usersMigration.test.ts`.

## Gotchas

- The database keeps users between flows in one instance, so the flow makes a new email each run (`verify-<time>@example.com`). `down` then `up` starts with an empty database.
- The sign-up rate limit counts failed attempts (409 and 422). `up` sets it to 10000 so that repeated flows do not get 429.
- A browser that registers gets a new session at once: a `--csrf` token fetched before the call is 403 afterwards. `api` fetches a fresh token before every write, so this only shows with `--csrf <value>`.
- `sign-in-as` (verify only) writes users in the `users` shape, with a `passwordHash` that matches no password.
