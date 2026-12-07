import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { PaymentModel } from '../db/payment.model.js';

const valid = () => ({
    holdId: new mongoose.Types.ObjectId(),
    userId: new mongoose.Types.ObjectId(),
    method: 'card',
    amountCentavos: 150_000,
    ref: 'HHP-261206-0001',
    provider: 'fake',
    idempotencyKey: 'k-1',
});

const invalidPaths = async (fields: Record<string, unknown>): Promise<string[]> => {
    try {
        await new PaymentModel({ ...valid(), ...fields }).validate();
        return [];
    } catch (err) {
        return Object.keys((err as mongoose.Error.ValidationError).errors);
    }
};

describe('Payment model (ERD v7 payments)', () => {
    it('accepts a valid attempt as processing in PHP with no events', async () => {
        const doc = new PaymentModel(valid());

        await doc.validate();
        expect(doc).toMatchObject({ status: 'processing', currency: 'PHP', providerEventIds: [] });
    });

    it.each([
        ['a fractional amount', { amountCentavos: 100.5 }, 'amountCentavos'],
        ['a zero amount (no free events)', { amountCentavos: 0 }, 'amountCentavos'],
        ['an unknown method', { method: 'cash' }, 'method'],
        ['an unknown status', { status: 'refunded' }, 'status'],
        ['a bad reference', { ref: 'HHP-1' }, 'ref'],
        ['no idempotency key', { idempotencyKey: undefined }, 'idempotencyKey'],
        ['a bad booking reference', { bookingRef: 'HHB-1' }, 'bookingRef'],
        ['a currency that is not PHP', { currency: 'USD' }, 'currency'],
    ])('refuses %s', async (_name, fields, path) => {
        expect(await invalidPaths(fields)).toContain(path);
    });

    it('keeps at most 20 provider event ids', async () => {
        const ids = Array.from({ length: 21 }, (_, i) => `evt-${i}`);

        expect(await invalidPaths({ providerEventIds: ids })).toContain('providerEventIds');
        expect(await invalidPaths({ providerEventIds: ids.slice(0, 20) })).toEqual([]);
    });
});
