# Payments: options, start, settle

Tickets: EBS-63. A signed-in buyer pays for their own hold with a test payment provider. The server saves the attempt first, asks the provider, and only a verified provider answer turns the hold into one confirmed booking and sends one confirmation e-mail. Not here: reading bookings (EBS-64), cancel (EBS-66, EBS-67); sending and retrying refunds is [admin-refunds.md](admin-refunds.md) (EBS-65).

Routes: `GET /api/v1/holds/:id/payment-options`, `POST /api/v1/holds/:id/payments`, `GET /api/v1/payments/:id` (and their `/api/v2` twins)

## Sub-features

- `src/mods/payments/` (`paymentsModule`, base path empty: the routes sit under `/holds/:id/...` and `/payments/:id`, and holds already owns `/holds`). Flow: route (`authenticate` on each route) -> controller (HTTP and DTO only) -> `paymentsService` -> `paymentsRepository` / provider. CSRF is global: every POST needs `X-CSRF-Token` (403), no session is 401.
- Provider port (`provider/provider.types.ts`): `capabilities`, `createPayment`, `retrieve`, `findByKey`, `cancel`, `refund`, `retrieveRefund` (EBS-65). `PAYMENT_PROVIDER=stripe` (the active provider, EBS-63 R2: Stripe TEST mode, cards only, PHP; `STRIPE_SECRET_KEY` must start `sk_test_`, `rk_test_` or `rkcs_test_`, any `_live_` key stops start-up; `provider/stripe.ts` + `stripe.map.ts`, plain `fetch`; automatic payment methods with redirects off; a total below Stripe's minimum (about PHP 32) is 422 `{ errors: { amount } }` and the attempt is saved `failed` / `amount_too_small`), `PAYMENT_PROVIDER=paymongo` (kept for when an account exists; default in production; `PAYMONGO_SECRET_KEY` must start `sk_test_`, `PAYMONGO_PUBLIC_KEY` `pk_test_`: a live key stops start-up) or `fake` (local double, refused in production; the verify server uses it with `FAKE_PAYMENT_METHODS=card,gcash`). No key means 503 `Payments are not available right now.` and nothing is charged.
- `GET .../payment-options` -> `{ provider, providerLabel, testMode, methods }`, the methods from the provider's own configuration (cached 10 minutes), not a constant. Someone else's hold or none is 404.
- `POST .../payments` body `{ method: "card"|"gcash"|"maya", token?, newsOptIn?, simulate? }`. Card needs a provider token (`tok_...` / `pm_...`). Any other field (a card number, `cvc`) is 422 and its value is not echoed. `newsOptIn` and `simulate` are accepted and ignored. Order of the answers, as the client mock: 404, 409 paid, 410 ended / overdue, 422 qty (1 to 6, total equals the lines), 409 in progress, 422 method, 422 token. 201 `{ payment }` (pesos, `processing`), plus `nextAction { type: "redirect", url }` only when the provider sends the buyer elsewhere (e-wallet). Optional `Idempotency-Key`: same user and key is 200 with the same payment; the key on another hold is 409.
- Start is three short steps. Transaction 1: owned, active, before `expiresAt`, amount from the hold, no attempt in flight, the hold written (`touchActive`, so an expiry that commits first makes this run again and answer 410), the payment inserted `processing` with an HHP reference. Then the provider is called with no transaction open. Then the provider id is saved. A provider that does not answer leaves the attempt `processing`; a refused request ends it `failed`.
- `GET /payments/:id` -> `{ payment: { id, method, status, amount, ref, failureCode?, bookingRef? } }`. While `processing` it asks the provider (at most once per 5 seconds per payment) and settles from that read. The reconcile timer (`PAYMENT_RECONCILE_INTERVAL_SECONDS`, default 30) does the same for attempts nobody polls, fails an attempt that never reached the provider (`not_started`), and, 15 minutes after the hold ended, asks the provider to cancel. No webhook (not in the 41 endpoints).
- `settleFromProvider` is the only way to `succeeded` or `failed`. Succeeded, amount and currency match, hold active: payment succeeded + hold paid + stock sold + confirmed booking (qrSecret made once, e-mail `queued`), in one transaction. Hold ended or changed: payment succeeded + a `failed` booking with a `pending` refund (`late_payment`), no stock, no QR, no e-mail (sending it is [admin-refunds.md](admin-refunds.md), EBS-65). Amount or currency differs: payment `failed` (`amount_mismatch`) + the same refund intent. Provider failure: payment `failed`, no refund (nothing was taken).
- After the commit only the winner sends the e-mail (`bookingConfirmation`: reference, event, every line, total, `Your ticket: <CLIENT_URL>/bookings/<ref>`; never `HHB1:` or the code). `confirmationEmail` is `queued`, then `sent` (with `sentAt`) when SMTP accepted it or `failed`; a failure never reverses the booking. A crash before the send leaves `queued` (no resend).
- Payment lease (Kenneth, 3A): the expiry timer and DELETE skip a hold whose attempt is `processing` until `expiresAt` + 15 minutes; PUT on it is 409 `A payment for this hold is in progress.`. After that the hold may end, and a success that still arrives is a late payment.
- Migration `0008-payments-indexes.js`: `holdId_1_createdAt_-1`, unique partial `provider_1_providerPaymentId_1`, unique partial `userId_1_idempotencyKey_1`, `status_1_updatedAt_1`. No TTL: payments are never deleted.

## How to get to it (user POV)

- Checkout asks for the ways to pay, the buyer picks one (card through the provider's own script, which gives the token), the client posts the payment and then polls `GET /payments/:id` until `succeeded` (then opens the booking by `bookingRef`) or `failed` (shows `failureCode`). The client mock (`src/mocks/payments.js`) still answers until its wiring card.

## Driving it with verify-hh

```bash
npm run verify -- up --label EBS-63
npm run verify -- seed-events --holds
npm run verify -- sign-in-as cust@example.com --jar cust
npm run verify -- sign-in-as other@example.com --jar other
H=65f000000000000000000027
npm run verify -- api POST /api/v1/holds '{"eventId":"'$H'","tierId":"ga","qty":2}' --jar cust --expect 201   # hold id -> <hold>
npm run verify -- api GET /api/v1/holds/<hold>/payment-options --jar cust --expect 200      # --jar other --expect 404
npm run verify -- api POST /api/v1/holds/<hold>/payments '{"method":"card","token":"tok_test_ok_1"}' --jar cust --expect 201
npm run verify -- api POST /api/v1/holds/<hold>/payments '{"method":"card","token":"tok_test_ok_1"}' --jar cust --expect 409
npm run verify -- api POST /api/v1/holds/<hold>/payments '{"method":"maya"}' --jar cust --expect 422   # card and gcash only
npm run verify -- api POST /api/v1/holds/<hold>/payments '{"method":"card"}' --jar cust --expect 422
npm run verify -- api POST /api/v1/holds/<hold>/payments '{"method":"card","token":"tok_test_ok_1"}' --jar cust --csrf none --expect 403
npm run verify -- api GET /api/v1/payments/<payment> --jar cust --expect 200   # succeeded + bookingRef; --jar other --expect 404
npm run verify -- mail                       # one e-mail, hasQrText false
npm run verify -- flow payments && npm run verify -- flow holds && npm run verify -- flow hold-expiry && npm run verify -- flow logging
npm run verify -- map-check
```

Tokens of the fake provider: `tok_test_ok_*` succeeds, `tok_test_declined_*` fails `card_declined`, `tok_test_nofunds_*` fails `insufficient_funds`, `tok_test_pending_*` never ends. An e-wallet succeeds on the first read. `npm run payments:proof -- --out <file>` runs one PayMongo test payment and one test refund against the real test API; it refuses to run without test keys.

Stripe test mode (EBS-63 R2, calls the real Stripe test API; never real money): `npm run verify -- up --provider stripe` reads `STRIPE_SECRET_KEY` from `~/.config/hollow-hall/stripe-test.env` (or `STRIPE_ENV_FILE`), checks presence and prefix only, starts the server with `PAYMENT_PROVIDER=stripe` and 5 s reconcile timers, and records `provider` in `.verify/server.json` (never the key). `doctor` then asks Stripe (HTTP 200 on a read). Tokens are Stripe's test payment methods: `pm_card_visa` succeeds, `pm_card_chargeDeclined` fails `card_declined`. `flow stripe-proof` is opt-in (not in any tour, refuses to run on the fake server) and saves `stripe-proof.json` in the evidence folder:

```bash
npm run verify -- up --provider stripe
npm run verify -- doctor                      # payment provider is Stripe (HTTP 200)
npm run verify -- flow stripe-proof           # 21 steps; evidence/<label>/stripe-proof.json
npm run verify -- seed-events --holds && npm run verify -- sign-in-as cust@example.com --jar cust
npm run verify -- api GET /api/v1/holds/<hold>/payment-options --jar cust --expect 200      # stripe, Stripe, testMode, [card]
npm run verify -- api POST /api/v1/holds/<hold>/payments '{"method":"gcash"}' --jar cust --expect 422
npm run verify -- api POST /api/v1/holds/<hold>/payments '{"method":"card","token":"pm_card_visa"}' --jar cust --expect 201
npm run verify -- api GET /api/v1/payments/<payment> --jar cust --expect 200               # succeeded + bookingRef
```

`flow payments` seeds the events and `Verify Holds`, empties holds, payments, bookings and counters (it checks the database name), signs in two customers, makes holds through the API and drives the three routes and their v2 twins. Its last step removes what it made, because other flows check that none exists. The saved raw output of a run is in the ticket folder `EBS-63/verify/`.

## What proves it works

- `flow payments`: 58 steps, every one ok: options (200, 404 other / missing / malformed, 401, v2), refused starts (403, 401, 404, 422 maya, 422 unknown method, 422 no token, 422 card fields not echoed, 422 blank key) with no payment written, start 201 (`simulate` ignored), 409 twice and 409 paid, PUT 409 and DELETE 204 keep the hold while a payment is in progress, settle through GET (succeeded + `HHB-` reference, again the same, v2 twin), one confirmed booking (hold paid, 300000 centavos, private code made, payment verified) and one e-mail without `HHB1:`, declined card (`failed` + `card_declined`, then a good card on the same hold), a payment that never ends (still `processing`), GCash with `nextAction`, Idempotency-Key (201 then 200), released hold 410, three bookings and three e-mails, stock conserved, and five log checks (no token, card number, ticket code, cookie / CSRF token or `HHB1:` in the server log).
- `npm run verify -- api`: 30 calls, each matched its `--expect` (`EBS-63/verify/api-payments.txt`); GA `remaining` 100 -> 95 (2 sold, 3 held).
- `flow holds` (61), `flow hold-expiry` (16), `flow logging` (41), `flow smoke` (20), `flow events` (36), `flow admin-events` (55) and `flow enquiries` (60) still pass.
- Vitest: `src/mods/payments/tests/` (`startPayment`, `settlePayment`, `confirmation` with the SMTP catcher, `statechart` rules 1 to 6 and the lease with competing requests, `reconcile`, `reconcileTimer`, `paymongo` against a local fetch stub, `paymentConfig` (live keys refused), `paymentsCsrf`, `paymentLogSafety` (captureLogs), `paymentProof`, `payment.dto`, `payment.model`), `src/mods/bookings/tests/recordLatePayment.test.ts`, `src/core/tests/migrations.test.ts` (0008).
- `flow stripe-proof` (21 steps, all ok; AC3, AC4, AC9): the server runs with Stripe and Stripe accepts the key; options are `{ provider: 'stripe', providerLabel: 'Stripe', testMode: true, methods: ['card'] }`; GCash 422; a PHP 10 hold 422 `errors.amount` with a `failed` / `amount_too_small` attempt and the hold still active; `pm_card_chargeDeclined` 201 `failed` / `card_declined`; `pm_card_visa` 201 `processing`, then `succeeded` with one `HHB-` booking; Stripe's own read of the intent says `succeeded`, our amount in centavos, `php` and our `HHP-` reference; our database has payment `stripe` / `pi_...` / 150000 / PHP, hold `paid`, one confirmed booking, GA 100 -> 99. The refund half is in [admin-refunds.md](admin-refunds.md). No Stripe key (prefix + body) in the flow output or the server log.
- Stripe-mode `npm run verify -- api`: 10 calls, each matched its `--expect` (`EBS-63R2/verify/api-stripe.txt`). The below-minimum 422 is driven by the flow only (the fixture tiers start at PHP 999).

## Gotchas

- PayMongo has paused new sign-ups, so there is no PayMongo test key: that adapter is proven only against a local stub and its capability check (GCash, Maya, card) and test payment are NOT done (`npm run payments:proof` needs `PAYMONGO_SECRET_KEY` and `PAYMONGO_PUBLIC_KEY`). TODO(EBS-63). Stripe test mode is the active provider; GCash and Maya are refused while it is (cards only).
- Stripe sandbox facts (probe 2026-12-07): US account, PHP accepted, smallest amount about PHP 32 (US$0.50), `payment_method_types` is refused (hence automatic payment methods with redirects off), the key is a restricted sandbox key (`rkcs_test_`), there is no Dashboard (evidence is API reads), and the sandbox ends 2026-12-14. Stripe cannot find an intent by our key, so `findByKey` is null; the intent id is saved (`onIntent`) before the confirm call that charges.
- `onIntent` throws when the save of the provider id matches nothing (the attempt is no longer `processing`, or already has an id), so the provider stops before it charges.
- `up --provider stripe` passes the key to the server through its environment only; do not copy it into the repo, the PR or an evidence file. `flow stripe-proof` writes shortened ids (`pi_3Ujsy...nfen`).
- A manual run leaves holds, payments, bookings and counters in the verify database. Run `flow payments` (it empties them) before `flow admin-events`, which checks that none exists.
- The verify server sets the reconcile timer to 300 seconds, so it never settles an attempt behind a flow's back.
- `touchActive` writes `holdMinutes` +1 and then -1 in the payment-start transaction: the stored hold is the same after the commit, and the write conflict with an expiry or DELETE is real (a no-op update conflicts with nothing).
- A late payment shows as `succeeded` with the `bookingRef` of a `failed` booking that carries the refund intent; EBS-64 shows it, EBS-65 sends the refund ([admin-refunds.md](admin-refunds.md)).
