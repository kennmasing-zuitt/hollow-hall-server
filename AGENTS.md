# Hollow Hall API — Agent Guidelines

These rules apply to this repo (`hollow-hall-server`), the REST API for Hollow Hall, Kenneth Masing's personal event booking project. The client is `hollow-hall-client`; its mock API (`src/mocks/`) is the contract this server must meet.

Hollow Hall is not the group "Event Booking System". Do not copy decisions, code or scope from `event-booking-system-*` repos or the group TSD unless a ticket says so.

## 1. Sources of truth

- **Ticket:** the Jira ticket (project `EBS`) defines scope and acceptance. Do only what it asks.
- **API contract:** the 41 endpoints on the Confluence page "Hollow Hall — REST API endpoints" (space EBS). Paths and response shapes match the client mocks; the two password-recovery routes are new and not in the mocks yet.
- **Data:** the page "ERD — Hollow Hall (MongoDB)", approved by Kenneth on 2026-12-06 (page version 7). Nine collections: `users`, `sessions`, `passwordResets`, `events`, `holds`, `bookings`, `payments`, `enquiries`, `counters`. No `venues`, `tickets`, `cart`, `photos` or `refunds` collection. Never change the approved model or API contract inside a ticket: stop and ask.
- **Plan:** "Hollow Hall — Backend Implementation Plan" and its FEATURE-BE card drafts.
- If the ticket and these pages disagree, follow the ticket, note the conflict in the PR, and do not edit the pages.

## 2. Stack

- Node 22, strict TypeScript, native ESM (`"type": "module"`), NodeNext resolution, `.js` extensions on local imports (type imports too).
- Express 5, Mongoose, Zod, `envalid`, Winston, Helmet, `express-rate-limit`. Vitest + Supertest.
- Read config only through `env` from `src/core/config/env.ts`. No `process.env` in application code.
- Do not add packages unless the ticket needs them; name each new package and why in the PR. No GraphQL, no JWT/bearer auth, no date library.

## 3. Structure

- One folder per domain in `src/mods/<domain>/`: `index.ts` (the `AppModule`), `db/` (model, types, `repository/`), `service/`, `rest/v1/` (`dto/`, `controllers/`, `*.routes.ts`), `rest/routes/paths.ts`, `tests/`. Follow the existing one-operation-per-file pattern.
- Flow: route → controller → service → repository → model. Controllers handle HTTP and DTOs only. Services hold business rules. Repositories hold every database call and accept a transaction session.
- One source of truth per concern: Mongoose schema = storage shape, Zod = input rules, DTO = public shape. Infer storage types from the schema; never return a raw document.
- Register modules in `src/mods/index.ts`. Admin routes live in the owning domain (for example `events` exports public and admin routers sharing one service).
- Cross-domain calls go through the other module's service exports, never its repository.
- Keep files focused. About 150 lines per file is a signal to split by responsibility, not a hard cap. Do not flatten folders to save depth.

## 4. Business rules (settled; do not reopen)

- **Money:** store whole centavos as integers (`priceCentavos`, `unitPriceCentavos`, `totalCentavos`, `amountCentavos`). The API takes and returns pesos; convert at the boundary and reject fractional centavos with 422. Never round silently.
- **Orders:** 1–6 tickets per hold/booking in total across all tier lines. Below 1 or above 6 is 422 on create and update, and is checked again before payment.
- **No free events:** a tier price of 0, or publishing an event with one, is 422.
- **Retention:** bookings and payments are never deleted and have no TTL.
- **Time:** store instants in UTC. Anything shown or compared as a calendar day uses `Asia/Manila`, as the client does.
- **Venue** is one embedded object on the event, `venue {label, name, address, detail, city}`, frozen into booking snapshots. The API keeps the flat client fields (`venue`, `venueName`, `venueAddress`, `venueDetail`, `city`).
- **Users:** `firstName` and `lastName` are both required (trimmed, 1–50); `name` is computed, never stored. The password is stored as private `passwordHash` (request field `password`, 8–72 bytes). Mobile is stored as `+639XXXXXXXXX`. City is stored in `users.address.city` and returned as flat `city`.
- **References:** `HHB-` (bookings), `HHE-` (enquiries), `HHP-` (payments) + `YYMMDD` (date made, Asia/Manila) + a daily counter of at least 4 digits, from the `counters` collection with an atomic `$inc` in the same transaction. References never change.
- **Ticket QR:** `bookings.qrSecret` is a private 6-character code made at confirmation; the QR text `HHB1:<ref>.<qrSecret>` goes only to the booking owner, never into lists, CSV, logs or emails.
- **Field limits:** follow the ERD's field rules (e.g. email ≤254, title 1–120, description ≤200, 1–5 tiers, quantity 1–100,000).
- **Payments:** PayMongo in test mode. Stripe test mode only if a needed PayMongo test capability is proven missing (record it first). **Recorded 2026-12-07 (EBS-63):** PayMongo has paused new sign-ups, so no PayMongo test keys exist; Stripe test mode (cards, PHP) is the active provider until PayMongo grants an account. GCash and Maya stay in the code and the fake provider; the client shows them disabled with "Coming soon". Stripe test keys live outside the repo in `~/.config/hollow-hall/stripe-test.env` (sandbox, expires 2026-12-14); never print, log or commit them. Never real money. Save the payment intent before calling the provider, never call a provider inside a MongoDB transaction, and leave unknown outcomes as `processing` until reconciled.
- **Email (MVP: enquiry reply, booking confirmation, password reset only):** plain SMTP via `nodemailer`, settings from `.env`, sender `no-reply@hollowhall.masings.com`. "Sent" means the SMTP server accepted it. Tests use a fake transport or a mail catcher, never a real address.
- **Password reset:** one-time link valid 30 minutes (`passwordResets`, hashed token, TTL), link `/reset-password#token=…`, the token comes back in the POST body. A reset ends every session of the user. Forgot-password gives the same answer for unknown emails. Errors 400 / 410 / 422; limits 3 per email per hour and 10 per IP per hour.

