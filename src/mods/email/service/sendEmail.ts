import { env } from '../../../core/config/env.js';
import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import type { EmailRequest, SendResult } from '../email.types.js';
import { renderEmail } from '../templates/index.js';
import { getMailTransport } from './transport.js';

function smtpCodeOf(err: unknown): number | undefined {
    const code = (err as { responseCode?: unknown } | null)?.responseCode;
    return typeof code === 'number' && Number.isInteger(code) ? code : undefined;
}

// A 5xx answer from the server (bad recipient, message refused) is final. Everything else
// (no connection, timeout, bad login, 4xx) is `unavailable`.
function reasonOf(err: unknown): 'rejected' | 'unavailable' {
    const smtpCode = smtpCodeOf(err);
    const authFailed = (err as { code?: unknown } | null)?.code === 'EAUTH';
    return smtpCode !== undefined && smtpCode >= 500 && smtpCode < 600 && !authFailed
        ? 'rejected'
        : 'unavailable';
}

// The one way the product sends email. "sent" means the SMTP server accepted the message.
// Provider errors are logged in safe form and never returned or thrown.
export async function sendEmail(email: EmailRequest): Promise<SendResult> {
    const rendered = renderEmail(email); // throws for an unknown template, before any send
    try {
        const { messageId } = await getMailTransport().send({
            from: env.EMAIL_FROM,
            to: email.to,
            ...rendered,
        });
        logger.info('Email sent', { template: email.template });
        return { status: 'sent', messageId };
    } catch (err) {
        // No recipient, subject, body, server text or credentials in the log entry.
        logger.error('Email send failed', {
            template: email.template,
            error: safeError(err),
            smtpCode: smtpCodeOf(err),
        });
        return { status: 'failed', reason: reasonOf(err) };
    }
}
