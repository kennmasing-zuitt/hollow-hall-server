// verify-hh project layer for the Hollow Hall server (see the verify-hh skill).
// The shared core (cli.mjs, core.mjs) runs one instance per checkout. This file says how to
// build and serve the API, what the doctor checks, how to call the API, the flows, and map-check.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { VerifyError, findChrome, freePort, sleep, sourceRevision, waitForHttp } from './core.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILL = join('.agents', 'skills', 'verify-hh');
// The API process gets these values; a shell MONGO_URI or .env never reaches it.
const SERVER_ENV = {
    NODE_ENV: 'test', // not development: no mongoose debug output
    LOG_LEVEL: 'info',
    JWT_SECRET: 'verify-hh-only-secret-0123456789abcdef0123',
    CORS_ORIGINS: 'http://localhost:5173',
    API_RATE_LIMIT_MAX: '10000',
    AUTH_RATE_LIMIT_MAX: '10000',
};
const DB_NAME = 'hollow-hall-verify';

// Where `up` put the database, next to state.json.
const serverFile = (root) => join(root, '.verify', 'server.json');
function readServer(root) {
    const file = serverFile(root);
    if (!existsSync(file)) throw new VerifyError('No server record.', 'Run `down` then `up`.');
    return JSON.parse(readFileSync(file, 'utf8'));
}

// mongod from MONGOD_BIN, the PATH, or ~/.local/opt/mongodb-*/bin.
function findMongod() {
    if (process.env.MONGOD_BIN && existsSync(process.env.MONGOD_BIN)) return process.env.MONGOD_BIN;
    for (const dir of (process.env.PATH ?? '').split(':')) {
        if (dir && existsSync(join(dir, 'mongod'))) return join(dir, 'mongod');
    }
    const opt = join(homedir(), '.local', 'opt');
    if (existsSync(opt)) {
        for (const name of readdirSync(opt).sort().reverse()) {
            const bin = join(opt, name, 'bin', 'mongod');
            if (name.startsWith('mongodb') && existsSync(bin)) return bin;
        }
    }
    return null;
}

// A fingerprint of what is in dist/: every file's path and bytes, in a fixed order.
function distFingerprint(root) {
    const dist = join(root, 'dist');
    if (!existsSync(dist)) return null;
    const hash = createHash('sha256');
    const files = readdirSync(dist, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(dist, join(entry.parentPath, entry.name)))
        .sort();
    for (const file of files) {
        const bytes = readFileSync(join(dist, file));
        hash.update(`${file}\0${bytes.length}\0`).update(bytes);
    }
    return hash.digest('hex').slice(0, 16);
}

// The core starts Chrome after startApp returns and records nothing when that fails. So when
// this process exits without the core's full record (one with a Chrome pid), stop every
// process group that this `up` started, and remove the partial record.
function stopGroupsIfUpFailed(instance, appPid) {
    const state = instance.read();
    if (state?.processes?.app?.pid === appPid && state.processes.chrome?.pid) return;
    const ps = execFileSync('ps', ['-eo', 'pid=,ppid=,pgid='], { encoding: 'utf8' });
    for (const line of ps.trim().split('\n')) {
        const [pid, ppid, pgid] = line.trim().split(/\s+/).map(Number);
        if (ppid !== process.pid || pgid !== pid) continue; // only group leaders we started
        try {
            process.kill(-pid, 'SIGTERM');
        } catch {
            // already gone
        }
    }
    rmSync(instance.stateFile, { force: true });
}

// What the API itself asks at start-up (src/core/db), asked of the verify database.
function dbCheck(mongoUri) {
    const out = execFileSync(
        process.execPath,
        ['--import', 'tsx', join('scripts', 'verify', 'db-check.mjs')],
        {
            cwd: ROOT,
            env: {
                PATH: process.env.PATH ?? '',
                HOME: process.env.HOME ?? '',
                MONGO_URI: mongoUri,
            },
            encoding: 'utf8',
        },
    );
    return JSON.parse(out.trim().split('\n').pop());
}

// ---------- the API ----------

