# Own profile and photo

Tickets: EBS-57. The signed-in user reads and updates their own profile and uploads a profile photo.

Routes: `GET /api/v1/account/profile`, `PATCH /api/v1/account/profile`, `POST /api/v1/account/profile/photo` (and their `/api/v2` twins)

## Sub-features

- `src/mods/account/` (route, controllers, DTOs, services, photo storage). The user is always `currentUser(req)` (the session); no id comes from the body or the URL. Storage and updates go through `usersService`.
- `GET /account/profile`: 200 `{ profile: { firstName, lastName, email, mobile, city, memberSince } }` with `Cache-Control: no-store`. A mobile or city never set is `""`. `memberSince` is `createdAt` as an ISO string. No hash, role, id or photo key.
- `PATCH /account/profile` (body `{ firstName, lastName, mobile?, city? }`): 200 `{ profile, user }`, `user` is the public user (`{ id, name, email, role }`) with `name` recomputed. Names are required on every update (trimmed, 1 to 50). `mobile` goes through `PhMobile` (09... or +639..., spaces and dashes allowed) and is stored `+639XXXXXXXXX`; `city` (trimmed, up to 60) is stored in `address.city`. A blank `mobile` or `city` clears it (`$unset`); an omitted one stays. One `findOneAndUpdate`, so `updatedAt` moves on every write, also with the same values.
- Overposting: `email`, `role`, `password`, `passwordHash`, `id`, `_id`, `name`, `memberSince`, `createdAt`, `updatedAt`, `photoUrl`, `address`, `userId` give 422 with `errors.<key>` `This field cannot be changed.`; any other key gives `Unknown field.`. Nothing is written.
- `POST /account/profile/photo` (multipart, field `photo`): 200 `{ ok: true }`. Multer with memory storage: one file, no text fields, 2 parts, 5 MiB. The type comes from the first bytes (JPEG `FF D8 FF`, PNG signature), never from the file name or declared type. Wrong or missing file, wrong field, extra part, too big: 422 `{ message, errors: { photo } }`. A broken or cut-off multipart body: 400 `Bad request.` Storage failure: 500 `Something went wrong.` No body names a path, a stack or multer.
- Storage: `PhotoStorage { save, remove }` (`src/mods/account/storage/`), local disk in `PHOTO_DIR` (default `var/photos`, verify: `.verify/photos`) as `<32 hex>.<jpg|png>`, written under a temporary name and renamed. `users.photoUrl` holds the key. Safe replacement: save the new file, switch `photoUrl` with one atomic write that returns the old key, then remove the old file; a failure before the switch removes the new file. Concurrent uploads each remove only what their own write replaced.
- Order on the upload route: CSRF (global) then `authenticate` then the parser, so a signed-out request has none of its bytes read.
- No schema or index change (`photoUrl`, `address.city`, `mobile` exist since EBS-55), so no migration script.

## How to get to it (user POV)

- The Account > Profile page (`/account/profile`) loads `GET /account/profile`, saves with `PATCH`, and sends the chosen photo as `FormData` field `photo`. The client mock still answers these routes itself until its wiring card.

## Driving it with verify-hh

