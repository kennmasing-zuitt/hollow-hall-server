# Holds and bookings: persistence, snapshots and indexes

Ticket: EBS-60. Not a route: the data layer under holds and bookings. Routes: none. EBS-61 (hold routes, now built: [holds.md](holds.md)), EBS-62 (expiry timer), EBS-63 (payment), EBS-64 (booking reads) and EBS-65 (cancel) build on it, so `bookings` is not in `src/mods/index.ts` yet (`holds` is, since EBS-61).

## Sub-features

- References (`src/core/db/counters/allocateRef.ts`): `allocateRef(prefix, session, now)` is the only way into `counters`. It does an atomic `$inc` on `HHB|HHE|HHP-<YYMMDD in Asia/Manila>` inside the caller's transaction, pads to 4 digits and grows past 9999. The session is a required argument. An aborted transaction gives the number back, so there are no gaps.
- Holds (`src/mods/holds/`): model with the ERD fields (`items[]` per tier line, `qty` 1 to 6 in total, `totalCentavos` the sum, `createdAt` only, `endedAt`, optional `idempotencyKey`), repository (`insertHold`, `findOwnedById`, `transitionHold`), `holdsService.markPaid` and `holdsService.endHold`, and `toHoldView` (pesos, no owner, `expired` once the deadline passed).
- Bookings (`src/mods/bookings/`): model with the ERD fields (full event snapshot with the embedded venue object, every line with its `type`, compact `payment`, embedded `refund`, `confirmationEmail`, private `qrSecret` with `select: false`). Ref, owner, hold, payment, event, lines, totals and `qrSecret` are immutable. `bookingsService.convertHold` (statechart rule 3), `setConfirmationEmail` and `eventTotals` (confirmed count and gross per event, feeds the admin event read; `adminEventTotals.test.ts`). `toBookingListItem` never has a QR code; `toBookingDetail` has `qrCode` (`HHB1:<ref>.<qrSecret>`) only for the owner of a confirmed booking.
- Stock (`eventsService.returnStock`, `commitStock`, `bookingSnapshot`): ending a hold returns its tickets to `remaining`; converting it moves them to `sold`. Both run in the caller's transaction.
- Transitions (`src/shared/lifecycle/transitions.ts`): one table for hold, booking, payment, refund and confirmation e-mail. Every repository change is a conditional write `{_id, status: {$in: allowedFrom(...)}}`.
- Migration `0006-holds-bookings-indexes.js` and `requiredIndexes.ts`: `holds` `userId_1` and a unique partial `userId_1_idempotencyKey_1`; `bookings` `userId_1_createdAt_-1`, `event.id_1_status_1_createdAt_-1`, `refund.status_1_refund.updatedAt_-1`. Bookings and payments have no TTL index.

## How to get to it (user POV)

- Nobody calls it yet. A customer reaches it through the later routes: a hold (EBS-61), a payment (EBS-63), My bookings (EBS-64).

## Driving it with verify-hh

```bash
npm run verify -- up --label EBS-60            # runs migrate-mongo up, including 0006
npm run verify -- doctor                       # "migrations: none pending", "required indexes present"
MONGO_URI=<mongoUri from .verify/server.json> npm run migrate:status   # 0006-holds-bookings-indexes.js applied
npm run verify -- api GET /health --expect 200
npm run verify -- api GET /api/v1/events --expect 200      # the stock export did not change the events API
npm run verify -- api GET /api/v1/holds/000000000000000000000000 --expect 401      # hold routes: EBS-61, see holds.md (404 here before that ticket)
npm run verify -- api GET /api/v1/bookings --expect 404                           # no booking route yet
npm run verify -- flow logging                 # no secret reaches the server log
npm run verify -- flow events && npm run verify -- flow admin-events
npm run verify -- map-check
npm run verify -- down
npm run test:run -- src/mods/holds src/mods/bookings src/core/tests/allocateRef.test.ts src/shared src/core/tests/migrations.test.ts
```

## What proves it works

- `doctor` is `"ok": true` with "migrations: none pending" and "required indexes present" (run at EBS-60: all checks ok).
- `migrate:status` lists `0006-holds-bookings-indexes.js` with an applied time. Listing the indexes of the verify database shows `holds.userId_1`, `holds.userId_1_idempotencyKey_1` (unique, partial on a string key), the three new `bookings` indexes, and no `expireAfterSeconds` on `bookings` or `payments`.
- `GET /health` 200, `GET /api/v1/events` 200, and `flow events` (36 steps), `flow admin-events` (55 steps) and `flow logging` (41 steps) pass with no failed step. `map-check` is ok with 43 routes and no problems: this ticket adds no route.
- Tests: `allocateRef.test.ts` (format, Manila midnight, 9999 to 10000, 20 competing transactions, abort leaves the counter), `convertHold.test.ts` (one confirmed booking with every line and snapshot, stock held to sold, refused for an ended hold, three competing conversions make one booking), `sessionPropagation.test.ts` (a throw, a duplicate payment or hold, or an invalid booking leaves hold, stock, counter and booking untouched), `endHold.test.ts` (stock returned once under competing expire and release), `qrSecret.test.ts`, `booking.dto.test.ts`, `bookingLogSafety.test.ts` (captureLogs), `confirmationEmail.test.ts`, `booking.model.test.ts`, `hold.model.test.ts`, `shared/tests/transitions.test.ts`, `money.test.ts`, `migrations.test.ts` (0006 up, down, up; E11000 on duplicate ref, hold, payment and (user, key)).

## Gotchas

- `bookings.qrSecret` has `select: false`. Only `findOwnedByRefWithSecret` returns it. Never add it to a list, a CSV, a log or an e-mail. There is no QR code-check route in the 41 endpoints; if a ticket ever adds one, that ticket must give it its own rate limit.
- `immutable` on a parent path does not cover a nested update such as `event.title` or `items.0.qty`: every field of the event snapshot and of a line is marked on its own.
- `convertHold`, `endHold` and `allocateRef` never open a transaction and never call a provider or SMTP. The caller opens `withTransaction` (EBS-61, EBS-62, EBS-63).
- `endHold` skips a hold whose payment attempt is `processing` until 15 minutes past `expiresAt` (payment lease, EBS-63): see [Payments](payments.md). Failed bookings (late payments) are made by `recordLatePayment`.
- `up` still starts Chrome (verify-core v1 behaviour, not changed here).
