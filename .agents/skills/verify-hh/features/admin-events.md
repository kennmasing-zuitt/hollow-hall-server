# Admin: event editing and publishing

Tickets: EBS-59. Administrators list, create, edit, publish and pick events. Customers and visitors cannot. No hold, payment, booking, enquiry or refund is written. Not here: `POST /admin/events/:id/cancel` and its refunds ([Admin: event cancel and refunds](admin-events-cancel.md), EBS-67), a venue list, a scheduled go-live job (`goLive` is stored, not acted on).

Routes: `GET /api/v1/admin/events`, `POST /api/v1/admin/events`, `GET /api/v1/admin/events/pick`, `GET /api/v1/admin/events/:id`, `PATCH /api/v1/admin/events/:id`, `POST /api/v1/admin/events/:id/publish` (and their `/api/v2` twins)

## Sub-features

- `src/mods/events/` holds both the public and the admin routes and one service. The admin router is a second module entry (`adminEventsModule`, base `/admin/events`) in `src/mods/events/index.ts`. `adminPaths.ts` and `admin-events.routes.ts` register `/pick` before `/:id`; the start-up route check fails if the order is wrong. Every route runs `authenticate` then `requireAdmin` (401 `Sign in required.`, 403 `Administrators only.`). Every write needs the CSRF token.
- `GET /admin/events?q&status&page`: `{ items, page, pageSize: 12, total, totalPages, counts: { all, on_sale, draft, past, cancelled } }`. `status` is `draft`, `on_sale`, `past` or `cancelled`; `past` is derived (on sale and started). `q` is plain text (title, headliner, acts, venue label, city; no pattern). `counts` follow `q` only. Order: on_sale, draft, past, cancelled, then the earlier show first, no date last. A page past the end gives the last page. A bad `status`, `page` or a `q` over 100 characters: 422 `{ message, errors }`.
- `POST /admin/events`: 201 `{ event }`, an empty draft (title `""`, no tiers, `goLive: "now"`, public). The body is ignored.
- `GET /admin/events/pick`: `{ event: { id, title } }` or `{ event: null }`; only a pick that is on sale, listed and not started.
- `GET /admin/events/:id`: `{ event }` of any status. Unknown or malformed id: 404 `{ message: "Event not found." }`.
- `PATCH /admin/events/:id`: only the fields sent change; the status never changes. Reads the flat client fields (`venue` = label, `venueName`, `venueAddress`, `venueDetail`, `city`) into the one embedded `venue`. Tier `price` is pesos, stored as whole centavos; 0, negative, more than 2 decimals or a huge amount: 422 `errors["tiers.N.price"]`, never rounded. `status`, `sold`, `booked`, `remaining`, `enquiries` and the computed numbers are ignored. Tiers: 5 at most, name 1 to 60, quantity 1 to 100,000, ids unique (a tier without an id gets `t_<8 hex>`, ids never change), `sortOrder` follows the array, waitlist, boxes, maxParty and the sales window are kept when not sent, sales end after start and before the show. A removed tier with tickets sold: 409 `A tier with tickets sold cannot be removed.`; with tickets held: 409 `A tier with tickets held cannot be removed.`. A quantity below the tickets sold: 422; below sold plus held: 409 `Tickets are held for this tier; try a higher quantity.`; otherwise `remaining` moves by the same amount. `startsAt` and `gatesAt` must be in the future when changed; gates before the start. Moving the `startsAt` of an on-sale event also stores the private `rescheduledAt` (now) in the same write (EBS-105): it widens the buyer's cancel window, see [Bookings: cancel](bookings-cancel.md). A draft, or the same start sent back, does not set it, and no response (admin or public) ever carries it. TODO(EBS-105): `rescheduledAt` is not in the approved ERD v7; the lead adds it. On a published event the tier list stays 1 to 5 (`[]` is 422 `errors.tiers`), and a change to the start, doors or tiers re-checks doors and every sales end against the start (422 `errors.gatesAt` / `errors["tiers.N.salesEndAt"]`). Model errors use the client's field names (`venue`, `venueName`, `city`, `tiers.N.price`). Category is one of `P-Pop`, `OPM`, `Bands`, `Comedy`, `Festivals` (the list is confirmed, 2026-12-07, EBS-105). Cancelled event: 409 `A cancelled event cannot be changed.`. The write is one transaction with a stock check (a hold or another edit in between makes it read again, up to 5 times, then 409 `This event changed; reload and try again.`).
- Pick (`pick` in the PATCH): `true` needs on sale, public and not started, else 422 `errors.pick`. It clears every other pick in the same transaction (the unique partial index is the backstop). `visibility: "unlisted"` clears the pick in the same write. `pick: false` clears it.
- `POST /admin/events/:id/publish`: a draft with everything needed goes on sale (200 `{ event }`). Publishing an event that is on sale is 200 and changes nothing. Cancelled: 409 `A cancelled event cannot be published.`. Not ready: 422 `{ message: "This event is not ready to publish.", problems: [text] }` (title, venue, city, future start, gates before start, 1 to 5 tiers, each priced above 0 with a quantity, valid sales windows).
- Admin shape (`adminEvent.dto.ts`): flat venue, pesos, `status` with `past` derived, `pick` only while eligible, `capacity`, `sold`, `gross` (pesos) and `bookingCount`, both from the confirmed bookings' frozen totals (`bookingsService.eventTotals`, read in the controller layer; a tier price edit never changes them), tiers with `price`, `quantity`, `sold`, `booked`, `enquiries`. Blank text is `""`, a blank instant is `""`. Never sent: `priceCentavos`, `remaining`. `refundedCount` and `refunded` come from the event-cancel refunds (EBS-67, see [Admin: event cancel and refunds](admin-events-cancel.md)); both are 0 / false for an event that is not cancelled. TODO(EBS-68): each tier's `enquiries` is 0 until enquiries exist.
- Model (`event.model.ts`): a draft may be blank; title, start time and venue label and city are required once the status is not `draft`. No migration: validators only, no index or stored-shape change.

