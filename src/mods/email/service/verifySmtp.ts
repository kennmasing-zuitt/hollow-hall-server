import { createSmtpTransport, type SmtpConfig } from '../transport/smtpTransport.js';

export type SmtpCheck = { ok: true } | { ok: false; code: string };

// Checks that this machine can reach the configured SMTP host (and sign in). Answers with an
// error code only: never the host, the user name or the server's text.
export async function verifySmtp(config?: SmtpConfig): Promise<SmtpCheck> {
    try {
        await createSmtpTransport(config).verify();
        return { ok: true };
    } catch (err) {
        const code = (err as { code?: unknown } | null)?.code;
        return {
            ok: false,
            code: typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : 'UNKNOWN',
        };
    }
}
