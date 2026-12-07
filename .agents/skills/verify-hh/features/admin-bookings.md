# Admin: bookings list, detail and CSV export

Tickets: EBS-64. Administrators read every customer's bookings, one booking, and download the matching set as CSV. Not here: the customer reads ([Bookings](bookings-reads.md)), cancel (EBS-66), refunds ([Admin: refunds](admin-refunds.md)), QR scanning or check-in, any fabricated counter.

Routes: `GET /api/v1/admin/bookings`, `GET /api/v1/admin/bookings/export`, `GET /api/v1/admin/bookings/:id` (and their `/api/v2` twins). `:id` is the booking's `HHB-` reference.

## Sub-features

- `adminBookingsModule` (base `/admin/bookings`, second module entry of `src/mods/bookings/`). The router runs `authenticate` then `requireAdmin` (401 `Sign in required.`, 403 `Administrators only.`). Read only. `/export` is registered before `/:id` (the route loader refuses the other order).
- `GET /admin/bookings?event=&status=&date=&page=`: `{ items, page, pageSize: 12, total, totalPages, events, allTotal }`. `status` is a booking status (`pending|confirmed|failed|cancelled`), `date` is `all|today|7d|30d` (empty means `all`), `event` is an event id, `page` 1 or more; an empty value means "not set"; anything else is 422 `{ message, errors }` (the client's `message` and `enquiry` chips and the `q` search are not filters of this ticket: a chip is 422, `q` is dropped). A page past the end gives the last page. Newest first (`createdAt`, then the larger `ref`).
- A row is the client mock's admin row (`ref, status, name, email, event {id, title, startsAt, venue}, tier {name, vip}, qty, total, payment {method, ref, verifiedAt}, createdAt`) plus `items`, one line per tier (`tierId, name, type, qty, unitPrice, lineTotal, inclusions`). Pesos. `allTotal` is a real count of every booking and `events` the real events that have a booking (`{ id, title }`, by title), whatever the filters say. No demo rows, no `ALL_TOTAL`, no `needsReply`.
- Date filter: Manila days (UTC+8) on `createdAt`. `today` = [00:00 today, 00:00 tomorrow), `7d` and `30d` count today as one of the days, as the client's `bookingDateRange` does. TODO(EBS-64): Kenneth confirms the boundaries (the ticket's open point).
- `GET /admin/bookings/:id`: 200 `{ booking }`, the customer view of the booking (all lines, payment, refund summary `{ status, amount, reason, updatedAt, attempts }`, `serverNow`, `cancelUntil`, `cancellable`) and never `qrCode` or `qrSecret`, even for a confirmed booking. 404 `{ message: "Booking not found." }` for an unknown or malformed reference.
- `GET /admin/bookings/export?event=&status=&date=`: the same filters, no page, the whole matching set. 200 `text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="hollow-hall-bookings-YYYY-MM-DD.csv"` (the Manila day), `Cache-Control: no-store`, CRLF line ends. Columns, in order: `Booking, Buyer name, Buyer email, Event, Event date (PHT), Tier, Qty, Unit price (PHP), Line total (PHP), Booking total (PHP), Status, Booked at (PHT)`. One row per booking line; `Booking total (PHP)` only on a booking's first line; line total = frozen unit price x qty. Dates `YYYY-MM-DD HH:mm` in Manila time; status `Confirmed`, `Pending`, `Failed`, `Cancelled`.
- CSV safety: a cell with a comma, a quote or a line break is quoted (quotes doubled); a cell that starts with `=`, `+`, `-`, `@`, a tab or a return gets a leading `'` (spreadsheet formulas never run). The row is built field by field (an allow-list): no `qrSecret`, `HHB1:` text, user, hold or payment id, or refund key can reach the file.
- Bound and streaming: the matching bookings are counted first; more than 10,000 is 422 `{ message: "Too many bookings to export. Narrow the filters." }` before any CSV byte. The bound of 10,000 is confirmed (2026-12-07, EBS-105). Otherwise rows are written one by one from a Mongoose cursor (`res.write` with backpressure), never built from a page. If the database fails half way, the status line is already sent: the cause goes to the log (`Booking export stopped`, no text of the error) and the connection is closed, so the client never gets a file that looks complete.