```bash
npm run verify -- api POST /api/v1/auth/register '{"firstName":"Ana","lastName":"Reyes","email":"v57@example.com","password":"Password123!"}' --expect 201 --fresh
npm run verify -- api GET /api/v1/account/profile --expect 200
npm run verify -- api PATCH /api/v1/account/profile '{"firstName":" Ana ","lastName":"Cruz","mobile":"0917-555 0142","city":"Makati City"}' --expect 200
npm run verify -- api PATCH /api/v1/account/profile '{"firstName":"","lastName":"Cruz"}' --expect 422
npm run verify -- api PATCH /api/v1/account/profile '{"firstName":"Ana","lastName":"Cruz","mobile":"02 8123 4567"}' --expect 422
npm run verify -- api PATCH /api/v1/account/profile '{"firstName":"Ana","lastName":"Cruz","email":"x@example.com","role":"admin","password":"Password999!"}' --expect 422
npm run verify -- api PATCH /api/v1/account/profile '{"firstName":"Ana","lastName":"Cruz"}' --csrf none --expect 403
npm run verify -- api GET /api/v1/account/profile --jar anon --fresh --expect 401
npm run verify -- api POST /api/v1/account/profile/photo --file photo=scripts/verify/fixtures/photo.png --expect 200
npm run verify -- api POST /api/v1/account/profile/photo --file photo=scripts/verify/fixtures/photo.jpg --expect 200
npm run verify -- api POST /api/v1/account/profile/photo --file photo=scripts/verify/fixtures/fake.png --expect 422
npm run verify -- api POST /api/v1/account/profile/photo --file avatar=scripts/verify/fixtures/photo.png --expect 422
npm run verify -- api POST /api/v1/account/profile/photo --expect 422
npm run verify -- api POST /api/v1/account/profile/photo --file photo=scripts/verify/fixtures/photo.png --csrf none --expect 403
npm run verify -- api POST /api/v1/account/profile/photo --file photo=scripts/verify/fixtures/photo.png --jar anon --expect 401
npm run verify -- api GET /api/v2/account/profile --expect 200
npm run verify -- flow profile
npm run verify -- flow logging
npm run verify -- map-check
```

`--file <field>=<path>[;type=<mime>]` sends a multipart body; the path is relative to the repo root. Fixtures: `scripts/verify/fixtures/photo.png`, `photo.jpg` (real 8x8 pictures), `fake.png` (text with a .png name).

## What proves it works

- Read: `"status": 200`, `profile` has the six keys, `mobile` and `city` are `""` for a new user, `memberSince` is an ISO date.
- Update with `0917-555 0142`: `"status": 200`, `profile.mobile` is `+639` plus the nine digits, `profile.city` `Makati City`, `user.name` `Ana Cruz`. A read afterwards shows the same profile.
- Empty first name and a landline: `"status": 422`, `errors.firstName` / `errors.mobile`. Overposting: 422 with `email`, `role` and `password` each `This field cannot be changed.`, and a read afterwards still shows the old email.
- `--csrf none`: 403 `Invalid CSRF token.` (update and upload). `--jar anon --fresh`: 401 `Sign in required.`
- Upload png and jpg: 200 `{ ok: true }`. `fake.png`, wrong field, no file: 422 with `errors.photo`.
- `flow profile`: every step ok, including the stored-file steps (the PNG is on disk under a random key with the same bytes; after the JPEG the PNG file is gone and the files in `.verify/photos` are exactly the keys users point at; after the rejected uploads nothing changed), 5 MB + 1 byte 422, broken multipart 400, v2 twins.
- `flow logging`: names, mobile (typed and stored), city, the photo file name and its bytes are not in the server log (the profile steps run with sentinel values).
- Vitest: `src/mods/account/tests/` (`getProfile`, `updateProfile`, `profileOverposting`, `profileCsrf`, `uploadPhoto`, `uploadPhotoConcurrency`, `localPhotoStorage`, `profileLogSafety`).

## Gotchas

- The photo is stored but not served: there is no route that returns it and the profile has no photo field (not in the 41-route contract or the mocks). TODO(EBS-57): cloud storage and a URL later.
- `up` empties `.verify/photos` with the new database. `flow profile` checks that folder against the users' `photoUrl` values, so never put files there by hand.
- `api` with `--file` prints no bytes: the evidence line keeps the field, the file name, the declared type and the size.
- A body that is not multipart (a JSON body, no body) reaches the controller with no file: 422, not 400. 400 is only for a multipart body the parser cannot read.
- The `__proto__` key in a JSON body is dropped by Zod and never written; it is not reported as an unknown field.
