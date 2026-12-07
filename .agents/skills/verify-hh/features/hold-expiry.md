# Hold expiry: timer, request-time expiry and retention

Tickets: EBS-62. The API process ends overdue holds and gives their tickets back. No route is added or changed. Not here: the payment lease, a `processing` payment keeping a hold alive up to 15 minutes past `expiresAt`, and the refund intent for a late success (EBS-63).

Routes: none. The holds routes ([Holds](holds.md)) behave as before; they now see `expired` holds that the timer ended.

## Sub-features

- `src/mods/holds/service/expireOverdue.ts`: finds active holds with `expiresAt <= now` (index `status_1_expiresAt_1`, oldest first) and ends each one in its own transaction through `endHold` (conditional `active -> expired` write + `returnStock`). Bound per run: 100 holds per query, 10 queries, so at most 1000 per tick; what is left (`more: true`) waits for the next tick. A hold that fails stays active (its transaction rolled back) and is tried again at the next tick; a batch where nothing could be ended stops the run (database probably down).
- `src/mods/holds/service/expiryTimer.ts`: `startHoldExpiryTimer`, started in `src/server.ts` after the server listens. It scans once at start (holds that fell due while the API was down are ended at boot), then `HOLD_EXPIRY_INTERVAL_SECONDS` after each run ends (default 30, the value must be 30 to 60 or start-up refuses). The next run is scheduled when the last one ended, so runs never overlap in this process; the timer is `unref`ed and never throws. `stop()` waits for a running scan; `gracefulShutdown` calls it after the HTTP server closes and before MongoDB closes.
- Request-time expiry is kept: `DELETE /holds/:id` on an overdue hold ends it as `expired`, `PUT` on one is 410, and a read shows `expired` once the deadline passed. `assertCheckoutOpen(hold, now)` (`checkoutGuard.ts`) is the one deadline rule: 410 unless the hold is `active` and `expiresAt > now`. `updateHold` uses it now; payment start (EBS-63) must use it and also write the hold in its own transaction.
- Competing writers: every end of a hold is `transitionHold`'s write with the filter `status: active`; only the writer that matched returns the stock. Two scanners, a scanner and `DELETE`, a scanner and `PUT`, a scanner and `markPaid` can race: exactly one wins, stock returns once, a paid hold keeps its tickets.
- Retention: `endedAt` is set when a hold expires or is released (never for `paid`). The partial TTL index `endedAt_1` (migration 0001, checked at start-up and by `doctor`) deletes expired and released holds 30 days after `endedAt`. Active and paid holds have no `endedAt` and are never deleted. The TTL only deletes documents: it never returns stock.
- Log: `info` `Hold expiry: N expired` only when N > 0; `warn` `Hold expiry needs another run` (counts) when a hold failed or the bound was hit; `error` `Hold expiry failed for one hold` (hold id, error name, code and file:line frames) and `Hold expiry run failed` (error name and code). Never the purchaser, e-mail, user id, idempotency key, connection string or error message (`captureLogs` test `expiryLogSafety`).
- No migration: the TTL index and the scan index already exist (EBS-60).

## How to get to it (user POV)

- A buyer leaves the checkout open past the countdown. Within about 30 seconds the tickets are back on sale, even if nobody calls the API for that hold; reopening the hold page shows `expired` and a change is refused with 410.

## Driving it with verify-hh

```bash
npm run verify -- up --label EBS-62
npm run verify -- flow hold-expiry        # waits for the timer, at most 75 s
npm run verify -- flow holds && npm run verify -- flow logging && npm run verify -- map-check
# by hand: the timer ends a hold that you backdate in the verify database
npm run verify -- api GET /api/v1/holds/<id> --jar cust --expect 200      # status expired
npm run verify -- api PUT /api/v1/holds/<id> '{"lines":[{"tierId":"ga","qty":1}]}' --jar cust --expect 410
npm run verify -- api DELETE /api/v1/holds/<id> --jar cust --expect 204   # no second stock return
```

`flow hold-expiry` seeds the Verify Holds event, empties the holds of the verify database (it checks the database name), makes three holds (GA 2, VIP 1, GA 1), backdates hold 1 two minutes past its deadline, marks hold 3 `paid` (and `sold` + 1) and backdates it, then waits at most 75 s until the timer ends hold 1. It then drives the routes on it, checks the database and the server log, and removes the holds and the extra event. `up` always makes a new database, so a restart with overdue holds cannot be driven here: that case is the Vitest `restart recovery` test.

## What proves it works

- `flow hold-expiry`: 16 steps, every one ok. The timer ended only the overdue hold (`expired`, `endedAt` set); GET shows `expired`, PUT is 410, DELETE is 204 and GA `remaining` stays 99 (hold 1 back once, hold 3 sold); hold 2 stays `active` and hold 3 `paid`, both without `endedAt`; stock is conserved; no payment or booking exists; `endedAt_1` has `expireAfterSeconds` 2592000 and the partial filter `expired|released`; the server log has `Hold expiry: 1 expired`, no purchaser e-mail and no failure line.
- `npm run verify -- api`: 10 calls, each matched its `--expect` (`EBS-62/verify/api-holds.txt`): create 201, read 200, DELETE 204 twice, PUT 410, read `released`, GA 98 then 100, no CSRF token 403, no session 401.
- `flow holds` (61), `flow logging` (41), `flow events` (36), `flow admin-events` (55), `flow enquiries` (60) and `flow smoke` (20) still pass; `map-check` 59 of 59 routes.
- Vitest (`src/mods/holds/tests/`): `expireOverdue` (overdue to `expired`, untouched states, deadline instant, second run no-op, 250 holds with a 2 x 100 bound, oldest first, one failing hold, all failing, 2 days idle), `expiryTimer` (first run at start, interval, no overlap, `stop()`, failing run, log levels, `unref`, interval validator 29/61 rejected, restart recovery), `expiryRaces` (3 scanners, scanner with DELETE, PUT and `markPaid`, `assertCheckoutOpen`), `expiryRetention` (TTL index, `endedAt`, TTL never returns stock), `expiryLogSafety`; `src/core/tests/shutdown.test.ts` (jobs stop between close and disconnect).

## Gotchas

- The timer runs in every API process. Two processes are safe (conditional write) but each logs its own counts.
- A hold can be overdue and still `active` for up to one interval (plus the run). Reads show `expired`, `PUT` is 410 and `DELETE` ends it, so only the stock waits for the timer.
- `HOLD_EXPIRY_INTERVAL_SECONDS` outside 30 to 60 stops start-up with a names-only message. Tests do not start the timer; they call `expireOverdue` or `startHoldExpiryTimer` themselves.
- A manual run leaves a backdated hold in the verify database. Run `flow holds` (it empties the holds) before `flow admin-events` or `flow enquiries`, which check that no hold exists.
- Payment lease (EBS-63): `endHold` skips a hold whose payment attempt is `processing`, until `expiresAt` + 15 minutes; payment start writes the hold in its transaction (`touchActive`), so an expiry that commits first makes the start run again and answer 410. See [Payments](payments.md). The timer then reports such a hold as `skipped`.
