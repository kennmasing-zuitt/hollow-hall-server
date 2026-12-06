import { afterEach, describe, expect, it } from 'vitest';
import {
    atManila,
    manilaYYMMDD,
    useFakeClock,
    type FakeClock,
} from '../../../tests/fixtures/index.js';
import {
    ENQUIRIES_URLS,
    buyer,
    enquiryBody,
    enquiryDocs,
    insertSkyboxEvent,
} from './enquiries.helpers.js';

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

const EXPECTED_KEYS = [
    'company',
    'createdAt',
    'email',
    'eventId',
    'mobile',
    'name',
    'newsOptIn',
    'notes',
    'occasion',
    'partySize',
    'ref',
    'replies',
    'status',
    'tierId',
    'tierName',
];

describe('POST /enquiries', () => {
    it('answers 201 { enquiry } in the public shape, status new, no replies and no ids of ours', async () => {
        const event = await insertSkyboxEvent();
        const { client, name, email } = await buyer();

        const res = await client
            .post(ENQUIRIES_URLS.create)
            .send(
                enquiryBody(event, { company: ' Acme ', notes: ' Quiet corner ', newsOptIn: true }),
            )
            .expect(201);

        const enquiry = (res.body as { enquiry: Record<string, unknown> }).enquiry;
        expect(Object.keys(res.body as object)).toEqual(['enquiry']);
        expect(Object.keys(enquiry).sort()).toEqual(EXPECTED_KEYS);
        expect(enquiry).toMatchObject({
            ref: expect.stringMatching(/^HHE-\d{6}-\d{4}$/) as unknown,
            eventId: String(event._id),
            tierId: 'skybox',
            tierName: 'Skybox',
            partySize: 4,
            occasion: 'friends',
            company: 'Acme',
            mobile: '+639175550142',
            notes: 'Quiet corner',
            newsOptIn: true,
            status: 'new',
            name,
            email,
            replies: [],
        });
        expect(new Date(enquiry.createdAt as string).toISOString()).toBe(enquiry.createdAt);
        expect(JSON.stringify(res.body)).not.toMatch(/userId|_id|adminUserId|priceCentavos/);
    });

    it('stores the enquiry for the signed-in user with the tier name and the buyer as they are', async () => {
        const event = await insertSkyboxEvent();
        const { client, userId, name } = await buyer();

        await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);

        const [stored] = await enquiryDocs();
        expect(stored).toMatchObject({
            eventId: event._id,
            tierId: 'skybox',
            tierName: 'Skybox',
            name,
            status: 'new',
            replies: [],
        });
        expect(String(stored?.userId)).toBe(userId);
        expect(stored?.createdAt).toBeInstanceOf(Date);
        expect(stored).not.toHaveProperty('updatedAt');
        expect(stored).not.toHaveProperty('__v');
    });

    it('takes name, e-mail and user from the session: the same fields in the body are ignored', async () => {
        const event = await insertSkyboxEvent();
        const { client, userId } = await buyer({
            firstName: 'Ana',
            lastName: 'Reyes',
            email: 'Ana.Reyes@Example.com',
        });

        const res = await client
            .post(ENQUIRIES_URLS.create)
            .send(
                enquiryBody(event, {
                    name: 'Mallory Fake',
                    email: 'mallory@example.com',
                    userId: '0'.repeat(24),
                    status: 'replied',
                    ref: 'HHE-000000-0001',
                    replies: [{ message: 'x' }],
                    tierName: 'Free box',
                }),
            )
            .expect(201);

        const enquiry = (res.body as { enquiry: Record<string, string> }).enquiry;
        expect(enquiry).toMatchObject({
            name: 'Ana Reyes',
            email: 'ana.reyes@example.com',
            status: 'new',
            tierName: 'Skybox',
        });
        expect(enquiry.ref).not.toBe('HHE-000000-0001');
        const [stored] = await enquiryDocs();
        expect(String(stored?.userId)).toBe(userId);
        expect(stored?.replies).toEqual([]);
    });

    it.each([
        ['0917-555-0142', '+639175550142'],
        ['+63 917 555 0142', '+639175550142'],
        ['09175550142', '+639175550142'],
    ])('stores the mobile %s as %s', async (typed, stored) => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer();

        const res = await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { mobile: typed }))
            .expect(201);

        expect((res.body as { enquiry: { mobile: string } }).enquiry.mobile).toBe(stored);
        expect((await enquiryDocs())[0]?.mobile).toBe(stored);
    });

    it('leaves company and notes out when they are blank, and answers them as ""', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer();

        const res = await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { company: '   ', notes: '' }))
            .expect(201);

        expect(res.body).toMatchObject({ enquiry: { company: '', notes: '' } });
        const [stored] = await enquiryDocs();
        expect(stored).not.toHaveProperty('company');
        expect(stored).not.toHaveProperty('notes');
    });

    it('makes the reference with the Manila day of today, not the event day and not the UTC day', async () => {
        // 17:30 UTC on 6 December is 01:30 on 7 December in Manila
        clock = useFakeClock(new Date('2026-12-06T17:30:00Z'));
        const event = await insertSkyboxEvent({ startsAt: atManila('2026-12-25T20:00') });
        const { client } = await buyer();

        const res = await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);

        const ref = (res.body as { enquiry: { ref: string } }).enquiry.ref;
        expect(ref).toBe('HHE-261207-0001');
        expect(manilaYYMMDD(new Date())).toBe('261207');
        expect(ref).not.toContain('261225');
        expect(ref).not.toContain('261206');
    });

    it('takes no promise of a 48-hour hold or a payment: no hold, payment or price field in the answer', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer();

        const res = await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);

        // Check field names and string values only: ids are random hex and may contain "48".
        const keys: string[] = [];
        const strings: string[] = [];
        const walk = (v: unknown): void => {
            if (Array.isArray(v)) v.forEach(walk);
            else if (v && typeof v === 'object')
                for (const [k, x] of Object.entries(v)) {
                    keys.push(k);
                    walk(x);
                }
            else if (typeof v === 'string') strings.push(v);
        };
        walk(res.body);
        expect(keys.join(' ')).not.toMatch(/hold|expires|payment|price|total|checkout/i);
        expect(strings.filter((x) => /48[- ]?hour/i.test(x))).toEqual([]);
    });
});
