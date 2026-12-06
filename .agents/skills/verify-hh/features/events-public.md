# Public events: model and discovery

Tickets: EBS-58. Anyone (no session) lists, searches and reads events. Read-only: no hold, payment, booking or stock write.

Routes: `GET /api/v1/events`, `GET /api/v1/events/search`, `GET /api/v1/events/pick`, `GET /api/v1/events/:id` (and their `/api/v2` twins)

## Sub-features

- `src/mods/events/` (model, repositories, services, public routes). `events.routes.ts` registers `/search` and `/pick` before `/:id`; the start-up route check fails if the order is wrong.
- Model `events` (ERD v7): embedded `venue {label, name, address, detail, city}` (no `venueId`, no `venues` collection), `tiers[]` (`ga` | `vip` | `enquire`, whole-centavo `priceCentavos`, `quantity` 1 to 100,000, `sold`, `remaining`, sales window, admin `waitlist` boolean), `visibility` public | unlisted, `status` draft | on_sale | cancelled, `pick`, `featured`, `gatesAt`. The model refuses a bad tier type, a price of 0 or with centavo fractions, a quantity out of range, `remaining` above `quantity`, duplicate tier ids, more than 5 tiers and `gatesAt` after `startsAt`. Publish rules stay with EBS-59.
- Public shape (`publicEvent.dto.ts`): flat `venue` (the label), `venueName`, `venueAddress`, `venueDetail`, `city`; `doorsAt` (from `gatesAt`); ISO UTC instants; prices in pesos; `status` is `scheduled` (on sale, not started), `past` (started) or `cancelled`; `pick` is true only while the stored pick is on sale, listed and not started; `soldOut` when every purchasable tier has `remaining` 0; tiers sorted by `sortOrder`; an `enquire` tier is `type: "vip"`, `onRequest: true`, `price: null`, `remaining: null`. Never sent: `sold`, `quantity`, `booked`, `visibility`, the draft / on_sale status, `goLive`, timestamps, `priceCentavos`, `goodToKnow`.
- `GET /events`: array of upcoming listed events (visibility public, status on_sale or cancelled, not started), earliest first, at most 100. Cancelled events stay in with `status: "cancelled"`.
- `GET /events/search`: `?q&when&date&venue&price&category&sort&page`, answer `{ items, page, pageSize: 12, total, totalPages, venues, categories }`. `q` matches title and act names without accents or case. `when`: `any` | `today` | `week` (today + 7 days) | `month` (today + 30) | `date` (with `date=YYYY-MM-DD`); days are Asia/Manila days. `price`: `free` | `under-1000` | `1000-3000` | `3000-plus` on the lowest tier price (no event is free, so `free` is empty; an enquiry-only event matches no band). `sort`: `soonest` | `latest` | `price`. The pick comes first and cancelled events last, whatever the sort. A page past the end gives the last page. `venues` and `categories` list the whole upcoming listed set, whatever the filters. Empty values and the client's `area` are accepted and ignored. A bad `when`, `price`, `sort`, `date` (not a real day) or `page` (not a whole number from 1), or a repeated or over-long text: 422 `{ message, errors }`.
- `GET /events/pick`: `{ event }` or `{ event: null }`. One eligible event (pick true, on_sale, public, not started).
- `GET /events/:id`: a draft is 404, an unlisted event is found by its link, cancelled and past events are returned with their status. A missing or malformed id: 404 `{ message: "Event not found." }`.
- Migration `0005-events-indexes.js`: `{status, visibility, startsAt}`, `{category, startsAt}`, `{venue.city, startsAt}` and a unique partial `{pick: 1}` where `pick` is true (two events can never both be the pick). Listed in `src/core/db/requiredIndexes.ts`.
- `tierAvailability` (`on_sale`, `not_yet`, `ended`, `sold_out`, `on_request`, `event_closed`) is exported by `eventsService` for hold creation (EBS-61).

## How to get to it (user POV)

- Home, the Events page (list, filters, paging), the Pick of the week and an event page (`/events/:id`) call these routes. The client mock still answers them until its wiring card.

## Driving it with verify-hh

