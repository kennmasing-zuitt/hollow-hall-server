# Admin: refunds and retry

Tickets: EBS-65. Administrators read the refunds page and retry a refund that failed. The server also gets the internal functions that start a refund, send it to the payment provider and finish it from the provider's own answer. Not here: the routes that START a refund for a buyer cancel (EBS-66) or an event cancel (EBS-67); the booking read routes (EBS-64).

Routes: `GET /api/v1/admin/refunds`, `POST /api/v1/admin/refunds/:id/retry` (and their `/api/v2` twins). `:id` is the booking's `HHB-` reference.

## Sub-features

- `adminRefundsModule` (base `/admin/refunds`) in `src/mods/refunds/`. The router runs `authenticate` then `requireAdmin` (401 `Sign in required.`, 403 `Administrators only.`); the retry also needs the CSRF token (403 `Invalid CSRF token.`). The module has no collection and no model: the refund is the embedded object `bookings.refund` (ERD v7), and every database call goes through `bookingsService`. No migration: the field and the index `{ refund.status, refund.updatedAt }` came with EBS-60.
- `GET /admin/refunds?status=&page=`: `{ items, page, pageSize: 12, total, totalPages, counts: { all, pending, refunded, failed } }`. A row is `{ ref, name, event: { id, title }, amount, paid, reason, status, updatedAt, attempts }` in pesos (`paid` is what the booking cost). Order: `refund.updatedAt` newest first, then the larger `ref` first. An empty `status` or `page` means "not set". A `status` that is not `pending`, `refunded` or `failed`, or a `page` that is not a whole number from 1 up, is 422 `{ message, errors }`. A page past the end gives the last page. `counts` cover every refund whatever the filter says. Never sent: the provider refund id, the idempotency key, the payment id, the buyer's e-mail, the ticket code.
- `POST /admin/refunds/:id/retry`: the body is never read. 200 `{ refund: row }` with `status: pending` and `attempts` plus one. 404 `{ message: "Refund not found." }` for an unknown reference, text that is not `HHB-<6 digits>-<4 or more>`, or a booking without a refund. 409 `{ code: "not_failed", message: "Only a failed refund can be retried." }` for a pending or refunded refund and for a repeat. 409 `{ code: "over_paid", message: "This refund is more than the amount paid, so it cannot be retried." }` when the saved amount is above what the payment took (the `code` field comes from `CodedConflictError`, one small shared change in the error handler).
- A retry is durable before anything else: one conditional write moves the refund `failed` -> `pending`, counts the attempt and stores the new attempt's key (`refund-<HHP ref>-<attempt>`), matching only the status and attempt count the caller read. Of any number of callers one wins; the rest get 409 `not_failed`. The booking's own `status` and `cancelledAt` are never touched.
- The provider step (`advanceRefund`, the only code that sends or reads a refund) runs after the answer, in the API process, outside every transaction: an intent that never ran (`attempts` 0, a late payment) is claimed (attempt 1 and its key in one write); the amount is checked against what the payment took (a refund of money we do not hold, or above it, is never sent: it fails, code `nothing_taken` / `over_paid` in the log only); no provider id yet -> send with this attempt's key; a provider id -> read that refund back. `succeeded` -> `refunded` (only when the amount matches), `failed` or refused for good -> `failed`, still pending -> keep the provider id. A timeout writes nothing and the refund stays `pending`. Every write names the attempt's key and the status it expects, so a repeated answer and an answer about an older attempt change nothing. Time never settles a refund.
- The refund timer (`startRefundTimer`, started in `src/server.ts`, same interval as the payment timer `PAYMENT_RECONCILE_INTERVAL_SECONDS`): one run at start (restart recovery), then after each run. It walks ALL `pending` refunds nobody touched for 20 seconds, oldest first, page by page (a cursor on `refund.updatedAt` and `_id`, so refunds that stay `pending` never hide a newer intent that was never sent): with a provider id it reads the refund back, without one it sends again with the SAME key (the provider answers a repeat of the key with the same refund). This also sends the late-payment intents EBS-63 records. A `failed` refund stays failed until an admin retries it.
- `refundsService.startRefund({ bookingRef, reason }, session?)`: internal and idempotent, for EBS-66 and EBS-67. It records one `pending` intent (attempt 1, its key, the whole captured amount from the payment, never a request value) only while the booking has no refund; two calls and ten racing calls leave one intent. It makes no provider call, so it may run inside the caller's transaction; `refundsService.trackSend(ref)` starts the provider step after the commit. A payment that did not succeed takes no money: no intent (statechart rule 5). For EBS-67's `refundedCount`: count the bookings whose refund was STARTED (intent recorded), not provider-confirmed.
- Payment provider port (EBS-63) gets `retrieveRefund(id)`; PayMongo reads `GET /refunds/:id`. The fake provider answers the same idempotency key with the same refund, can fail the next refund (`failNextRefund`), keep refunds pending until `resolveRefund`, and apply a refund and then lose the answer (`loseNextRefundAnswers`).

## How to get to it (user POV)

- The organiser opens the Refunds page, filters Pending, Refunded or Failed, pages through, and presses Retry on a failed row. The client mock (`src/mocks/refunds.js`) still answers until its wiring card.

## Driving it with verify-hh

