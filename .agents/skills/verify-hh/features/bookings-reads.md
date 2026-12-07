# Bookings: my list and my booking

Tickets: EBS-64. A signed-in customer reads their own booking history and one booking, with the ticket QR text on a confirmed booking. Not here: cancel ([Bookings: customer cancel](bookings-cancel.md), EBS-66), the admin reads and CSV export ([Admin: bookings](admin-bookings.md)), a QR check or scan route (not in the 41 endpoints).

Routes: `GET /api/v1/bookings`, `GET /api/v1/bookings/:id` (and their `/api/v2` twins). `:id` is the booking's `HHB-` reference.

## Sub-features

- `bookingsModule` (base `/bookings`) in `src/mods/bookings/`. Flow: route (`authenticate`) -> controller (HTTP and DTO only) -> `bookingsService` (`service/reads.ts`) -> `bookingsRepository` -> model. Read only: no write, no stock move, no schema or index change, no new package.
- `GET /bookings?page=&limit=`: `{ bookings, page, pageSize, total, totalPages }`. Only the caller's `confirmed` and `cancelled` bookings (pending and failed ones are not history), newest first (`createdAt`, then the larger `ref`). `page` 1 or more (default 1), `limit` 1 to 100 (default 50); an empty value means "not set"; anything else is 422 `{ message, errors }`. The client mock sends nothing and reads `data.bookings`, so the paging fields are additive. An administrator gets their own bookings here too, not the global list.
- A row is the client mock's `present()` shape (`ref, status, event {id, title, acts, startsAt, doorsAt, doorsLabel, organiserName, venue, venueName, venueAddress, venueDetail, city}, tier, items, qty, total, currency, payment {method, ref, statementDescriptor, verifiedAt}, name, email, createdAt, confirmedAt, cancelledAt, refund, cancelUntil, cancellable, serverNow`) in pesos. `items` has one line per tier: `tierId, name, type (ga|vip), qty, unitPrice, lineTotal, inclusions`; `lineTotal` is unit price x qty from whole centavos. Never `qrCode`, `qrSecret`, `userId`, `holdId`, `paymentId`, the refund's provider id or key.
- `GET /bookings/:id`: 200 `{ booking }`, the same view plus `qrCode: "HHB1:<ref>.<qrSecret>"` only when the viewer owns the booking and it is `confirmed`. A pending, failed or cancelled booking is addressable and has no `qrCode`. The owner is part of the query (`findOwnedByRefWithSecret`): another customer's booking, an administrator who does not own it, an unknown reference and a text that is not `HHB-<6 digits>-<4 or more>` all answer 404 `{ message: "Booking not found." }`. The answer has `Cache-Control: no-store`.
- `cancelUntil` (start - 24 h), `cancellable` (confirmed and before `cancelUntil`) and `serverNow` are worked out on the server for every read.
- This detail is the only route that returns QR text, so it has its own limit: `createBookingLookupLimiter`, every request counts (found or not), `BOOKING_LOOKUP_RATE_LIMIT_MAX` per IP per 15 minutes, 429 `Too many requests. Try again later.` TODO(EBS-64): Kenneth confirms the threshold (60 is the default). The verify server sets it to 10000; the 429 is proved in Vitest with a low limit.

## How to get to it (user POV)

- My bookings page (list) and the booking page or ticket view (detail, QR code). The client mock (`src/mocks/bookings.js`) still answers until its wiring card.

## Driving it with verify-hh

```bash
npm run verify -- up
npm run verify -- seed-events --holds
npm run verify -- sign-in-as cust@example.com --jar cust
npm run verify -- sign-in-as other@example.com --jar other
npm run verify -- sign-in-as admin@example.com --admin --jar admin
# buy a ticket through the API (hold -> card payment -> read the payment, see payments.md) to get an HHB reference
npm run verify -- api GET /api/v1/bookings --jar cust --expect 200
npm run verify -- api GET '/api/v1/bookings?page=2&limit=2' --jar cust --expect 200
npm run verify -- api GET /api/v1/bookings --fresh --jar nobody --expect 401
npm run verify -- api GET '/api/v1/bookings?limit=101' --jar cust --expect 422
npm run verify -- api GET /api/v1/bookings/<HHB ref> --jar cust --expect 200      # qrCode HHB1:...
npm run verify -- api GET /api/v1/bookings/<HHB ref> --jar other --expect 404     # not theirs
npm run verify -- api GET /api/v1/bookings/<HHB ref> --jar admin --expect 404     # an admin does not own it
npm run verify -- api GET /api/v1/bookings/HHB-000000-0000 --jar cust --expect 404
npm run verify -- api GET /api/v2/bookings --jar cust --expect 200
npm run verify -- flow bookings
```

`flow bookings` seeds the events and `Verify Holds`, empties holds, payments, bookings and counters (it checks the database name), makes six real paid bookings through the API, writes three of them into the states no route makes yet (cancelled with a refund, a late payment kept as `failed`, `pending`) and one 40 days back, drives all five routes and their v2 twins, and removes what it made.

## What proves it works

- `flow bookings`: 80 steps, all ok (`EBS-64/verify/10-flow-bookings.txt`): empty list, my list (3 rows newest first, no pending or failed, no QR field, mixed order with 2 lines, page 2, second customer's own, 422, 401, v2), my booking (QR text equals the stored secret, mixed order, cancelled / late payment / pending with no code, 404 for another customer, an administrator, unknown and malformed, 401, v2), nothing changed in events, holds, bookings, payments or counters after every read, and five log checks (no QR secret, no `HHB1:`, no buyer e-mail, no card token, no cookie or CSRF token in the server log).
- `npm run verify -- api`: 36 calls on a fresh instance for the five routes, each matched its `--expect` (`EBS-64/verify/20-api-bookings.txt`).
- Vitest, `src/mods/bookings/tests/`: `myBookings` (own confirmed and cancelled only, paging, empty, 422, 401, admin gets own, no private key), `myBooking` (owner QR equals stored secret, no code unless confirmed, 404 foreign / admin / unknown / malformed, computed cancel window, 429 with a low limit, statechart rules 3, 4 and 5 read through the routes), `booking.dto` (type and line total, admin view never has the code), `bookingReadsLogSafety` (captureLogs).

## Gotchas

- A failed booking (a late payment kept for its refund) and a pending one are not in `GET /bookings`; they are reachable by reference. Cancel is [EBS-66](bookings-cancel.md): a cancelled booking now comes from that route (the EBS-64 flow still writes its own).
- The QR code is for the owner only, whatever the role: the admin routes never return it.
- The client's `q` search and the Figma sample rows belong to the admin page, not here.
