import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import {
    ENQUIRIES_URLS,
    appWithEnquiryLimit,
    buyer,
    enquiryBody,
    enquiryDocs,
    insertSkyboxEvent,
    stockSnapshot,
} from './enquiries.helpers.js';

const count = (name: string): Promise<number> =>
    mongoose.connection.collection(name).countDocuments();

// Statechart rules 1 (StockIsConserved) and 2 (NeverOversold): an enquiry writes no stock at all.
describe('an enquiry never touches stock, holds, bookings or payments', () => {
    it('leaves the event and every tier byte for byte as they were, after valid and invalid enquiries', async () => {
        const event = await insertSkyboxEvent({}, { boxes: 5, booked: 2 });
        const { client } = await buyer({}, appWithEnquiryLimit(1000));
        const before = await stockSnapshot();
        expect(before).toContain('"boxes":5');

        await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);
        await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { partySize: 6 }))
            .expect(201);
        await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { partySize: 9 }))
            .expect(422);
        await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { mobile: '1' }))
            .expect(422);
        await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { tierId: 'ga' }))
            .expect(409);
        await client
            .post(ENQUIRIES_URLS.create)
            .send(enquiryBody(event, { eventId: '0'.repeat(24) }))
            .expect(404);

        expect(await enquiryDocs()).toHaveLength(2);
        expect(await stockSnapshot()).toBe(before);
        for (const name of ['holds', 'bookings', 'payments']) expect(await count(name)).toBe(0);
    });

    it('moves no stock when many enquiries arrive together', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer({}, appWithEnquiryLimit(1000));
        const before = await stockSnapshot();

        const results = await Promise.all(
            Array.from({ length: 8 }, () =>
                client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)),
            ),
        );

        expect(results.every((r) => r.status === 201)).toBe(true);
        expect(await stockSnapshot()).toBe(before);
        for (const name of ['holds', 'bookings', 'payments']) expect(await count(name)).toBe(0);
    });
});
