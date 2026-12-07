# Skybox enquiries

Tickets: EBS-68. A signed-in buyer asks about an enquiry (Skybox) tier. The enquiry only records the request: it never changes stock and never makes a hold, a booking or a payment, and it promises no 48-hour hold and no price. Not here: the admin reply (`POST /admin/enquiries/:id/replies`), reply e-mail and delivery status (EBS-70), a mailing list for `newsOptIn` (stored as sent, nothing reads it).

Routes: `POST /api/v1/enquiries` (and its `/api/v2` twin)

## Sub-features

- `src/mods/enquiries/` owns the `enquiries` collection (ERD v7). `enquiriesModule` (base `/enquiries`) and `adminEnquiriesModule` (base `/admin/enquiries`, see [admin-enquiries.md](admin-enquiries.md)) are two entries in `src/mods/index.ts`, as in events. Flow: route, controller, `enquiriesService.createEnquiry`, `enquiriesRepository.insertEnquiry`, model.
- The route runs `authenticate` (401 `Sign in required.`), and the CSRF check runs before it for every write (403 `Invalid CSRF token.`).
- Body (what `src/services/enquiries.js` of the client sends): `eventId`, `tierId`, `partySize`, `occasion` (`friends`, `company`, `other`), `company` (optional, at most 80), `mobile` (required), `notes` (optional, at most 500), `newsOptIn` (optional boolean, default `false`). `name`, `email`, `userId`, `status`, `ref`, `replies` and `tierName` in the body are dropped.
- Answer: 201 `{ enquiry: { ref, eventId, tierId, tierName, partySize, occasion, company, mobile, notes, newsOptIn, status: "new", createdAt, name, email, replies: [] } }`. Blank `company` and `notes` are `""` and are not stored. Never sent: `_id`, `userId`.
- Mobile: `09XXXXXXXXX` or `+639XXXXXXXXX`, spaces and dashes allowed, stored and answered as `+639XXXXXXXXX` (`0917 555 0142` is `+639175550142`). Anything else is 422 `errors.mobile`.
- Party size: a whole number from 1 to the tier's `maxParty` (the event model keeps `maxParty` between 1 and 6), or 8 when the tier has no `maxParty` (the client mock's default). Above that: 422 `errors.partySize` `Choose between 1 and N guests.`. A number sent as digits (`"4"`) is accepted; 0 and 1.5 are 422.
- Name and e-mail are copied from the signed-in user when the enquiry is made (`name` is the computed full name, the e-mail lower case), so a later profile change does not rewrite old enquiries.
- Reference `HHE-YYMMDD-NNNN`: the Manila day the enquiry is made (not the event day, not the UTC day), a daily counter of at least 4 digits from `counters` (`_id` `HHE-YYMMDD`), allocated with the atomic `$inc` in the same transaction as the insert (`allocateRef('HHE', session)`). A failed insert gives the number back. `ref` is `immutable` in the model.
- Rate limit (EBS-105): 5 `POST /enquiries` per hour per signed-in account (`ENQUIRY_RATE_LIMIT_MAX`, default 5), keyed by the account and never by the IP. Every request that reaches the limiter counts, a 422 too; a signed-out request is 401 first and costs nothing. The sixth is 429 `{ "message": "Too many enquiries. Try again in an hour." }` with no enquiry written and no `HHE` number used.
- Errors, in this order: 422 from the shape rules (Zod, `{ message: "Check the highlighted fields.", errors }`), 404 `Event not found.` (no such event, a draft, a malformed id), 409 `This ticket type is not taken by enquiry.` (a tier that is missing or not an enquiry tier), 409 with the same text for a cancelled event or one that has started (TODO(EBS-68): the contract has no separate message), then 422 `errors.partySize` above the tier's limit. The client mock checks 404 and 409 first; the client form validates before it sends, so the visible result is the same.
- Unlisted events are found by their id (like the public event page).
- Indexes (migration `0007-enquiries-indexes.js`, listed in `src/core/db/requiredIndexes.ts`): `{ status: 1, createdAt: -1, ref: -1 }` and `{ eventId: 1, tierId: 1 }`. `ref_1` (unique) is from 0001. No TTL: enquiries are kept.
- Stock: the service reads the event and writes one enquiry. It never calls the holds, bookings or payments services (statechart rules 1 and 2 hold because nothing is written to stock).

## How to get to it (user POV)

- A buyer opens an event with a Skybox tier, chooses "Ask about a box", fills the enquiry form (guests, who it is for, company, mobile, notes, news opt-in) and sends it. The client mock (`src/mocks/enquiries.js`) still answers until its wiring card.

## Driving it with verify-hh