async function call(origin, method, path, body, headers = {}) {
    const res = await fetch(new URL(path, origin), {
        method,
        headers: {
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try {
        json = text ? JSON.parse(text) : null;
    } catch {
        // not JSON: keep the text
    }
    return { status: res.status, body: json ?? (text || null), headers: res.headers };
}

const originOf = (state) => new URL(state.base).origin;

function parseBody(raw) {
    if (raw === undefined) return undefined;
    try {
        return JSON.parse(raw);
    } catch {
        throw new VerifyError(
            `The body is not JSON: ${raw}`,
            `Quote it, e.g. '{"email":"a@example.com"}'.`,
        );
    }
}

// ---------- flows ----------

// ---------- flow logging: no secret reaches the server log ----------

// Values that must never appear in the log. Each rides in a part of the request the old logger
// could have printed: the query string, the cookie, authorization and CSRF headers, the body.
const LOG_SENTINELS = {
    query: 'SENTINEL-QS-ebs54',
    queryUnmatched: 'SENTINEL-QS3-ebs54',
    cookie: 'SENTINEL-COOKIE-ebs54',
    bearer: 'SENTINEL-BEARER-ebs54',
    csrf: 'SENTINEL-CSRF-ebs54',
    password: 'SENTINEL-PW-ebs54',
    password2: 'SENTINEL-PW2-ebs54',
    emailStart: 'sentinel-ebs54-', // the e-mail address is this + a timestamp, so reruns do not collide
    name: 'SENTINEL-NAME-ebs54',
};
const LOG_HEADERS = {
    Cookie: `hh.sid=${LOG_SENTINELS.cookie}`,
    Authorization: `Bearer ${LOG_SENTINELS.bearer}`,
    'X-CSRF-Token': LOG_SENTINELS.csrf,
};
const GOOD_REQUEST_ID = 'verify-logging-ebs54';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Reads the server log of this instance and checks it. The dev format prints
// `<time> <level> [<id8>]: Request finished {"method":...}`.
function loggingChecks(state) {
    const file = join(ROOT, state.processes.app.log);
    // the dev format colours the level: take the colour codes out before reading it
    const log = readFileSync(file, 'utf8').replace(
        new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'),
        '',
    );
    const checks = [];
    const add = (step, ok, detail) => checks.push({ step, ok, ...(ok ? {} : { detail }) });

    const leaked = Object.values(LOG_SENTINELS).filter((value) => log.includes(value));
    add('log has none of the sentinel values', leaked.length === 0, `found: ${leaked.join(', ')}`);

    const lines = log
        .split('\n')
        .map((line) => /\[([^\]]+)\]: Request (finished|aborted) (\{.*\})\s*$/.exec(line))
        .filter(Boolean)
        .map((m) => ({ id: m[1], meta: JSON.parse(m[3]) }));
    add('log has a request line for each call', lines.length >= 6, `${lines.length} lines`);
    const incomplete = lines.filter(
        ({ id, meta }) =>
            !id ||
            typeof meta.method !== 'string' ||
            typeof meta.route !== 'string' ||
            typeof meta.status !== 'number' ||
            typeof meta.durationMs !== 'number',
    );
    add(
        'every request line has requestId, method, route, status and durationMs',
        incomplete.length === 0,
        JSON.stringify(incomplete[0]),
    );
    const withQuery = lines.filter(({ meta }) => JSON.stringify(meta).includes('?'));
    add('no request line has a query string', withQuery.length === 0, JSON.stringify(withQuery[0]));
    const routes = lines.map(({ meta }) => `${meta.method} ${meta.route} ${meta.status}`);
    for (const wanted of [
        'POST /api/v1/auth/register 201',
        'POST /api/v1/auth/register 409',
        'POST /api/v1/auth/register 422',
        'GET (unmatched) 404',
    ]) {
        add(`log has the line "${wanted}"`, routes.includes(wanted), routes.join(' | '));
    }
    add(
        'the client request id is in the log (shortened to 8 characters)',
        lines.some(({ id }) => id === GOOD_REQUEST_ID.slice(0, 8)),
        lines.map(({ id }) => id).join(' '),
    );
    return checks;
}

// Each step names the router route it covers (map-check reads `route`), the request, the
// expected status, and an optional check of the body. `ctx` carries values between steps.
const REGISTER = '/api/v1/auth/register';
const REGISTER_V2 = '/api/v2/auth/register';
export const FLOWS = {
    smoke: {
        about: 'Health, register 201/409/422, API versions (v2 fallback, unsupported), the shared error shapes, and the removed routes',
        steps: [
            {
                name: 'health',
                route: 'GET /health',
                request: () => ['GET', '/health'],
                status: 200,
                check: (b) => b?.status === 'ok',
            },
            {
                name: 'register',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    REGISTER,
                    {
                        name: 'Verify User',
                        email: (ctx.email = `verify-${Date.now()}@example.com`),
                        password: 'Password123!',
                    },
                ],
                status: 201,
                check: (b) =>
                    typeof b?.message === 'string' && !JSON.stringify(b).includes('Password123!'),
            },
            {
                name: 'register same email: 409',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    REGISTER,
                    { name: 'Verify User', email: ctx.email, password: 'Password123!' },
                ],
                status: 409,
                check: (b) =>
                    typeof b?.message === 'string' &&
                    typeof b?.errors?.email === 'string' &&
                    b.error === undefined,
            },
            {
                name: 'register bad email and short password: 422',
                route: 'POST /api/v1/auth/register',
                request: () => ['POST', REGISTER, { name: 'V', email: 'bad', password: 'x' }],
                status: 422,
                check: (b) =>
                    b?.message === 'Check the highlighted fields.' &&
                    typeof b?.errors?.email === 'string' &&
                    typeof b?.errors?.password === 'string',
            },
            {
                name: 'v2 falls back to v1 register: 422',
                route: 'POST /api/v2/auth/register',
                request: () => ['POST', REGISTER_V2, {}],
                status: 422,
                check: (b) => b?.message === 'Check the highlighted fields.',
            },
            {
                name: 'unsupported version: 404',
                route: null, // not a route
                request: () => ['GET', '/api/v3/auth/register'],
                status: 404,
                check: (b) =>
                    b?.message === 'Unsupported API version.' && Object.keys(b).length === 1,
            },
            {
                name: 'health not under /api: 404',
                route: null, // /health is outside the API prefix
                request: () => ['GET', '/api/v1/health'],
                status: 404,
                check: (b) => b?.message === 'Not found.',
            },
            {
                name: 'unknown route: 404',
                route: null, // not a route
                request: () => ['GET', '/api/v1/nope'],
                status: 404,
                check: (b) => b?.message === 'Not found.' && Object.keys(b).length === 1,
            },
            {
                name: 'users list removed: 404',
                route: null, // removed by EBS-52
                request: () => ['GET', '/api/v1/users'],
                status: 404,
                check: (b) => b?.message === 'Not found.',
            },
            {
                name: 'example template not mounted: 404',
                route: null, // the template is mounted in its own tests only
                request: () => ['POST', '/api/v1/example', { firstName: 'A', lastName: 'B' }],
                status: 404,
                check: (b) => b?.message === 'Not found.',
            },
        ],
    },
    logging: {
        about: 'Sentinel secrets in the URL, headers and body, then the server log is read: none of them is there, and every request line has requestId, method, route, status, durationMs',
        after: (state) => loggingChecks(state),
        steps: [
            {
                name: 'health with sentinel headers and a good X-Request-Id',
                route: 'GET /health',
                request: () => [
                    'GET',
                    '/health',
                    undefined,
                    { ...LOG_HEADERS, 'X-Request-Id': GOOD_REQUEST_ID },
                ],
                status: 200,
                check: (_b, _ctx, res) => res.headers.get('x-request-id') === GOOD_REQUEST_ID,
            },
            {
                name: 'register with sentinels in query, headers and body: 201',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    `${REGISTER}?token=${LOG_SENTINELS.query}`,
                    {
                        name: LOG_SENTINELS.name,
                        email: (ctx.email = `${LOG_SENTINELS.emailStart}${Date.now()}@example.com`),
                        password: LOG_SENTINELS.password,
                    },
                    LOG_HEADERS,
                ],
                status: 201,
                check: (b) => typeof b?.message === 'string',
            },
            {
                name: 'register same email: 409',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    REGISTER,
                    {
                        name: LOG_SENTINELS.name,
                        email: ctx.email,
                        password: LOG_SENTINELS.password,
                    },
                    LOG_HEADERS,
                ],
                status: 409,
                check: (b) => typeof b?.errors?.email === 'string',
            },
            {
                name: 'register with bad email: 422',
                route: 'POST /api/v1/auth/register',
                request: () => [
                    'POST',
                    `${REGISTER}?csrf=${LOG_SENTINELS.csrf}`,
                    { name: 'L', email: 'bad', password: LOG_SENTINELS.password2 },
                    LOG_HEADERS,
                ],
                status: 422,
                check: (b) => typeof b?.errors?.email === 'string',
            },
            {
                name: 'unknown path with a secret in the query: 404',
                route: null, // not a route
                request: () => ['GET', `/api/v1/nope?secret=${LOG_SENTINELS.queryUnmatched}`],
                status: 404,
                check: (b) => b?.message === 'Not found.',
            },
            {
                name: 'unsupported version: 404',
                route: null, // not a route
                request: () => ['GET', '/api/v3/auth/register'],
                status: 404,
                check: (b) => b?.message === 'Unsupported API version.',
            },
            {
                name: 'a bad X-Request-Id is replaced by a generated one',
                route: 'GET /health',
                request: () => ['GET', '/health', undefined, { 'X-Request-Id': 'two words' }],
                status: 200,
                check: (_b, _ctx, res) => UUID.test(res.headers.get('x-request-id') ?? ''),
            },
        ],
    },
};

