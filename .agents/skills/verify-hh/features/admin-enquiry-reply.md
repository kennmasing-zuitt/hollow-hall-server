# Admin: enquiry reply e-mail

Tickets: EBS-70. An administrator answers a Skybox enquiry. The reply is saved on the enquiry (`replies[]`) and e-mailed to the address saved on the enquiry with the EBS-72 `sendEmail` helper. Not here: SMS, delivered/opened tracking, a read of replies by the buyer, a separate replies or outbox collection.

Routes: `POST /api/v1/admin/enquiries/:id/replies` (and its `/api/v2` twin). `:id` is the `HHE-` reference. Body `{ message }`. Answer 201 `{ enquiry }`: the admin shape of [admin-enquiries.md](admin-enquiries.md) with the new reply last and `status: "replied"`.

## Sub-features

- Access: `authenticate`, `requireAdmin`, and the global CSRF check. Visitor with a token 401 `Sign in required.`, customer 403 `Administrators only.` (also the buyer of that enquiry), no or wrong `X-CSRF-Token` 403 `Invalid CSRF token.`. No mail and no write in any of these.
- Input: only `message` is read. It is trimmed, then 1 to 2000 characters. A blank, missing or non-text message is 422 `{ message: "Write a reply before you send it.", errors: { message } }`; over 2000 is 422 `Use 2000 characters or fewer.` (the client's texts; `message` is the problem itself, as in the mock). Any other key (`toEmail`, `to`, `by`, `status`, `sentAt`) is dropped: the recipient is always `enquiry.email`. An unknown or malformed reference is 404 `{ message: "Enquiry not found." }`, checked before the text (as the mock does).
- Send flow, no transaction around SMTP: (1) save the reply as `queued` with `sentAt: null` (one conditional `updateOne`, matched count checked); (2) `sendEmail({ template: 'enquiryReply', ... })`; (3) one conditional write ends the entry. Accepted: `deliveryStatus: sent`, `sentAt` = now, and the enquiry `status: replied` in the same update (the only place that sets `replied`). Refused or no answer: `deliveryStatus: failed`, `sentAt` stays `null`, the status stays as it was (never set back to `new`).
- Stored fields of a reply are the ERD's: `message`, `by` (the administrator's full name, computed), `adminUserId` (never returned), `toEmail`, `sentAt`, `deliveryStatus`. No reply `_id`, no new field, no migration.
- E-mail: greeting uses the buyer's current first name (first word of the saved name when the account is gone); subject is `Re: <event title> — <tier name> (<HHE ref>)` (tier name alone when the event is gone). No provider text, recipient or reply text goes to the log (EBS-54).
- Failed send: 502 `{ message: "The reply is saved but the email was not sent. Try again." }` (`EmailNotSentError`, code `EMAIL_NOT_SENT`). `TODO(EBS-70)`: the status of a failed send is open in the ticket; 502 is the default.
- Retry and idempotency: the key is (enquiry, administrator, trimmed text); the client sends no idempotency header. One SMTP attempt per request (bounded by `SMTP_TIMEOUT_MS`), no automatic resend. The same text that `failed` is flipped back to `queued` on its own entry, so a retry adds no second reply. The same text `queued` (in flight, for example a double click) is 409 `This reply is already being sent.`. The same text already `sent` is answered 201 with the current enquiry and sends no second mail. Different wording is a new reply and a new mail; a deliberate second identical reply is not possible.
- Bound: at most `MAX_REPLIES` = 50 replies per enquiry (failed ones included, no TTL); the 51st is 409 `This enquiry has too many replies.` and sends nothing. `TODO(EBS-70)`: default, the ticket leaves the bound open.
- Interrupted or unknown sends: a crash between the SMTP answer and the final write leaves `queued`. At start-up `enquiriesService.recoverQueuedReplies()` (called by `startServer` after the database check and before listening; the API is one process) marks every `queued` reply `failed`. It never resends. A timeout after DATA is recorded as `failed` even if the server kept the mail, so a retry can send that one mail twice.
- No stock, hold, booking or payment is touched (statechart: not involved).

## How to get to it (user POV)

- The organiser opens an enquiry in the Enquiries inbox, writes a reply and presses Send. The buyer gets an e-mail; the enquiry moves to Replied. If the mail server does not accept it, the organiser sees the error and can press Send again with the same text. The client mock (`replyToEnquiry` in `src/mocks/enquiries.js`) still answers until its wiring card.

## Driving it with verify-hh

