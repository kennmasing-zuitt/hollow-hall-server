# Hollow Hall server

REST API for Hollow Hall, Kenneth Masing's personal event booking project. Node 22, Express 5, strict TypeScript (ESM), Mongoose, Zod. The client is `hollow-hall-client`.

Rules for contributors and agents are in [AGENTS.md](AGENTS.md).

## Requirements

- Node 22.
- MongoDB 8 as a replica set named `rs0` (transactions need one). Use a local `mongod --replSet rs0` that you initiated with `rs.initiate()`, or let `npm run verify -- up` start a private one.

## Setup

```bash
npm ci
cp .env.example .env            # development settings
cp .env.test.example .env.test  # test settings (the database name must contain "test")
```

Both files point at `mongodb://localhost:27017/<name>?replicaSet=rs0`: `hollow-hall` for development, `hollow-hall-test` for tests. Read settings only through `env` in `src/core/config/env.ts`.

## Scripts

| Command               | What it does                                              |
| --------------------- | --------------------------------------------------------- |
| `npm run dev`         | API with reload on `PORT` (default 3000)                  |
| `npm run build`       | compile to `dist/`                                        |
| `npm start`           | run `dist/server.js`                                      |
| `npm run test:run`    | all Vitest tests once (needs MongoDB rs0 and `.env.test`) |
| `npm run lint`        | ESLint                                                    |
| `npm run typecheck`   | `tsc --noEmit`                                            |
| `npm run format`      | Prettier write (`format:check` only checks)               |
| `npm run seed`        | seed local users (`seed:reset` drops the database first)  |
| `npm run verify -- …` | drive the built API like a client (see below)             |

`seed` and `seed:reset` change the database in `.env`. Run them only against a local database.

## Tests

Vitest and Supertest. The setup file refuses to run unless the database name contains `test`, and it empties every collection after each test. Tests for a module live in `src/mods/<module>/tests/`; shared checks live in `src/core/tests/`.

## Verify

`npm run verify -- up` builds the API and starts it on a private MongoDB replica set. Then `doctor`, `api <METHOD> <path> [json] --expect <status>`, `flow smoke`, `map-check`, `down`. Details: `.agents/skills/verify-hh/SKILL.md`. The shared core also starts headless Chrome, so it needs `CHROME_BIN` or a Playwright Chromium under `~/.cache/ms-playwright`.

## Layout

`src/mods/<domain>/` holds one domain: `db/`, `service/`, `rest/v1/`, `tests/`. `src/mods/_example/` is a template for new modules: it is not mounted in the app, and its tests mount it themselves. Modules are registered in `src/mods/index.ts`.

## Errors

Every error is `{ "message": "..." }`. A field problem is 422 `{ "message", "errors": { "<field>": "<message>" } }`. Unexpected errors are 500 `{ "message": "Something went wrong." }`.
