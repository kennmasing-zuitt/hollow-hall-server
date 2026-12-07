import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { EnquiryModel } from '../db/enquiry.model.js';
import { atManila, useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import {
    ENQUIRIES_URLS,
    appWithEnquiryLimit,
    buyer,
    enquiryBody,
    enquiryDocs,
    insertSkyboxEvent,
} from './enquiries.helpers.js';

const counters = () => mongoose.connection.collection<{ _id: string; seq: number }>('counters');

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

const refOf = (res: { body: unknown }): string =>
    (res.body as { enquiry: { ref: string } }).enquiry.ref;

describe('enquiry references', () => {
    it('count up from 0001 within a Manila day: 0001, 0002', async () => {
        clock = useFakeClock('2026-12-06T10:00');
        const event = await insertSkyboxEvent();
        const { client } = await buyer();

        const first = await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);
        const second = await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event))
            .expect(201);

        expect(refOf(first)).toBe('HHE-261206-0001');
        expect(refOf(second)).toBe('HHE-261206-0002');
    });

    it('start again at 0001 on the next Manila day', async () => {
        clock = useFakeClock('2026-12-06T23:30');
        const event = await insertSkyboxEvent({ startsAt: atManila('2027-01-20T19:00') });
        const { client } = await buyer();

        const late = await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);
        clock.advance(60);
        const early = await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);

        expect(refOf(late)).toBe('HHE-261206-0001');
        expect(refOf(early)).toBe('HHE-261207-0001');
    });

    it('give 10 parallel requests 10 different, consecutive references', async () => {
        clock = useFakeClock('2026-12-06T10:00');
        const event = await insertSkyboxEvent();
        const { client } = await buyer({}, appWithEnquiryLimit(1000));

        const results = await Promise.all(
            Array.from({ length: 10 }, () =>
                client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)),
            ),
        );

        expect(results.map((r) => r.status)).toEqual(Array(10).fill(201));
        const refs = results.map(refOf).sort();
        expect(new Set(refs).size).toBe(10);
        expect(refs).toEqual(
            Array.from({ length: 10 }, (_, i) => `HHE-261206-${String(i + 1).padStart(4, '0')}`),
        );
        expect(await enquiryDocs()).toHaveLength(10);
    });

    it('grow past 9999: the next reference after 9999 is 10000', async () => {
        clock = useFakeClock('2026-12-06T10:00');
        await counters().insertOne({ _id: 'HHE-261206', seq: 9999 });
        const event = await insertSkyboxEvent();
        const { client } = await buyer();

        const res = await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);

        expect(refOf(res)).toBe('HHE-261206-10000');
    });

    it('give the number back when the insert fails: no gap, no counter move', async () => {
        clock = useFakeClock('2026-12-06T10:00');
        const event = await insertSkyboxEvent({ startsAt: atManila('2026-12-20T19:00') });
        const { client } = await buyer();
        await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);

        // A duplicate reference makes the next insert fail inside the transaction
        await mongoose.connection
            .collection('enquiries')
            .updateOne({}, { $set: { ref: 'HHE-261206-0002' } });
        const failed = await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event));
        // the duplicate key is a conflict for the caller, and no database text leaks out
        expect(failed.status).toBe(409);
        expect(JSON.stringify(failed.body)).not.toMatch(/E11000|duplicate|index/i);
        const counter = await counters().findOne({ _id: 'HHE-261206' });
        expect(counter?.seq).toBe(1);
        expect(await enquiryDocs()).toHaveLength(1);
    });

    it('never change: an update that sets ref, tier or owner is ignored by the model', async () => {
        const event = await insertSkyboxEvent();
        const { client, userId } = await buyer();
        const res = await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);
        const ref = refOf(res);

        await EnquiryModel.updateOne(
            { ref },
            {
                $set: {
                    ref: 'HHE-000000-9999',
                    tierName: 'Changed',
                    tierId: 'other',
                    status: 'replied',
                },
            },
        );

        const [stored] = await enquiryDocs();
        expect(stored).toMatchObject({
            ref,
            tierName: 'Skybox',
            tierId: 'skybox',
            status: 'replied',
        });
        expect(String(stored?.userId)).toBe(userId);
    });
});
