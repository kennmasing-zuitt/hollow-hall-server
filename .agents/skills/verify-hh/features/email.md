# Email foundation

Tickets: EBS-72. Not a route: the one helper that sends the three product emails (enquiry reply, booking confirmation, password reset). Routes: none. Later tickets (EBS-63, EBS-70, EBS-73) call it. The booking confirmation (EBS-63) is sent after a payment settles: see [Payments](payments.md). The enquiry reply (EBS-70) is the first caller: see [admin-enquiry-reply.md](admin-enquiry-reply.md); verify starts a mail catcher for it (`npm run verify -- mail`).

## Sub-features

- `sendEmail(email)` in `src/mods/email/service/sendEmail.ts`. `email` is a closed union `{ template, to, data }` with the templates `enquiryReply`, `bookingConfirmation`, `passwordReset`. There is no free-form subject or body, and an unknown template throws before anything is sent.
- Result: `{ status: 'sent', messageId }` when the SMTP server accepted the message, `{ status: 'failed', reason: 'rejected' | 'unavailable' }` otherwise. `rejected` is a final 5xx answer. `unavailable` is no connection, timeout, failed login or a 4xx. It never throws provider errors and never returns their text.
- Transport: nodemailer SMTP (`src/mods/email/transport/smtpTransport.ts`), chosen by `EMAIL_TRANSPORT` (only `smtp`). Settings come from `env`: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_TIMEOUT_MS`; sender `EMAIL_FROM` (default `no-reply@mail.hollowhall.masings.com`). A failed send never falls back to another transport.
- Templates (`src/mods/email/templates/`) are plain text. Money is pesos from integer centavos, times are Asia/Manila. The booking confirmation only reads snapshot fields and tells the customer to open My Bookings for the QR: it never contains `HHB1:` or the QR secret.
- Boot check: in production `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS` are required and must not be empty or blank. A missing, empty or invalid setting stops the server with exit code 1 and a message that names the variables only (`src/core/config/utils/reporter.ts`); values are never printed. Outside production the defaults point at a local catcher (`localhost:1025`).
- `npm run email:check` (`src/scripts/checkSmtp.ts`): connects to the configured host and prints `{ "ok": true }` or `{ "ok": false, "code": "<code>" }`. Run it on the production host to prove outbound SMTP is allowed.

## How to get to it (user POV)

- A customer never calls it. They get an email after an enquiry reply, a confirmed booking, or a password-reset request. Locally, run a mail catcher (for example Mailpit on port 1025) and read the mail there.

## Driving it with verify-hh

```bash
npm run test:run -- src/mods/email          # catcher tests: templates, send, failures, log safety, boot check, email:check
npm run verify -- up && npm run verify -- doctor     # server boots with the new settings (NODE_ENV=test defaults)
npm run verify -- api GET /health --expect 200
npm run verify -- flow logging
npm run verify -- map-check
npm run verify -- down
SMTP_HOST=127.0.0.1 SMTP_PORT=1 npm run email:check   # { "ok": false, "code": "..." } and exit 1
```

No endpoint exists, so there is no `api` call for this feature.

## What proves it works

- `src/mods/email/tests/sendEmail.test.ts`: the catcher gets one message with the right `to`, `from` and subject, and the result is `sent`; refused recipient, refused message, stopped server and failed login give `failed` with the right reason and nothing throws.
- `templates.test.ts`: pesos (`150050` is `₱1,500.50`), Asia/Manila date, no `HHB1:` in the booking email, the reset link and "30 minutes".
- `logSafety.test.ts`: sentinels for the SMTP password, user, reset token, QR secret, recipient, first name, server text and reply body never reach the log, on success and on every failure path.
- `envCheck.test.ts`: production without `SMTP_PASS` exits 1 and names it; an empty or blank `SMTP_HOST`, `SMTP_USER` or `SMTP_PASS` does the same; an invalid `SMTP_PORT` exits 1 and the value is not printed.
- `checkSmtp.test.ts`: `ok` against the catcher, a code only against a closed port.

## Gotchas

- "Sent" means the SMTP server accepted the message, not that it reached the inbox.
- SPF and DKIM for `hollowhall.masings.com` are not set up yet (`TODO(EBS-72)`, Kenneth); until then real relays may mark mail as spam.
- Tests start their own catcher on `127.0.0.1` and never use a real address or relay.
- The `email` module has no routes, so it is not in `src/mods/index.ts`.
