# Holds: create, read, change, release

Tickets: EBS-61. A signed-in buyer holds tickets for a short time, reads the hold, changes the tickets and gives them back. Payment and `payment-options` are in [Payments](payments.md) (EBS-63); bookings reads are EBS-64. The expiry timer is in [Hold expiry](hold-expiry.md) (EBS-62).

Routes: `POST /api/v1/holds`, `GET /api/v1/holds/:id`, `PUT /api/v1/holds/:id`, `DELETE /api/v1/holds/:id` (and their `/api/v2` twins)

## Sub-features

- `src/mods/holds/` (`holdsModule`, base `/holds`, registered in `src/mods/index.ts`). Flow: route (`authenticate`), controller (HTTP and DTO only), `holdsService`, `holdsRepository`, model. CSRF is global: every write needs `X-CSRF-Token` (403 `Invalid CSRF token.`), no session is 401 `Sign in required.`.
- Body: `{ eventId, tierId, qty }` or `{ eventId, lines: [{ tierId, qty }] }`; PUT takes `{ lines }`. Zod checks the shape: `qty` is a whole number from 0 (a string, `null`, a fraction or a missing `qty` is 422). The same tier twice is added together, a line of 0 is dropped, then the order rule: 1 to 6 tickets in total and 1 to 5 tiers, else 422 `{ message: "Choose between 1 and 6 tickets.", errors: { qty } }`. An empty create or update is 422 (the client mock allowed an empty PUT; the ticket wins, the client calls DELETE).
- Prices, names, inclusions and tier type come from the event, read in the same transaction. A `price`, `total`, `userId` or `purchaser` in the body is ignored. The purchaser is the signed-in user's name, e-mail and mobile.
- Stock: one conditional `updateOne` on the event (`eventsService.reserveStock`): every tier must still have `remaining >= qty`, then `remaining` goes down. No match is 409, so `remaining` never goes below 0. Insert and reserve are in one transaction: any failure puts the stock back.
- Errors: 404 `Event not found.` (bad id, missing, draft), 409 `Those tickets are not available any more.` (unknown or enquiry tier, cancelled or started event, sales not open or over, sold out, last tickets taken first), 422 more than what is left (`Choose between 1 and N tickets.`, `errors.qty`), 404 `Hold not found.` (missing, bad id or someone else's: the same body), 410 `This hold has ended.` (PUT on a released, expired, overdue or paid hold).
- Deadline: now + the longest hold time of the chosen tiers (GA 20, VIP 30 minutes, `holdMinutes` stored). PUT never changes `holdMinutes`. Cap (EBS-105): the deadline is cut at the earliest sales close (`salesEndAt`) of the held tiers, or the event start for a tier without one, so a hold never outlives its sale (a hold made 5 minutes before the close lasts 5 minutes). PUT never makes `expiresAt` later: it keeps it, or lowers it when a tier with an earlier close is added or the admin moved a time earlier; a PUT after the live cap has passed is 410 `This hold has ended.` and changes no stock. A new hold at or after the cap is 409. An admin edit that moves the event start or a tier's `salesEndAt` earlier lowers `expiresAt` of the event's active holds to the new cap in the same transaction (`holdsService.capActiveHolds`, registered by the holds module with the events module); it never raises one, changes no status and ends nothing (holds past the new cap expire through the normal scan and return stock once; a hold under the payment lease keeps its lease). So `GET /holds/:id` shows the cut deadline and payment start after it is 410.
- PUT moves stock by the difference only. A tier that needs more tickets must be on sale with enough left (own tickets count as available); keeping or reducing needs no availability, so a buyer can always keep what they hold.
- DELETE: 204 and the tickets come back once. An overdue active hold ends as `expired` (request-time expiry), a live one as `released`; an ended or paid hold is left alone (204); someone else's is 404. A hold whose payment is `processing` is skipped (204, nothing changes) until 15 minutes past `expiresAt` (payment lease, EBS-63). A PUT on such a hold is 409 `A payment for this hold is in progress.`
- Idempotency: optional `Idempotency-Key` header (1 to 100 characters, else 422). The same user and key returns the first hold with 200 and makes no second reservation; another user's key is separate. CORS allows the header. A repeat does not compare bodies (known gap).
- Answer `{ hold }`: `id, eventId, status, expiresAt, holdMinutes, event {id, title, startsAt, venue, acts, doorsAt, tiers (public shape, remaining now)}, purchaser, items [{tierId, name, qty, unitPrice, inclusions}], qty, total, lines [{label, amount}], currency, createdAt, serverNow` and the first line as `tierId` / `tier {id, name, type, vip, inclusions}`. Pesos, never centavos; never `userId` or `idempotencyKey`. `status` reads `expired` once the deadline has passed.
- Statechart rules: 1 stock is conserved and 2 never oversold (the conditional reserve, the one-time return in `endHold`), 3 a paid hold cannot be changed or released, 6 a PUT on an overdue hold is 410. Rules 4 and 5 (money) belong to EBS-63.

## How to get to it (user POV)

- A buyer picks tickets on an event page and goes to checkout: the page makes the hold (`POST /holds`), shows the countdown from `expiresAt` and `serverNow`, changes the quantities (`PUT`), and gives them up with "Cancel" (`DELETE`). The client mock (`src/mocks/holds.js`) still answers until its wiring card.

## Driving it with verify-hh

```bash
npm run verify -- up --label EBS-61
npm run verify -- seed-events --holds      # the 21 events + 65f000000000000000000027 "Verify Holds" (GA 100, VIP 50, last 1)
npm run verify -- sign-in-as cust@example.com --jar cust
npm run verify -- sign-in-as other@example.com --jar other
H=65f000000000000000000027
npm run verify -- api POST /api/v1/holds '{"eventId":"'$H'","tierId":"ga","qty":2}' --jar cust --expect 201
npm run verify -- api POST /api/v1/holds '{"eventId":"'$H'","lines":[{"tierId":"ga","qty":2},{"tierId":"vip","qty":1},{"tierId":"ga","qty":1}]}' --jar cust --expect 201   # holdMinutes 30, one ga line of 3
npm run verify -- api POST /api/v1/holds '{"eventId":"'$H'","lines":[{"tierId":"ga","qty":4},{"tierId":"vip","qty":3}]}' --jar cust --expect 422
npm run verify -- api POST /api/v1/holds '{"eventId":"65f000000000000000000025","tierId":"skybox","qty":1}' --jar cust --expect 409
npm run verify -- api POST /api/v1/holds '{"eventId":"'$H'","tierId":"ga","qty":1}' --jar cust --csrf none --expect 403
npm run verify -- api GET /api/v1/holds/<id> --jar cust --expect 200      # --jar other --expect 404
npm run verify -- api PUT /api/v1/holds/<id> '{"lines":[{"tierId":"ga","qty":3}]}' --jar cust --expect 200
npm run verify -- api DELETE /api/v1/holds/<id> --jar cust --expect 204   # twice; then PUT --expect 410
npm run verify -- api GET /api/v1/events/$H --expect 200                  # tiers[].remaining after each step
npm run verify -- flow holds && npm run verify -- flow logging && npm run verify -- flow events
npm run verify -- map-check
```

`flow holds` seeds the 21 events and adds the Verify Holds event, empties the `holds` of the verify database (it checks the database name), signs in two customers, and drives the four routes and their v2 twins. Its last step removes the holds and that event again, because `flow admin-events` and `flow enquiries` check that no hold exists. The saved raw output of a run is in the ticket folder `EBS-61/verify/` (`api-holds.txt`, `flow-*.txt`).

## What proves it works

- `flow holds`: 61 steps, every one ok. It covers 401 and CSRF 403, 201 in both body forms (20 minutes for GA, 30 for mixed, one merged GA line, prices from the database), 6 tickets, the Idempotency-Key replay (200, same id, no second reservation), 422 (7 in total, empty, all zeros, 1.5, `"2"`, -1, more than is left, no event id), 404 (missing, malformed, draft), 409 (Skybox, cancelled, sold out, both sales windows, unknown tier, last ticket taken), read (own, foreign 404, malformed 404, 401), change (same `expiresAt`, 422, 409, 404, 403), release (204 twice, stock returned once, then PUT 410 and GET `released`), v2 twins, and stock conserved with no payment or booking written.
- EBS-105 (cap): `flow holds` now has 69 steps, every one ok. The last eight add the Hold Cap event, an admin PATCH of the GA sales close to now + 5 min, a GA hold with `expiresAt` = `salesEndAt` (not now + 20 min), a PUT that keeps it, a VIP hold with no close at about 30 minutes, the close moved to the past, then 409 on a new hold and 410 on a PUT. Vitest: `holdCap.test.ts` (the cap worked out, 20 and 30 minutes when the cap is far, 409 after the close, PUT lowers and never raises, 410 after the live cap with stock unchanged, expiry returns stock once when the scan runs twice, a late payment after a capped hold records a refund intent and no booking, 5 parallel creates on a last ticket) and `payments/tests/holdCapPayment.test.ts` (payment start after the cap is 410).
- `npm run verify -- api`: 40 calls, each matched its `--expect` (`EBS-61/verify/api-holds.txt`); GA `remaining` 100 -> 88 after the holds and the change, 91 after the release, 100 after the cleanup.
- `flow logging` (41), `flow events` (36), `flow admin-events` (55), `flow enquiries` (60) and `flow smoke` (20) still pass. `doctor` has a check that the module is mounted.
- Vitest: `src/mods/holds/tests/` (`createHold`, `orderLimits`, `getHold`, `updateHold`, `releaseHold`, `holdConcurrency` with competing POST, PUT, DELETE and the same key, `holdsCsrf`, `holdLogSafety` with the `captureLogs` gate) and `src/mods/events/tests/reserveStock.test.ts`.

## Gotchas

- `seed-events` without `--holds` does not add the Verify Holds event; `flow holds` adds it itself.
- A manual run leaves holds in the verify database. Release them (DELETE) before you run another flow, or run `flow holds`, which empties the holds first.
- Hold times use the API process clock; a hold read after `expiresAt` shows `expired` even before anything has ended it. The tickets of an expired hold come back when it is deleted (request-time) or, from EBS-62, when the timer runs (every 30 to 60 seconds, see [Hold expiry](hold-expiry.md)).
- The client's `ORDER_MAX` is still 4 in the mock; the server limit is 6 (the ticket).

- EBS-105 fix round 1 (D-1): `flow holds` now has 73 steps, every one ok; four are new, after the close moves to the past: the stored GA hold is cut to the new close while still active and the VIP hold stays at about 30 minutes, a payment start on the cut hold is 410, an admin PATCH of `startsAt` to now + 3 min cuts the VIP hold to the new start, and no payment row exists. Vitest: `holds/tests/holdCapAdminEdit.test.ts` (close moved earlier: deadline cut, payment 410 and no payment row, stock back once with the scan run twice; start moved earlier; a hold still pays before the new close; later close raises nothing; other tiers, released holds and other events are untouched).
