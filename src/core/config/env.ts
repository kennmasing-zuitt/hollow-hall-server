import { bool, cleanEnv, email, num, port, str } from 'envalid';
import { namesOnlyReporter } from './utils/reporter.js';
import { commaList, mongoUri, nonEmptyStr, secret } from './utils/validators.js';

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
        JWT_SECRET: secret({
            devDefault: 'dev-only-secret-change-me-0123456789abcdef',
        }),
        JWT_EXPIRES_IN: str({ default: '1h' }),
        BCRYPT_SALT_ROUNDS: num({ default: 10 }),
        CORS_ORIGINS: commaList({ devDefault: ['http://localhost:5173'] }),
        AUTH_RATE_LIMIT_MAX: num({ default: 5, devDefault: 50 }),
        API_RATE_LIMIT_MAX: num({ default: 300, devDefault: 1000 }),
        TRUST_PROXY: num({ default: 0 }),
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
    },
    { reporter: namesOnlyReporter },
);
