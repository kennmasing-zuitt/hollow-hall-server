import { describe, expect, it } from 'vitest';
import { sessionClient } from '../../../tests/sessionClient.js';
import { app } from './enquiries.helpers.js';
import { customerClient } from '../../events/tests/admin.helpers.js';
import { replyRig, savedEnquiry } from './reply.helpers.js';

describe('POST /admin/enquiries/:id/replies: access', () => {
    it('answers 401 to a visitor with a CSRF token, and sends no mail', async () => {
        const { catcher, doc, url } = await replyRig();
        const visitor = sessionClient(app);
        await visitor.csrf();

        const res = await visitor.post(url).send({ message: 'hi' }).expect(401);

        expect(res.body).toEqual({ message: 'Sign in required.' });
        expect(catcher.messages).toHaveLength(0);
        expect((await savedEnquiry(doc.ref)).replies).toHaveLength(0);
    });

    it('answers 403 to a customer, even the buyer of the enquiry, and sends no mail', async () => {
        const { buyer, catcher, doc, url } = await replyRig();
        const stranger = await customerClient();

        for (const client of [buyer.client, stranger]) {
            const res = await client.post(url).send({ message: 'hi' }).expect(403);
            expect(res.body).toEqual({ message: 'Administrators only.' });
        }
        expect(catcher.messages).toHaveLength(0);
        expect((await savedEnquiry(doc.ref)).replies).toHaveLength(0);
    });

    it.each([
        ['no CSRF token', undefined],
        ['a wrong CSRF token', 'not-the-token'],
    ])('answers 403 to an administrator with %s, and sends no mail', async (_name, token) => {
        const { admin, catcher, doc, url } = await replyRig();
        admin.token = token;

        const res = await admin.post(url).send({ message: 'hi' }).expect(403);

        expect(res.body).toEqual({ message: 'Invalid CSRF token.' });
        expect(catcher.messages).toHaveLength(0);
        expect((await savedEnquiry(doc.ref)).replies).toHaveLength(0);
    });
});
