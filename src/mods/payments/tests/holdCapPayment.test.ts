import { afterEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import {
    buildEvent,
    buildTier,
    useFakeClock,
    type FakeClock,
} from '../../../tests/fixtures/index.js';
import { createdHold, holdBuyer, single } from '../../holds/tests/holdRoutes.helpers.js';
import { CARD, paymentDocs, startPay, usePaymentKit } from './payments.helpers.js';

usePaymentKit();
let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

// Statechart rule 6 with the EBS-105 cap: the stored deadline is the capped one, so checkout
// closes at the tier's sales close even though the plain hold time (20 minutes) is longer.
describe('POST /holds/:id/payments on a capped hold (EBS-105)', () => {
    it('is 410 once the sales close has passed, and starts no payment', async () => {
        clock = useFakeClock();
        const event = buildEvent({
            startsAt: new Date(Date.now() + 2 * 60 * 60_000),
            tiers: [buildTier({ salesEndAt: new Date(Date.now() + 5 * 60_000) })],
        });
        await mongoose.connection.collection('events').insertOne({ ...event });
        const buyer = await holdBuyer();
        const hold = await createdHold(buyer.client, single(event, 'ga', 2));
        clock.advance(5);

        const res = await startPay(buyer.client, hold.id, CARD).expect(410);

        expect(res.body).toEqual({ message: 'This hold has ended.' });
        expect(await paymentDocs()).toHaveLength(0);
    });
});
