import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { setMailTransport } from '../../email/index.js';
import { replyRig, savedEnquiry } from './reply.helpers.js';

interface ReplyBody {
    enquiry: {
        ref: string;
        status: string;
        replies: Record<string, unknown>[];
    };
}

describe('POST /admin/enquiries/:id/replies', () => {
    it('sends one e-mail to the saved address, saves the reply as sent and marks the enquiry replied', async () => {
        const { admin, adminId, buyer, catcher, doc, url } = await replyRig();
        const before = Date.now();

        const res = await admin
            .post(url)
            .send({ message: '  We can hold a box for six.  ' })
            .expect(201);
        const after = Date.now();

        // the mail
        expect(catcher.messages).toHaveLength(1);
        const mail = catcher.messages[0];
        expect(mail?.to).toEqual([buyer.email]);
        expect(mail?.subject).toBe(`Re: Skybox Night — Skybox (${doc.ref})`);
        expect(mail?.text).toContain('Hi Priya,');
        expect(mail?.text).toContain('We can hold a box for six.');

        // the stored reply: only the ERD's fields
        const saved = await savedEnquiry(doc.ref);
        expect(saved.status).toBe('replied');
        expect(saved.replies).toHaveLength(1);
        const [stored] = saved.replies;
        expect(Object.keys(stored ?? {}).sort()).toEqual(
            ['adminUserId', 'by', 'deliveryStatus', 'message', 'sentAt', 'toEmail'].sort(),
        );
        expect(stored).toMatchObject({
            message: 'We can hold a box for six.',
            by: 'Test User',
            toEmail: buyer.email,
            deliveryStatus: 'sent',
        });
        expect(String(stored?.adminUserId)).toBe(adminId);
        const sentAt = (stored?.sentAt as Date).getTime();
        expect(sentAt).toBeGreaterThanOrEqual(before);
        expect(sentAt).toBeLessThanOrEqual(after);

        // the answer: the admin view, the new reply last, no private ids
        const body = res.body as ReplyBody;
        expect(Object.keys(body)).toEqual(['enquiry']);
        expect(body.enquiry).toMatchObject({ ref: doc.ref, status: 'replied' });
        expect(body.enquiry.replies).toEqual([
            {
                message: 'We can hold a box for six.',
                sentAt: (stored?.sentAt as Date).toISOString(),
                by: 'Test User',
                toEmail: buyer.email,
                deliveryStatus: 'sent',
            },
        ]);
        expect(JSON.stringify(res.body)).not.toMatch(/userId|adminUserId|"_id"/);
    });

    it('ignores a recipient or other fields in the body: the mail goes to the saved address', async () => {
        const { admin, buyer, catcher, doc, url } = await replyRig();

        await admin
            .post(url)
            .send({
                message: 'Hello',
                toEmail: 'evil@example.com',
                to: 'evil2@example.com',
                by: 'Mallory',
                deliveryStatus: 'failed',
                status: 'new',
                sentAt: '2000-01-01T00:00:00.000Z',
            })
            .expect(201);

        expect(catcher.messages).toHaveLength(1);
        expect(catcher.messages[0]?.to).toEqual([buyer.email]);
        const [stored] = (await savedEnquiry(doc.ref)).replies;
        expect(stored).toMatchObject({
            toEmail: buyer.email,
            by: 'Test User',
            deliveryStatus: 'sent',
        });
        expect((stored?.sentAt as Date).getFullYear()).toBeGreaterThan(2000);
    });

    it('has the reply saved as queued, with no sentAt and the status still new, when the e-mail is sent', async () => {
        const { admin, doc, url } = await replyRig();
        let seen: Awaited<ReturnType<typeof savedEnquiry>> | undefined;
        setMailTransport({
            async send() {
                seen = await savedEnquiry(doc.ref);
                return { messageId: 'test' };
            },
        });

        await admin.post(url).send({ message: 'Queued first' }).expect(201);

        expect(seen?.status).toBe('new');
        expect(seen?.replies).toHaveLength(1);
        expect(seen?.replies[0]).toMatchObject({ deliveryStatus: 'queued', sentAt: null });
        const after = await savedEnquiry(doc.ref);
        expect(after.replies[0]).toMatchObject({ deliveryStatus: 'sent' });
        expect(after.status).toBe('replied');
    });

    it('greets by the first word of the saved name when the buyer account is gone', async () => {
        const { admin, catcher, doc, url } = await replyRig();
        await mongoose.connection.collection('users').deleteOne({ email: 'priya@example.com' });

        await admin.post(url).send({ message: 'Still here' }).expect(201);

        expect(catcher.messages[0]?.text).toContain('Hi Priya,');
        expect(catcher.messages[0]?.subject).toContain(doc.ref);
    });

    it('uses the tier name alone as the subject when the event no longer exists', async () => {
        const { admin, catcher, doc, url } = await replyRig();
        await mongoose.connection.collection('events').deleteMany({});

        await admin.post(url).send({ message: 'Event gone' }).expect(201);

        expect(catcher.messages[0]?.subject).toBe(`Re: Skybox (${doc.ref})`);
    });

    it('puts a second reply after the first and keeps the status replied', async () => {
        const { admin, catcher, doc, url } = await replyRig();

        await admin.post(url).send({ message: 'First' }).expect(201);
        const res = await admin.post(url).send({ message: 'Second' }).expect(201);

        const body = res.body as ReplyBody;
        expect(body.enquiry.replies.map((r) => r.message)).toEqual(['First', 'Second']);
        expect(catcher.messages).toHaveLength(2);
        expect((await savedEnquiry(doc.ref)).status).toBe('replied');
    });
});