```bash
npm run verify -- up
npm run verify -- seed-events --holds
npm run verify -- sign-in-as cust@example.com --jar cust
npm run verify -- sign-in-as admin@example.com --admin --jar admin
# buy a ticket through the API (hold -> payment -> read the payment, see payments.md) to get an HHB reference.
# Nothing starts a refund yet (EBS-66, EBS-67): write the refund of that booking into the verify database
# in the state to check (failed, pending, refunded; `flow refunds` shows how: scripts/verify/flows/refunds.mjs).
npm run verify -- api GET /api/v1/admin/refunds --jar admin --expect 200
npm run verify -- api GET '/api/v1/admin/refunds?status=failed&page=1' --jar admin --expect 200
npm run verify -- api GET '/api/v1/admin/refunds?status=bogus' --jar admin --expect 422
npm run verify -- api GET /api/v1/admin/refunds --jar cust --expect 403
npm run verify -- api GET /api/v1/admin/refunds --fresh --jar nobody --expect 401
npm run verify -- api POST /api/v1/admin/refunds/<failed HHB ref>/retry --jar admin --expect 200
npm run verify -- api POST /api/v1/admin/refunds/<same ref>/retry --jar admin --expect 409
npm run verify -- api POST /api/v1/admin/refunds/<pending or refunded ref>/retry --jar admin --expect 409
npm run verify -- api POST /api/v1/admin/refunds/HHB-000000-0000/retry --jar admin --expect 404
npm run verify -- api POST /api/v1/admin/refunds/<failed HHB ref>/retry --jar admin --csrf none --expect 403
npm run verify -- api GET /api/v2/admin/refunds --jar admin --expect 200
npm run verify -- flow refunds
```

`flow refunds` seeds the events and `Verify Holds`, empties holds, payments, bookings and counters (it checks the database name), makes six real paid bookings through the API, writes their refunds in the states a step needs, and drives both routes and their v2 twins. Its last step removes what it made, because other flows check that none exists.

## What proves it works

- `flow refunds`: 48 steps, all ok: empty page, list (rows and counts, newest first, `status=failed`, `status=pending`, empty filters, `page=9` clamped, 422 status / page 0 / page abc, 401, 403, v2), refused retries (409 `not_failed` pending and refunded, 409 `over_paid`, 404 no refund / unknown / malformed, 403 no CSRF token, 401, 403 customer) with nothing changed, retry 200 with a body that tries to change it (pending, attempt 2, amount 1500), the background send ends it `refunded` with the booking still `cancelled`, a replay is 409, five retries at once give one 200 and four 409 (attempt 4, one refund), the v2 retry, no provider id / key / payment id / e-mail / ticket code in any response, and six log checks (no refund id, key, provider payment id, buyer e-mail, card token, cookie or CSRF token in the server log).
- `npm run verify -- api`: 19 calls on a fresh instance, each matched its `--expect` (`EBS-65/verify/20-api-refunds.txt`).
- Vitest, `src/mods/refunds/tests/`: `startRefund` (one intent, repeat, ten racing calls, inside and rolled back with a transaction, no `refunds` collection, no intent for unpaid money), `refundAmount` (amount from the payment, over-paid never sent, `over_paid` 409, no provider call inside a transaction), `adminRefunds`, `retryRefund`, `retryConcurrency` (five parallel retries: one 200, one send), `refundTimeout` (applied-then-timeout re-sent with the same key: one refund; replay 409; a new key per attempt), `sendRefund` (pending stays pending for 72 hours of fake clock; refunded / failed; booking status untouched), `refundRecovery` (the timer's first run; a run with batchSize 2 walks past stuck refunds and sends a newer unsent intent), `refundDuplicates` (repeat and stale-key answers are no-ops), `refundStock` (statechart 1 to 3), `refundLogSafety` (captureLogs). Also `payments/tests/statechart.test.ts` (rule 4 end state: late success -> refunded) and `paymongo.test.ts` (`retrieveRefund`).
- `flow stripe-proof` refund half (EBS-63 R2, AC9, Stripe TEST mode, [payments.md](payments.md)): after the real `succeeded` payment the flow writes the refund intent as `startRefund` writes it (pending, `buyer_cancel`, key `refund-<HHP>-1`), the refund timer (5 s on the Stripe server) sends it to Stripe, `GET /api/v1/admin/refunds?status=refunded` lists the booking (`amount` 1500, `paid` 1500), and Stripe's own read of the refund says `succeeded`, 150000 centavos, `php`, for our payment intent; the booking holds `refund.status` `refunded`, `attempts` 1.

## Gotchas

- There is no PayMongo test key in `.env`: refund success and failure are shown with the fake provider only. TODO(EBS-65): run a PayMongo test refund through `npm run payments:proof` once Kenneth adds the keys, and check how long PayMongo keeps an idempotency key (the saved provider refund id covers a re-read).
- The fake provider lives in the server process, so the verify flow cannot make it fail a refund: it writes failed and pending refunds into the verify database instead (on real succeeded payments, so a retry reaches the provider and ends `refunded`). The verify server's timer interval is 300 seconds, so it never sends a refund behind a flow's back; the late-payment pick-up is proved in Vitest (`refundRecovery`, `statechart`).
- A refund that failed for `over_paid` or `nothing_taken` is `failed` with no reason on the record (the ERD has none); the code is in the log only. A retry of it is 409 `over_paid`.
- `attempts` is the number of provider sends started; a late-payment intent that was never sent shows `0` until the timer claims it. `pending` with no provider id means "not accepted by the provider yet" (send again with the same key); with a provider id it means "read it back".
- No back-off: a failed refund waits for an admin, and a pending one is tried again at every timer run.
- Stripe proof: no route starts a refund before EBS-66/67, so `flow stripe-proof` writes the intent into the verify database; the send, the Stripe call and the `refunded` read are the real path. The refund is made at Stripe's test API with the same amount as the payment (never real money; the sandbox ends 2026-12-14).
