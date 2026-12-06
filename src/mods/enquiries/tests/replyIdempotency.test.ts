import { describe, expect, it } from 'vitest';
import { MAX_REPLIES } from '../service/constants.js';
import { replyRig, savedEnquiry, storedReply } from './reply.helpers.js';

describe('POST /admin/enquiries/:id/replies: the same reply twice', () => {
    it('answers one 201 and one 409 for two requests at once, with one mail and one entry', async () => {
        const { admin, catcher, doc, url } = await replyRig({ catcher: { acceptDelayMs: 400 } });
        const second = admin.copy();

        const results = await Promise.all([
            admin.post(url).send({ message: 'Double click' }),
            second.post(url).send({ message: 'Double click' }),
        ]);

        expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
        const conflict = results.find((r) => r.status === 409);
        expect(conflict?.body).toEqual({ message: 'This reply is already being sent.' });
        expect(catcher.messages).toHaveLength(1);
        const saved = await savedEnquiry(doc.ref);
        expect(saved.replies).toHaveLength(1);
        expect(saved.replies[0]).toMatchObject({ deliveryStatus: 'sent' });
    });

    it('answers the same text again with 201 and the same enquiry, and sends no second mail', async () => {
        const { admin, catcher, doc, url } = await replyRig();
        const first = await admin.post(url).send({ message: 'Once only' }).expect(201);

        const again = await admin.post(url).send({ message: '  Once only ' }).expect(201);

        expect(again.body).toEqual(first.body);
        expect(catcher.messages).toHaveLength(1);
        expect((await savedEnquiry(doc.ref)).replies).toHaveLength(1);
    });

    it('sends another text as a second entry and a second mail', async () => {
        const { admin, catcher, doc, url } = await replyRig();

        await admin.post(url).send({ message: 'First wording' }).expect(201);
        await admin.post(url).send({ message: 'Second wording' }).expect(201);

        expect(catcher.messages).toHaveLength(2);
        expect((await savedEnquiry(doc.ref)).replies).toHaveLength(2);
    });

    it('answers 409 and sends nothing when the enquiry holds the most replies', async () => {
        const full = Array.from({ length: MAX_REPLIES }, (_, i) => storedReply(i));
        const { admin, catcher, doc, url } = await replyRig({ enquiry: { replies: full } });

        const res = await admin.post(url).send({ message: 'One too many' }).expect(409);

        expect(res.body).toEqual({ message: 'This enquiry has too many replies.' });
        expect(catcher.messages).toHaveLength(0);
        expect((await savedEnquiry(doc.ref)).replies).toHaveLength(MAX_REPLIES);
    });

    it('takes the last reply the enquiry has room for', async () => {
        const almost = Array.from({ length: MAX_REPLIES - 1 }, (_, i) => storedReply(i));
        const { admin, catcher, doc, url } = await replyRig({ enquiry: { replies: almost } });

        await admin.post(url).send({ message: 'The last one' }).expect(201);

        expect(catcher.messages).toHaveLength(1);
        expect((await savedEnquiry(doc.ref)).replies).toHaveLength(MAX_REPLIES);
    });
});
