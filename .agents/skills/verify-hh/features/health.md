# Health check

Tickets: EBS-52 (baseline), EBS-50 (confirmed outside the API prefix). A liveness answer for hosts and for `verify-hh`. It is not versioned.

Routes: `GET /health`

## Sub-features

- `src/core/loaders/app.ts` answers `{ "status": "ok" }` with 200. It does not check the database.

## How to get to it (user POV)

- A host or a person opens `<server>/health`. No sign-in. It is outside `/api`, so the API rate limit does not apply.

## Driving it with verify-hh

```bash
npm run verify -- up
npm run verify -- api GET /health --expect 200
npm run verify -- flow smoke        # step "health"
```

## What proves it works

- `api GET /health` gives `"status": 200` and the body `{ "status": "ok" }`.
- `api GET /api/v1/health` gives `"status": 404`: health is not under the version prefix and is not one of the 41 endpoints.
- `doctor` shows "GET /health says ok" (HTTP 200).

## Gotchas

- The Docker image `HEALTHCHECK` (EBS-106) and the CI job `docker` call `GET /health`, so keep it unversioned, unauthenticated and 200.
- `up` uses this address as the instance `base`, so `doctor` fails "app answers" when `/health` breaks.
