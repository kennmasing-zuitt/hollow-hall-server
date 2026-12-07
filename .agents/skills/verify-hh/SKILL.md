---
name: verify-hh
description: 'Drive the Hollow Hall server (Express 5, MongoDB) like a client and capture proof: real HTTP calls against a built server on its own MongoDB replica set, whole API journeys, a route-coverage check. Use before calling any API change done, to reproduce a bug, or to attach evidence to a PR.'
---

# Verify the Hollow Hall server

`npm run verify -- <command>` runs one isolated instance per checkout: a private MongoDB replica set (`rs0`) and the built server (`dist/`), both on free ports, plus headless Chrome (the shared core needs it). Every command prints one JSON object. On failure it has `error` and a `hint` that says what to do. Exit code 1 means a failed command or check.

Read [`features/README.md`](features/README.md) first: it maps every route to its feature file, with the commands that drive it and the result that proves it works.

## Launch

```bash
npm ci                                  # once per checkout
npm run verify -- up --label EBS-52     # build, start mongod (rs0), apply migrations, start server + Chrome; about 10 seconds
```

Ready means `up` printed `"ok": true` with a `base` URL (the server's `/health`). The server runs with `NODE_ENV=test`. Its database is `hollow-hall-verify` in `.verify/mongo/`; `up` starts it empty. `--no-build` reuses `dist/` from the last verify build and keeps that build's revision, so doctor flags a stale build. It refuses when `dist/` changed after that build (for example a later `npm run build`).

Needs: `mongod` 8 (from `MONGOD_BIN`, the `PATH`, or `~/.local/opt/mongodb-*/bin`) and Chrome (from `CHROME_BIN` or `~/.cache/ms-playwright`). Shell values such as `MONGO_URI` or `.env` do not reach the instance.

## Doctor

Run it first whenever anything looks off:

```bash
npm run verify -- doctor
```

It checks: both process groups alive, the server and Chrome answer, the build matches the current files (any edit after `up` makes it fail with "run `down` then `up`"), `dist/` is still the verify build (a later `npm run build` makes it fail), `GET /health` says ok, MongoDB is the primary of replica set `rs0`, no migration is pending and every required index is present (the checks the API makes at start-up), the auth module is mounted, sessions answer (`me` 401 signed out, a write without a CSRF token 403), and the removed routes (`/api/v1/users`, `/api/v1/example`) give 404.

## Drive

```bash
npm run verify -- api GET /health                              # status and JSON body
npm run verify -- api POST /api/v1/auth/register '{"firstName":"A","lastName":"B","email":"a@example.com","password":"Password123!"}' --expect 201
npm run verify -- api GET /api/v1/auth/csrf --fresh --expect 200   # a new cookie jar; the token is shown by length only
npm run verify -- sign-in-as a@example.com [--admin]            # a user and a session in the verify database, the signed cookie in the jar
npm run verify -- api GET /api/v1/auth/me --expect 200          # signed in as that user
npm run verify -- flow --list                                  # smoke, session, signin, reset, profile, logging, events, admin-events, enquiries
npm run verify -- flow session                                 # csrf, me 401, CSRF on writes, foreign origin, sign-in-as, sign-out, v2 twins
npm run verify -- flow signin                                  # register, sign out, sign in (fixation, CSRF renewal), 401 x2, 422, 403 x2, v2 twin
npm run verify -- flow reset                                   # forgot-password 200 x2 (known, unknown), reset 200/400/410/422/403, both browsers signed out, v2 twins
npm run verify -- flow profile                                 # own profile read/update (names, mobile, city, overposting, CSRF, 401), photo 200/422/400 and file checks, v2 twins
npm run verify -- flow events                                  # EBS-58: public events (seed, list, search filters/paging/422, pick, one event, v2 twins, un-pick); seeds itself first
npm run verify -- flow admin-events                           # EBS-59: admin events (401/403/CSRF, list, create, PATCH 200/422/409, publish 422/200/409, pick, v2 twins); seeds itself first
npm run verify -- flow enquiries                              # EBS-68: Skybox enquiries (201 HHE reference, 422, 404, 409, 401, CSRF 403, tier numbers unchanged) and the admin inbox/detail, v2 twins; seeds itself first
npm run verify -- flow bookings                              # EBS-64: booking reads and CSV export (my list/detail with the QR text for the owner only, admin list/detail/export, filters, 404/403/401/422, v2 twins, reads change nothing, no secret in the log); seeds itself first
npm run verify -- flow bookings-cancel                       # EBS-66: customer cancel (owner 200, repeat 409, foreign / admin / unknown 404, 401, 403, pending 409, inside 24 h 409, v2 twin, five at once, stock back once, one refund, no secret in the log); seeds itself first
npm run verify -- flow event-cancel                         # EBS-67: admin event cancel (401, 403 x2, 404 x2, 200 { event, refundedCount }, repeat 409, holds released, stock whole, bookings cancelled with one event_cancelled refund each, publish / PATCH 409, pick cleared, v2 twin, no secret in the log)
npm run verify -- flow smoke                                   # health, lookup, register 201/409/422, removed routes 404
npm run verify -- flow logging                                 # sentinel secrets in URL, headers and body, then reads the server log: none leaked
npm run verify -- map-check                                    # feature map + flows cover every route (no instance needed)
npm run verify -- flow contract                                # EBS-69: the 41 v1 pairs as visitor, customer, other customer, admin and no-CSRF browser; writes contract-matrix.json (fake provider); seeds itself first and cleans up
npm run verify -- contract-check                               # EBS-69: the 41 pairs of endpoints.ts against the saved Confluence page (no instance needed)
```

- `api <METHOD> <path> [json]`: the body is one JSON argument in single quotes. `--expect <status>` makes the command fail (exit 1) on another status.
- `api` keeps a cookie jar per name in `.verify/jar-<name>.json` (`--jar <name>`, `--fresh` starts it over). A write first asks `GET /api/v1/auth/csrf` and sends the token as `X-CSRF-Token`. `--csrf none` sends none, `--csrf stale` sends a token that is not the session's, `--csrf <value>` sends that value. `--origin <url>` sets the Origin header. `--file <field>=<path>[;type=<mime>]` sends a multipart body with that file (path relative to the repo root; fixtures in `scripts/verify/fixtures/`); the evidence keeps the file name, type and size, never the bytes. The CSRF token and the cookie value are never printed or saved to the evidence (length and cookie flags only).
- The server believes `X-Forwarded-Proto: https` (TRUST_PROXY=1), so the Secure cookie is set over local http: `api` sends it on every call.
- `mail [--clear] [--refuse on|off]`: the verify mail catcher that `up` starts (SMTP on a free port, passed to the server as `SMTP_HOST`/`SMTP_PORT`). Shows the accepted messages (recipient, subject, text hash and length, never the text); `--refuse on` makes it answer 550 to every recipient. Used by `flow enquiries` and the reply feature file.
- `sign-in-as <email> [--admin]`: the real route is `POST /api/v1/auth/sign-in` (EBS-51, `flow signin`); this shortcut stays for a user with a role and no password. It writes the user and the session document straight into the verify database and signs the cookie with the verify-only `SESSION_SECRET`.
- A flow runs every step, even after a failure.
- Flows live in `FLOWS` in `scripts/verify/project.mjs`. Each step names the route it covers; map-check uses that. Add a flow or a step there when a card adds a route; don't paste long `api` sequences into PRs.

## Evidence

Files go to `.verify/evidence/<label>/` (git-ignored). `down` keeps them.

- `flow-<name>.json`: every step with the request, the expected and real status, and the body of each failed step.
- `api-calls.jsonl`: one line per `api` call (request, body, status, response).
- Bug fix: the failing output before the fix and the passing output after it, from the same command.
- Paste the JSON results (trimmed) in the PR's Verification section. Say what you did not check.

## Cleanup

```bash
npm run verify -- down --dry-run   # shows what it would stop and delete
npm run verify -- down             # stops only what `up` started (by process group); keeps evidence
```

Never kill mongod, node or Chrome by name: other checkouts and agents run their own. `down` stops the server and its mongod together (one process group). When `up` fails after it started the stack (for example Chrome does not answer), it stops every process group it started before it exits. If `up` itself is killed, `down` still stops the stack. The database folder stays in `.verify/mongo/` until the next `up`.

## Helpers

- `scripts/verify/cli.mjs`, `core.mjs`: shared core (copied unchanged from the Hermes `verify-core` skill, version 1; change it there first). Prettier ignores them.
- `scripts/verify/project.mjs`: this app's layer (build/serve, doctor, `api`, `FLOWS`, `map-check`).
- `scripts/verify/stack.mjs`: the process that `up` starts. It runs mongod, initiates `rs0`, runs `migrate-mongo up`, then runs `node dist/server.js`.
- `scripts/verify/contract-check.mjs`: the page-versus-fixture comparison behind `contract-check` and `contractPage.test.ts`. `scripts/verify/flows/contract.mjs`: `flow contract`.
- `scripts/verify/list-routes.mjs`: prints the mounted routes from the source (`node --import tsx`), for map-check.
- `scripts/verify/db-check.mjs`: asks the verify database for pending migrations and missing required indexes (`node --import tsx`, the same code the API uses at start-up), for doctor.

## Keep it current

A card that adds, moves or removes a route adds or updates its feature file and the row in `features/README.md`, adds a flow step that names the route, and runs `npm run verify -- map-check` (it fails otherwise).