## How to get to it (user POV)

- The organiser pages (Events list, event editor, Publish, Pick of the week) call these routes. The client mock (`src/mocks/adminEvents.js`) still answers them until its wiring card.

## Driving it with verify-hh

```bash
npm run verify -- up
npm run verify -- seed-events
npm run verify -- sign-in-as verify-admin@example.com --admin --jar admin
npm run verify -- sign-in-as verify-cust@example.com --jar cust
npm run verify -- api GET /api/v1/admin/events --jar admin --expect 200
npm run verify -- api GET '/api/v1/admin/events?status=past' --jar admin --expect 200
npm run verify -- api GET '/api/v1/admin/events?status=bogus' --jar admin --expect 422
npm run verify -- api GET /api/v1/admin/events --jar cust --expect 403
npm run verify -- api GET /api/v1/admin/events --fresh --jar nobody --expect 401
npm run verify -- api POST /api/v1/admin/events --jar admin --expect 201
npm run verify -- api POST /api/v1/admin/events --jar admin --csrf none --expect 403
npm run verify -- api GET /api/v1/admin/events/<draftId> --jar admin --expect 200
npm run verify -- api PATCH /api/v1/admin/events/<draftId> '{"title":"Verify Night","category":"Bands","venue":"Hall A","city":"Manila"}' --jar admin --expect 200
npm run verify -- api PATCH /api/v1/admin/events/<draftId> '{"tiers":[{"name":"GA","type":"ga","price":10.005,"quantity":10}]}' --jar admin --expect 422
npm run verify -- api PATCH /api/v1/admin/events/65f000000000000000000024 '{"tiers":[]}' --jar admin --expect 409
npm run verify -- api POST /api/v1/admin/events/<draftId>/publish --jar admin --expect 422
npm run verify -- api POST /api/v1/admin/events/65f000000000000000000022/publish --jar admin --expect 409
npm run verify -- api PATCH /api/v1/admin/events/<publishedId> '{"pick":true}' --jar admin --expect 200
npm run verify -- api GET /api/v1/admin/events/pick --jar admin --expect 200
npm run verify -- api GET /api/v2/admin/events/pick --jar admin --expect 200
npm run verify -- flow admin-events
npm run verify -- flow events
npm run verify -- flow logging
npm run verify -- map-check
```

`flow admin-events` seeds the same 21 events as `seed-events` first (ids in the events-public feature file; sold-out `...0024` has a tier with 10 sold, cancelled `...0022`, past `...0023`), signs an administrator and a customer in with `sign-in-as`, and drives every route.

## What proves it works

- `flow admin-events`: 55 steps, every one ok (a run of this ticket: passed 55, failed 0). Covers 401 / 403 / CSRF 403 on the writes, the list (12 of 21, counts `{ all: 21, on_sale: 18, draft: 1, past: 1, cancelled: 1 }`, `status=past`, `q=sb19`, 422), create 201, read 200 / 404 / 404, PATCH 200 (flat venue, pesos, status stays draft, `status`/`sold`/`remaining` ignored) and 422 (title 121, category, price 0, 10.005, 6 tiers), 409 (sold tier removal, cancelled), 422 quantity below sold, publish 422 with `problems`, 200, 200 again, 409, 404, the pick (422 on a draft, 200, the old pick cleared, `GET pick` and the public pick show it, unlisted clears it), the six `/api/v2` twins, and no row written in `holds`, `payments`, `bookings`, `enquiries` or `counters`.
- `flow events` (36) and `flow logging` (41) still pass. `map-check` lists the 12 new routes in the map and in a flow.
- The server log has none of the event text typed in the run (title, venue, description, tier names) and no query string; the request line has method, route template, status and duration only.
- Vitest: `src/mods/events/tests/` (`adminAccess`, `createDraft`, `listAdminEvents`, `adminEventValidation`, `prices`, `updateEvent`, `updateTiers`, `publishEvent`, `pick` with 10 simultaneous picks, `editWithHolds` with 20 competing requests, `adminEvent.dto`, `adminEventsLogs`, `event.model`).

## Gotchas

- `flow admin-events` changes the verify database (new drafts, a new pick, one event unlisted), so run `seed-events` again before using the seed by hand.
- The seed's categories (`Rock`, `Jazz`) are not in the fixed list. An event keeps its old category through unrelated edits; setting another value outside the list is 422, and publishing such a draft is refused.
- The PATCH body is the form, not a diff: send `tiers` as the whole list. A tier left out of the list is removed (409 when it has sold or held tickets). Send the tier `id` to keep a tier.
- `goLive` is stored (`"now"` is no date); nothing publishes an event at that time yet.
- Pick rule errors are 422 `errors.pick` (API page v3); the client mock answers 409.
