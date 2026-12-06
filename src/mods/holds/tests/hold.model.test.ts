import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { buildHold, type HoldDoc } from '../../../tests/fixtures/index.js';
import { HoldModel } from '../db/hold.model.js';
import { holdsRepository } from '../db/repository/index.js';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { gaLine, vipLine } from './holds.helpers.js';

// Overrides are applied after buildHold's own checks, so a broken hold can be built on purpose
const build = (overrides: Partial<HoldDoc> = {}) => new HoldModel({ ...buildHold(), ...overrides });

const invalidPaths = async (doc: InstanceType<typeof HoldModel>): Promise<string[]> => {
    try {
        await doc.validate();
        return [];
    } catch (err) {
        return Object.keys((err as mongoose.Error.ValidationError).errors);
    }
};

describe('hold model', () => {
    it('saves a valid hold into `holds` with createdAt only', async () => {
        const doc = build();
        await doc.save();

        const stored = await mongoose.connection.collection('holds').findOne({ _id: doc._id });
        expect(stored).toMatchObject({
            status: 'active',
            qty: 2,
            totalCentavos: 300_000,
            currency: 'PHP',
            holdMinutes: 20,
            items: [{ tierId: 'ga', qty: 2, unitPriceCentavos: 150_000, inclusions: [] }],
        });
        expect(stored?.createdAt).toBeInstanceOf(Date);
        expect(stored).not.toHaveProperty('updatedAt');
        expect(stored).not.toHaveProperty('endedAt');
        expect(stored).not.toHaveProperty('__v');
    });

    it('rejects a status outside active, expired, released and paid', async () => {
        expect(await invalidPaths(build({ status: 'pending' as never }))).toContain('status');
        for (const status of ['active', 'expired', 'released', 'paid'] as const) {
            expect(await invalidPaths(build({ status }))).toEqual([]);
        }
    });

    it('accepts 1 to 6 tickets in total across all lines, and no other count', async () => {
        const make = (items: HoldDoc['items']) =>
            build({
                items,
                qty: items.reduce((n, l) => n + l.qty, 0),
                totalCentavos: items.reduce((n, l) => n + l.qty * l.unitPriceCentavos, 0),
            });
        expect(await invalidPaths(make([gaLine(1)]))).toEqual([]);
        expect(await invalidPaths(make([gaLine(6)]))).toEqual([]);
        expect(await invalidPaths(make([gaLine(3), vipLine(3)]))).toEqual([]);

        expect(await invalidPaths(make([gaLine(0)]))).toContain('items.0.qty');
        expect(await invalidPaths(make([gaLine(0)]))).toContain('qty');
        expect(await invalidPaths(make([gaLine(7)]))).toContain('qty');
        // 4 + 3 = 7 across two lines is over the limit even though each line is fine
        expect(await invalidPaths(make([gaLine(4), vipLine(3)]))).toContain('qty');
        expect(await invalidPaths(make([]))).toEqual(expect.arrayContaining(['items', 'qty']));
        expect(await invalidPaths(make([gaLine(1.5)]))).toContain('items.0.qty');
    });

    it('rejects a qty or total that is not the sum of the lines', async () => {
        expect(await invalidPaths(build({ qty: 3 }))).toContain('qty');
        expect(await invalidPaths(build({ totalCentavos: 299_999 }))).toContain('totalCentavos');
        expect(await invalidPaths(build({ totalCentavos: 300_000.5 }))).toContain('totalCentavos');
        expect(
            await invalidPaths(build({ items: [{ ...gaLine(2), unitPriceCentavos: 1500.5 }] })),
        ).toContain('items.0.unitPriceCentavos');
        expect(
            await invalidPaths(build({ items: [{ ...gaLine(2), unitPriceCentavos: 0 }] })),
        ).toContain('items.0.unitPriceCentavos');
    });

    it('rejects a missing owner, event, deadline or purchaser, and another currency', async () => {
        const missing = new HoldModel({ items: [gaLine(2)], qty: 2, totalCentavos: 300_000 });
        expect(await invalidPaths(missing)).toEqual(
            expect.arrayContaining([
                'userId',
                'eventId',
                'expiresAt',
                'holdMinutes',
                'event',
                'purchaser',
            ]),
        );
        expect(await invalidPaths(build({ currency: 'USD' as never }))).toContain('currency');
    });

    it('creates an active hold through the repository, inside a transaction', async () => {
        const fixture = buildHold();
        const { status: _s, createdAt: _c, _id: _i, ...fields } = fixture;
        const hold = await withTransaction((session) =>
            holdsRepository.insertHold(fields, session),
        );

        expect(hold.status).toBe('active');
        expect(hold.createdAt).toBeInstanceOf(Date);
        expect(await mongoose.connection.collection('holds').countDocuments()).toBe(1);

        // the owner is part of the read
        expect(await holdsRepository.findOwnedById(String(hold._id), fixture.userId)).toMatchObject(
            {
                qty: 2,
            },
        );
        expect(
            await holdsRepository.findOwnedById(String(hold._id), new mongoose.Types.ObjectId()),
        ).toBeNull();
    });

    it('registers no refunds, tickets or cart model', () => {
        for (const name of ['Refund', 'Ticket', 'Cart']) {
            expect(mongoose.modelNames()).not.toContain(name);
        }
    });
});
