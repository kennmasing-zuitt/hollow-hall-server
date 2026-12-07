# Bookings: customer cancel

Tickets: EBS-66. A signed-in customer cancels their whole confirmed booking, at least 24 hours before the event starts. The tickets go back on sale and a refund of the full amount is started. Not here: partial cancels (one ticket of an order), the admin event cancel (EBS-67), the refund reads and retry ([Admin: refunds and retry](admin-refunds.md)).

Routes: `POST /api/v1/bookings/:id/cancel` (and its `/api/v2` twin). `:id` is the booking's `HHB-` reference.

## Sub-features

- Same `bookingsModule` router as the reads (`authenticate`). The global CSRF check applies: `X-CSRF-Token` is required (403 `Invalid CSRF token.` without it). No own rate limit (not asked; the write is owner-only and happens once).
- The body is never read (no Zod schema for it): an `amount`, `lines`, `items`, `status` or `refund` in it changes nothing. The refund amount is the payment's captured amount; the tickets are the booking's own lines.
- 200 `{ booking }`: the owner view of GET `/bookings/:id` (see [Bookings: my list and my booking](bookings-reads.md)) as committed: `status: cancelled`, `cancelledAt`, `cancellable: false`, `refund { status: pending, amount, reason: buyer_cancel, updatedAt, attempts: 1 }`. Never `refunded` in this answer, never `qrCode`. `Cache-Control: no-store`.
- 404 `{ message: "Booking not found." }`: unknown, malformed, another customer's reference, and an admin who does not own it (the owner is part of every query).
- 409 `{ code: "not_cancellable", message: "This booking cannot be cancelled." }`: status is not `confirmed` (pending, failed, already cancelled, a repeat, a lost race).
- 409 `{ code: "cancel_closed", message: "Cancel is not available. The event starts in 24 hours or less." }`: now is at or after `event.startsAt - 24 h`. Exactly at the cutoff is closed; one millisecond earlier is open. It uses the booking's frozen `event.startsAt`, the same instant as `cancelUntil` in the booking view. TODO(EBS-66): Kenneth decides whether a rescheduled event moves the cutoff.
- One MongoDB transaction does three writes (`cancelBookingTx`, shared with the event cancel of EBS-67): `bookings` `confirmed` -> `cancelled` (conditional on status), `events` tier `sold` -> `remaining` for every line (conditional on `sold >= qty`, so `sold` never goes below 0), and the refund intent (`refundsService.startRefund`, no provider call). Any failure aborts all three: a booking is never half cancelled.
- The hold stays `paid` (its booking exists). Snapshot fields (event, items, totals, payment, ref, `createdAt`, `confirmedAt`) are not changed.
- After the commit, outside the transaction, `refundsService.trackSend` sends the refund to the provider. A provider error or outage never undoes the cancel; the refund stays `pending` and the refund timer (or the admin retry) finishes it, also after a restart.
- Duplicates and races: five cancels at once give one 200 and four 409; stock returns once; one refund intent with `attempts` 1 and one provider refund.

## How to get to it (user POV)

- My bookings -> a confirmed booking -> cancel (offered while `cancellable` is true; the client mock `cancelBooking` in `src/mocks/bookings.js` still answers until its wiring card). The ticket QR disappears once it is cancelled.

## Driving it with verify-hh

```bash
npm run verify -- up
npm run verify -- seed-events --holds
npm run verify -- sign-in-as cust@example.com --jar cust
npm run verify -- sign-in-as other@example.com --jar other
npm run verify -- sign-in-as admin@example.com --admin --jar admin
# buy through the API (hold -> card payment -> read the payment, see payments.md) to get an HHB reference
npm run verify -- api POST /api/v1/bookings/<ref>/cancel '{"amount":1}' --jar other --expect 404
npm run verify -- api POST /api/v1/bookings/<ref>/cancel --jar admin --expect 404
npm run verify -- api POST /api/v1/bookings/HHB-000000-0000/cancel --jar cust --expect 404
npm run verify -- api POST /api/v1/bookings/<ref>/cancel --fresh --jar nobody --expect 401
npm run verify -- api POST /api/v1/bookings/<ref>/cancel --jar cust --csrf none --expect 403
npm run verify -- api POST /api/v1/bookings/<ref>/cancel '{"amount":1}' --jar cust --expect 200   # refund pending, full amount
npm run verify -- api POST /api/v1/bookings/<ref>/cancel --jar cust --expect 409                  # not_cancellable
npm run verify -- api GET /api/v1/bookings/<ref> --jar cust --expect 200                          # refund now refunded (fake provider)
npm run verify -- api POST /api/v2/bookings/<ref2>/cancel --jar cust --expect 200
# cancel_closed needs a start inside 24 h: `flow bookings-cancel` edits the booking's frozen start in the verify database
npm run verify -- flow bookings-cancel
```

`flow bookings-cancel` seeds the events and `Verify Holds`, empties holds, payments, bookings and counters (it checks the database name), makes five real paid bookings through the API, cancels them as described above, and removes what it made (including the `Verify Holds` event).

## What proves it works

- `flow bookings-cancel`: 37 steps, all ok (`EBS-66/verify/10-flow-bookings-cancel.txt`): 401, 403 without CSRF, 404 x4 (another customer with a body, an admin, unknown, malformed), nothing changed after the refusals, 200 for a mixed order (refund pending 7500, no QR code, no-store), repeat 409, refund `refunded` once with `attempts` 1, stock GA 4 / VIP 0 sold and conserved, hold `paid`, snapshot equal, pending 409 `not_cancellable`, 23 hours 409 `cancel_closed`, v2 twin 200 and 409, five parallel cancels (200 and four 409), one refund per cancelled booking, and six server-log checks (no QR secret, no `HHB1:`, no buyer e-mail, no card token, no provider payment id, no cookie or CSRF token).
- `npm run verify -- api`: 13 calls, each matched its `--expect` (`EBS-66/verify/20-api-cancel.txt`, `21-api-cancel-closed.txt`).
- Vitest, `src/mods/bookings/tests/`: `cancelBooking` (answer shape, refund to the provider once, stock per tier on a mixed order, hold stays paid and snapshot equal, body ignored), `cancelAccess` (401, 403, 404 x5), `cancelCutoff` (exact instants: 1 ms before open, at the cutoff closed, after the start; pending / failed / cancelled 409), `cancelConcurrency` (5 parallel, two bookings of one event), `cancelEventOverlap` (buyer vs event cancel, one wins), `cancelRecovery` (provider down, timer finishes it, restart between commit and send, thrown provider error, abort when stock cannot return), `cancelLogSafety` (captureLogs). `src/mods/events/tests/releaseSold.test.ts`: `sold` never below 0, all or nothing.

## Gotchas

- `cancelUntil` and `cancellable` in every booking view use the same 24 h rule as this route; a view can say `cancellable: true` and the cancel still lose a race (409).
- The answer shows the refund as `pending`; read the booking again to see `refunded`. A refund that the provider cannot take yet stays `pending` until the timer or an admin retry.
- A booking whose payment took no money would get no refund intent (statechart rule 5); none exists, because free events are refused (422).
- A cancelled booking cannot be undone and the tickets are not held for the buyer.