`up` also starts a mail catcher (`scripts/verify/mailcatcher.mjs`, in the same process group). `mail` shows what it accepted (recipient, subject, a hash and the length of the text, never the text); `mail --clear` forgets; `mail --refuse on|off` makes it refuse recipients (550).

```bash
npm run verify -- up && npm run verify -- doctor
npm run verify -- seed-events
npm run verify -- sign-in-as cust@example.com --jar cust
npm run verify -- sign-in-as admin@example.com --admin --jar admin
# make an enquiry as cust (see skybox-enquiry.md) -> HHE-<YYMMDD>-0001
R=/api/v1/admin/enquiries/HHE-<YYMMDD>-0001/replies
npm run verify -- mail --clear
npm run verify -- api POST $R '{"message":"  We can hold a box.  ","toEmail":"x@example.com"}' --jar admin --expect 201
npm run verify -- mail                                                    # 1 message, to cust@example.com
npm run verify -- api POST $R '{"message":"We can hold a box."}' --jar admin --expect 201   # replay, mail still 1
npm run verify -- api POST $R '{"message":"   "}' --jar admin --expect 422
npm run verify -- api POST $R "{\"message\":\"$(printf 'a%.0s' {1..2001})\"}" --jar admin --expect 422
npm run verify -- api POST /api/v1/admin/enquiries/HHE-000000-0000/replies '{"message":"hi"}' --jar admin --expect 404
npm run verify -- api POST $R '{"message":"hi"}' --jar cust --expect 403
npm run verify -- api POST $R '{"message":"hi"}' --fresh --jar nobody --expect 401
npm run verify -- api POST $R '{"message":"hi"}' --jar admin --csrf none --expect 403
npm run verify -- mail --refuse on
npm run verify -- api POST $R '{"message":"Second note"}' --jar admin --expect 502
npm run verify -- mail --refuse off
npm run verify -- api POST $R '{"message":"Second note"}' --jar admin --expect 201   # same entry, now sent
npm run verify -- api POST /api/v2/admin/enquiries/HHE-<YYMMDD>-0001/replies '{"message":"Via v2"}' --jar admin --expect 201
npm run verify -- flow enquiries && npm run verify -- flow logging && npm run verify -- map-check
```

`<YYMMDD>` is today's date in Manila (`TZ=Asia/Manila date +%y%m%d`).

## What proves it works

- `flow enquiries` (60 steps, all ok; 21 are the replies): 401, 403, CSRF 403, 201 with one sent reply (trimmed, a body `toEmail` ignored), exactly one mail to `verify-cust@example.com` with the reference in the subject, replay 201 with no second mail, 422 (blank, 2001, missing), 404 (unknown, no reference), 502 while the catcher refuses (no provider text), the enquiry still `new` with one `failed` reply and `sentAt: null`, the same text sent on the same entry, the v2 twin, three mails in all, counts `{ all: 4, new: 1, replied: 3 }`.
- `flow logging` passes after it, and the server log has 0 lines with `SENTINEL-REPLY-ebs70` (the reply text of the flow), 0 with the buyer's address; the 2 refused sends are logged without recipient, subject or text.
- Raw output of the `api` and `mail` commands is in the ticket folder `EBS-70/verify/01-api.txt`.
- Vitest, `src/mods/enquiries/tests/`: `replyToEnquiry.test.ts` (mail to the saved address, stored fields, status, timestamps, body override ignored, entry `queued` at the moment of the send, fallbacks), `replyValidation.test.ts`, `replyAccess.test.ts`, `replyFailure.test.ts` (refused, no answer, refused after DATA, retry on the same entry, status stays `new`), `replyIdempotency.test.ts` (two requests at once: one 201 and one 409, replay, other text, cap), `recoverQueued.test.ts`, `replyLogSafety.test.ts`; `src/core/tests/bootstrap.test.ts` (recovery runs after the database check and before listening; a failure stops the start).

## Gotchas

- "Sent" means the SMTP server accepted the message, not that it reached the inbox. SPF and DKIM are still `TODO(EBS-72)`.
- A retry after an unknown outcome (timeout after DATA) can send one mail twice.
- The reply text is plain text; there is no HTML and no attachment.
- `mail` never prints the text of a message. To read it, use the Vitest tests (they have the full text) or a real catcher.
- A failed reply stays on the enquiry for good (no TTL); only the same text retries it.
- Startup recovery scans `enquiries` for `queued` replies once per start; the ERD has no index for it and none is added.
