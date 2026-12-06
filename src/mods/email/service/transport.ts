import { env } from '../../../core/config/env.js';
import type { MailTransport } from '../email.types.js';
import { createSmtpTransport } from '../transport/smtpTransport.js';

let override: MailTransport | null = null;
let current: MailTransport | null = null;

// The transport chosen by EMAIL_TRANSPORT. Only `smtp` exists; a failed send never falls back
// to another transport.
export function getMailTransport(): MailTransport {
    if (override) return override;
    if (!current) {
        switch (env.EMAIL_TRANSPORT) {
            case 'smtp':
                current = createSmtpTransport();
                break;
        }
    }
    return current as MailTransport;
}

// For tests: pass a transport to use it, or null to go back to the one from the environment.
export function setMailTransport(transport: MailTransport | null): void {
    override = transport;
}