async function runFlow(name, state) {
    const flow = FLOWS[name];
    if (!flow) throw new VerifyError(`Unknown flow "${name}".`, 'Run `flow --list`.');
    const ctx = {};
    const steps = [];
    for (const step of flow.steps) {
        const [method, path, body, headers] = step.request(ctx);
        const res = await call(originOf(state), method, path, body, headers);
        const ok =
            res.status === step.status && (!step.check || Boolean(step.check(res.body, ctx, res)));
        steps.push({
            step: step.name,
            request: `${method} ${path}`,
            expected: step.status,
            status: res.status,
            ok,
            ...(ok ? {} : { body: res.body }),
        });
    }
    // Checks that read something other than responses (the server log), run after the steps
    if (flow.after) {
        await sleep(300); // let the server finish writing its log lines
        steps.push(...flow.after(state, ctx));
    }
    const file = join(ROOT, state.evidence, `flow-${name}.json`);
    writeFileSync(
        file,
        JSON.stringify(
            { flow: name, revision: state.revision, at: new Date().toISOString(), steps },
            null,
            2,
        ) + '\n',
    );
    const failed = steps.filter((s) => !s.ok).length;
    return {
        ok: failed === 0 && steps.length >= flow.steps.length,
        flow: name,
        passed: steps.length - failed,
        failed,
        steps,
        evidence: relative(ROOT, file),
    };
}

