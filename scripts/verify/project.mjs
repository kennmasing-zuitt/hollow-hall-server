// verify-hh project layer for the Hollow Hall server (see the verify-hh skill).
// The shared core (cli.mjs, core.mjs) runs one instance per checkout. This file says how to
// build and serve the API, what the doctor checks, how to call the API, the flows, and map-check.
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { VerifyError, findChrome, freePort, sleep, sourceRevision, waitForHttp } from './core.mjs';
import { adminEventsFlow } from './flows/admin-events.mjs';
import { bookingsFlow } from './flows/bookings.mjs';
import { bookingsCancelFlow } from './flows/bookings-cancel.mjs';
import { contractFlow } from './flows/contract.mjs';
import { contractCheck } from './contract-check.mjs';
import { eventCancelFlow } from './flows/event-cancel.mjs';
import { enquiriesFlow } from './flows/enquiries.mjs';
import { eventsFlow, seedEvents } from './flows/events.mjs';
import { EVENT_IDS, buildHoldsEvent } from './fixtures/events.mjs';
import { holdExpiryFlow } from './flows/hold-expiry.mjs';
import { holdsFlow } from './flows/holds.mjs';
import { paymentsFlow } from './flows/payments.mjs';
import { refundsFlow } from './flows/refunds.mjs';
import { stripeProofFlow } from './flows/stripe-proof.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKILL = join('.agents', 'skills', 'verify-hh');
// The API process gets these values; a shell MONGO_URI or .env never reaches it.
// Signs the hh.sid cookie of the verify server only. `sign-in-as` signs its cookies with it.
const VERIFY_SESSION_SECRET = 'verify-hh-only-session-secret-0123456789abcdef0123';
const SERVER_ENV = {
    NODE_ENV: 'test', // not development: no mongoose debug output
    LOG_LEVEL: 'info',
    SESSION_SECRET: VERIFY_SESSION_SECRET,
    SESSION_COOKIE_SECURE: 'true', // verify checks the production cookie, sent as if over https
    TRUST_PROXY: '1', // the Secure session cookie is set when the request says it came over https
    CORS_ORIGINS: 'http://localhost:5173',
    API_RATE_LIMIT_MAX: '10000',
    AUTH_RATE_LIMIT_MAX: '10000',
    LOOKUP_RATE_LIMIT_MAX: '10000',
    BOOKING_LOOKUP_RATE_LIMIT_MAX: '10000', // EBS-64: Vitest proves the 429 with a low limit
    ENQUIRY_RATE_LIMIT_MAX: '10000', // EBS-105: the flows send many enquiries from one account; Vitest proves the 429 with 5
    FORGOT_PASSWORD_EMAIL_LIMIT: '10000',
    FORGOT_PASSWORD_IP_LIMIT: '10000',
    // Payments (EBS-63): the local fake provider (charges nobody). Card and GCash only, so a Maya
    // payment is the 422 case. The reconcile timer is as slow as allowed: the flow settles by
    // reading, and `processing` attempts stay as they are.
    // `up --provider stripe` (EBS-63) switches to Stripe test mode: see stripeSettings.
    PAYMENT_PROVIDER: 'fake',
    FAKE_PAYMENT_METHODS: 'card,gcash',
    PAYMENT_RECONCILE_INTERVAL_SECONDS: '300',
    STRIPE_SECRET_KEY: '', // a key in the shell never reaches the server unless `--provider stripe`
    PHOTO_DIR: '.verify/photos', // profile photos (EBS-57); `up` empties it, relative to the repo root
};
const DB_NAME = 'hollow-hall-verify';

// ---------- Stripe test mode (`up --provider stripe`, EBS-63) ----------

const STRIPE_ENV_FILE = () =>
    process.env.STRIPE_ENV_FILE ?? join(homedir(), '.config', 'hollow-hall', 'stripe-test.env');
const STRIPE_TEST_KEY = /^(sk|rk|rkcs)_test_[A-Za-z0-9_]+$/;

