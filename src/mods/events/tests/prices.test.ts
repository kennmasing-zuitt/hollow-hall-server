import { describe, expect, it } from 'vitest';
import { pesosToCentavos } from '../rest/v1/dto/admin/pesos.dto.js';
import {
    ADMIN_EVENTS_URLS,
    adminClient,
    createDraft,
    eventOf,
    fullBody,
    stored,
    type EventBody,
} from './admin.helpers.js';
import mongoose from 'mongoose';

const ga = (price: unknown): EventBody => ({ name: 'GA', type: 'ga', price, quantity: 10 });

describe('prices in pesos, stored in whole centavos', () => {
    it.each([
        [10.05, 1005],
        [2500, 250_000],
        [0.01, 1],
        [19.9, 1990],
        [1234567.89, 123_456_789],
    ])('%s pesos is %i centavos', async (pesos, centavos) => {
        const admin = await adminClient();
        const draft = await createDraft(admin);
        const id = String(draft.id);
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ tiers: [ga(pesos)] })
            .expect(200);

        expect((eventOf(res).tiers as { price: number }[])[0]?.price).toBe(pesos);
        const doc = await stored(id);
        expect(doc?.tiers[0].priceCentavos).toBe(centavos);
        expect(Number.isInteger(doc?.tiers[0].priceCentavos)).toBe(true);
    });

    it.each([
        ['0', 0],
        ['negative', -1],
        ['a fraction of a centavo', 10.005],
        ['three decimals', 1.234],
        ['a very small amount', 1e-7],
        ['a huge amount', 1e21],
        ['a text', '100'],
        ['null on a priced tier', null],
        ['not a number', Number.NaN],
    ])(
        'rejects %s with 422 on tiers.0.price, on create-and-fill and on edit',
        async (_label, price) => {
            const admin = await adminClient();
            const draft = await createDraft(admin);
            const edit = await admin
                .patch(ADMIN_EVENTS_URLS.byId(String(draft.id)))
                .send({ tiers: [ga(price)] })
                .expect(422);
            expect(edit.body.errors['tiers.0.price']).toBeTypeOf('string');

            const stillEmpty = await stored(String(draft.id));
            expect(stillEmpty?.tiers).toEqual([]);

            // the same on a published event
            const published = await createDraft(admin, fullBody());
            await admin.post(ADMIN_EVENTS_URLS.publish(String(published.id))).expect(200);
            await admin
                .patch(ADMIN_EVENTS_URLS.byId(String(published.id)))
                .send({
                    tiers: [{ id: (published.tiers as { id: string }[])[0]?.id, ...ga(price) }],
                })
                .expect(422);
            expect((await stored(String(published.id)))?.tiers[0].priceCentavos).toBe(150_000);
        },
    );

    it('never rounds: 10.005 is refused rather than saved as 1000 or 1001', () => {
        expect(pesosToCentavos(10.005)).toBeNull();
        expect(pesosToCentavos(10.05)).toBe(1005);
        expect(pesosToCentavos(0.1 + 0.2)).toBeNull(); // 0.30000000000000004
        expect(pesosToCentavos(-5)).toBeNull();
        expect(pesosToCentavos(Number.MAX_SAFE_INTEGER)).toBeNull(); // x100 is not a safe integer
    });

    it('a legacy event stored with a price of 0 cannot be published: 422 problems', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        await mongoose.connection
            .collection('events')
            .updateOne(
                { _id: new mongoose.Types.ObjectId(id) },
                { $set: { 'tiers.0.priceCentavos': 0 } },
            );
        const res = await admin.post(ADMIN_EVENTS_URLS.publish(id)).expect(422);
        expect(res.body.message).toBe('This event is not ready to publish.');
        expect(res.body.problems).toContain('Tier "General admission": set a price above 0.');
        expect((await stored(id))?.status).toBe('draft');
    });
});