```bash
npm run verify -- up
npm run verify -- seed-events
npm run verify -- api GET /api/v1/events --expect 200
npm run verify -- api GET /api/v1/events/search --expect 200
npm run verify -- api GET '/api/v1/events/search?page=2' --expect 200
npm run verify -- api GET '/api/v1/events/search?q=sb19' --expect 200
npm run verify -- api GET '/api/v1/events/search?when=week' --expect 200
npm run verify -- api GET '/api/v1/events/search?price=under-1000&sort=price' --expect 200
npm run verify -- api GET '/api/v1/events/search?q=zzzz' --expect 200
npm run verify -- api GET '/api/v1/events/search?when=soon' --expect 422
npm run verify -- api GET '/api/v1/events/search?date=2026-02-30' --expect 422
npm run verify -- api GET '/api/v1/events/search?page=0' --expect 422
npm run verify -- api GET /api/v1/events/pick --expect 200
npm run verify -- api GET /api/v1/events/65f000000000000000000001 --expect 200
npm run verify -- api GET /api/v1/events/65f000000000000000000020 --expect 200
npm run verify -- api GET /api/v1/events/65f000000000000000000021 --expect 404
npm run verify -- api GET /api/v1/events/not-an-id --expect 404
npm run verify -- api GET /api/v2/events/pick --expect 200
npm run verify -- flow events
npm run verify -- flow logging
npm run verify -- map-check
```

`seed-events` replaces the verify database's events with 21 fixed ones (dates from today, only in the database `hollow-hall-verify`; it refuses any other). Ids end in the number: shows `...0001` to `...000d` (on day 1 to 13, `...0001` is "Parañaque Nights"), pick `...0010` ("Wakas at Simula", act SB19), unlisted `...0020`, draft `...0021`, cancelled `...0022`, past `...0023`, sold out `...0024`, enquiry tier `...0025`, sales windows `...0026`; all start with `65f0` and are 24 hex characters. 18 of them are listed and upcoming.

## What proves it works

- List: `"status": 200`, an array of 18, no draft, unlisted or past id, `startsAt` rising, no `quantity`, `visibility` or `_id`.
- Search: `total` 18, `pageSize` 12, `totalPages` 2, 12 items, the pick first; page 2 has 6 with the cancelled event last; `page=99` gives page 2; `q=sb19` and `q=PARANAQUE` each find one event; `when=week` finds 7; `price=under-1000&sort=price` gives 500, 750 and the cancelled 900 last; `q=zzzz` gives `items: []`, `total: 0`, `totalPages: 1`.
- 422: `errors.when`, `errors.date`, `errors.page`, each with `message`.
- Pick: `{ event }` with `pick: true` and `tiers[0].price` 1500; after the flow un-picks it in the database, `{ event: null }`.
- One event: the listed one has flat `venue*` fields, `doorsAt`, `price` 500; unlisted 200; cancelled `status: "cancelled"`; past `status: "past"`; sold out `soldOut: true` and `remaining: 0`; the enquiry tier is `vip`, `onRequest`, `price: null`; the draft, `000000000000000000000000` and `not-an-id` are 404 `{ message: "Event not found." }`.
- `flow events`: every step ok (36). `flow logging` still passes (this ticket logs nothing new). `map-check` ok with the eight routes mapped and covered.
- Vitest: `src/mods/events/tests/` (`event.model`, `publicEvent.dto`, `availability`, `routes`, `getEvent`, `listUpcoming`, `searchEvents`, `getPick`, `readOnly`) and `src/core/tests/migrations.test.ts` (0005 up and down).

## Gotchas

- The flow's last steps change the database (un-pick), so run `seed-events` again before using the pick by hand.
- `"PANAQUE"` does not match "Parañaque": the accent is removed (ñ becomes n), so the word is `PARANAQUE`.
- Dates in the seed come from today in Manila, so `when=date&date=<day>` needs the Manila date of today + 3 (the flow computes it).
- No photo objects, `goodToKnow` or buyer waitlist: the API sends `photoId` and `photoCredit` only, and `waitlist` is the admin boolean on a tier. TODO(EBS-58): copy policy for `goodToKnow` and photo wiring.
- `/events` stops at 100; search reads at most 1000 upcoming listed events before it filters by text and price.
