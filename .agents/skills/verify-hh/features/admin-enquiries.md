# Admin: enquiry inbox and detail

Tickets: EBS-68. Administrators list and read Skybox enquiries. Customers and visitors cannot, not even for their own enquiry. Reads only. Not here: the reply route, reply e-mail and delivery status ([admin-enquiry-reply.md](admin-enquiry-reply.md), EBS-70), a read by the buyer (`GET /enquiries` does not exist in the 41 endpoints).

Routes: `GET /api/v1/admin/enquiries`, `GET /api/v1/admin/enquiries/:id` (and their `/api/v2` twins). `:id` is the `HHE-` reference.

## Sub-features

- `adminEnquiriesModule` (base `/admin/enquiries`) in `src/mods/enquiries/index.ts`; the router runs `authenticate` then `requireAdmin` (401 `Sign in required.`, 403 `Administrators only.`). It shares `enquiriesService` and the repository with `POST /enquiries`.
- `GET /admin/enquiries?status=&page=`: `{ items, page, pageSize: 12, total, totalPages, counts: { all, new, replied } }`. `status` is `new` or `replied` (empty means all); anything else, or a `page` that is not a whole number from 1 up, is 422 `{ message, errors }`. A page past the end gives the last page, as the client mock does. `counts` always cover every enquiry, whatever the filter says (one `$group` aggregate). Order: `createdAt` newest first, then the larger `ref` first when the times are equal, so the order never jumps between requests (index `{ status, createdAt, ref }`).
- Each item is the enquiry shape of [skybox-enquiry.md](skybox-enquiry.md) plus `event: { id, title, startsAt, venue }` (`venue` is the venue label). The events of a page are read with one query through `eventsService.eventSummaries`; an event that no longer exists gives `{ id, title: "", startsAt: null, venue: "" }`, as the mock does.
- `replies` are projected to `{ message, sentAt, by, toEmail, deliveryStatus }` (`sentAt` is `null` until the SMTP server accepted the mail). This feature only reads them (EBS-70 writes them); the buyer's `POST` answer always has `replies: []`. Never sent: `_id`, `userId`, `adminUserId`.
- `GET /admin/enquiries/:id`: 200 `{ enquiry }` with the same admin shape. An unknown reference, or text that is not `HHE-<6 digits>-<4 or more digits>`, is 404 `{ message: "Enquiry not found." }`.
- A `status[$ne]=new` style key in the query is not the `status` filter, so nothing is filtered and no operator reaches MongoDB (the filter is built from a checked value).

## How to get to it (user POV)

- The organiser opens the Enquiries inbox, filters New or Replied, pages through, and opens one enquiry. The client mock (`src/mocks/enquiries.js`) still answers until its wiring card.

## Driving it with verify-hh

```bash
npm run verify -- up
npm run verify -- seed-events
npm run verify -- sign-in-as cust@example.com --jar cust
npm run verify -- sign-in-as admin@example.com --admin --jar admin
# make two enquiries first (see skybox-enquiry.md), then:
npm run verify -- api GET /api/v1/admin/enquiries --jar admin --expect 200
npm run verify -- api GET '/api/v1/admin/enquiries?status=new&page=1' --jar admin --expect 200
npm run verify -- api GET '/api/v1/admin/enquiries?status=replied' --jar admin --expect 200
npm run verify -- api GET '/api/v1/admin/enquiries?status=bogus' --jar admin --expect 422
npm run verify -- api GET /api/v1/admin/enquiries --jar cust --expect 403
npm run verify -- api GET /api/v1/admin/enquiries --fresh --jar nobody --expect 401
npm run verify -- api GET /api/v1/admin/enquiries/HHE-<YYMMDD>-0001 --jar admin --expect 200
npm run verify -- api GET /api/v1/admin/enquiries/HHE-000000-0000 --jar admin --expect 404
npm run verify -- api GET /api/v1/admin/enquiries/nope --jar admin --expect 404
npm run verify -- api GET /api/v1/admin/enquiries/HHE-<YYMMDD>-0001 --jar cust --expect 403
npm run verify -- api GET /api/v2/admin/enquiries --jar admin --expect 200
npm run verify -- api GET /api/v2/admin/enquiries/HHE-<YYMMDD>-0001 --jar admin --expect 200
npm run verify -- flow enquiries
```

`<YYMMDD>` is today's date in Manila (`TZ=Asia/Manila date +%y%m%d`).

## What proves it works

- `flow enquiries` (39 steps, all ok) covers the inbox: 401, 403, 200 with 3 items newest first, `counts` `{ all: 3, new: 3, replied: 0 }`, the event joined in, `status=new`, `status=replied` (no items, counts unchanged), `page=99` clamped, `status=bogus` and `page=0` 422, detail 200 / 404 / 404 / 403 / 401, and the two v2 reads.
- Raw output of the `api` commands (all matched `--expect`) is saved in the ticket folder `EBS-68/verify/01-api.txt`.
- Vitest: `src/mods/enquiries/tests/adminEnquiries.test.ts` (tie of equal times, status filter and counts, page 2 and clamped page, empty inbox, 422 table, blanks for a missing event, replies projection from an inserted fixture, 404 table, 403 and 401), `enquiry.model.test.ts` (indexes) and `enquiryLogSafety.test.ts`.

## Gotchas

- A reply (EBS-70) moves the enquiry to `replied`. `flow enquiries` checks the inbox read with `replied: 0` first, then replies and checks `replied: 3` at the end. Tests of this file insert replied enquiries with the fixture.
- Unfiltered inbox reads use the ERD's indexes only (no extra `{ createdAt, ref }` index): the ERD is approved as it is.