```bash
npm run verify -- up
npm run verify -- seed-events
npm run verify -- sign-in-as cust@example.com --jar cust
ENQ=65f000000000000000000025   # the seeded event with a Skybox tier (no maxParty: the limit is 8)
npm run verify -- api POST /api/v1/enquiries '{"eventId":"'$ENQ'","tierId":"skybox","partySize":4,"occasion":"friends","mobile":"0917 555 0142"}' --jar cust --expect 201
npm run verify -- api POST /api/v1/enquiries '{"eventId":"'$ENQ'","tierId":"skybox","partySize":9,"occasion":"friends","mobile":"0917 555 0142"}' --jar cust --expect 422
npm run verify -- api POST /api/v1/enquiries '{"eventId":"'$ENQ'","tierId":"skybox","partySize":4,"occasion":"friends","mobile":"12345"}' --jar cust --expect 422
npm run verify -- api POST /api/v1/enquiries '{"eventId":"'$ENQ'","tierId":"skybox","partySize":4,"occasion":"party","mobile":"0917 555 0142"}' --jar cust --expect 422
npm run verify -- api POST /api/v1/enquiries '{"eventId":"65f0000000000000000000ff","tierId":"skybox","partySize":4,"occasion":"friends","mobile":"0917 555 0142"}' --jar cust --expect 404
npm run verify -- api POST /api/v1/enquiries '{"eventId":"'$ENQ'","tierId":"ga","partySize":4,"occasion":"friends","mobile":"0917 555 0142"}' --jar cust --expect 409
npm run verify -- api POST /api/v1/enquiries '{"eventId":"'$ENQ'","tierId":"skybox","partySize":4,"occasion":"friends","mobile":"0917 555 0142"}' --fresh --jar nobody --expect 401
npm run verify -- api POST /api/v1/enquiries '{"eventId":"'$ENQ'","tierId":"skybox","partySize":4,"occasion":"friends","mobile":"0917 555 0142"}' --jar cust --csrf none --expect 403
npm run verify -- api GET /api/v1/events/$ENQ --expect 200      # before and after: the same tier numbers
npm run verify -- api POST /api/v2/enquiries '{"eventId":"'$ENQ'","tierId":"skybox","partySize":2,"occasion":"other","mobile":"+63 917 555 0142"}' --jar cust --expect 201
npm run verify -- flow enquiries
npm run verify -- flow logging
npm run verify -- map-check
```

`flow enquiries` seeds the 21 events, empties the `enquiries` rows and `HHE-` counters of the verify database (it checks the database name first), signs in a customer, an administrator and a visitor, and drives all three routes and their v2 twins. The saved raw output of a run is in the ticket folder `EBS-68/verify/`.

## What proves it works

- EBS-105 (limit): the verify server sets `ENQUIRY_RATE_LIMIT_MAX` to 10000 (the flow sends more than 5 enquiries from one account), so the 429 is proven by Vitest: `enquiryRateLimit.test.ts` (five 201 then 429 with the plain message and no sixth enquiry or `HHE` number used, per account, signed-out 401 costs nothing, a 422 counts, 8 parallel requests give exactly five 201 and three 429, `captureLogs`). Tests about other rules use `appWithEnquiryLimit(1000)`.

- `flow enquiries`: 39 steps, every one ok (a run of this ticket: passed 39, failed 0). It covers 401 and CSRF 403, 201 with `HHE-<today>-0001` (mobile `+639175550142`, name `Verify User` and e-mail from the session, body `name`, `email`, `userId` and `status` ignored), the next number, party size 8 (the fallback limit) and 9 (422), 0 and 1.5 (422), mobile, occasion, notes and company 422, 404 (unknown, malformed, draft), 409 (GA tier, unknown tier, cancelled event), the event's tier numbers equal before and after, the v2 twin, and no hold, payment or booking written with the counter at 4.
- `npm run verify -- api` run of the commands above: 28 calls, each matched its `--expect`.
- `flow events` (36), `flow admin-events` (55) and `flow logging` (41) still pass. `map-check` lists the six new routes (v1 and v2) in the map and in a flow. `doctor` has a check that the module is mounted and `required indexes present` includes the two new indexes.
- Vitest: `src/mods/enquiries/tests/` (`createEnquiry`, `enquiryValidation`, `enquiryRefs` with 10 parallel requests and a counter at 9999, `noStock`, `enquiry.model`, `enquiryLogSafety` with the `captureLogs` gate), and migration 0007 in `src/core/tests/migrations.test.ts`.

## Gotchas

- The seeded event `...0025` has no `maxParty` on its Skybox tier, so the limit is 8. The event model caps a real `maxParty` at 6.
- `flow enquiries` and `flow admin-events` both empty the enquiry rows and `HHE-` counters of the verify database. References therefore restart at `0001` for the day.
- The reference uses the clock of the API process. Around midnight in Manila (16:00 UTC) the day part changes, and so does the counter.
- A 409 for a cancelled or started event uses the contract text for a wrong tier type. TODO(EBS-68): Kenneth decides whether it gets its own message.
- Each tier's `enquiries` number in the admin event shape is still 0 (TODO(EBS-68) in `adminEvent.dto.ts`, not part of this ticket's acceptance list).
