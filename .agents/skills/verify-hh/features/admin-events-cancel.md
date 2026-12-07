# Admin: event cancel and refunds

Tickets: EBS-67. An administrator cancels a whole event. The event becomes `cancelled` and loses the pick, its active holds end, every confirmed booking is cancelled and a full refund is started for each. Not here: refunding one booking, the customer's own cancel ([Bookings: customer cancel](bookings-cancel.md)), the refund reads and retry ([Admin: refunds and retry](admin-refunds.md)), e-mail to the buyers.

Routes: `POST /api/v1/admin/events/:id/cancel` (and its `/api/v2` twin).

## Sub-features

- Same `adminEventsRouter` as the other admin event routes (`authenticate`, `requireAdmin`); the global CSRF check applies. 401 `Sign in required.`, 403 `Administrators only.`, 403 `Invalid CSRF token.` without the token. An unknown or malformed `:id` is 404 `Event not found.`. The body is not read.
- 200 `{ event, refundedCount }`: `event` is the admin shape with `status: cancelled`, `pick: false`. `refundedCount` is the number of bookings whose refund was STARTED (the refund intent is recorded and the send to the provider begins after commit). It is not the number the provider has confirmed (Kenneth, decision 4A); the state of each refund stays visible in `GET /admin/refunds`. 409 `This event is already cancelled.` for a repeat.
- The admin event view now fills `refundedCount` (event-cancel refunds started) and `refunded`: true only when the event is cancelled, no confirmed booking is left, and no event-cancel refund is still `pending` or `failed`. The status flip alone never makes it true. `bookingCount` and `gross` count confirmed bookings only, so they fall to 0 once the bookings are cancelled.
- Two steps, no job record: (1) one short transaction flips the event and clears the pick (the durable "work exists" marker); (2) the holds and bookings of a cancelled event ARE the work list, drained in bounded pages (50 per query, 10 queries per phase per call), one short transaction per item. A hold ends through `endHold` (tickets back; a hold whose payment is `processing` is skipped under the 3A lease). A booking is cancelled by the same `cancelBookingTx` the buyer's cancel uses (reason `event_cancelled`: status, sold tickets back, refund intent, together). Refunds are sent after commit, at most 4 provider calls at once, never inside a transaction.
- Recovery: a failed item stays as it was (logged by booking reference and error name only) and the response is still 200. A repeat of the call is 409 but still runs the drain once. The timer (`startEventCancelTimer`, same interval as the refund timer) drains every cancelled event at start and each tick, so a restart or a failure is finished without an admin.
- After the cancel no hold can be made (`reserveStock` matches only `on_sale`), no hold can be changed, a payment cannot start (410 `This hold has ended.`), and a provider success that arrives later on a hold of a cancelled event is not booked: it becomes a `failed` booking with a `late_payment` refund (statechart rule 4). Publish and PATCH are 409 as before.
- Not added: a model field or collection (the ERD stays at nine collections). The index `holds {eventId, status}` the drain uses already exists (migration 0001).

## How to get to it (user POV)

- Admin Events list or event editor -> Cancel event -> confirm. The client mock `cancelAdminEvent` in `src/mocks/adminEvents.js` still answers until its wiring card; the server answers the same `{ event, refundedCount }` and the same two messages.

## Driving it with verify-hh

```bash
npm run verify -- up
npm run verify -- seed-events --holds
npm run verify -- sign-in-as cust@example.com --jar cust
npm run verify -- sign-in-as other@example.com --jar other
npm run verify -- sign-in-as admin@example.com --admin --jar admin
# buy two bookings and leave one unpaid hold on 65f000000000000000000027 (hold -> card payment -> read the payment, see payments.md)
npm run verify -- api POST /api/v1/admin/events/65f000000000000000000027/cancel --fresh --jar nobody --expect 401
npm run verify -- api POST /api/v1/admin/events/65f000000000000000000027/cancel --jar cust --expect 403
npm run verify -- api POST /api/v1/admin/events/65f000000000000000000027/cancel --jar admin --csrf none --expect 403
npm run verify -- api POST /api/v1/admin/events/000000000000000000000000/cancel --jar admin --expect 404
npm run verify -- api POST /api/v1/admin/events/65f000000000000000000027/cancel --jar admin --expect 200   # refundedCount 2, pick false
npm run verify -- api POST /api/v1/admin/events/65f000000000000000000027/cancel --jar admin --expect 409
npm run verify -- api GET /api/v1/admin/refunds --jar admin --expect 200     # two event_cancelled rows
npm run verify -- api POST /api/v1/admin/events/65f000000000000000000027/publish --jar admin --expect 409
npm run verify -- api POST /api/v2/admin/events/65f000000000000000000003/cancel --jar admin --expect 200
npm run verify -- flow event-cancel
npm run verify -- flow logging
npm run verify -- map-check
```

`flow event-cancel` seeds the events and `Verify Holds`, empties holds, payments, bookings and counters (it checks the database name), makes two real paid bookings and an unpaid hold through the API, drives the route as described above, and finally removes what it made and reseeds the 21 events (it cancels the pick event and Verify Show 02 on the way).

## What proves it works

- `flow event-cancel`: 31 steps, all ok (`EBS-67/verify/10-flow-event-cancel.txt`): 401, 403 customer, 403 without CSRF, 404 x2, nothing changed by the refusals, 200 `{ event, refundedCount: 2 }`, repeat 409, both refunds settled once (attempts 1, 1500 and 7500 pesos, one key each), stock whole (GA 100, VIP 50), the unpaid hold released, paid holds still paid, admin read `refunded: true`, two `event_cancelled` rows in the refund list, a new hold refused, publish and PATCH 409, the pick cleared, the v2 twin (200, 409), and six server-log checks (no QR secret, no `HHB1:`, no buyer e-mail, no card token, no provider payment id, no cookie or CSRF token).
- `npm run verify -- api`: 23 calls with `--expect`, all matched (`EBS-67/verify/20-api-event-cancel.txt`). The refund list read right after the cancel showed `pending` rows: that is `refundedCount` meaning "started".
- Vitest, `src/mods/bookings/tests/`: `eventCancelAccess` (401, 403 x2, 404 x2, 200, repeat 409, v2, blocked holds / payments / publish / PATCH), `eventCancelRefunds` (holds, bookings, stock, the lease, no provider call inside a transaction, provider down: `refundedCount` N with refunds `pending` and `refunded: false`, then true after the refund scan), `eventCancelDrain` (batch bounds, `more`, run twice and three at once), `eventCancelRecovery` (one booking fails, repeat 409 finishes it with no second refund; the sweep after a stop between the two steps; the first transaction failing), `eventCancelRaces` (event cancel || customer cancel || DELETE hold || expiry; hold creation || cancel), `eventCancelLatePayment` (a success after the cancel is refunded, never booked; a failed payment makes no refund; settle || cancel), `eventCancelLogSafety` (`captureLogs`).

## Gotchas

- `refundedCount` counts refunds started, not refunds paid back. Read `GET /admin/refunds` (or the event's `refunded`) for the confirmed state.
- A hold with a payment in progress is left active on purpose (the lease). It ends at a later tick of the cancel timer, once its payment attempt is settled; until then its tickets are not back in `remaining`.
- A response with `refundedCount` smaller than the confirmed bookings of the event means some items failed or the page bound was reached; the timer, or pressing the button again (409, with a recovery pass), finishes them.
- `flow event-cancel` changes the verify database (two events cancelled); it reseeds the 21 events at its end, but run `seed-events` again before using the seed by hand after a failed run.