## 5. Sessions, CSRF and access

- Sign-in is a cookie session: `express-session` + `connect-mongo` (library-owned `sessions` collection), 7-day cookie, httpOnly, Secure, SameSite=Lax. No JWT, no tokens in `localStorage`.
- Regenerate the session on sign-in and register; destroy it on sign-out.
- CSRF: token from `GET /auth/csrf`, kept in the session, required as `X-CSRF-Token` on every POST/PUT/PATCH/DELETE, auth routes included.
- Roles are `customer` and `admin`. Check them on the server (`authenticate`, `requireAdmin`). A customer can read or change only their own profile, holds, bookings and enquiries.
- CORS: credentialed, trusted origins only, `X-CSRF-Token` allowed.
- Rate-limit sign-in, lookup, register and other abuse-prone routes with the existing limiter.

## 6. Data integrity

- Validate every input with Zod. Never pass client filters or update operators straight to MongoDB.
- Stock, holds, payments and refunds change with atomic conditional writes; check the matched/modified count. Use transactions for multi-document rules (transactions need a replica set; EBS-52 sets it up in CI, EBS-53 for tests).
- Paginate unbounded lists. Add indexes for real query patterns, not every field.
- Hold expiry must release stock exactly once, also after a restart; the expiry timer runs in the API process. Ended holds get `endedAt` and a TTL index deletes them 30 days later; TTL never returns stock.
- Every schema or index change ships a numbered `migrate-mongo` script (set up in EBS-53) that runs before the app starts. Running seed/reset against anything but a local or test database needs the ticket to say so.

## 7. Errors and logging

- Use `AppError` subclasses with stable codes. Validation failures are 422 in the shape the client mocks expect (`{ message }` / `{ errors }`); follow EBS-52 once it lands.
- Never send stack traces, raw database errors or provider errors to the client.
- Never log passwords, cookies, session IDs, CSRF tokens, provider keys or full request bodies. Personal data in logs goes through the redaction helper once it exists.
- Use async bcrypt; no sync file access or heavy CPU work in request handlers.

## 8. Code quality

- No `any`; use `unknown` and narrow. Explicit return types on exported services and controllers.
- Complete code only: no placeholders, no unrelated refactors, no formatting churn.
- When something must wait for Kenneth, use the simplest safe default, mark it `TODO(EBS-<n>):`, and list it under "Known gaps" in the PR.

## 9. Tests and checks

- Every behaviour change gets tests in the module's `tests/` folder, including the failure path. Concurrency rules (stock, single-use payment, refund retry) get a test that runs competing requests.
- Tests use a disposable database whose name contains `test` (guard in `src/tests/setup.ts`). Never point tests at a development or shared database.
- Before pushing, all must pass: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test:run`, `npm run build`.
- `npm run verify` (verify-hh, added in EBS-52): every ticket that adds or changes an endpoint updates its feature file in `.agents/skills/verify-hh/features/`, drives each changed route with `npm run verify -- api <METHOD> <path> [json] --expect <status>` (success and the main failure cases), runs `map-check`, and pastes the commands and results in the PR's Verification section.
- Report only checks you actually ran. Say what was skipped and why.

## 10. Git and PRs

- Branch from the latest `origin/main`, named `ebs-<n>-<short-slug>`.
- Commit messages and PR titles use Conventional Commits and end with the key, e.g. `feat(auth): cookie sign-in (EBS-51)`. release-please reads them.
- PR body headings: Why / What changed / Scope / Tradeoffs / Blast Radius / Verification / Known gaps. Verification lists each acceptance criterion with one line of evidence.
- Never push to `main`, merge, force-push, change repo settings, or edit this file inside a feature ticket. Kenneth or the lead merges.
- Never print secrets. Check that a variable is set; do not echo its value.
