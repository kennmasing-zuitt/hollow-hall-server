import { afterEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { createSmtpTransport, sendEmail, setMailTransport, type MailTransport } from '../index.js';
import { startMailCatcher, type MailCatcher } from './mailCatcher.js';
import { bookingEmail, catcherConfig, enquiryEmail, resetEmail } from './fixtures.js';

const SENTINELS = {
    pass: 'SENTINEL-SMTP-PASS-ebs72',
    user: 'SENTINEL-SMTP-USER-ebs72',
    token: 'SENTINEL-RESET-TOKEN-ebs72',
    qr: 'SENTINEL-QR-ebs72',
    email: 'sentinel-ebs72-rcpt@example.com',
    firstName: 'SentinelFirstNameEbs72',
    server: 'SENTINEL-SERVER-TEXT-ebs72',
    reply: 'SENTINEL-REPLY-BODY-ebs72',
};
const ALL = Object.values(SENTINELS);

let logs: LogCapture | null = null;
let catcher: MailCatcher | null = null;

afterEach(async () => {
    logs?.restore();
    logs = null;
    setMailTransport(null);
    await catcher?.stop();
    catcher = null;
});

function resetWithSentinels() {
    return resetEmail(SENTINELS.email, `https://hh.test/reset-password#token=${SENTINELS.token}`);
}

describe('email log safety', () => {
    it('logs nothing sensitive on success', async () => {
        logs = captureLogs();
        catcher = await startMailCatcher({ auth: { user: SENTINELS.user, pass: SENTINELS.pass } });
        setMailTransport(
            createSmtpTransport(
                catcherConfig(catcher.port, { user: SENTINELS.user, pass: SENTINELS.pass }),
            ),
        );
        const booking = bookingEmail(SENTINELS.email);
        if (booking.template !== 'bookingConfirmation') throw new Error('fixture');
        Object.assign(booking.data, { firstName: SENTINELS.firstName, qrSecret: SENTINELS.qr });

        await sendEmail(resetWithSentinels());
        await sendEmail(booking);

        expect(catcher.messages).toHaveLength(2);
        expect(logs.text()).toContain('Email sent');
        expectNoSentinels(logs.text(), ALL);
    });

    it('logs nothing sensitive when the server refuses the recipient', async () => {
        logs = captureLogs();
        catcher = await startMailCatcher({
            rejectRecipientWith: `550 ${SENTINELS.server} for ${SENTINELS.email}`,
        });
        setMailTransport(createSmtpTransport(catcherConfig(catcher.port)));

        await sendEmail(resetWithSentinels());

        expect(logs.text()).toContain('Email send failed');
        expect(logs.entries().some((e) => e.smtpCode === 550)).toBe(true);
        expectNoSentinels(logs.text(), ALL);
    });

    it('logs nothing sensitive when the server refuses the message', async () => {
        logs = captureLogs();
        catcher = await startMailCatcher({
            rejectDataWith: `${SENTINELS.server} ${SENTINELS.reply}`,
        });
        setMailTransport(createSmtpTransport(catcherConfig(catcher.port)));
        const enquiry = enquiryEmail(SENTINELS.email);
        if (enquiry.template !== 'enquiryReply') throw new Error('fixture');
        enquiry.data.replyText = SENTINELS.reply;

        await sendEmail(enquiry);

        expect(logs.text()).toContain('Email send failed');
        expectNoSentinels(logs.text(), ALL);
    });

    it('logs nothing sensitive when the login fails', async () => {
        logs = captureLogs();
        catcher = await startMailCatcher({ auth: { user: SENTINELS.user, pass: 'the-right-one' } });
        setMailTransport(
            createSmtpTransport(
                catcherConfig(catcher.port, { user: SENTINELS.user, pass: SENTINELS.pass }),
            ),
        );

        const result = await sendEmail(resetWithSentinels());

        expect(result.status).toBe('failed');
        expectNoSentinels(logs.text(), ALL);
    });

    it('logs nothing sensitive when the server is not there', async () => {
        logs = captureLogs();
        catcher = await startMailCatcher();
        setMailTransport(
            createSmtpTransport(
                catcherConfig(catcher.port, { user: SENTINELS.user, pass: SENTINELS.pass }),
            ),
        );
        await catcher.stop();

        await sendEmail(resetWithSentinels());

        expect(logs.text()).toContain('Email send failed');
        expectNoSentinels(logs.text(), ALL);
    });

    it('logs nothing from a transport error that carries secrets', async () => {
        logs = captureLogs();
        const leaky: MailTransport = {
            send: () =>
                Promise.reject(
                    Object.assign(
                        new Error(
                            `login ${SENTINELS.user}:${SENTINELS.pass} to ${SENTINELS.email}`,
                        ),
                        {
                            response: SENTINELS.server,
                            command: `AUTH ${SENTINELS.pass}`,
                            responseCode: 535,
                        },
                    ),
                ),
        };
        setMailTransport(leaky);

        await sendEmail(resetWithSentinels());

        expectNoSentinels(logs.text(), ALL);
    });
});
