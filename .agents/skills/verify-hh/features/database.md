# Database readiness, migrations and test database

Ticket: EBS-53. No route. This is the foundation every later ticket stands on: the API starts only on a MongoDB replica set whose migrations and required indexes are in place, and tests run on their own disposable database.

Routes: none (map-check lists no route for this feature; `GET /health` only proves the server started).

## Sub-features

- `migrate-mongo` with numbered scripts in `migrations/` and a `changelog` collection. `npm run migrate:up | migrate:down | migrate:status | migrate:create`. `npm start` runs `migrate-mongo up` before `node dist/server.js`. `0001-required-indexes.js` makes the indexes that guard uniqueness, money and stock (`src/core/db/requiredIndexes.ts` lists them).
- Start-up gate (`src/core/loaders/bootstrap.ts`): connect, then `checkDatabaseReady` (replica set with a writable primary, no pending migration, every required index with its options), then listen. On any failure it logs what is wrong, closes MongoDB and exits 1. It never listens on a database that is not ready.
- `withTransaction(fn)` (`src/core/db/withTransaction.ts`): commit on return, abort and rethrow on a throw, retry on a transient error such as a write conflict.
- Closing (`src/core/loaders/gracefulShutdown.ts`): the HTTP server closes first, then MongoDB, then the process exits. A second signal only logs. A failing step is logged and the exit code is 1.
- Tests: `vitest.config.ts` gives each run its own database `hollow-hall-test-<id>`; `src/tests/globalSetup.ts` checks the target, migrates it, and drops it after the run. `assertSafeTestTarget` (`src/tests/testTarget.ts`) refuses before any delete. Fixtures are in `src/tests/fixtures/`.
- Seed (`src/scripts/seed.ts`): demo data only. Refuses production, and refuses `--reset` unless the host is local. Reset empties collections but keeps `changelog` and the indexes.

## How to get to it (user POV)

- A person or a host runs `npm start` (migrations, then the app). A developer runs `npm run migrate:status` to see what is applied. Nobody calls an endpoint.

## Driving it with verify-hh

```bash
npm run verify -- up                      # starts a private rs0, runs migrate-mongo up, then the server
npm run verify -- doctor                  # includes "migrations: none pending" and "required indexes present"
npm run verify -- api GET /health --expect 200
npm run verify -- api POST /api/v1/auth/register '{"firstName":"A","lastName":"B","email":"a@example.com","password":"Password123!"}' --expect 201
npm run verify -- down                    # the server log shows: HTTP server closed, then MongoDB connection closed
MONGO_URI=<the verify db uri from .verify/server.json> npm run migrate:status
```

## What proves it works

- `doctor` is `"ok": true` with "MongoDB is the primary of replica set rs0", "migrations: none pending" and "required indexes present".
- The server log after `up` has `MIGRATED UP: 0001-required-indexes.js` before `Server listening`.
- After `down` the log has `HTTP server closed`, then `MongoDB connection closed`, then the final "complete" line.
- `migrate:status` lists `0001-required-indexes.js` with an applied time.
- Tests: `bootstrap.test.ts` (pending migration, missing index, standalone, port in use: exit 1 and no listen), the closing test in `src/core/tests/` (order, repeated signal, failing close, timeout), `migrations.test.ts` (pending, up, rerun is a no-op, down, E11000 on duplicates, hold-expiry index plan), `transactions.test.ts` (commit, rollback, retry, competing `$inc`), `testDb.test.ts` (unsafe targets refused), `seed.test.ts`, `fixtures.test.ts`.

## Gotchas

- `doctor` fails "migrations: none pending" when a migration file is not in the changelog: run `down` then `up`.
- The User model writes to `users` (EBS-55). In production Mongoose builds no index (`autoIndex` off): the unique `users.email` index comes from migration 0001, and register's 409 race is decided by it. Migration 0003 moves any old `User` collection into `users` (see [Registration](auth-register.md)). Migration 0004 adds the `passwordResets.userId` index (EBS-73, see [Password reset](auth-password-reset.md)).
- Only the indexes in `requiredIndexes.ts` are checked at start-up. Other ERD indexes ship with the ticket that adds their queries.
- `up` still starts Chrome (verify-core v1 behaviour, not changed here).
