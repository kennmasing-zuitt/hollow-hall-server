import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import { replyRig, useCatcher } from './reply.helpers.js';

const FIRST = 'SentinelFirstEbs70';
const LAST = 'SentinelLastEbs70';
const EMAIL = 'sentinel-buyer-ebs70@example.com';
const MESSAGE = 'SENTINEL-REPLY-TEXT-ebs70 we can hold a box';
const SMTP_PASS = 'SENTINEL-SMTP-PASS-ebs70';
const SERVER_TEXT = 'SENTINEL-SERVER-TEXT-ebs70';

const SENTINELS = [
    FIRST,
    LAST,
    `${FIRST} ${LAST}`,
    EMAIL,
    MESSAGE,
    SMTP_PASS,
    SERVER_TEXT,
    'SENTINEL-REPLY-TEXT',
];

// Release gate: the reply text, the buyer's name and e-mail and the SMTP login never reach the
// log, on a sent reply, a refused one, a bad login, a 422 and a replay.
describe('enquiry reply log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs none of them on success, replay, refusal, unreachable server, bad login, 422 and 404', async () => {
        const { admin, catcher, doc, url } = await replyRig({
            buyer: { firstName: FIRST, lastName: LAST, email: EMAIL },
        });
        await admin.post(url).send({ message: MESSAGE }).expect(201);
        await admin.post(url).send({ message: MESSAGE }).expect(201);
        await admin.post(url).send({ message: ' ' }).expect(422);
        await admin
            .post(url.replace(doc.ref, 'HHE-000000-0000'))
            .send({ message: MESSAGE })
            .expect(404);

        // the server refuses the recipient, with a text of its own
        await useCatcher({ rejectRecipientWith: SERVER_TEXT });
        await admin
            .post(url)
            .send({ message: `${MESSAGE} refused` })
            .expect(502);

        // a login that the server does not accept
        await useCatcher(
            { auth: { user: 'u', pass: 'another-password' } },
            { user: 'u', pass: SMTP_PASS },
        );
        await admin
            .post(url)
            .send({ message: `${MESSAGE} login` })
            .expect(502);

        // nobody answers
        await catcher.stop();
        await useCatcher().then((c) => c.stop());
        await admin
            .post(url)
            .send({ message: `${MESSAGE} down` })
            .expect(502);

        const text = logs.text();
        expect(text).toContain('Email send failed');
        expectNoSentinels(text, SENTINELS);
    });
});