// ---------- map-check: the feature map and the flows cover every route ----------

const SECTIONS = [
    'Sub-features',
    'How to get to it (user POV)',
    'Driving it with verify-hh',
    'What proves it works',
    'Gotchas',
];

function appRoutes(root) {
    const out = execFileSync(
        process.execPath,
        ['--import', 'tsx', join('scripts', 'verify', 'list-routes.mjs')],
        {
            cwd: root,
            env: {
                PATH: process.env.PATH ?? '',
                HOME: process.env.HOME ?? '',
                NODE_ENV: 'test',
                LOG_LEVEL: 'error',
            },
            encoding: 'utf8',
        },
    );
    return JSON.parse(out.trim().split('\n').pop());
}

export function mapCheck(root) {
    const routes = appRoutes(root);
    const readme = join(root, SKILL, 'features', 'README.md');
    const map = existsSync(readme) ? readFileSync(readme, 'utf8') : '';
    // Table rows: | `METHOD /path` | [Feature](file.md) | tickets |
    const rows = map
        .split('\n')
        .map((line) => line.match(/^\|\s*`([A-Z]+ [^`]+)`\s*\|\s*\[[^\]]*\]\(([^)]+)\)/))
        .filter(Boolean)
        .map((m) => ({ route: m[1], file: m[2] }));
    const mapped = new Set(rows.map((r) => r.route));
    const known = new Set(routes);
    const covered = new Set(Object.values(FLOWS).flatMap((f) => f.steps.map((s) => s.route)));
    const problems = [];
    if (!map) problems.push(`missing ${relative(root, readme)}`);
    for (const route of routes) {
        if (!mapped.has(route)) problems.push(`${route} is not in the feature map`);
        if (!covered.has(route)) problems.push(`${route} is not in any flow`);
    }
    for (const { route } of rows) {
        if (!known.has(route))
            problems.push(`${route} is in the feature map, but the app has no such route`);
    }
    for (const route of covered) {
        if (route && !known.has(route))
            problems.push(`a flow step names ${route}, but the app has no such route`);
    }
    for (const file of new Set(rows.map((r) => r.file))) {
        const path = join(root, SKILL, 'features', file);
        if (!existsSync(path)) {
            problems.push(`${file} is linked from the map but does not exist`);
            continue;
        }
        const text = readFileSync(path, 'utf8');
        for (const section of SECTIONS) {
            if (!text.includes(`## ${section}`))
                problems.push(`${file} has no "## ${section}" section`);
        }
    }
    return { ok: problems.length === 0, routes: routes.length, mapped: rows.length, problems };
}

