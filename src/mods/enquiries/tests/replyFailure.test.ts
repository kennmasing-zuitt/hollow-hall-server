import { describe, expect, it } from 'vitest';
import { replyRig, savedEnquiry, useCatcher } from './reply.helpers.js';

const NOT_SENT = { message: 'The reply is saved but the email was not sent. Try again.' };

describe('POST /admin/enquiries/:id/replies: the mail server does not accept', () => {
    it('answers 502, keeps the reply as failed and leaves the status new; the same text then sends on the same entry', async () => {
        const { admin, doc, url } = await replyRig({
            catcher: { rejectRecipientWith: 'SENTINEL no such mailbox' },
        });

        const first = await admin.post(url).send({ message: 'Try me' }).expect(502);

        // no provider text, no address
        expect(first.body).toEqual(NOT_SENT);
        let saved = await savedEnquiry(doc.ref);
        expect(saved.status).toBe('new');
        expect(saved.replies).toHaveLength(1);
        expect(saved.replies[0]).toMatchObject({
            message: 'Try me',
            deliveryStatus: 'failed',
            sentAt: null,
        });

        // the server works again: the same text is a retry of the same entry
        const working = await useCatcher();
        const retry = await admin.post(url).send({ message: 'Try me' }).expect(201);

        expect(working.messages).toHaveLength(1);
        saved = await savedEnquiry(doc.ref);
        expect(saved.status).toBe('replied');
        expect(saved.replies).toHaveLength(1);
        expect(saved.replies[0]).toMatchObject({ deliveryStatus: 'sent' });
        expect(saved.replies[0]?.sentAt).toBeInstanceOf(Date);
        expect(JSON.stringify(retry.body)).toContain('"deliveryStatus":"sent"');
    });

    it('answers 502 when the mail server does not answer, and a failed entry has no sentAt', async () => {
        const { admin, catcher, doc, url } = await replyRig();
        await catcher.stop();

        const res = await admin.post(url).send({ message: 'Nobody home' }).expect(502);

        expect(res.body).toEqual(NOT_SENT);
        const saved = await savedEnquiry(doc.ref);
        expect(saved.replies[0]).toMatchObject({ deliveryStatus: 'failed', sentAt: null });
        expect(saved.status).toBe('new');
    });

    it('answers 502 when the server refuses the message after DATA', async () => {
        const { admin, doc, url } = await replyRig({
            catcher: { rejectDataWith: 'SENTINEL spam' },
        });

        const res = await admin.post(url).send({ message: 'Refused' }).expect(502);

        expect(JSON.stringify(res.body)).not.toContain('SENTINEL');
        expect((await savedEnquiry(doc.ref)).replies[0]).toMatchObject({
            deliveryStatus: 'failed',
        });
    });

    it('keeps the status new when every reply failed, and adds an entry for a different text', async () => {
        const { admin, doc, url } = await replyRig({
            catcher: { rejectRecipientWith: 'no such mailbox' },
        });

        await admin.post(url).send({ message: 'One' }).expect(502);
        await admin.post(url).send({ message: 'Two' }).expect(502);

        const saved = await savedEnquiry(doc.ref);
        expect(saved.status).toBe('new');
        expect(saved.replies.map((r) => [r.message, r.deliveryStatus])).toEqual([
            ['One', 'failed'],
            ['Two', 'failed'],
        ]);
    });

    it('does not move a replied enquiry back to new when a later reply fails', async () => {
        const { admin, catcher, doc, url } = await replyRig();
        await admin.post(url).send({ message: 'Good' }).expect(201);
        await catcher.stop();

        await admin.post(url).send({ message: 'Bad' }).expect(502);

        const saved = await savedEnquiry(doc.ref);
        expect(saved.status).toBe('replied');
        expect(saved.replies.map((r) => r.deliveryStatus)).toEqual(['sent', 'failed']);
    });
});
