# API versioning

Tickets: EBS-50. How `/api/v1` and `/api/v2` are mounted, and what a request for any other version gets. No endpoint of its own; the `/api/v2` row in the map stands for every v2 fallback route.

Routes: `POST /api/v2/auth/register`, `POST /api/v2/auth/lookup`, `POST /api/v2/auth/sign-in`, `POST /api/v2/auth/forgot-password`, `POST /api/v2/auth/reset-password`, `GET /api/v2/account/profile`, `PATCH /api/v2/account/profile`, `POST /api/v2/account/profile/photo`, `GET /api/v2/events`, `GET /api/v2/events/search`, `GET /api/v2/events/pick`, `GET /api/v2/events/:id`, `GET /api/v2/admin/events`, `POST /api/v2/admin/events`, `GET /api/v2/admin/events/pick`, `GET /api/v2/admin/events/:id`, `PATCH /api/v2/admin/events/:id`, `POST /api/v2/admin/events/:id/publish`, `POST /api/v2/enquiries`, `GET /api/v2/admin/enquiries`, `GET /api/v2/admin/enquiries/:id`, `POST /api/v2/admin/enquiries/:id/replies`, `POST /api/v2/holds`, `GET /api/v2/holds/:id`, `PUT /api/v2/holds/:id`, `DELETE /api/v2/holds/:id`, `GET /api/v2/holds/:id/payment-options`, `POST /api/v2/holds/:id/payments`, `GET /api/v2/payments/:id`, `GET /api/v2/admin/refunds`, `POST /api/v2/admin/refunds/:id/retry`, `GET /api/v2/bookings`, `GET /api/v2/bookings/:id`, `GET /api/v2/admin/bookings`, `GET /api/v2/admin/bookings/export`, `GET /api/v2/admin/bookings/:id` (the v2 twin of the v1 route; every other `/api/v1` route gets a twin the same way)

## Sub-features

- `API_VERSIONS` in `src/core/config/api.ts` is the only version list. `ApiVersion` and `isApiVersion` come from it.
- `src/core/loaders/mountRoutes.ts`: `validateModules` runs in `createApp` before anything is mounted and throws a plain `Error` for a router key that is not in `API_VERSIONS`, a module with no `v1` router, two modules with one `basePath`, and a static path registered after a `/:id` path that would capture it (same method and segment count).
- `resolveMounts` gives each module one mount per version. A module without a `v2` router is served by its `v1` router under `/api/v2`. An own `v2` router overrides that.
- `src/core/middleware/unsupportedVersion.ts`: a path `/api/v<digits>/...` with a version outside the list is 404 `{ "message": "Unsupported API version." }`. The version is not echoed. Any other unknown path keeps 404 `{ "message": "Not found." }`.
- `GET /health` stays outside `/api` and is not versioned.
- Files per version live in `src/mods/<domain>/rest/v1/` (`paths.ts`, `dto/`, controllers, routes). Services and repositories do not import from `rest/`.

## How to get to it (user POV)

- The client base URL is `<server>/api/v1`. Nothing uses `/api/v2` yet; it exists so a later breaking change can ship next to v1.

## Driving it with verify-hh

```bash
npm run verify -- api POST /api/v1/auth/register '{}' --expect 422
npm run verify -- api POST /api/v2/auth/register '{}' --expect 422
npm run verify -- api POST /api/v2/auth/register '{"firstName":"V","lastName":"Two","email":"v2-<time>@example.com","password":"Password123!"}' --expect 201
npm run verify -- api POST /api/v2/auth/lookup '{"email":"v2-<time>@example.com"}' --expect 200
npm run verify -- api POST /api/v2/auth/sign-in '{"email":"v2-<time>@example.com","password":"Password123!"}' --expect 200
npm run verify -- api GET /api/v2/account/profile --expect 200
npm run verify -- api GET /api/v2/events/pick --expect 200   # after `seed-events` (EBS-58; flow events runs all four twins)
npm run verify -- api GET /api/v2/admin/enquiries --jar admin --expect 200   # EBS-68; flow enquiries runs the twins (EBS-70 adds the reply twin)
npm run verify -- api GET /api/v2/admin/refunds --jar admin --expect 200   # EBS-65; flow refunds runs both twins
npm run verify -- api GET /api/v2/admin/bookings --jar admin --expect 200   # EBS-64; flow bookings runs the five twins
npm run verify -- api POST /api/v2/bookings/<HHB ref>/cancel --jar cust --expect 200   # EBS-66; flow bookings-cancel runs the twin
npm run verify -- api POST /api/v2/admin/events/<id>/cancel --jar admin --expect 200   # EBS-67; flow event-cancel runs the twin (200, then 409)
npm run verify -- api GET /api/v3/auth/register --expect 404
npm run verify -- api GET /api/v1/health --expect 404
npm run verify -- flow smoke     # steps "v2 falls back to v1 register: 422", "v2 falls back to v1 lookup: 200", "unsupported version: 404", "health not under /api: 404"
npm run verify -- map-check
```

## What proves it works

- v1 and v2 `register` with `{}`: both `"status": 422`, same body (`message` `Check the highlighted fields.`, `errors` for firstName, lastName, email, password).
- v2 `register` with a valid body: `"status": 201`, body `{ user: { id, name, email, role } }` (fallback reaches the real service). v2 `lookup` answers `{ exists }` the same way.
- `GET /api/v3/auth/register`: `"status": 404`, body exactly `{ "message": "Unsupported API version." }`.
- `GET /api/v1/health`: `"status": 404`, `Not found.` (health is not under the prefix).
- `flow smoke`: `"ok": true`, 20 passed, 0 failed. `map-check` lists the v2 route, `"ok": true`.
- Vitest: `src/core/tests/mountRoutes.test.ts` (start-up checks, fallback resolution, `isApiVersion`), `src/core/tests/versioning.test.ts` (fallback, override, unsupported version, generic 404, health, bad key throws, static before `/:id`, version-neutral services).

## Gotchas

- `/api/v3` check matches `v` plus digits only. `/api/foo` and `/api/version1/x` are the generic 404.
- The unsupported-version 404 is not a route, so its flow step has `route: null`.
- Register the static path first (`/mine` before `/:id`): the start-up check refuses the reverse order and names the module.
- Adding an own `v2` router for a module means a new `rest/v2/` folder and a `v2` key in the module's `index.ts`; the map then needs the real v2 rows.
