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

| Command                              | What it does                                              |
| ------------------------------------ | --------------------------------------------------------- |
| `npm run dev`                        | API with reload on `PORT` (default 3000)                  |
| `npm run build`                      | compile to `dist/`                                        |
| `npm start`                          | apply pending migrations, then run `dist/server.js`       |
| `npm run migrate:up`                 | apply pending migrations (`migrate:down` undoes the last) |
| `npm run migrate:status`             | list migrations and when each was applied                 |
| `npm run migrate:create -- <name>`   | new numbered migration in `migrations/`                   |
| `npm run test:run`                   | all Vitest tests once (needs MongoDB rs0 and `.env.test`) |
| `npm run lint`                       | ESLint                                                    |
| `npm run typecheck`                  | `tsc --noEmit`                                            |
| `npm run format`                     | Prettier write (`format:check` only checks)               |
| `npm run seed`                       | seed local users (`seed:reset` empties the data first)    |
| `npm run admin:grant -- --email <e>` | make a registered user an admin (`--revoke` undoes it)    |
| `npm run verify -- …`                | drive the built API like a client (see below)             |

`seed` and `seed:reset` change the database in `.env`. Run them only against a local database. `seed` and `seed:reset` both refuse `NODE_ENV=production` and a database host that is not local (they create a known admin password), and refuse before connecting; it empties the collections but keeps the `changelog` and the indexes.

## Migrations

Every schema or index change ships as a numbered script in `migrations/` (`migrate-mongo`, settings in `migrate-mongo-config.js`, which reads `MONGO_URI`). `npm start` applies pending ones before the app starts (it needs `MONGO_URI` set: with it unset, migrate-mongo stops with its own message), and the app refuses to listen when a migration is pending, a required index is missing, or MongoDB is not a replica set primary (`src/core/db/`). A migration never changes after it has run: add a new one. `npm run migrate:create -- <name>` makes a timestamped file: rename it to the next number (`0002-<name>.js`); a test checks the numbering. `src/core/db/requiredIndexes.ts` lists the indexes the start-up check needs. Until EBS-55 moves the User model from the collection `User` to `users`, `autoIndex` stays on in every environment so the live unique email index exists.

## Tests

Vitest and Supertest. Each run creates its own database `hollow-hall-test-<id>` on the replica set from `.env.test`, migrates it, runs the files one at a time, and drops it. The setup refuses to run (before any delete) unless `NODE_ENV` is `test`, the host is local, the name matches `hollow-hall-test[-id]`, and MongoDB is a replica set primary. It empties every collection after each test except `changelog`. Fixtures (`src/tests/fixtures/`) build ERD-shaped users, events, holds, payments, bookings and enquiries, and a fake clock. Tests for a module live in `src/mods/<module>/tests/`; shared checks live in `src/core/tests/`.

## Verify

`npm run verify -- up` builds the API and starts it on a private MongoDB replica set. Then `doctor`, `api <METHOD> <path> [json] --expect <status>`, `flow smoke`, `map-check`, `down`. Details: `.agents/skills/verify-hh/SKILL.md`. The shared core also starts headless Chrome, so it needs `CHROME_BIN` or a Playwright Chromium under `~/.cache/ms-playwright`.

## Docker image

`Dockerfile` is multi-stage (`node:22-alpine`) and runs as the non-root `node` user. The container starts with `npm start`: it applies the migrations (`migrate-mongo up`), then starts the API on `PORT` (default 3000). It needs a MongoDB replica set it can reach. No settings are baked in; pass them with `-e` or `--env-file`. The names are in `.env.example`. Production start-up needs at least `MONGO_URI`, `SESSION_SECRET`, `CORS_ORIGINS` (https only), `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS`.

```bash
docker build -t hollow-hall-server .
docker run --rm --network host --env-file <your-env-file> hollow-hall-server
```

`--network host` is for a replica set that advertises `localhost`; with a reachable replica set, publish the port with `-p 3000:3000` instead. The image `HEALTHCHECK` calls `GET /health` (it does not check the database). Profile photos are written to `/app/var/photos` inside the container; mount a volume there to keep them.

Tags: `ghcr.io/kennmasing-zuitt/hollow-hall-server:<version>`, where `<version>` is the release-please version without the `v` (no `latest` tag). Merging the release PR tags the release and publishes the image in the same run. To rebuild an existing tag, run the "Release Please" workflow by hand with the `version` input (for example `1.2.1`). It refuses to overwrite an image tag that already exists. Every pull request builds the image and runs it in CI (job `docker`, `scripts/ci/docker-smoke.sh`) without pushing.

## Commits, PRs and releases

Pull requests are squash-merged only: the PR title becomes the commit on `main`, so it must be a Conventional Commit that ends with the Jira key, for example `feat(auth): cookie sign-in (EBS-51)`. Types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `style`, `revert`. The scope is optional, and a title like `feat(EBS-52): ...` also passes. The `PR title` workflow (`scripts/ci/check-pr-title.mjs`) fails a PR whose title does not match.

`release-please` runs on every push to `main` (`.github/workflows/release-please.yml`, settings in `release-please-config.json` and `.release-please-manifest.json`). It keeps one release PR open that bumps `package.json` and `package-lock.json` and writes `CHANGELOG.md`. Merging that PR creates the tag `vX.Y.Z` and the GitHub release. In the same workflow run, when a release was created, the `publish` job builds the Docker image and pushes it to GHCR (see Docker image). Nothing is deployed from here. `feat` bumps the minor version, `fix` and `perf` bump the patch version, and a `!` after the type (or a `BREAKING CHANGE:` footer) bumps the major version. `ci`, `docs`, `test`, `chore`, `refactor`, `build` and `style` do not bump it. Only commits after `bootstrap-sha` count: older free-form merge commits are ignored.

The release PR is opened with the default `GITHUB_TOKEN`, so CI and the title check do not run on it. `ci.yml` still runs on `main` after it merges. If CI or the title check ever become required status checks, the release PR cannot merge: then create a fine-grained token or GitHub App token, store it as `RELEASE_PLEASE_TOKEN`, and pass it as `token:` in the workflow (TODO(EBS-71)).

## Layout

`src/mods/<domain>/` holds one domain: `db/`, `service/`, `rest/v1/`, `tests/`. `src/mods/_example/` is a template for new modules: it is not mounted in the app, and its tests mount it themselves. Modules are registered in `src/mods/index.ts`.

## Errors

Every error is `{ "message": "..." }`. A field problem is 422 `{ "message", "errors": { "<field>": "<message>" } }`. Unexpected errors are 500 `{ "message": "Something went wrong." }`.
