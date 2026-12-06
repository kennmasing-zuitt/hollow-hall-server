import { describe, expect, it } from 'vitest';
import { replyRig, savedEnquiry } from './reply.helpers.js';
import { ADMIN_ENQUIRIES_URLS } from './enquiries.helpers.js';

const BLANK = 'Write a reply before you send it.';
const TOO_LONG = 'Use 2000 characters or fewer.';

describe('POST /admin/enquiries/:id/replies: input', () => {
    it.each([
        ['an empty text', { message: '' }, BLANK],
        ['spaces only', { message: '   \n\t ' }, BLANK],
        ['no message', {}, BLANK],
        ['a null message', { message: null }, BLANK],
        ['a number', { message: 123 }, BLANK],
        ['2001 characters', { message: 'a'.repeat(2001) }, TOO_LONG],
    ])(
        'answers 422 { message, errors: { message } } for %s, sends no mail and saves nothing',
        async (_name, body, text) => {
            const { admin, catcher, doc, url } = await replyRig();

            const res = await admin.post(url).send(body).expect(422);

            expect(res.body).toEqual({ message: text, errors: { message: text } });
            expect(catcher.messages).toHaveLength(0);
            const saved = await savedEnquiry(doc.ref);
            expect(saved.replies).toHaveLength(0);
            expect(saved.status).toBe('new');
        },
    );

    it('takes 2000 characters, counted after trimming', async () => {
        const { admin, catcher, url } = await replyRig();

        await admin
            .post(url)
            .send({ message: `  ${'b'.repeat(2000)}  ` })
            .expect(201);

        expect(catcher.messages).toHaveLength(1);
    });

    it('answers 404 { message } for an unknown reference and for text that is not a reference', async () => {
        const { admin, catcher } = await replyRig();

        for (const ref of ['HHE-000000-0000', 'nope', 'HHB-261206-0001', 'HHE-26120-1']) {
            const res = await admin
                .post(ADMIN_ENQUIRIES_URLS.replies(ref))
                .send({ message: 'hi' })
                .expect(404);
            expect(res.body).toEqual({ message: 'Enquiry not found.' });
        }
        expect(catcher.messages).toHaveLength(0);
    });
});
