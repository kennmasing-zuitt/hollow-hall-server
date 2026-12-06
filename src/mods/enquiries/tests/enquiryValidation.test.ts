import { describe, expect, it } from 'vitest';
import { atManila, insertEvent, buildTier, newId } from '../../../tests/fixtures/index.js';
import { sessionClient } from '../../../tests/sessionClient.js';
import {
    ENQUIRIES_URLS,
    app,
    buyer,
    enquiryBody,
    enquiryDocs,
    insertSkyboxEvent,
    skyboxTier,
} from './enquiries.helpers.js';

const FIELDS_MESSAGE = 'Check the highlighted fields.';

const fieldError = (body: unknown, field: string): string | undefined =>
    (body as { errors?: Record<string, string> }).errors?.[field];

describe('POST /enquiries: 422 validation', () => {
    it.each([
        ['a missing mobile', { mobile: undefined }, 'mobile'],
        ['a blank mobile', { mobile: '   ' }, 'mobile'],
        ['a mobile that is not Philippine', { mobile: '12345' }, 'mobile'],
        ['a landline', { mobile: '02 8123 4567' }, 'mobile'],
        ['an occasion that is not in the list', { occasion: 'party' }, 'occasion'],
        ['a missing occasion', { occasion: undefined }, 'occasion'],
        ['a party of 0', { partySize: 0 }, 'partySize'],
        ['a party of 1.5', { partySize: 1.5 }, 'partySize'],
        ['a party that is not a number', { partySize: 'many' }, 'partySize'],
        ['a missing party size', { partySize: undefined }, 'partySize'],
        ['a company of 81 characters', { company: 'c'.repeat(81) }, 'company'],
        ['notes of 501 characters', { notes: 'n'.repeat(501) }, 'notes'],
        ['a company that is not text', { company: 12 }, 'company'],
        ['a missing tier id', { tierId: undefined }, 'tierId'],
        ['a missing event id', { eventId: undefined }, 'eventId'],
    ])('answers 422 { message, errors } for %s', async (_name, change, field) => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer();

        const res = await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, change))
            .expect(422);

        expect((res.body as { message: string }).message).toBe(FIELDS_MESSAGE);
        expect(typeof fieldError(res.body, field)).toBe('string');
        expect(await enquiryDocs()).toEqual([]);
    });

    it('accepts company and notes at the limit (80 and 500) and a party of 6, for every occasion', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer();

        for (const occasion of ['friends', 'company', 'other']) {
            // company is optional for every occasion, including "company"
            await client
                .post(ENQUIRIES_URLS.create)
                .send(enquiryBody(event, { occasion, partySize: 6 }))
                .expect(201);
        }
        await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { company: 'c'.repeat(80), notes: 'n'.repeat(500) }))
            .expect(201);
        expect(await enquiryDocs()).toHaveLength(4);
    });

    it('takes a party size sent as digits ("4")', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer();
        const res = await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { partySize: '4' }))
            .expect(201);
        expect(res.body).toMatchObject({ enquiry: { partySize: 4 } });
    });

    it('answers 422 errors.partySize above the tier maxParty (6) and accepts 6', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer();

        const res = await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { partySize: 7 }))
            .expect(422);
        expect(res.body).toEqual({
            message: FIELDS_MESSAGE,
            errors: { partySize: 'Choose between 1 and 6 guests.' },
        });
        await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { partySize: 6 }))
            .expect(201);
    });

    it('uses 8 when the tier has no maxParty: 8 is accepted and 9 is 422', async () => {
        const event = await insertEvent({
            tiers: [buildTier(), skyboxTier({ maxParty: undefined })],
        });
        const { client } = await buyer();

        await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { partySize: 8 }))
            .expect(201);
        const res = await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { partySize: 9 }))
            .expect(422);
        expect(fieldError(res.body, 'partySize')).toBe('Choose between 1 and 8 guests.');
    });
});

describe('POST /enquiries: 404, 409 and access', () => {
    it('answers 404 { message } for an event that does not exist, a draft and a bad id', async () => {
        const draft = await insertSkyboxEvent({ status: 'draft' });
        const { client } = await buyer();

        for (const eventId of [String(newId()), String(draft._id), 'not-an-id']) {
            const res = await client
                .post(ENQUIRIES_URLS.create)
                .send(enquiryBody({ _id: eventId as never }))
                .expect(404);
            expect(res.body).toEqual({ message: 'Event not found.' });
        }
        expect(await enquiryDocs()).toEqual([]);
    });

    it('answers 409 for a general admission tier and for a tier that does not exist', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer();

        for (const tierId of ['ga', 'no-such-tier']) {
            const res = await client
                .post(ENQUIRIES_URLS.create)
                .send(enquiryBody(event, { tierId }))
                .expect(409);
            expect(res.body).toEqual({ message: 'This ticket type is not taken by enquiry.' });
        }
        expect(await enquiryDocs()).toEqual([]);
    });

    it('answers 409 for a cancelled event and for one that has started (TODO(EBS-68) message)', async () => {
        const cancelled = await insertSkyboxEvent({ status: 'cancelled' });
        const started = await insertSkyboxEvent({
            startsAt: new Date(Date.now() - 60_000),
            gatesAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
        });
        const { client } = await buyer();

        for (const event of [cancelled, started]) {
            const res = await client
                .post(ENQUIRIES_URLS.create)
                .send(enquiryBody(event))
                .expect(409);
            expect(res.body).toEqual({ message: 'This ticket type is not taken by enquiry.' });
        }
        expect(await enquiryDocs()).toEqual([]);
    });

    it('finds an unlisted event by its id', async () => {
        const event = await insertSkyboxEvent({
            visibility: 'unlisted',
            startsAt: atManila('2027-03-01T19:00'),
        });
        const { client } = await buyer();
        await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);
    });

    it('answers 401 { message } with no session and 403 with no CSRF token', async () => {
        const event = await insertSkyboxEvent();

        const visitor = sessionClient(app);
        await visitor.csrf();
        const signedOut = await visitor
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event))
            .expect(401);
        expect(signedOut.body).toEqual({ message: 'Sign in required.' });

        const { client } = await buyer();
        client.token = undefined;
        const noToken = await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event))
            .expect(403);
        expect(noToken.body).toEqual({ message: 'Invalid CSRF token.' });
        expect(await enquiryDocs()).toEqual([]);
    });
});
