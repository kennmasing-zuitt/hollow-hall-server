import mongoose from 'mongoose';
import { afterEach } from 'vitest';
import { createApp } from '../../../core/loaders/app.js';
import type { AppModule } from '../../../shared/shared.types.js';
import { createSmtpTransport, setMailTransport, type MailTransport } from '../../email/index.js';
import { catcherConfig } from '../../email/tests/fixtures.js';
import { startMailCatcher, type MailCatcher } from '../../email/tests/mailCatcher.js';
import { PasswordResetModel } from '../db/passwordReset.model.js';
import { createAuthRouter } from '../rest/v1/auth.routes.js';
import { AUTH_BASE } from '../rest/v1/paths.js';
import { waitForBackgroundTasks } from '../service/passwordReset/background.js';
import { testAuthModule } from './testAuth.module.js';

type RouterOptions = NonNullable<Parameters<typeof createAuthRouter>[0]>;

// The auth routes with high limits unless a test sets its own, plus the test sign-in route.
export const resetApp = (options: RouterOptions = {}) => {
    const auth: AppModule = {
        name: 'auth',
        basePath: AUTH_BASE,
        routers: {
            v1: createAuthRouter({
                forgotEmailLimit: 10_000,
                forgotIpLimit: 10_000,
                resetLimit: 10_000,
                ...options,
            }),
        },
    };
    return createApp({ mods: [auth, testAuthModule] });
};

let catcher: MailCatcher | null = null;
afterEach(async () => {
    setMailTransport(null);
    await catcher?.stop();
    catcher = null;
});

// Mail goes to an in-process SMTP server, never to a real address.
export async function useMailCatcher(): Promise<MailCatcher> {
    catcher = await startMailCatcher();
    setMailTransport(createSmtpTransport(catcherConfig(catcher.port)));
    return catcher;
}

// A transport that accepts everything and keeps nothing
export const useSilentTransport = (): void =>
    setMailTransport({ send: async () => ({ messageId: 'silent' }) });

export const useTransport = (transport: MailTransport): void => setMailTransport(transport);

// The response is out before the email is; this waits for the background work to finish.
export const settled = waitForBackgroundTasks;

export const storedResets = () => PasswordResetModel.find({}).lean();
export const resetCollection = () => mongoose.connection.collection('passwordResets');

// The 43-character token in the link of a caught mail
export function tokenFromMail(text: string): string {
    const match = /\/reset-password#token=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(text);
    if (!match?.[1]) throw new Error('no reset link in the mail');
    return match[1];
}
