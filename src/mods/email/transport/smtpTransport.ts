import nodemailer from 'nodemailer';
import { env } from '../../../core/config/env.js';
import type { MailMessage, MailTransport } from '../email.types.js';

export interface SmtpConfig {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    timeoutMs: number;
}

export interface SmtpTransport extends MailTransport {
    // Connects (and signs in when a user is set) without sending. Used by `npm run email:check`.
    verify(): Promise<void>;
}

export function smtpConfigFromEnv(): SmtpConfig {
    return {
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
        timeoutMs: env.SMTP_TIMEOUT_MS,
    };
}

export function createSmtpTransport(config: SmtpConfig = smtpConfigFromEnv()): SmtpTransport {
    const transporter = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        ...(config.user ? { auth: { user: config.user, pass: config.pass } } : {}),
        connectionTimeout: config.timeoutMs,
        greetingTimeout: config.timeoutMs,
        socketTimeout: config.timeoutMs,
        pool: false,
        // nodemailer's own log lines carry addresses and the SMTP dialogue: keep them off.
        logger: false,
        debug: false,
    });
    return {
        async send(message: MailMessage): Promise<{ messageId: string }> {
            const info = await transporter.sendMail({
                from: message.from,
                to: message.to,
                subject: message.subject,
                text: message.text,
            });
            return { messageId: info.messageId };
        },
        async verify(): Promise<void> {
            await transporter.verify();
        },
    };
}
