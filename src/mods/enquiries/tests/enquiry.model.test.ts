import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { buildEnquiry } from '../../../tests/fixtures/index.js';
import { EnquiryModel } from '../db/enquiry.model.js';

const build = (overrides: Record<string, unknown> = {}) =>
    new EnquiryModel({ ...buildEnquiry(), ...overrides });

const invalidPaths = async (doc: InstanceType<typeof EnquiryModel>): Promise<string[]> => {
    try {
        await doc.validate();
        return [];
    } catch (err) {
        return Object.keys((err as mongoose.Error.ValidationError).errors);
    }
};

describe('enquiry model', () => {
    it('saves a valid enquiry into `enquiries` with createdAt only, no updatedAt and no version key', async () => {
        const doc = build();
        await doc.save();

        const stored = await mongoose.connection.collection('enquiries').findOne({ _id: doc._id });
        expect(stored).toMatchObject({ status: 'new', replies: [], newsOptIn: false });
        expect(stored?.createdAt).toBeInstanceOf(Date);
        for (const field of ['updatedAt', '__v']) expect(stored).not.toHaveProperty(field);
    });

    it.each([
        ['a missing ref', { ref: undefined }, 'ref'],
        ['a ref of another kind', { ref: 'HHB-261206-0001' }, 'ref'],
        ['a missing event', { eventId: undefined }, 'eventId'],
        ['a missing tier id', { tierId: undefined }, 'tierId'],
        ['a missing tier name', { tierName: undefined }, 'tierName'],
        ['a missing user', { userId: undefined }, 'userId'],
        ['a missing name', { name: undefined }, 'name'],
        ['a missing e-mail', { email: undefined }, 'email'],
        ['an e-mail of 255 characters', { email: `${'a'.repeat(245)}@example.com` }, 'email'],
        ['a missing mobile', { mobile: undefined }, 'mobile'],
        ['a mobile with spaces', { mobile: '0917 555 0142' }, 'mobile'],
        ['a mobile that is not +639', { mobile: '+631234567890' }, 'mobile'],
        ['a party of 0', { partySize: 0 }, 'partySize'],
        ['a party of 1.5', { partySize: 1.5 }, 'partySize'],
        ['an occasion that is not listed', { occasion: 'party' }, 'occasion'],
        ['a company of 81 characters', { company: 'c'.repeat(81) }, 'company'],
        ['notes of 501 characters', { notes: 'n'.repeat(501) }, 'notes'],
        ['a status that is not listed', { status: 'closed' }, 'status'],
        [
            'a reply without a message',
            {
                replies: [
                    {
                        by: 'A',
                        toEmail: 'a@example.com',
                        deliveryStatus: 'sent',
                        adminUserId: new mongoose.Types.ObjectId(),
                    },
                ],
            },
            'replies.0.message',
        ],
        [
            'a reply with an unknown delivery status',
            {
                replies: [
                    {
                        message: 'Hi',
                        by: 'A',
                        toEmail: 'a@example.com',
                        deliveryStatus: 'bounced',
                        adminUserId: new mongoose.Types.ObjectId(),
                    },
                ],
            },
            'replies.0.deliveryStatus',
        ],
    ])('refuses %s', async (_name, overrides, path) => {
        expect(await invalidPaths(build(overrides))).toContain(path);
    });

    it('has no ticket, hold, price or payment field', () => {
        for (const path of ['holdId', 'paymentId', 'priceCentavos', 'qty', 'totalCentavos']) {
            expect(EnquiryModel.schema.path(path)).toBeUndefined();
        }
    });

    it('has the ERD indexes once migrations ran: unique ref, status inbox, event and tier', async () => {
        const indexes = await mongoose.connection.collection('enquiries').indexes();
        const byName = Object.fromEntries(indexes.map((i) => [i.name as string, i]));

        expect(byName['ref_1']).toMatchObject({ key: { ref: 1 }, unique: true });
        expect(byName['status_1_createdAt_-1_ref_-1']?.key).toEqual({
            status: 1,
            createdAt: -1,
            ref: -1,
        });
        expect(byName['eventId_1_tierId_1']?.key).toEqual({ eventId: 1, tierId: 1 });
        // no TTL: enquiries are kept
        expect(indexes.some((i) => 'expireAfterSeconds' in i)).toBe(false);
    });

    it('refuses a second enquiry with the same reference', async () => {
        await build({ ref: 'HHE-261206-0001' }).save();
        await expect(build({ ref: 'HHE-261206-0001' }).save()).rejects.toMatchObject({
            code: 11000,
        });
    });
});
