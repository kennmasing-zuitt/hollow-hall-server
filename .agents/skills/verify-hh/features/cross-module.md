# Cross-module contracts, security and concurrency

Ticket: EBS-69 (FEATURE-BE-020). Verification only: no route is added or changed. This file says how the whole API is checked against the Confluence page "Hollow Hall — REST API endpoints" (page 28934155, version 5), and where each acceptance criterion is proved.

Routes: none (the 41 v1 pairs and their `/api/v2` twins are in the table of the [feature map](README.md); `GET /health` is [its own feature](health.md)).

## Sub-features

- Endpoint inventory: `src/tests/integration/contract/endpoints.ts` lists the 41 method/path pairs with access and success status. `endpointInventory.test.ts` compares it with the mounted routes (`resolveMounts`), and every v1 pair must have a v2 twin.
- Page comparison: `src/tests/integration/contract/endpoints-page.html` is a saved extract of the page tables. `npm run verify -- contract-check` and `contractPage.test.ts` diff it with `endpoints.ts` in both directions, with no network.
- Access and CSRF matrices over all 41 pairs: `accessMatrix.test.ts` (401, 403, owner 404) and `csrfMatrix.test.ts` (no token, wrong token, no session: 403 and no data change). `successMatrix.test.ts` makes one success call per pair with the page's status and keys.
- Versions, cookie and CORS: `versioningCors.test.ts` (client base URL `/api/v1`, v2 fallback, unsupported versions, `hh.sid` flags, preflight, foreign origin, `/health`).
- Journeys: `passwordResetJourney.test.ts`, `emailJourneys.test.ts` (real SMTP catcher), `stockRaces.test.ts`, `recovery.test.ts` (restart and unreliable provider notices), `securityLogsCsv.test.ts` (real log format, CSV formulas), `businessRules.test.ts` (1-6 tickets, zero price, centavos, retention, reply status).
- Shared setup: `src/tests/integration/world.ts` (users, event, a request with a fresh row for each of the 41 pairs).
- Verify flow `contract`: the 41 pairs as visitor, customer, other customer, admin and a browser with no CSRF token, against the built server; writes `contract-matrix.json`.
- Real provider: `flow stripe-proof` (opt-in, `up --provider stripe`): one payment and one refund in Stripe test mode, the refund started by `POST /bookings/:id/cancel`.

## How to get to it (user POV)

- Nobody calls this as a user. A reviewer or the lead runs the commands below; the PR's Verification section lists what they returned.

## Driving it with verify-hh

```bash
npm run verify -- contract-check                       # 41 = 41 against the saved page (no instance needed)
npm run verify -- map-check                            # no route added: still green
npm run verify -- up
npm run verify -- flow contract                        # 41 pairs x 5 actors; matrix in the evidence folder
npm run verify -- api GET /api/v3/events --expect 404
npm run verify -- api GET /api/v2/events --expect 200
npm run verify -- api GET /api/v1/auth/me --expect 401
npm run verify -- api POST /api/v1/auth/sign-out '{}' --csrf none --expect 403
npm run verify -- api GET /api/v1/admin/bookings --expect 401
npm run verify -- down
npx vitest run src/tests/integration                   # all the integration files (about 3 minutes)
```

Other flows are the regression set: smoke, session, signin, reset, profile, logging, events, admin-events, enquiries, holds, hold-expiry, payments, refunds, bookings, bookings-cancel, event-cancel.

## What proves it works

- `contract-check` prints `"ok": true, "page": 41, "fixture": 41`; `contractPage.test.ts` also proves it fails for a route missing on either side, a different access and a different success status.
- `flow contract` passes 44 steps (setup, 41 pairs, coverage of `endpoints.ts`, cleanup) and `contract-matrix.json` has `rows: 41` with every cell `ok`.
- Each acceptance criterion of EBS-69 maps to a test file in the PR's Verification section; `npx vitest run src/tests/integration` is green.

## Gotchas

- The page lists paths without `/api/v1`; the client adds it from `VITE_API_URL`. The fixture keeps the page's form and `urlOf` adds the prefix.
- `api POST ... sign-out` fetches a CSRF token unless `--csrf none`, so the no-token case needs that flag.
- A refund scan may send one attempt twice (two scans at once). Both calls carry the same idempotency key, so the provider makes one refund. The tests count provider refunds and distinct keys, not calls.
- `flow contract` signs in as `contract-*@example.com` users and removes them, its holds, payments, bookings, enquiries, reset links and the photo file at the end, because `flow profile` and `flow events` expect those to be empty.
- Refresh `endpoints-page.html` from Confluence when the page version changes; never edit it to make a check pass.
- PayMongo has no test account (recorded EBS-63): the only real-provider proof is Stripe test mode, and the sandbox expires 2026-12-14.