// ---------- the project layer ----------

export default {
    name: 'hollow-hall-server',
    defaultWidths: '1440',
    help: [
        'up [--no-build]                    also starts a private MongoDB replica set (rs0) for this instance',
        'api <METHOD> <path> [json] [--expect <status>]   call the running API; the call is logged to the evidence folder',
        'flow <name> | flow --list          run a whole API journey; results go to the evidence folder',
        'map-check                          feature map and flows cover every route (no instance needed)',
    ],

    // Builds dist/, starts mongod (rs0) and the built server in one process group on free ports.
    async startApp(instance, args) {
        // Fail before the build when there is no Chrome binary at all.
        if (!findChrome()) {
            throw new VerifyError(
                'No Chrome found.',
                'Set CHROME_BIN, or install one under ~/.cache/ms-playwright (npx playwright install chromium-headless-shell).',
            );
        }
        // build.json holds the source revision dist/ was built from (doctor compares it with the
        // source) and a fingerprint of dist/ itself (so a later `npm run build` is seen).
        const buildFile = join(instance.dir, 'build.json');
        let revision;
        if (args['no-build']) {
            if (!existsSync(buildFile)) {
                throw new VerifyError(
                    'No record of a verify build to reuse.',
                    'Run `up` without --no-build.',
                );
            }
            const build = JSON.parse(readFileSync(buildFile, 'utf8'));
            if (build.dist !== distFingerprint(instance.root)) {
                throw new VerifyError(
                    'dist/ is not the verify build: it changed after `up` built it.',
                    'Run `up` without --no-build.',
                );
            }
            revision = build.revision;
        } else {
            revision = sourceRevision(instance.root);
            rmSync(buildFile, { force: true });
            try {
                execFileSync('npm', ['run', 'build'], { cwd: instance.root, stdio: 'pipe' });
            } catch (err) {
                throw new VerifyError(
                    `Build failed: ${String(err.stdout).slice(-1500)}`,
                    'Fix the TypeScript errors (npm run build).',
                );
            }
            mkdirSync(instance.dir, { recursive: true });
            const dist = distFingerprint(instance.root);
            writeFileSync(buildFile, JSON.stringify({ revision, dist }, null, 2) + '\n');
        }
        const mongod = findMongod();
        if (!mongod) {
            throw new VerifyError(
                'No mongod found.',
                'Install MongoDB 8, or set MONGOD_BIN to the mongod binary.',
            );
        }
        const [port, dbPort] = [await freePort(), await freePort()];
        const dbPath = join(instance.dir, 'mongo');
        rmSync(dbPath, { recursive: true, force: true });
        mkdirSync(dbPath, { recursive: true });
        const mongoUri = `mongodb://127.0.0.1:${dbPort}/${DB_NAME}?replicaSet=rs0`;
        const proc = instance.start(
            'app',
            process.execPath,
            [join('scripts', 'verify', 'stack.mjs')],
            {
                ...SERVER_ENV,
                PORT: String(port),
                MONGO_URI: mongoUri,
                VERIFY_MONGOD: mongod,
                VERIFY_DB_PORT: String(dbPort),
                VERIFY_DB_PATH: dbPath,
            },
        );
        // Record the stack now: `down` can stop it even if this process dies before the core
        // writes its record (no Chrome pid yet, so the core's `up` restarts it, not reuses it).
        instance.write({
            processes: { app: proc, chrome: { pid: null } },
            chromeProfile: join(instance.dir, 'chrome-profile'),
        });
        process.once('exit', () => stopGroupsIfUpFailed(instance, proc.pid));
        const base = `http://127.0.0.1:${port}/health`;
        await waitForHttp(base, 'The server');
        writeFileSync(
            serverFile(instance.root),
            JSON.stringify({ mongoUri, mongod, dbPath }, null, 2) + '\n',
        );
        return { ...proc, base, revision };
    },

    async doctor(_page, state) {
        const checks = [];
        const buildFile = join(ROOT, '.verify', 'build.json');
        const build = existsSync(buildFile) ? JSON.parse(readFileSync(buildFile, 'utf8')) : {};
        const dist = distFingerprint(ROOT);
        checks.push({
            check: 'dist/ is the verify build',
            ok: build.dist === dist,
            detail: `recorded ${build.dist}, dist/ now ${dist}`,
            ...(build.dist === dist ? {} : { hint: 'Run `down` then `up` to rebuild.' }),
        });
        const origin = originOf(state);
        const health = await call(origin, 'GET', '/health');
        checks.push({
            check: 'GET /health says ok',
            ok: health.status === 200 && health.body?.status === 'ok',
            detail: `HTTP ${health.status}`,
        });
        const { mongoUri } = readServer(ROOT);
        let conn;
        try {
            conn = await mongoose
                .createConnection(mongoUri, { serverSelectionTimeoutMS: 3000 })
                .asPromise();
            const hello = await conn.db.admin().command({ hello: 1 });
            checks.push({
                check: 'MongoDB is the primary of replica set rs0',
                ok: hello.setName === 'rs0' && hello.isWritablePrimary === true,
                detail: `${mongoUri.replace(/\?.*$/, '')} setName=${hello.setName} primary=${hello.isWritablePrimary}`,
            });
        } catch (err) {
            checks.push({
                check: 'MongoDB is the primary of replica set rs0',
                ok: false,
                detail: err.message,
            });
        } finally {
            await conn?.close();
        }
        try {
            const db = dbCheck(mongoUri);
            checks.push({
                check: 'migrations: none pending',
                ok: db.pending.length === 0,
                detail: db.pending.length
                    ? `pending: ${db.pending.join(', ')}`
                    : 'changelog is complete',
                ...(db.pending.length ? { hint: 'Run `down` then `up`.' } : {}),
            });
            checks.push({
                check: 'required indexes present',
                ok: db.indexProblems.length === 0,
                detail: db.indexProblems.length ? db.indexProblems.join('; ') : 'all present',
            });
        } catch (err) {
            for (const check of ['migrations: none pending', 'required indexes present']) {
                checks.push({ check, ok: false, detail: String(err.message).slice(0, 300) });
            }
        }
        const removed = await Promise.all([
            call(origin, 'GET', '/api/v1/users'),
            call(origin, 'POST', '/api/v1/example', { firstName: 'A', lastName: 'B' }),
        ]);
        checks.push({
            check: 'removed routes stay removed (users list, example template)',
            ok: removed.every((res) => res.status === 404),
            detail: `GET /api/v1/users -> HTTP ${removed[0].status}, POST /api/v1/example -> HTTP ${removed[1].status}`,
        });
        const register = await call(origin, 'POST', '/api/v1/auth/register', {});
        checks.push({
            check: 'auth module mounted',
            ok: register.status === 422 && typeof register.body?.errors === 'object',
            detail: `POST /api/v1/auth/register {} -> HTTP ${register.status}`,
        });
        return { checks };
    },

    // Opens an API address in the instance's Chrome tab (the JSON shows as text).
    async go(page, path) {
        const state = JSON.parse(readFileSync(join(ROOT, '.verify', 'state.json'), 'utf8'));
        await page.navigate(new URL(path, originOf(state)).href);
        return { path };
    },

    async settle() {
        await sleep(100);
    },

    commands: {
        async api(args, { instance }) {
            const state = instance.require();
            const [method, path, raw] = args._;
            if (!method || !path)
                throw new VerifyError('Missing method or path.', 'Example: api GET /health');
            const res = await call(originOf(state), method.toUpperCase(), path, parseBody(raw));
            const expect = args.expect === undefined ? null : Number(args.expect);
            const entry = {
                at: new Date().toISOString(),
                request: `${method.toUpperCase()} ${path}`,
                body: parseBody(raw),
                status: res.status,
                response: res.body,
            };
            appendFileSync(
                join(ROOT, state.evidence, 'api-calls.jsonl'),
                JSON.stringify(entry) + '\n',
            );
            return {
                ok: expect === null || res.status === expect,
                status: res.status,
                body: res.body,
            };
        },

        async flow(args, { instance }) {
            if (args.list) {
                return {
                    ok: true,
                    flows: Object.entries(FLOWS).map(([name, f]) => ({
                        name,
                        about: f.about,
                        steps: f.steps.length,
                    })),
                };
            }
            const name = args._[0];
            if (!name) throw new VerifyError('Missing the flow name.', 'Run `flow --list`.');
            return runFlow(name, instance.require());
        },

        'map-check'(_args, { root }) {
            return mapCheck(root);
        },
    },
};
