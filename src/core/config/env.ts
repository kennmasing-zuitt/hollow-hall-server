import { bool, cleanEnv, email, num, port, str, url } from 'envalid';
import { namesOnlyReporter } from './utils/reporter.js';
import { DEV_SESSION_SECRET } from './session.constants.js';
import {
    commaList,
    intInRange,
    mongoUri,
    nonEmptyStr,
    optionalSecret,
    secret,
} from './utils/validators.js';

export const env = cleanEnv(
    process.env,
    {
        NODE_ENV: str({
            choices: ['development', 'production', 'test'],
            default: 'development',
        }),
        PORT: port({ default: 3000 }),
        LOG_LEVEL: str({
            choices: ['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'],
            default: 'info',
            devDefault: 'debug',
        }),
        MONGO_URI: mongoUri({
            devDefault: 'mongodb://localhost:27017/hollow-hall?replicaSet=rs0',
        }),
        // Cookie sessions (EBS-56). SESSION_SECRET signs the `hh.sid` cookie. During a rotation set
        // the old value in SESSION_SECRET_PREVIOUS: it only verifies cookies, it never signs.
        SESSION_SECRET: secret({ devDefault: DEV_SESSION_SECRET }),
        SESSION_SECRET_PREVIOUS: optionalSecret({ default: '' }),
        // express-session sends a Secure cookie only when the request is https (req.secure). Local
        // development over plain http has none, so it defaults to false there (NODE_ENV
        // development or test). Production defaults to true and start-up refuses false.
        SESSION_COOKIE_SECURE: bool({ default: true, devDefault: false }),
        BCRYPT_SALT_ROUNDS: num({ default: 10 }),
        CORS_ORIGINS: commaList({ devDefault: ['http://localhost:5173'] }),
        AUTH_RATE_LIMIT_MAX: num({ default: 5, devDefault: 50 }),
        LOOKUP_RATE_LIMIT_MAX: num({ default: 30 }),
        // Password reset (EBS-73): per email and per IP, per hour (ticket values).
        FORGOT_PASSWORD_EMAIL_LIMIT: num({ default: 3 }),
        FORGOT_PASSWORD_IP_LIMIT: num({ default: 10 }),
        // Base of the link in the reset email: `${CLIENT_URL}/reset-password#token=...`. No
        // trailing slash needed. TODO(EBS-73): Kenneth confirms the production URL.
        CLIENT_URL: url({
            default: 'https://hollowhall.masings.com',
            devDefault: 'http://localhost:5173',
        }),
        API_RATE_LIMIT_MAX: num({ default: 300, devDefault: 1000 }),
        // Number of proxies in front of the API (a hop count, never `true`)
        TRUST_PROXY: num({ default: 1 }),
        // Email (EBS-72). Plain SMTP; changing provider means changing SMTP_* only. In development,
        // test and verify the defaults point at a local mail catcher (Mailpit style, port 1025).
        EMAIL_TRANSPORT: str({ choices: ['smtp'], default: 'smtp' }),
        SMTP_HOST: nonEmptyStr({ devDefault: 'localhost' }),
        SMTP_PORT: port({ default: 587, devDefault: 1025 }),
        SMTP_SECURE: bool({ default: false }),
        SMTP_USER: nonEmptyStr({ devDefault: '' }),
        SMTP_PASS: nonEmptyStr({ devDefault: '' }),
        // TODO(EBS-72): Kenneth adds SPF and DKIM DNS records for hollowhall.masings.com (from the
        // chosen SMTP relay) before real mail leaves this address.
        EMAIL_FROM: email({ default: 'no-reply@hollowhall.masings.com' }),
        SMTP_TIMEOUT_MS: num({ default: 10_000 }),
        // Profile photos (EBS-57): the folder of the local-disk photo storage, relative to the
        // working directory or absolute. TODO(EBS-57): cloud storage replaces the local folder.
        // Hold expiry timer (EBS-62): seconds between scans, 30 to 60 (ticket cadence).
        HOLD_EXPIRY_INTERVAL_SECONDS: intInRange(30, 60)({ default: 30 }),
        PHOTO_DIR: nonEmptyStr({ default: 'var/photos' }),
    },
    { reporter: namesOnlyReporter },
);