// The Stripe test key from the env file outside the repo. Presence and prefix are checked; the
// value is returned to the caller and never printed, logged or put in an error.
function readStripeKey() {
    const file = STRIPE_ENV_FILE();
    if (!existsSync(file)) {
        throw new VerifyError(
            'The Stripe test key file does not exist.',
            'Create ~/.config/hollow-hall/stripe-test.env (STRIPE_SECRET_KEY=...) or set STRIPE_ENV_FILE.',
        );
    }
    const line = readFileSync(file, 'utf8')
        .split('\n')
        .find((l) => l.startsWith('STRIPE_SECRET_KEY='));
    const key = line
        ?.slice('STRIPE_SECRET_KEY='.length)
        .trim()
        .replace(/^["']|["']$/g, '');
    if (!key) throw new VerifyError('STRIPE_SECRET_KEY is not set in the Stripe env file.');
    if (key.includes('_live_') || !STRIPE_TEST_KEY.test(key)) {
        throw new VerifyError(
            'STRIPE_SECRET_KEY is not a Stripe test key (sk_test_, rk_test_ or rkcs_test_).',
            'Only test keys are used here.',
        );
    }
    return key;
}

// The server settings of `--provider`. Stripe: the reconcile timers (payments and refunds) run
// every 5 s, the smallest the API allows, so the proof does not wait.
function providerSettings(name) {
    if (name === undefined || name === 'fake') return { name: 'fake', env: {} };
    if (name !== 'stripe') {
        throw new VerifyError(`Unknown --provider "${name}".`, 'Use fake (default) or stripe.');
    }
    return {
        name,
        env: {
            PAYMENT_PROVIDER: 'stripe',
            STRIPE_SECRET_KEY: readStripeKey(),
            PAYMENT_RECONCILE_INTERVAL_SECONDS: '5',
        },
    };
}

const serverProvider = () => readServer(ROOT).provider ?? 'fake';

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

// ---------- the mail catcher (mailcatcher.mjs, started by `up`) ----------

// Asks the catcher's control API: { refusing, messages }. Texts are never returned, only hashes.
async function mailCtl(method, path) {
    const { mailCtlPort } = readServer(ROOT);
    const res = await fetch(`http://127.0.0.1:${mailCtlPort}${path}`, { method });
    return res.json();
}
const mail = {
    list: () => mailCtl('GET', '/messages'),
    clear: () => mailCtl('DELETE', '/messages'),
    refuse: (on) => mailCtl('POST', `/refuse?on=${on ? 'true' : 'false'}`),
};

// ---------- the API ----------

// The body is JSON (an object), multipart (FormData: fetch adds the boundary), or `{ raw,
// contentType }` for a body sent as it is (a broken multipart one).
function requestBody(body) {
    if (body === undefined) return { payload: undefined, headers: {} };
    if (body instanceof FormData) return { payload: body, headers: {} };
    if (typeof body?.raw === 'string') {
        return { payload: body.raw, headers: { 'Content-Type': body.contentType } };
    }
    return { payload: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } };
}

async function call(origin, method, path, body, headers = {}) {
    const { payload, headers: bodyHeaders } = requestBody(body);
    const res = await fetch(new URL(path, origin), {
        method,
        headers: {
            ...bodyHeaders,
            // The verify server runs on plain http behind no proxy. TRUST_PROXY=1 makes it believe
            // this header, so it sets the Secure session cookie (as it does behind the real proxy).
            'X-Forwarded-Proto': 'https',
            ...headers,
        },
        body: payload,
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

// One browser: the hh.sid cookie and the CSRF token. `file` keeps it between `api` commands.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_PATH = '/api/v1/auth/csrf';
const isClearedCookie = (line) => /^[^=]+=;/.test(line) || /Expires=Thu, 01 Jan 1970/i.test(line);

class Browser {
    constructor(origin, file = null) {
        this.origin = origin;
        this.file = file;
        const saved = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
        this.cookie = saved.cookie ?? null; // 'hh.sid=<signed value>'
        this.token = saved.token ?? null;
    }

    save() {
        if (!this.file) return;
        writeFileSync(this.file, JSON.stringify({ cookie: this.cookie, token: this.token }) + '\n');
    }

    copy() {
        const other = new Browser(this.origin);
        other.cookie = this.cookie;
        other.token = this.token;
        return other;
    }

    remember(res) {
        for (const line of res.headers.getSetCookie()) {
            const [pair] = line.split(';');
            if (!pair.startsWith('hh.sid=')) continue;
            this.cookie = isClearedCookie(line) ? null : pair;
        }
        this.save();
    }

    // The session id inside the signed cookie (`s:<sid>.<signature>`)
    get sid() {
        if (!this.cookie) return null;
        const value = decodeURIComponent(this.cookie.slice('hh.sid='.length));
        return value.startsWith('s:') ? value.slice(2, value.lastIndexOf('.')) : null;
    }

    // csrf: 'auto' (default) asks GET /auth/csrf first for a write and sends that token,
    // 'none' sends no token, 'stale' sends a token that is not this session's, anything
    // else is sent as it is.
    async request(method, path, body, { headers = {}, csrf = 'auto', origin } = {}) {
        const send = { ...headers };
        if (origin) send.Origin = origin;
        const extraCookie = send.Cookie;
        if (!SAFE_METHODS.has(method)) {
            if (csrf === 'auto') {
                const boot = await this.request('GET', CSRF_PATH);
                this.token = boot.body?.token ?? this.token;
                send['X-CSRF-Token'] = this.token;
            } else if (csrf === 'stale') {
                send['X-CSRF-Token'] = randomBytes(32).toString('base64url');
            } else if (csrf !== 'none') {
                send['X-CSRF-Token'] = csrf;
            }
        }
        if (this.cookie) send.Cookie = extraCookie ? `${this.cookie}; ${extraCookie}` : this.cookie;
        const res = await call(this.origin, method, path, body, send);
        this.remember(res);
        return res;
    }
}

// What a reader of the evidence may see: the shape of Set-Cookie (flags), never its value, and
// the CSRF token's length instead of the token.
function redactedResponse(res) {
    const cookies = res.headers
        .getSetCookie()
        .map((line) => line.replace(/^([^=]+)=[^;]*/, '$1=[value]'));
    let body = res.body;
    if (typeof body?.token === 'string') body = { ...body, token: `[${body.token.length} chars]` };
    return { body, ...(cookies.length ? { setCookie: cookies } : {}) };
}

// Opens a connection to the verify database for `sign-in-as` and the flows.
async function withVerifyDb(fn) {
    const { mongoUri } = readServer(ROOT);
    const conn = await mongoose
        .createConnection(mongoUri, { serverSelectionTimeoutMS: 3000 })
        .asPromise();
    try {
        return await fn(conn.db);
    } finally {
        await conn.close();
    }
}

// There is no sign-in route yet (EBS-51), so this puts a user and a session document
// into the verify database and gives `browser` the cookie, signed with the verify-only secret
// the way express-session signs it. The session is shaped as connect-mongo stores it
// (stringify: false).
async function signInAs(browser, email, { admin = false } = {}) {
    const sessionDoc = await withVerifyDb(async (db) => {
        const users = db.collection('users');
        const now = new Date();
        let user = await users.findOne({ email });
        if (!user) {
            // '!' is not a bcrypt hash: nobody can sign in with a password as this user
            await users.insertOne({
                firstName: 'Verify',
                lastName: 'User',
                email,
                passwordHash: '!',
                role: admin ? 'admin' : 'customer',
                createdAt: now,
                updatedAt: now,
            });
            user = await users.findOne({ email });
        } else if (admin) {
            await users.updateOne({ _id: user._id }, { $set: { role: 'admin' } });
        }
        const sid = randomBytes(24).toString('base64url');
        const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
        const doc = {
            _id: sid,
            expires,
            session: {
                cookie: {
                    originalMaxAge: 7 * 24 * 60 * 60 * 1000,
                    expires,
                    secure: true,
                    httpOnly: true,
                    path: '/',
                    sameSite: 'lax',
                },
                userId: String(user._id),
                csrfToken: randomBytes(32).toString('base64url'),
            },
        };
        await db.collection('sessions').insertOne(doc);
        return doc;
    });
    const signature = createHmac('sha256', VERIFY_SESSION_SECRET)
        .update(sessionDoc._id)
        .digest('base64')
        .replace(/=+$/, '');
    browser.cookie = `hh.sid=${encodeURIComponent(`s:${sessionDoc._id}.${signature}`)}`;
    browser.token = sessionDoc.session.csrfToken;
    browser.save();
    return { userId: sessionDoc.session.userId, role: admin ? 'admin' : 'customer' };
}

const originOf = (state) => new URL(state.base).origin;

// `--file <field>=<path>[;type=<mime>]`: a multipart body with that file (the path is relative to
// the repo root). The type is sent as declared; the server reads the real type from the bytes.
function fileBody(spec) {
    const match = /^([^=;]+)=([^;]+)(?:;type=(.+))?$/.exec(String(spec));
    if (!match) {
        throw new VerifyError(
            `Bad --file value: ${spec}`,
            'Use --file <field>=<path>[;type=<mime>], e.g. --file photo=scripts/verify/fixtures/photo.png',
        );
    }
    const [, field, path, type] = match;
    const file = resolve(ROOT, path);
    if (!existsSync(file))
        throw new VerifyError(`No such file: ${path}`, 'Paths are relative to the repo root.');
    const name = path.split('/').pop();
    const mime =
        type ??
        (name.endsWith('.png')
            ? 'image/png'
            : name.endsWith('.jpg')
              ? 'image/jpeg'
              : 'application/octet-stream');
    const form = new FormData();
    form.append(field, new Blob([readFileSync(file)], { type: mime }), name);
    return {
        body: form,
        shown: { file: { field, name, type: mime, bytes: readFileSync(file).length } },
    };
}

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
    lastName: 'SENTINEL-LAST-ebs55',
    profileFirst: 'SENTINEL-PFIRST-ebs57',
    profileLast: 'SENTINEL-PLAST-ebs57',
    mobile: '0917-555-7357', // as typed
    mobileStored: '+639175557357', // as stored
    badMobile: 'SENTINEL-BADMOBILE-ebs57',
    city: 'SENTINEL-CITY-ebs57',
    photoName: 'SENTINEL-FILE-ebs57.png',
    photoBytes: 'SENTINEL-BYTES-ebs57',
    // The text of an enquiry reply (`flow enquiries` sends it): in the e-mail, never in the log
    replyText: 'SENTINEL-REPLY-ebs70',
};
// The cookie rides next to the real session cookie (an unknown cookie name is ignored); the CSRF
// token sentinel is sent in a rejected write, because a real write needs the real token.
const LOG_HEADERS = {
    Cookie: `tracking=${LOG_SENTINELS.cookie}`,
    Authorization: `Bearer ${LOG_SENTINELS.bearer}`,
};
const GOOD_REQUEST_ID = 'verify-logging-ebs54';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Reads the server log of this instance and checks it. The dev format prints
// `<time> <level> [<id8>]: Request finished {"method":...}`.
function loggingChecks(state, ctx = {}) {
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
    // The real session id, cookie value and CSRF token of the signed-in browser (never printed here)
    const secrets = [
        ctx.realSid,
        ctx.realCookieValue,
        ctx.realToken,
        ctx.signInSid,
        ctx.signInCookieValue,
        ctx.signInToken,
    ].filter(Boolean);
    add(
        'log has no real session id, cookie value or CSRF token',
        secrets.length >= 2 &&
            !secrets.some(
                (value) => log.includes(value) || log.includes(decodeURIComponent(value)),
            ),
        secrets.length >= 2
            ? 'a session secret is in the log'
            : 'the flow had no signed-in browser',
    );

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
        'POST /api/v1/auth/lookup 200',
        'POST /api/v1/auth/lookup 422',
        'POST (unmatched) 403', // the CSRF check answers before routing
        'GET /api/v1/auth/me 200',
        'POST /api/v1/auth/sign-out 200',
        'POST /api/v1/auth/sign-in 200',
        'POST /api/v1/auth/sign-in 401',
        'GET (unmatched) 404',
        'PATCH /api/v1/account/profile 200',
        'PATCH /api/v1/account/profile 422',
        'POST /api/v1/account/profile/photo 200',
        'POST /api/v1/account/profile/photo 422',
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
const LOOKUP = '/api/v1/auth/lookup';
const LOOKUP_V2 = '/api/v2/auth/lookup';
const SIGN_IN = '/api/v1/auth/sign-in';
const SIGN_IN_V2 = '/api/v2/auth/sign-in';
const FORGOT = '/api/v1/auth/forgot-password';
const FORGOT_V2 = '/api/v2/auth/forgot-password';
const RESET = '/api/v1/auth/reset-password';
const RESET_V2 = '/api/v2/auth/reset-password';
const ME = '/api/v1/auth/me';
const FORGOT_MESSAGE = "We've sent a reset link.";
const GONE_MESSAGE = 'This reset link has expired or was already used.';
const WRONG_LOGIN = 'Wrong email or password.';
const PASSWORD = 'Password123!';
// What register answers: { user: { id, name, email, role } }, nothing else, never a password
const isNewUser = (b, email, name = 'Verify User') =>
    Object.keys(b ?? {}).join() === 'user' &&
    Object.keys(b.user).sort().join() === 'email,id,name,role' &&
    /^[0-9a-f]{24}$/.test(b.user.id) &&
    b.user.name === name &&
    b.user.email === email &&
    b.user.role === 'customer' &&
    !/password|hash/i.test(JSON.stringify(b));
const hasNewSession = (res, ctx) => {
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('hh.sid='));
    return (
        Boolean(cookie) &&
        /HttpOnly/.test(cookie) &&
        /Secure/.test(cookie) &&
        ctx.browser.sid !== ctx.sidBefore
    );
};
const PROFILE = '/api/v1/account/profile';
const PROFILE_V2 = '/api/v2/account/profile';
const PHOTO = '/api/v1/account/profile/photo';
const PHOTO_V2 = '/api/v2/account/profile/photo';
const PHOTO_TYPE_MESSAGE = 'Use a JPG or PNG photo.';
const FIXTURES = join(ROOT, 'scripts', 'verify', 'fixtures');
const PHOTO_DIR = join(ROOT, '.verify', 'photos'); // SERVER_ENV.PHOTO_DIR, as the server resolves it
const PROFILE_KEYS = 'city,email,firstName,lastName,memberSince,mobile';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// A multipart body with one file part (a fixture, or the given bytes) in the given field
function photoForm({ fixture = 'photo.png', bytes, field = 'photo', name = fixture } = {}) {
    const data = bytes ?? readFileSync(join(FIXTURES, fixture));
    const form = new FormData();
    form.append(field, new Blob([data], { type: 'image/png' }), name);
    return form;
}
const photoFiles = () => (existsSync(PHOTO_DIR) ? readdirSync(PHOTO_DIR).sort() : []);
const userDoc = (email) => withVerifyDb((db) => db.collection('users').findOne({ email }));
// Photos in the folder must be exactly the ones some user points at: no orphan, no missing file
const photosMatchUsers = () =>
    withVerifyDb((db) => db.collection('users').distinct('photoUrl')).then(
        (keys) => JSON.stringify(keys.filter(Boolean).sort()) === JSON.stringify(photoFiles()),
    );
const isProfile = (b, expected = {}) =>
    Object.keys(b?.profile ?? {})
        .sort()
        .join() === PROFILE_KEYS &&
    Object.entries(expected).every(([key, value]) => b.profile[key] === value) &&
    !/password|hash|role|photo/i.test(JSON.stringify(b.profile));
export const FLOWS = {
    smoke: {
        about: 'Health, lookup 200/422/403, register 201/409/422 (session started, role, names, password bytes), API versions (v2 fallback, unsupported), the shared error shapes, and the removed routes',
        steps: [
            {
                name: 'health',
                route: 'GET /health',
                request: () => ['GET', '/health'],
                status: 200,
                check: (b) => b?.status === 'ok',
            },
            {
                name: 'lookup unknown email: 200 { exists: false }',
                route: 'POST /api/v1/auth/lookup',
                request: (ctx) => [
                    'POST',
                    LOOKUP,
                    { email: (ctx.email = `verify-${Date.now()}@example.com`) },
                ],
                status: 200,
                check: (b) => Object.keys(b ?? {}).join() === 'exists' && b.exists === false,
            },
            {
                name: 'register: 201 { user }, a new hh.sid, no password',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => {
                    ctx.sidBefore = ctx.browser.sid;
                    return [
                        'POST',
                        REGISTER,
                        {
                            firstName: 'Verify',
                            lastName: 'User',
                            email: ctx.email,
                            password: PASSWORD,
                        },
                    ];
                },
                status: 201,
                check: (b, ctx, res) => isNewUser(b, ctx.email) && hasNewSession(res, ctx),
            },
            {
                name: 'me right after register: 200, the new user is signed in',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', '/api/v1/auth/me'],
                status: 200,
                check: (b, ctx) => b?.user?.email === ctx.email && b.user.name === 'Verify User',
            },
            {
                name: 'lookup registered email, other case and spaces: 200 { exists: true }',
                route: 'POST /api/v1/auth/lookup',
                request: (ctx) => ['POST', LOOKUP, { email: `  ${ctx.email.toUpperCase()} ` }],
                status: 200,
                check: (b) => Object.keys(b ?? {}).join() === 'exists' && b.exists === true,
            },
            {
                name: 'lookup bad email: 422',
                route: 'POST /api/v1/auth/lookup',
                request: () => ['POST', LOOKUP, { email: 'bad' }],
                status: 422,
                check: (b) =>
                    b?.message === 'Check the highlighted fields.' &&
                    typeof b?.errors?.email === 'string',
            },
            {
                name: 'lookup with no CSRF token: 403',
                route: 'POST /api/v1/auth/lookup',
                request: (ctx) => ['POST', LOOKUP, { email: ctx.email }, {}, { csrf: 'none' }],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'register same email: 409',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    REGISTER,
                    { firstName: 'Verify', lastName: 'User', email: ctx.email, password: PASSWORD },
                ],
                status: 409,
                check: (b) =>
                    typeof b?.message === 'string' &&
                    typeof b?.errors?.email === 'string' &&
                    b.error === undefined,
            },
            {
                name: 'register one-word name (no lastName): 422',
                route: 'POST /api/v1/auth/register',
                request: () => [
                    'POST',
                    REGISTER,
                    { firstName: 'Ana', email: 'x55@example.com', password: PASSWORD },
                ],
                status: 422,
                check: (b) =>
                    typeof b?.errors?.lastName === 'string' && b.errors.firstName === undefined,
            },
            {
                name: 'register with only { name }: 422 for both names',
                route: 'POST /api/v1/auth/register',
                request: () => [
                    'POST',
                    REGISTER,
                    { name: 'Ana Reyes', email: 'x55@example.com', password: PASSWORD },
                ],
                status: 422,
                check: (b) =>
                    typeof b?.errors?.firstName === 'string' &&
                    typeof b?.errors?.lastName === 'string',
            },
            {
                name: 'register 73-byte password: 422',
                route: 'POST /api/v1/auth/register',
                request: () => [
                    'POST',
                    REGISTER,
                    {
                        firstName: 'Ana',
                        lastName: 'Reyes',
                        email: 'x55@example.com',
                        password: 'a'.repeat(73),
                    },
                ],
                status: 422,
                check: (b) => typeof b?.errors?.password === 'string',
            },
            {
                name: 'register with "role":"admin": 201 and role customer',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    REGISTER,
                    {
                        firstName: 'Verify',
                        lastName: 'Admin',
                        email: (ctx.adminEmail = `verify-admin-${Date.now()}@example.com`),
                        password: PASSWORD,
                        role: 'admin',
                    },
                ],
                status: 201,
                check: (b, ctx) => isNewUser(b, ctx.adminEmail, 'Verify Admin'),
            },
            {
                name: 'register bad email and short password: 422',
                route: 'POST /api/v1/auth/register',
                request: () => [
                    'POST',
                    REGISTER,
                    { firstName: 'V', lastName: 'W', email: 'bad', password: 'x' },
                ],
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
                name: 'v2 falls back to v1 lookup: 200',
                route: 'POST /api/v2/auth/lookup',
                request: (ctx) => ['POST', LOOKUP_V2, { email: ctx.email }],
                status: 200,
                check: (b) => b?.exists === true,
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
    session: {
        about: 'Cookie session: csrf token, me 401, CSRF on every write, foreign origin, sign-in-as, session document shape, me 200, stale token, sign-out, destroyed session, new anonymous session, v2 twins',
        steps: [
            {
                name: 'GET csrf: { token } and an hh.sid cookie with the session flags',
                route: 'GET /api/v1/auth/csrf',
                request: () => ['GET', '/api/v1/auth/csrf'],
                status: 200,
                check: (b, ctx, res) => {
                    ctx.firstToken = b?.token;
                    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('hh.sid='));
                    return (
                        Object.keys(b ?? {}).join() === 'token' &&
                        /^[A-Za-z0-9_-]{43,}$/.test(b.token) &&
                        /HttpOnly/.test(cookie ?? '') &&
                        /Secure/.test(cookie ?? '') &&
                        /SameSite=Lax/.test(cookie ?? '') &&
                        Math.abs(
                            Date.parse(/Expires=([^;]+)/.exec(cookie)?.[1]) -
                                (Date.now() + 7 * 86400_000),
                        ) < 60_000
                    );
                },
            },
            {
                name: 'me without signing in: 401',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', '/api/v1/auth/me'],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'register with no CSRF token: 403',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    REGISTER,
                    {
                        firstName: 'V',
                        lastName: 'W',
                        email: (ctx.email = `v56-${Date.now()}@example.com`),
                        password: 'Password123!',
                    },
                    {},
                    { csrf: 'none' },
                ],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'register with a stale CSRF token: 403',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    REGISTER,
                    { firstName: 'V', lastName: 'W', email: ctx.email, password: 'Password123!' },
                    {},
                    { csrf: 'stale' },
                ],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'register with the session token: 201 { user }, new session and new CSRF token',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => {
                    ctx.sidBefore = ctx.browser.sid;
                    ctx.tokenBefore = ctx.browser.token;
                    return [
                        'POST',
                        REGISTER,
                        {
                            firstName: 'V',
                            lastName: 'W',
                            email: ctx.email,
                            password: 'Password123!',
                        },
                    ];
                },
                status: 201,
                check: (b, ctx, res) => isNewUser(b, ctx.email, 'V W') && hasNewSession(res, ctx),
            },
            {
                name: 'the CSRF token from before register is refused: 403',
                route: 'POST /api/v1/auth/lookup',
                request: (ctx) => [
                    'POST',
                    LOOKUP,
                    { email: ctx.email },
                    {},
                    { csrf: ctx.tokenBefore },
                ],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'me with the session register made: 200',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', '/api/v1/auth/me'],
                status: 200,
                check: (b, ctx) => b?.user?.email === ctx.email && b.user.name === 'V W',
            },
            {
                name: 'write from a foreign origin: 403',
                route: 'POST /api/v1/auth/sign-out',
                request: () => [
                    'POST',
                    '/api/v1/auth/sign-out',
                    undefined,
                    {},
                    { origin: 'https://evil.example' },
                ],
                status: 403,
                check: (b) => b?.message === 'Origin not allowed.',
            },
            {
                name: 'sign in as the registered user (session document + signed cookie)',
                route: null,
                custom: async (ctx) => {
                    ctx.anonymousToken = ctx.browser.token;
                    ctx.signedIn = await signInAs(ctx.browser, ctx.email);
                    ctx.stolen = ctx.browser.copy(); // the cookie a thief would hold
                    return { ok: Boolean(ctx.browser.sid) };
                },
            },
            {
                name: 'the sessions document is an object with a string userId',
                route: null,
                custom: async (ctx) => {
                    const doc = await withVerifyDb((db) =>
                        db.collection('sessions').findOne({ _id: ctx.browser.sid }),
                    );
                    const ok =
                        typeof doc?._id === 'string' &&
                        doc.expires instanceof Date &&
                        typeof doc.session === 'object' &&
                        doc.session.userId === ctx.signedIn.userId;
                    return { ok, detail: `_id ${typeof doc?._id}, session ${typeof doc?.session}` };
                },
            },
            {
                name: 'me signed in: 200 { user } without a password',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', '/api/v1/auth/me'],
                status: 200,
                check: (b, ctx) =>
                    b?.user?.id === ctx.signedIn.userId &&
                    b.user.email === ctx.email &&
                    b.user.role === 'customer' &&
                    !/password|hash/i.test(JSON.stringify(b)),
            },
            {
                name: 'sign out with a stale CSRF token: 403',
                route: 'POST /api/v1/auth/sign-out',
                request: () => ['POST', '/api/v1/auth/sign-out', undefined, {}, { csrf: 'stale' }],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'sign out: 200 { ok: true } and the cookie is cleared',
                route: 'POST /api/v1/auth/sign-out',
                request: () => ['POST', '/api/v1/auth/sign-out'],
                status: 200,
                check: (b, ctx, res) =>
                    b?.ok === true &&
                    res.headers
                        .getSetCookie()
                        .some((c) => isClearedCookie(c) && c.startsWith('hh.sid=')) &&
                    ctx.browser.cookie === null,
            },
            {
                name: 'the destroyed session: me with the old cookie is 401',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', '/api/v1/auth/me', undefined, {}, { browser: 'stolen' }],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'GET csrf again: a new anonymous session and a new token',
                route: 'GET /api/v1/auth/csrf',
                request: () => ['GET', '/api/v1/auth/csrf'],
                status: 200,
                check: (b, ctx) => typeof b?.token === 'string' && b.token !== ctx.anonymousToken,
            },
            {
                name: 'sign out of the anonymous session: 200',
                route: 'POST /api/v1/auth/sign-out',
                request: () => ['POST', '/api/v1/auth/sign-out'],
                status: 200,
                check: (b) => b?.ok === true,
            },
            {
                name: 'v2 csrf twin: 200 { token }',
                route: 'GET /api/v2/auth/csrf',
                request: () => ['GET', '/api/v2/auth/csrf'],
                status: 200,
                check: (b) => typeof b?.token === 'string',
            },
            {
                name: 'v2 me twin: 401 when signed out',
                route: 'GET /api/v2/auth/me',
                request: () => ['GET', '/api/v2/auth/me'],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'v2 sign-out twin: 200',
                route: 'POST /api/v2/auth/sign-out',
                request: () => ['POST', '/api/v2/auth/sign-out'],
                status: 200,
                check: (b) => b?.ok === true,
            },
        ],
    },
    signin: {
        about: 'Sign-in: register, sign out, plant an anonymous session, sign in (200 { user }, new hh.sid, planted id dead, old CSRF token 403, me 200), wrong password and unknown email (same 401), 422, CSRF 403, v2 twin',
        steps: [
            {
                name: 'register a fresh user: 201',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    REGISTER,
                    {
                        firstName: 'Verify',
                        lastName: 'User',
                        email: (ctx.email = `v51-${Date.now()}@example.com`),
                        password: PASSWORD,
                    },
                ],
                status: 201,
                check: (b, ctx) => isNewUser(b, ctx.email),
            },
            {
                name: 'sign out: 200',
                route: 'POST /api/v1/auth/sign-out',
                request: () => ['POST', '/api/v1/auth/sign-out'],
                status: 200,
                check: (b, ctx) => b?.ok === true && ctx.browser.cookie === null,
            },
            {
                name: 'start an anonymous session and keep a copy of it (the planted id)',
                route: null,
                custom: async (ctx) => {
                    const res = await ctx.browser.request('GET', CSRF_PATH);
                    ctx.planted = ctx.browser.copy();
                    ctx.tokenBefore = ctx.browser.token;
                    ctx.anon = new Browser(ctx.browser.origin); // a second visitor, for the failures
                    return { ok: res.status === 200 && Boolean(ctx.browser.sid) };
                },
            },
            {
                name: 'sign in (other case, spaces around the email): 200 { user }, a new hh.sid with the session flags',
                route: 'POST /api/v1/auth/sign-in',
                request: (ctx) => {
                    ctx.sidBefore = ctx.browser.sid;
                    return [
                        'POST',
                        SIGN_IN,
                        { email: ` ${ctx.email.toUpperCase()} `, password: PASSWORD },
                    ];
                },
                status: 200,
                check: (b, ctx, res) => {
                    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('hh.sid='));
                    return (
                        isNewUser(b, ctx.email) &&
                        hasNewSession(res, ctx) &&
                        /SameSite=Lax/.test(cookie) &&
                        Math.abs(
                            Date.parse(/Expires=([^;]+)/.exec(cookie)?.[1]) -
                                (Date.now() + 7 * 86400_000),
                        ) < 60_000 &&
                        res.headers.get('cache-control') === 'no-store' &&
                        !/token|csrf|sid/i.test(JSON.stringify(b))
                    );
                },
            },
            {
                name: 'me with the new session: 200, the same user',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', '/api/v1/auth/me'],
                status: 200,
                check: (b, ctx) => b?.user?.email === ctx.email,
            },
            {
                name: 'the CSRF token from before sign-in is refused: 403',
                route: 'POST /api/v1/auth/lookup',
                request: (ctx) => [
                    'POST',
                    LOOKUP,
                    { email: ctx.email },
                    {},
                    { csrf: ctx.tokenBefore },
                ],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'the planted anonymous session id is dead: me is 401',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', '/api/v1/auth/me', undefined, {}, { browser: 'planted' }],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'wrong password: 401 "Wrong email or password."',
                route: 'POST /api/v1/auth/sign-in',
                request: (ctx) => [
                    'POST',
                    SIGN_IN,
                    { email: ctx.email, password: 'WrongPass1!' },
                    {},
                    { browser: 'anon' },
                ],
                status: 401,
                check: (b, ctx) => {
                    ctx.wrongBody = JSON.stringify(b);
                    return b?.message === WRONG_LOGIN && Object.keys(b).join() === 'message';
                },
            },
            {
                name: 'unknown email: 401, the same body as a wrong password',
                route: 'POST /api/v1/auth/sign-in',
                request: () => [
                    'POST',
                    SIGN_IN,
                    { email: 'nobody-v51@example.com', password: PASSWORD },
                    {},
                    { browser: 'anon' },
                ],
                status: 401,
                check: (b, ctx) => JSON.stringify(b) === ctx.wrongBody,
            },
            {
                name: 'the failed tries start no session: me is 401 for that visitor',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', '/api/v1/auth/me', undefined, {}, { browser: 'anon' }],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'bad email and empty password: 422 with errors.email and errors.password',
                route: 'POST /api/v1/auth/sign-in',
                request: () => [
                    'POST',
                    SIGN_IN,
                    { email: 'bad', password: '' },
                    {},
                    { browser: 'anon' },
                ],
                status: 422,
                check: (b) =>
                    typeof b?.errors?.email === 'string' && typeof b?.errors?.password === 'string',
            },
            {
                name: 'right password with no CSRF token: 403',
                route: 'POST /api/v1/auth/sign-in',
                request: (ctx) => [
                    'POST',
                    SIGN_IN,
                    { email: ctx.email, password: PASSWORD },
                    {},
                    { browser: 'anon', csrf: 'none' },
                ],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'right password with a stale CSRF token: 403',
                route: 'POST /api/v1/auth/sign-in',
                request: (ctx) => [
                    'POST',
                    SIGN_IN,
                    { email: ctx.email, password: PASSWORD },
                    {},
                    { browser: 'anon', csrf: 'stale' },
                ],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'v2 sign-in twin: 200 { user }',
                route: 'POST /api/v2/auth/sign-in',
                request: (ctx) => [
                    'POST',
                    SIGN_IN_V2,
                    { email: ctx.email, password: PASSWORD },
                    {},
                    { browser: 'anon' },
                ],
                status: 200,
                check: (b, ctx) => isNewUser(b, ctx.email),
            },
        ],
    },
    reset: {
        about: 'Password reset: register and sign in on two browsers, forgot-password (same 200 for a known and an unknown email, one stored SHA-256 hash, expiry +30 min), a planted known token resets (200), both browsers are signed out, the old password is dead and the new one works, the same token and an expired one are 410, 400 and 422 and CSRF 403, v2 twins',
        steps: [
            {
                name: 'register a fresh user (browser A is signed in): 201',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    REGISTER,
                    {
                        firstName: 'Verify',
                        lastName: 'User',
                        email: (ctx.email = `v73-${Date.now()}@example.com`),
                        password: PASSWORD,
                    },
                ],
                status: 201,
                check: (b, ctx) => isNewUser(b, ctx.email),
            },
            {
                name: 'sign in on a second browser B, and make a third visitor with no sign-in',
                route: null,
                custom: async (ctx) => {
                    ctx.jarB = new Browser(ctx.browser.origin);
                    ctx.visitor = new Browser(ctx.browser.origin);
                    const res = await ctx.jarB.request('POST', SIGN_IN, {
                        email: ctx.email,
                        password: PASSWORD,
                    });
                    const me = await ctx.jarB.request('GET', ME);
                    return { ok: res.status === 200 && me.status === 200 };
                },
            },
            {
                name: 'forgot-password for the known email: 200 with the exact message',
                route: 'POST /api/v1/auth/forgot-password',
                request: (ctx) => [
                    'POST',
                    FORGOT,
                    { email: ` ${ctx.email.toUpperCase()} ` },
                    {},
                    { browser: 'visitor' },
                ],
                status: 200,
                check: (b, ctx) => {
                    ctx.forgotBody = JSON.stringify(b);
                    return b?.message === FORGOT_MESSAGE && Object.keys(b).join() === 'message';
                },
            },
            {
                name: 'one reset document: tokenHash is 64 hex, expiresAt is createdAt + 30 minutes, not used (the mail goes out after the answer)',
                route: null,
                custom: async (ctx) => {
                    for (let i = 0; i < 30; i++) {
                        const found = await withVerifyDb(async (db) => {
                            const user = await db.collection('users').findOne({ email: ctx.email });
                            ctx.userId = user._id;
                            return db
                                .collection('passwordResets')
                                .find({ userId: user._id })
                                .toArray();
                        });
                        if (found.length > 0) {
                            const [doc] = found;
                            ctx.mailedHash = doc.tokenHash;
                            ctx.documentsBefore = await withVerifyDb((db) =>
                                db.collection('passwordResets').countDocuments({}),
                            );
                            return {
                                ok:
                                    found.length === 1 &&
                                    /^[0-9a-f]{64}$/.test(doc.tokenHash) &&
                                    doc.expiresAt.getTime() - doc.createdAt.getTime() ===
                                        30 * 60_000 &&
                                    doc.usedAt === null &&
                                    Object.keys(doc).sort().join() ===
                                        '_id,createdAt,expiresAt,tokenHash,usedAt,userId',
                                detail: `documents: ${found.length}`,
                            };
                        }
                        await sleep(100);
                    }
                    return { ok: false, detail: 'no reset document after 3 seconds' };
                },
            },
            {
                name: 'forgot-password for an unknown email: 200, the same body',
                route: 'POST /api/v1/auth/forgot-password',
                request: () => [
                    'POST',
                    FORGOT,
                    { email: 'nobody-v73@example.com' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 200,
                check: (b, ctx) => JSON.stringify(b) === ctx.forgotBody,
            },
            {
                name: 'the unknown email made no document (the total did not change)',
                route: null,
                custom: async (ctx) => {
                    await sleep(500); // the background task has had time to run
                    const total = await withVerifyDb((db) =>
                        db.collection('passwordResets').countDocuments({}),
                    );
                    return {
                        ok: total === ctx.documentsBefore,
                        detail: `documents: ${total}, before: ${ctx.documentsBefore}`,
                    };
                },
            },
            {
                name: 'plant a known token (valid) and an expired one in the verify database',
                route: null,
                custom: async (ctx) => {
                    const plant = async (expiresAt) => {
                        const token = randomBytes(32).toString('base64url');
                        await withVerifyDb((db) =>
                            db.collection('passwordResets').insertOne({
                                userId: ctx.userId,
                                tokenHash: createHash('sha256').update(token).digest('hex'),
                                expiresAt,
                                usedAt: null,
                                createdAt: new Date(),
                            }),
                        );
                        return token;
                    };
                    ctx.token = await plant(new Date(Date.now() + 30 * 60_000));
                    ctx.expiredToken = await plant(new Date(Date.now() - 1000));
                    return { ok: ctx.token.length === 43 };
                },
            },
            {
                name: 'reset with a 7-byte password: 422 with errors.password, the link stays open',
                route: 'POST /api/v1/auth/reset-password',
                request: (ctx) => [
                    'POST',
                    RESET,
                    { token: ctx.token, password: 'Abcdef1' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 422,
                check: (b) => typeof b?.errors?.password === 'string',
            },
            {
                name: 'reset with a token that is not 43 base64url characters: 400',
                route: 'POST /api/v1/auth/reset-password',
                request: () => [
                    'POST',
                    RESET,
                    { token: 'short', password: 'NewPass123!' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 400,
                check: (b) => b?.message === 'This reset link is not valid.',
            },
            {
                name: 'reset with no CSRF token: 403, nothing changes',
                route: 'POST /api/v1/auth/reset-password',
                request: (ctx) => [
                    'POST',
                    RESET,
                    { token: ctx.token, password: 'NewPass123!' },
                    {},
                    { browser: 'visitor', csrf: 'none' },
                ],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'reset with the planted token and a new password: 200 { message }, no cookie, no session',
                route: 'POST /api/v1/auth/reset-password',
                request: (ctx) => [
                    'POST',
                    RESET,
                    { token: ctx.token, password: 'NewPass123!' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 200,
                check: (b, ctx, res) =>
                    Object.keys(b ?? {}).join() === 'message' &&
                    typeof b.message === 'string' &&
                    !JSON.stringify(b).includes(ctx.token) &&
                    res.headers.get('cache-control') === 'no-store',
            },
            {
                name: 'browser A is signed out everywhere: me is 401',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', ME],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'browser B is signed out too: me is 401',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', ME, undefined, {}, { browser: 'jarB' }],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'the reset did not sign the caller in: me is 401',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', ME, undefined, {}, { browser: 'visitor' }],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'the old password is dead: sign-in 401',
                route: 'POST /api/v1/auth/sign-in',
                request: (ctx) => [
                    'POST',
                    SIGN_IN,
                    { email: ctx.email, password: PASSWORD },
                    {},
                    { browser: 'visitor' },
                ],
                status: 401,
                check: (b) => b?.message === WRONG_LOGIN,
            },
            {
                name: 'the new password signs in: 200',
                route: 'POST /api/v1/auth/sign-in',
                request: (ctx) => [
                    'POST',
                    SIGN_IN,
                    { email: ctx.email, password: 'NewPass123!' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 200,
                check: (b, ctx) => isNewUser(b, ctx.email),
            },
            {
                name: 'the same token again: 410 "expired or already used"',
                route: 'POST /api/v1/auth/reset-password',
                request: (ctx) => [
                    'POST',
                    RESET,
                    { token: ctx.token, password: 'AnotherPass456!' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 410,
                check: (b) => b?.message === GONE_MESSAGE,
            },
            {
                name: 'an expired token that the TTL has not removed yet: 410',
                route: 'POST /api/v1/auth/reset-password',
                request: (ctx) => [
                    'POST',
                    RESET,
                    { token: ctx.expiredToken, password: 'NewPass123!' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 410,
                check: (b) => b?.message === GONE_MESSAGE,
            },
            {
                name: 'a well-formed token nobody issued: 410',
                route: 'POST /api/v1/auth/reset-password',
                request: () => [
                    'POST',
                    RESET,
                    { token: 'A'.repeat(43), password: 'NewPass123!' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 410,
                check: (b) => b?.message === GONE_MESSAGE,
            },
            {
                name: 'the reset deleted the other open link (the mailed one), and kept the used one',
                route: null,
                custom: async (ctx) => {
                    const left = await withVerifyDb((db) =>
                        db.collection('passwordResets').find({ userId: ctx.userId }).toArray(),
                    );
                    const usedHash = createHash('sha256').update(ctx.token).digest('hex');
                    return {
                        ok:
                            !left.some((d) => d.tokenHash === ctx.mailedHash) &&
                            left.some((d) => d.tokenHash === usedHash && d.usedAt instanceof Date),
                        detail: `left: ${left.length}`,
                    };
                },
            },
            {
                name: 'v2 twin of forgot-password: 200, the same body',
                route: 'POST /api/v2/auth/forgot-password',
                request: () => [
                    'POST',
                    FORGOT_V2,
                    { email: 'nobody-v73@example.com' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 200,
                check: (b, ctx) => JSON.stringify(b) === ctx.forgotBody,
            },
            {
                name: 'v2 twin of reset-password: 410 for an unknown token',
                route: 'POST /api/v2/auth/reset-password',
                request: () => [
                    'POST',
                    RESET_V2,
                    { token: 'A'.repeat(43), password: 'NewPass123!' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 410,
                check: (b) => b?.message === GONE_MESSAGE,
            },
        ],
    },
    profile: {
        about: 'Own profile and photo: register, read (mobile and city ""), update (names trimmed, mobile stored +639, city in address.city, user.name recomputed), 422 for names, mobile and overposting (email, role, password), clearing, CSRF 403, anonymous 401, photo 200 (png, jpg, old file removed, no orphan), 422 (text named .png, wrong field, over 5 MB, no file), broken multipart 400, v2 twins',
        steps: [
            {
                name: 'register a new user: 201',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => {
                    ctx.visitor = new Browser(ctx.browser.origin);
                    ctx.email = `verify-profile-${Date.now()}@example.com`;
                    return [
                        'POST',
                        REGISTER,
                        {
                            firstName: 'Verify',
                            lastName: 'User',
                            email: ctx.email,
                            password: PASSWORD,
                        },
                    ];
                },
                status: 201,
                check: (b, ctx) => isNewUser(b, ctx.email),
            },
            {
                name: 'read the profile: 200 { profile } with six keys, mobile and city ""',
                route: 'GET /api/v1/account/profile',
                request: () => ['GET', PROFILE],
                status: 200,
                check: (b, ctx, res) =>
                    isProfile(b, {
                        firstName: 'Verify',
                        lastName: 'User',
                        email: ctx.email,
                        mobile: '',
                        city: '',
                    }) &&
                    !Number.isNaN(Date.parse(b.profile.memberSince)) &&
                    res.headers.get('cache-control') === 'no-store',
            },
            {
                name: 'update: 200 { profile, user }, names trimmed, mobile +639175550142, city kept, user.name recomputed',
                route: 'PATCH /api/v1/account/profile',
                request: () => [
                    'PATCH',
                    PROFILE,
                    {
                        firstName: ' Ana ',
                        lastName: 'Cruz',
                        mobile: '0917-555 0142',
                        city: ' Makati City ',
                    },
                ],
                status: 200,
                check: (b, ctx) => {
                    ctx.saved = JSON.stringify(b?.profile);
                    return (
                        Object.keys(b ?? {})
                            .sort()
                            .join() === 'profile,user' &&
                        isProfile(b, {
                            firstName: 'Ana',
                            lastName: 'Cruz',
                            email: ctx.email,
                            mobile: '+639175550142',
                            city: 'Makati City',
                        }) &&
                        Object.keys(b.user).sort().join() === 'email,id,name,role' &&
                        b.user.name === 'Ana Cruz' &&
                        b.user.role === 'customer'
                    );
                },
            },
            {
                name: 'read again: the same profile as the update returned',
                route: 'GET /api/v1/account/profile',
                request: () => ['GET', PROFILE],
                status: 200,
                check: (b, ctx) => JSON.stringify(b?.profile) === ctx.saved,
            },
            {
                name: 'the stored user: mobile +639..., address.city, no name or flat city, updatedAt moved',
                route: null,
                custom: async (ctx) => {
                    const doc = await userDoc(ctx.email);
                    return {
                        ok:
                            doc?.mobile === '+639175550142' &&
                            doc?.address?.city === 'Makati City' &&
                            !('name' in doc) &&
                            !('city' in doc) &&
                            doc.updatedAt > doc.createdAt,
                        detail: JSON.stringify({ mobile: doc?.mobile, address: doc?.address }),
                    };
                },
            },
            {
                name: 'empty first name: 422 errors.firstName',
                route: 'PATCH /api/v1/account/profile',
                request: () => ['PATCH', PROFILE, { firstName: '', lastName: 'Cruz' }],
                status: 422,
                check: (b) => Object.keys(b?.errors ?? {}).join() === 'firstName',
            },
            {
                name: 'a landline as mobile: 422 errors.mobile',
                route: 'PATCH /api/v1/account/profile',
                request: () => [
                    'PATCH',
                    PROFILE,
                    { firstName: 'Ana', lastName: 'Cruz', mobile: '02 8123 4567' },
                ],
                status: 422,
                check: (b) => Object.keys(b?.errors ?? {}).join() === 'mobile',
            },
            {
                name: 'overposting email, role and password: 422, each key named',
                route: 'PATCH /api/v1/account/profile',
                request: () => [
                    'PATCH',
                    PROFILE,
                    {
                        firstName: 'Ana',
                        lastName: 'Cruz',
                        email: 'x@example.com',
                        role: 'admin',
                        password: 'Password999!',
                    },
                ],
                status: 422,
                check: (b) =>
                    Object.keys(b?.errors ?? {})
                        .sort()
                        .join() === 'email,password,role' &&
                    Object.values(b.errors).every((m) => m === 'This field cannot be changed.'),
            },
            {
                name: 'after the overposting: the stored email, role and password hash are unchanged',
                route: null,
                custom: async (ctx) => {
                    const doc = await userDoc(ctx.email);
                    return {
                        ok:
                            doc?.email === ctx.email &&
                            doc?.role === 'customer' &&
                            doc?.firstName === 'Ana' &&
                            /^\$2[aby]\$/.test(doc?.passwordHash ?? ''),
                    };
                },
            },
            {
                name: 'blank mobile and city clear them: 200, "" in the profile',
                route: 'PATCH /api/v1/account/profile',
                request: () => [
                    'PATCH',
                    PROFILE,
                    { firstName: 'Ana', lastName: 'Cruz', mobile: '', city: '' },
                ],
                status: 200,
                check: (b) => isProfile(b, { mobile: '', city: '' }),
            },
            {
                name: 'the cleared fields are gone from the stored user',
                route: null,
                custom: async (ctx) => {
                    const doc = await userDoc(ctx.email);
                    return { ok: !('mobile' in doc) && !('city' in (doc.address ?? {})) };
                },
            },
            {
                name: 'update with no CSRF token: 403',
                route: 'PATCH /api/v1/account/profile',
                request: () => [
                    'PATCH',
                    PROFILE,
                    { firstName: 'Changed', lastName: 'Cruz' },
                    {},
                    { csrf: 'none' },
                ],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'update with no session: 401',
                route: 'PATCH /api/v1/account/profile',
                request: () => [
                    'PATCH',
                    PROFILE,
                    { firstName: 'Anon', lastName: 'User' },
                    {},
                    { browser: 'visitor' },
                ],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'read with no session: 401',
                route: 'GET /api/v1/account/profile',
                request: () => ['GET', PROFILE, undefined, {}, { browser: 'visitor' }],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'upload a PNG: 200 { ok: true }, the stored key names a file with the same bytes',
                route: 'POST /api/v1/account/profile/photo',
                request: () => ['POST', PHOTO, photoForm({ fixture: 'photo.png' })],
                status: 200,
                check: (b) => b?.ok === true && Object.keys(b).join() === 'ok',
            },
            {
                name: 'the PNG is on disk under its stored key (a random name, not the client file name)',
                route: null,
                custom: async (ctx) => {
                    const key = (await userDoc(ctx.email))?.photoUrl;
                    ctx.firstKey = key;
                    const same =
                        /^[a-f0-9]{32}\.png$/.test(key ?? '') &&
                        readFileSync(join(PHOTO_DIR, key)).equals(
                            readFileSync(join(FIXTURES, 'photo.png')),
                        );
                    return { ok: same && (await photosMatchUsers()), detail: `key ${key}` };
                },
            },
            {
                name: 'upload a JPEG: 200, the old file is removed and no file is left over',
                route: 'POST /api/v1/account/profile/photo',
                request: () => ['POST', PHOTO, photoForm({ fixture: 'photo.jpg' })],
                status: 200,
                check: (b) => b?.ok === true,
            },
            {
                name: 'one file now: the JPEG under the new key, the PNG gone',
                route: null,
                custom: async (ctx) => {
                    const key = (await userDoc(ctx.email))?.photoUrl;
                    ctx.secondKey = key;
                    return {
                        ok:
                            /^[a-f0-9]{32}\.jpg$/.test(key ?? '') &&
                            key !== ctx.firstKey &&
                            !photoFiles().includes(ctx.firstKey) &&
                            (await photosMatchUsers()),
                        detail: `files ${photoFiles().length}`,
                    };
                },
            },
            {
                name: 'a text file named .png that says image/png: 422',
                route: 'POST /api/v1/account/profile/photo',
                request: () => ['POST', PHOTO, photoForm({ fixture: 'fake.png' })],
                status: 422,
                check: (b) =>
                    b?.message === PHOTO_TYPE_MESSAGE && b?.errors?.photo === PHOTO_TYPE_MESSAGE,
            },
            {
                name: 'the wrong field name (avatar): 422',
                route: 'POST /api/v1/account/profile/photo',
                request: () => ['POST', PHOTO, photoForm({ field: 'avatar' })],
                status: 422,
                check: (b) => typeof b?.errors?.photo === 'string',
            },
            {
                name: '5 MB + 1 byte: 422 "over 5 MB"',
                route: 'POST /api/v1/account/profile/photo',
                request: () => [
                    'POST',
                    PHOTO,
                    photoForm({
                        bytes: Buffer.concat([PNG_SIGNATURE, Buffer.alloc(5 * 1024 * 1024)]),
                        name: 'big.png',
                    }),
                ],
                status: 422,
                check: (b) => b?.errors?.photo === 'That photo is over 5 MB.',
            },
            {
                name: 'a JSON body and no file: 422',
                route: 'POST /api/v1/account/profile/photo',
                request: () => ['POST', PHOTO, {}],
                status: 422,
                check: (b) => b?.errors?.photo === 'Choose a photo to upload.',
            },
            {
                name: 'a multipart body cut off before the closing boundary: 400',
                route: 'POST /api/v1/account/profile/photo',
                request: () => [
                    'POST',
                    PHOTO,
                    {
                        raw: '--xyz\r\nContent-Disposition: form-data; name="photo"; filename="a.png"\r\nContent-Type: image/png\r\n\r\nabc',
                        contentType: 'multipart/form-data; boundary=xyz',
                    },
                ],
                status: 400,
                check: (b) => b?.message === 'Bad request.',
            },
            {
                name: 'upload with no CSRF token: 403',
                route: 'POST /api/v1/account/profile/photo',
                request: () => ['POST', PHOTO, photoForm(), {}, { csrf: 'none' }],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'upload with no session: 401',
                route: 'POST /api/v1/account/profile/photo',
                request: () => ['POST', PHOTO, photoForm(), {}, { browser: 'visitor' }],
                status: 401,
                check: (b) => b?.message === 'Sign in required.',
            },
            {
                name: 'after every rejected upload the photo is still the JPEG and no file is left over',
                route: null,
                custom: async (ctx) => ({
                    ok:
                        (await userDoc(ctx.email))?.photoUrl === ctx.secondKey &&
                        (await photosMatchUsers()),
                }),
            },
            {
                name: 'v2 twin of the profile read: 200',
                route: 'GET /api/v2/account/profile',
                request: () => ['GET', PROFILE_V2],
                status: 200,
                check: (b, ctx) => isProfile(b, { email: ctx.email }),
            },
            {
                name: 'v2 twin of the update: 200',
                route: 'PATCH /api/v2/account/profile',
                request: () => ['PATCH', PROFILE_V2, { firstName: 'Ana', lastName: 'Reyes' }],
                status: 200,
                check: (b) => b?.user?.name === 'Ana Reyes',
            },
            {
                name: 'v2 twin of the photo upload: 200',
                route: 'POST /api/v2/account/profile/photo',
                request: () => ['POST', PHOTO_V2, photoForm({ fixture: 'photo.png' })],
                status: 200,
                check: (b) => b?.ok === true,
            },
        ],
    },
    logging: {
        about: 'Sentinel secrets in the URL, headers and body, then the server log is read: none of them is there, and every request line has requestId, method, route, status, durationMs',
        after: (state, ctx) => loggingChecks(state, ctx),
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
                        firstName: LOG_SENTINELS.name,
                        lastName: LOG_SENTINELS.lastName,
                        email: (ctx.email = `${LOG_SENTINELS.emailStart}${Date.now()}@example.com`),
                        password: LOG_SENTINELS.password,
                    },
                    LOG_HEADERS,
                ],
                status: 201,
                check: (b) => typeof b?.user?.id === 'string',
            },
            {
                name: 'register same email: 409',
                route: 'POST /api/v1/auth/register',
                request: (ctx) => [
                    'POST',
                    REGISTER,
                    {
                        firstName: LOG_SENTINELS.name,
                        lastName: LOG_SENTINELS.lastName,
                        email: ctx.email,
                        password: LOG_SENTINELS.password,
                    },
                    LOG_HEADERS,
                ],
                status: 409,
                check: (b) => typeof b?.errors?.email === 'string',
            },
            {
                name: 'lookup the registered email (sentinel in query and headers): 200',
                route: 'POST /api/v1/auth/lookup',
                request: (ctx) => [
                    'POST',
                    `${LOOKUP}?token=${LOG_SENTINELS.query}`,
                    { email: ctx.email },
                    LOG_HEADERS,
                ],
                status: 200,
                check: (b) => b?.exists === true,
            },
            {
                name: 'lookup with a bad email: 422',
                route: 'POST /api/v1/auth/lookup',
                request: () => [
                    'POST',
                    LOOKUP,
                    { email: `${LOG_SENTINELS.emailStart}bad` },
                    LOG_HEADERS,
                ],
                status: 422,
                check: (b) => typeof b?.errors?.email === 'string',
            },
            {
                name: 'register with bad email: 422',
                route: 'POST /api/v1/auth/register',
                request: () => [
                    'POST',
                    `${REGISTER}?csrf=${LOG_SENTINELS.csrf}`,
                    {
                        firstName: 'L',
                        lastName: 'M',
                        email: 'bad',
                        password: LOG_SENTINELS.password2,
                    },
                    LOG_HEADERS,
                ],
                status: 422,
                check: (b) => typeof b?.errors?.email === 'string',
            },
            {
                name: 'register with a wrong CSRF token in the header: 403',
                route: 'POST /api/v1/auth/register',
                request: () => [
                    'POST',
                    REGISTER,
                    {
                        firstName: 'L',
                        lastName: 'M',
                        email: 'x@example.com',
                        password: LOG_SENTINELS.password2,
                    },
                    LOG_HEADERS,
                    { csrf: LOG_SENTINELS.csrf },
                ],
                status: 403,
                check: (b) => b?.message === 'Invalid CSRF token.',
            },
            {
                name: 'sign in as the registered user (writes the session document)',
                route: null,
                custom: async (ctx) => {
                    await signInAs(ctx.browser, ctx.email);
                    // kept to prove they never reach the log (not printed anywhere)
                    ctx.realSid = ctx.browser.sid;
                    ctx.realCookieValue = ctx.browser.cookie.split('=')[1];
                    ctx.realToken = ctx.browser.token;
                    return { ok: Boolean(ctx.realSid && ctx.realToken) };
                },
            },
            {
                name: 'me with the real cookie: 200',
                route: 'GET /api/v1/auth/me',
                request: () => ['GET', '/api/v1/auth/me'],
                status: 200,
                check: (b) => typeof b?.user?.id === 'string',
            },
            {
                name: 'sign out with the real token: 200',
                route: 'POST /api/v1/auth/sign-out',
                request: () => ['POST', '/api/v1/auth/sign-out'],
                status: 200,
                check: (b) => b?.ok === true,
            },
            {
                name: 'sign in with the sentinel password (sentinels in query and headers): 200',
                route: 'POST /api/v1/auth/sign-in',
                request: (ctx) => [
                    'POST',
                    `${SIGN_IN}?token=${LOG_SENTINELS.query}`,
                    { email: ctx.email, password: LOG_SENTINELS.password },
                    LOG_HEADERS,
                ],
                status: 200,
                check: (b, ctx) => {
                    // kept to prove they never reach the log (not printed anywhere)
                    ctx.signInSid = ctx.browser.sid;
                    ctx.signInCookieValue = ctx.browser.cookie?.split('=')[1];
                    ctx.signInToken = ctx.browser.token;
                    return b?.user?.email === ctx.email;
                },
            },
            {
                name: 'update the profile with sentinel names, mobile and city (and sentinels in query and headers): 200',
                route: 'PATCH /api/v1/account/profile',
                request: () => [
                    'PATCH',
                    `${PROFILE}?token=${LOG_SENTINELS.query}`,
                    {
                        firstName: LOG_SENTINELS.profileFirst,
                        lastName: LOG_SENTINELS.profileLast,
                        mobile: LOG_SENTINELS.mobile,
                        city: LOG_SENTINELS.city,
                    },
                    LOG_HEADERS,
                ],
                status: 200,
                check: (b) => b?.profile?.mobile === LOG_SENTINELS.mobileStored,
            },
            {
                name: 'update the profile with a bad sentinel mobile and an overposted email: 422',
                route: 'PATCH /api/v1/account/profile',
                request: (ctx) => [
                    'PATCH',
                    PROFILE,
                    {
                        firstName: LOG_SENTINELS.profileFirst,
                        lastName: '',
                        mobile: LOG_SENTINELS.badMobile,
                        city: LOG_SENTINELS.city,
                        email: ctx.email,
                    },
                    LOG_HEADERS,
                ],
                status: 422,
                check: (b) => typeof b?.errors?.mobile === 'string',
            },
            {
                name: 'upload a photo whose file name and bytes carry sentinels: 200',
                route: 'POST /api/v1/account/profile/photo',
                request: () => [
                    'POST',
                    PHOTO,
                    photoForm({
                        bytes: Buffer.concat([
                            PNG_SIGNATURE,
                            Buffer.from(LOG_SENTINELS.photoBytes),
                        ]),
                        name: LOG_SENTINELS.photoName,
                    }),
                    LOG_HEADERS,
                ],
                status: 200,
                check: (b) => b?.ok === true,
            },
            {
                name: 'upload a text file with the sentinel file name: 422',
                route: 'POST /api/v1/account/profile/photo',
                request: () => [
                    'POST',
                    PHOTO,
                    photoForm({
                        bytes: Buffer.from(LOG_SENTINELS.photoBytes),
                        name: LOG_SENTINELS.photoName,
                    }),
                    LOG_HEADERS,
                ],
                status: 422,
                check: (b) => b?.errors?.photo === PHOTO_TYPE_MESSAGE,
            },
            {
                name: 'sign in with a wrong sentinel password: 401',
                route: 'POST /api/v1/auth/sign-in',
                request: (ctx) => [
                    'POST',
                    SIGN_IN,
                    { email: ctx.email, password: LOG_SENTINELS.password2 },
                    LOG_HEADERS,
                ],
                status: 401,
                check: (b) => b?.message === WRONG_LOGIN,
            },
            {
                name: 'sign out the signed-in browser: 200',
                route: 'POST /api/v1/auth/sign-out',
                request: () => ['POST', '/api/v1/auth/sign-out'],
                status: 200,
                check: (b) => b?.ok === true,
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
    events: eventsFlow({ withVerifyDb }),
    'admin-events': adminEventsFlow({ withVerifyDb, signInAs, Browser }),
    enquiries: enquiriesFlow({ withVerifyDb, signInAs, Browser, mail }),
    holds: holdsFlow({ withVerifyDb, signInAs, Browser }),
    'hold-expiry': holdExpiryFlow({ withVerifyDb, signInAs, Browser, rootDir: ROOT }),
    payments: paymentsFlow({ withVerifyDb, signInAs, Browser, mail, rootDir: ROOT }),
    refunds: refundsFlow({ withVerifyDb, signInAs, Browser, rootDir: ROOT }),
    bookings: bookingsFlow({ withVerifyDb, signInAs, Browser, rootDir: ROOT }),
    'bookings-cancel': bookingsCancelFlow({ withVerifyDb, signInAs, Browser, rootDir: ROOT }),
    'event-cancel': eventCancelFlow({ withVerifyDb, signInAs, Browser, rootDir: ROOT }),
    contract: contractFlow({ withVerifyDb, signInAs, Browser, rootDir: ROOT }),
    'stripe-proof': stripeProofFlow({
        withVerifyDb,
        signInAs,
        Browser,
        serverProvider,
        readStripeKey,
        rootDir: ROOT,
    }),
};

async function runFlow(name, state) {
    const flow = FLOWS[name];
    if (!flow) throw new VerifyError(`Unknown flow "${name}".`, 'Run `flow --list`.');
    // One browser (cookie + CSRF token) for the whole flow; a step can name another in ctx
    const ctx = { browser: new Browser(originOf(state)) };
    const steps = [];
    for (const step of flow.steps) {
        if (step.custom) {
            let outcome;
            try {
                outcome = await step.custom(ctx, state);
            } catch (err) {
                outcome = { ok: false, detail: String(err.message).slice(0, 300) };
            }
            steps.push({
                step: step.name,
                request: 'custom',
                ok: Boolean(outcome.ok),
                ...(outcome.ok ? {} : { detail: outcome.detail }),
            });
            continue;
        }
        const [method, path, body, headers, options = {}] = step.request(ctx);
        const browser = options.browser ? ctx[options.browser] : ctx.browser;
        const res = await browser.request(method, path, body, { ...options, headers });
        const ok =
            res.status === step.status && (!step.check || Boolean(step.check(res.body, ctx, res)));
        steps.push({
            step: step.name,
            request: `${method} ${path}`,
            expected: step.status,
            status: res.status,
            ok,
            ...(ok ? {} : { body: redactedResponse(res).body }),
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
        'up [--no-build] [--provider fake|stripe]   also starts a private MongoDB replica set (rs0); --provider stripe uses the Stripe TEST key of ~/.config/hollow-hall/stripe-test.env (STRIPE_ENV_FILE) and 5 s reconcile timers',
        'api <METHOD> <path> [json] [--expect <status>] [--jar <name>] [--fresh] [--csrf none|stale|<value>] [--origin <url>] [--file <field>=<path>[;type=<mime>]]',
        '                                   call the running API with a cookie jar; a write first fetches the CSRF token; logged to the evidence folder',
        'sign-in-as <email> [--admin] [--jar <name>]   put a user and a session in the verify database and the signed cookie in the jar',
        'mail [--clear] [--refuse on|off]   what the verify mail catcher got (to, subject, text hash); --clear forgets it, --refuse on makes it refuse recipients (550)',
        'seed-events [--holds]               replace the verify database events with the fixed set (EBS-58; ids in the events-public feature file); --holds adds the Verify Holds event (EBS-61)',
        'flow <name> | flow --list          run a whole API journey; results go to the evidence folder',
        'map-check                          feature map and flows cover every route (no instance needed)',
        'contract-check [page.html]         compares the 41 pairs of src/tests/integration/contract/endpoints.ts with the saved Confluence page (default: the copy next to it; no instance needed)',
    ],

    // Builds dist/, starts mongod (rs0) and the built server in one process group on free ports.
    async startApp(instance, args) {
        // Before the build: a missing or live key stops here, and the key is never printed
        const provider = providerSettings(args.provider);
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
        const [port, dbPort, smtpPort, mailCtlPort] = [
            await freePort(),
            await freePort(),
            await freePort(),
            await freePort(),
        ];
        const dbPath = join(instance.dir, 'mongo');
        rmSync(dbPath, { recursive: true, force: true });
        mkdirSync(dbPath, { recursive: true });
        rmSync(join(instance.dir, 'photos'), { recursive: true, force: true }); // new database, no photos
        const mongoUri = `mongodb://127.0.0.1:${dbPort}/${DB_NAME}?replicaSet=rs0`;
        const proc = instance.start(
            'app',
            process.execPath,
            [join('scripts', 'verify', 'stack.mjs')],
            {
                ...SERVER_ENV,
                ...provider.env,
                PORT: String(port),
                SMTP_HOST: '127.0.0.1', // the verify mail catcher (mailcatcher.mjs)
                SMTP_PORT: String(smtpPort),
                MAIL_SMTP_PORT: String(smtpPort),
                MAIL_CTL_PORT: String(mailCtlPort),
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
        await waitForHttp(`http://127.0.0.1:${mailCtlPort}/messages`, 'The mail catcher');
        writeFileSync(
            serverFile(instance.root),
            JSON.stringify(
                { mongoUri, mongod, dbPath, mailCtlPort, smtpPort, provider: provider.name },
                null,
                2,
            ) + '\n',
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
        const provider = serverProvider();
        if (provider === 'stripe') {
            // Presence and prefix of the key are checked by `up`; here Stripe itself answers
            let status = 'no answer';
            try {
                const res = await fetch('https://api.stripe.com/v1/payment_intents?limit=1', {
                    headers: { Authorization: ['Bearer', readStripeKey()].join(' ') },
                    signal: AbortSignal.timeout(10_000),
                });
                status = `HTTP ${res.status}`;
                checks.push({
                    check: 'payment provider is Stripe (test key accepted by Stripe)',
                    ok: res.status === 200,
                    detail: status,
                });
            } catch (err) {
                checks.push({
                    check: 'payment provider is Stripe (test key accepted by Stripe)',
                    ok: false,
                    detail: err instanceof VerifyError ? err.message : status,
                });
            }
        } else {
            checks.push({
                check: 'payment provider is the local fake (charges nobody)',
                ok: provider === 'fake',
                detail: provider,
            });
        }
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
        const browser = new Browser(origin);
        // The write carries a real CSRF token, so a 404 means the route is gone (not a 403)
        const removed = [
            await call(origin, 'GET', '/api/v1/users'),
            await browser.request('POST', '/api/v1/example', { firstName: 'A', lastName: 'B' }),
        ];
        checks.push({
            check: 'removed routes stay removed (users list, example template)',
            ok: removed.every((res) => res.status === 404),
            detail: `GET /api/v1/users -> HTTP ${removed[0].status}, POST /api/v1/example -> HTTP ${removed[1].status}`,
        });
        const register = await browser.request('POST', '/api/v1/auth/register', {});
        const lookup = await browser.request('POST', '/api/v1/auth/lookup', {});
        checks.push({
            check: 'auth module mounted (register with a session token and no input is 422)',
            ok: register.status === 422 && typeof register.body?.errors === 'object',
            detail: `POST /api/v1/auth/register {} -> HTTP ${register.status}`,
        });
        checks.push({
            check: 'auth lookup mounted (lookup with no email is 422)',
            ok: lookup.status === 422 && typeof lookup.body?.errors?.email === 'string',
            detail: `POST /api/v1/auth/lookup {} -> HTTP ${lookup.status}`,
        });
        const profile = await browser.request('GET', '/api/v1/account/profile');
        checks.push({
            check: 'account module mounted (profile is 401 signed out)',
            ok: profile.status === 401,
            detail: `GET /api/v1/account/profile -> HTTP ${profile.status}`,
        });
        const eventsPick = await browser.request('GET', '/api/v1/events/pick');
        const eventsBadId = await browser.request('GET', '/api/v1/events/not-an-id');
        checks.push({
            check: 'events module mounted (pick is 200 { event }, a malformed id is 404)',
            ok:
                eventsPick.status === 200 &&
                'event' in (eventsPick.body ?? {}) &&
                eventsBadId.status === 404,
            detail: `GET /api/v1/events/pick -> HTTP ${eventsPick.status}, GET /api/v1/events/not-an-id -> HTTP ${eventsBadId.status}`,
        });
        const enquire = await browser.request('POST', '/api/v1/enquiries', {});
        const inbox = await browser.request('GET', '/api/v1/admin/enquiries');
        checks.push({
            check: 'enquiries module mounted (asking and the admin inbox are 401 signed out)',
            ok: enquire.status === 401 && inbox.status === 401,
            detail: `POST /api/v1/enquiries -> HTTP ${enquire.status}, GET /api/v1/admin/enquiries -> HTTP ${inbox.status}`,
        });
        const holdsGet = await browser.request('GET', '/api/v1/holds/000000000000000000000000');
        const holdsPost = await browser.request('POST', '/api/v1/holds', {});
        checks.push({
            check: 'holds module mounted (reading and making a hold are 401 signed out)',
            ok: holdsGet.status === 401 && holdsPost.status === 401,
            detail: `GET /api/v1/holds/:id -> HTTP ${holdsGet.status}, POST /api/v1/holds -> HTTP ${holdsPost.status}`,
        });
        const payOptions = await browser.request(
            'GET',
            '/api/v1/holds/000000000000000000000000/payment-options',
        );
        const payRead = await browser.request('GET', '/api/v1/payments/000000000000000000000000');
        checks.push({
            check: 'payments module mounted (payment options and a payment are 401 signed out)',
            ok: payOptions.status === 401 && payRead.status === 401,
            detail: `GET /api/v1/holds/:id/payment-options -> HTTP ${payOptions.status}, GET /api/v1/payments/:id -> HTTP ${payRead.status}`,
        });
        const me = await browser.request('GET', '/api/v1/auth/me');
        const unsafe = await call(origin, 'POST', '/api/v1/auth/sign-out');
        checks.push({
            check: 'sessions: me is 401 signed out, a write without CSRF token is 403',
            ok: me.status === 401 && unsafe.status === 403,
            detail: `GET /api/v1/auth/me -> HTTP ${me.status}, POST /api/v1/auth/sign-out without a token -> HTTP ${unsafe.status}`,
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
            // One cookie jar per name (default "default") under .verify/. --fresh starts it over.
            const jarName = typeof args.jar === 'string' ? args.jar : 'default';
            const jarFile = join(ROOT, '.verify', `jar-${jarName.replace(/[^\w-]/g, '_')}.json`);
            if (args.fresh) rmSync(jarFile, { force: true });
            const browser = new Browser(originOf(state), jarFile);
            const csrf = args.csrf === undefined || args.csrf === true ? 'auto' : String(args.csrf);
            const origin = typeof args.origin === 'string' ? args.origin : undefined;
            const upload = args.file === undefined ? null : fileBody(args.file);
            const res = await browser.request(
                method.toUpperCase(),
                path,
                upload ? upload.body : parseBody(raw),
                { csrf, origin },
            );
            const expect = args.expect === undefined ? null : Number(args.expect);
            const shown = redactedResponse(res);
            const entry = {
                at: new Date().toISOString(),
                request: `${method.toUpperCase()} ${path}`,
                body: upload ? undefined : parseBody(raw),
                ...(upload ? upload.shown : {}),
                jar: jarName,
                csrf: SAFE_METHODS.has(method.toUpperCase())
                    ? undefined
                    : csrf === 'auto'
                      ? 'session token'
                      : csrf === 'none' || csrf === 'stale'
                        ? csrf
                        : 'custom',
                ...(origin ? { origin } : {}),
                status: res.status,
                response: shown.body,
                ...(shown.setCookie ? { setCookie: shown.setCookie } : {}),
            };
            appendFileSync(
                join(ROOT, state.evidence, 'api-calls.jsonl'),
                JSON.stringify(entry) + '\n',
            );
            return {
                ok: expect === null || res.status === expect,
                status: res.status,
                body: shown.body,
                ...(shown.setCookie ? { setCookie: shown.setCookie } : {}),
            };
        },

        // Signs the jar in as a user (no sign-in route exists yet): see signInAs.
        async 'sign-in-as'(args, { instance }) {
            const state = instance.require();
            const email = args._[0];
            if (!email)
                throw new VerifyError(
                    'Missing the e-mail.',
                    'Example: sign-in-as a@example.com [--admin]',
                );
            const jarName = typeof args.jar === 'string' ? args.jar : 'default';
            const jarFile = join(ROOT, '.verify', `jar-${jarName.replace(/[^\w-]/g, '_')}.json`);
            const browser = new Browser(originOf(state), jarFile);
            const who = await signInAs(browser, String(email), { admin: Boolean(args.admin) });
            return { ok: true, email, jar: jarName, ...who };
        },

        // The messages the verify mail catcher accepted. Only the recipient, subject and a hash.
        async mail(args, { instance }) {
            instance.require();
            if (args.clear) await mail.clear();
            if (args.refuse !== undefined) {
                if (args.refuse !== 'on' && args.refuse !== 'off') {
                    throw new VerifyError('--refuse takes on or off.', 'Example: mail --refuse on');
                }
                await mail.refuse(args.refuse === 'on');
            }
            const { refusing, messages } = await mail.list();
            return { ok: true, refusing, count: messages.length, messages };
        },

        // Puts the fixed public events (fixed ids, dates from today) into the verify database.
        // --holds also adds the event of `flow holds` (GA 100, VIP 50, a `last` tier with 1 ticket)
        async 'seed-events'(args, { instance }) {
            instance.require();
            const { inserted } = await withVerifyDb(async (db) => {
                const seeded = await seedEvents(db);
                if (args.holds) await db.collection('events').insertOne(buildHoldsEvent());
                return seeded;
            });
            return { ok: true, inserted, ...(args.holds ? { holdsEvent: EVENT_IDS.holds } : {}) };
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

        'contract-check'(args, { root }) {
            return contractCheck(root, args._[0]);
        },
    },
};