## How to get to it (user POV)

- The organiser opens the Bookings page: filters Event, Status and Date, pages through, opens a booking, and presses Export CSV. The client mock (`src/mocks/adminBookings.js`) and its 10-column export (`src/utils/adminBookings.js`) still answer until the client's wiring card.

## Driving it with verify-hh

```bash
npm run verify -- up
npm run verify -- seed-events --holds
npm run verify -- sign-in-as cust@example.com --jar cust
npm run verify -- sign-in-as admin@example.com --admin --jar admin
# buy tickets through the API to get HHB references (see payments.md and bookings-reads.md)
npm run verify -- api GET '/api/v1/admin/bookings?date=all&status=confirmed&page=1' --jar admin --expect 200
npm run verify -- api GET '/api/v1/admin/bookings?date=today' --jar admin --expect 200
npm run verify -- api GET /api/v1/admin/bookings --jar cust --expect 403
npm run verify -- api GET /api/v1/admin/bookings --fresh --jar nobody --expect 401
npm run verify -- api GET '/api/v1/admin/bookings?status=nope' --jar admin --expect 422
npm run verify -- api GET /api/v1/admin/bookings/<HHB ref> --jar admin --expect 200      # no qrCode
npm run verify -- api GET /api/v1/admin/bookings/HHB-000000-0000 --jar admin --expect 404
npm run verify -- api GET '/api/v1/admin/bookings/export?date=all' --jar admin --expect 200   # CSV text
npm run verify -- api GET '/api/v1/admin/bookings/export?status=nope' --jar admin --expect 422
npm run verify -- api GET /api/v1/admin/bookings/export --jar cust --expect 403
npm run verify -- api GET /api/v2/admin/bookings --jar admin --expect 200
npm run verify -- flow bookings
npm run verify -- map-check
```

## What proves it works

- `flow bookings` (same flow as [Bookings](bookings-reads.md)): the admin list (all six newest first with real `allTotal` 6 and the one event, status filters, `date=30d` and `today` without the 40-day-old booking, event filter, an event without bookings, empty filters and `q`, `page=9` clamped, 422 status / chip / date / event / page, 403, 401, v2), the detail (mixed order, a confirmed booking with no code, the late payment's refund, 404 x2, 403, 401, v2), and the export (12 columns, 7 rows for 6 bookings, the mixed order's two rows with its total on the first only, `status=confirmed` and `date=30d` match the list, page and `q` ignored, 422, 403, 401, v2) and a check that no secret, QR text, id or refund key is in the file or any list.
- `npm run verify -- api`: 36 calls, each matched its `--expect` (`EBS-64/verify/20-api-bookings.txt`).
- Vitest, `src/mods/bookings/tests/`: `adminBookings` (403 / 401 on all three routes, filters, Manila date boundaries with a fake clock, 13 matches over two pages, 422, real `allTotal` and `events`, no operator reaches the database, reads do not write: statechart rules 1 and 2), `adminBookingsExport` (headers, exact columns, one row per line, total once, 130 bookings past the page and the cursor batch, same set as the list, header only when empty, escaping, formula neutralised, no secret, over-bound 422 with a low bound), `adminBookings.routes` (`/export` before `/:id`, v2 twins), `bookingReadsLogSafety` (captureLogs, also a failure before the first byte and half way through the file).

## Gotchas

- The old client export has 10 columns and one row per booking; this server follows the ticket (12 columns, one row per line). The client export code needs its own ticket.
- A booking has no standalone `createdAt` index: the list without an event filter sorts by `createdAt` over the filtered set. Fine for the MVP; TODO(EBS-64): add `{ createdAt: -1 }` through a migration if the collection grows (the ERD is not changed here).
- The export bound counts bookings, not lines.
- `refundedCount`, cancel and the refund routes are other tickets; a `cancelled` row exists only when a test or flow writes it.
