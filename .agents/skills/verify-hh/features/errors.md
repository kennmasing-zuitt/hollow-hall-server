# Errors and removed routes

Tickets: EBS-52, EBS-50 (unsupported version). Not a route: the one error shape every route shares, and the routes that no longer exist. Routes: none (a flow covers it).

## Sub-features

- `src/core/middleware/errorHandler.ts`: every error leaves as `{ "message": "..." }`, plus `"errors": { "<field>": "<message>" }` when a field is wrong.
- 422 `ValidationError` from `validate(...)` (`src/core/middleware/validate.ts`): message `Check the highlighted fields.`, `errors` has the first message per field (nested paths join with `.`, an error on the whole body uses `_`).
- 404 for an unknown route: `{ "message": "Not found." }`. 400 for malformed JSON: `{ "message": "Invalid JSON body." }`. 413 over 1 MB. 429 `{ "message": "Too many requests. Try again later." }`.
- 404 for an unsupported API version (`/api/v3/...`, `/api/v99/...`): `{ "message": "Unsupported API version." }`. The requested version is not echoed. See [API versioning](api-versioning.md).
- Anything unexpected is 500 `{ "message": "Something went wrong." }`. The real error goes to the log only.
- Removed: `GET /api/v1/users` (it listed every user without sign-in) and the `_example` routes.

## How to get to it (user POV)

- The client reads `message` for a toast and `errors.<field>` under a form field. No sign-in.

## Driving it with verify-hh

```bash
npm run verify -- api GET /api/v1/nope --expect 404
npm run verify -- api GET /api/v1/users --expect 404
npm run verify -- api GET /api/v3/auth/register --expect 404
npm run verify -- api POST /api/v1/example '{"firstName":"A","lastName":"B"}' --expect 404
npm run verify -- flow smoke          # steps "unknown route", "unsupported version", "users list removed", "example template not mounted"
```

## What proves it works

- `GET /api/v1/nope`: `"status": 404`, body exactly `{ "message": "Not found." }` (no URL, no request id).
- `GET /api/v1/users` and `POST /api/v1/example`: the same 404 body.
- Vitest: `src/core/tests/app.test.ts` (404, malformed JSON 400, 413, thrown error 500 without the internal text), `src/core/tests/validate.test.ts` (field mapping).

## Gotchas

- `/api/v1/nope` is not in the route table because it is not a route. The flow steps for it have `route: null`, so map-check ignores them.
- The `_example` template has full CRUD tests in `src/mods/_example/tests/`. Verify cannot reach it because the product app does not mount it.
