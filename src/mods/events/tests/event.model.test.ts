import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import {
    buildEvent,
    buildTier,
    type EventDoc,
    type TierDoc,
} from '../../../tests/fixtures/index.js';
import { EventModel } from '../db/event.model.js';

// Overrides are applied after buildEvent's own checks, so a broken event can be built on purpose
const build = (overrides: Partial<EventDoc> = {}) =>
    new EventModel({ ...buildEvent(), ...overrides });
const withTier = (overrides: Partial<TierDoc>) =>
    build({ tiers: [{ ...buildTier(), ...overrides }] });

const invalidPaths = async (doc: InstanceType<typeof EventModel>): Promise<string[]> => {
    try {
        await doc.validate();
        return [];
    } catch (err) {
        return Object.keys((err as mongoose.Error.ValidationError).errors);
    }
};

describe('event model', () => {
    it('saves a valid event with an embedded venue and tiers into `events`', async () => {
        const doc = build({ category: 'P-Pop' });
        await doc.save();

        const stored = await mongoose.connection
            .collection('events')
            .findOne({ _id: doc._id as mongoose.Types.ObjectId });
        expect(stored).toMatchObject({
            title: 'Hollow Hall Live',
            category: 'P-Pop',
            venue: { label: 'SMDC Festival Grounds, Parañaque', city: 'Parañaque' },
            tiers: [{ id: 'ga', type: 'ga', priceCentavos: 150_000, waitlist: false }],
        });
    });

    it('has no venueId and registers no venues, tickets, cart, photos or refunds model', () => {
        expect(EventModel.schema.path('venueId')).toBeUndefined();
        expect(EventModel.schema.path('venue.label')).toBeDefined();
        for (const name of ['Venue', 'Ticket', 'Cart', 'Photo', 'Refund']) {
            expect(mongoose.modelNames()).not.toContain(name);
        }
    });

    it('accepts an enquiry tier with no price and no stock', async () => {
        const doc = build({
            tiers: [
                buildTier(),
                {
                    id: 'skybox',
                    name: 'Skybox',
                    type: 'enquire',
                    priceCentavos: null,
                    quantity: null,
                    sold: 0,
                    remaining: null,
                    sortOrder: 2,
                    inclusions: [],
                },
            ],
        });
        expect(await invalidPaths(doc)).toEqual([]);
    });

    it.each([
        ['an unknown tier type', { type: 'free' as never }, 'tiers.0.type'],
        ['a price of 0', { priceCentavos: 0 }, 'tiers.0.priceCentavos'],
        ['a fractional centavo price', { priceCentavos: 1500.5 }, 'tiers.0.priceCentavos'],
        ['a missing price', { priceCentavos: null }, 'tiers.0.priceCentavos'],
        ['a quantity of 0', { quantity: 0, remaining: 0 }, 'tiers.0.quantity'],
        ['a quantity above 100,000', { quantity: 100_001, remaining: 5 }, 'tiers.0.quantity'],
        ['a fractional quantity', { quantity: 10.5, remaining: 5 }, 'tiers.0.quantity'],
        ['remaining above quantity', { quantity: 10, remaining: 11 }, 'tiers.0.remaining'],
        ['remaining below 0', { remaining: -1 }, 'tiers.0.remaining'],
        ['a tier name over 60 characters', { name: 'x'.repeat(61) }, 'tiers.0.name'],
    ])('rejects %s', async (_label, overrides, path) => {
        expect(await invalidPaths(withTier(overrides as Partial<TierDoc>))).toContain(path);
    });

    it('rejects a price on an enquiry tier', async () => {
        const doc = withTier({ type: 'enquire', priceCentavos: 50_000 });
        expect(await invalidPaths(doc)).toContain('tiers.0.priceCentavos');
    });

    it('rejects duplicate tier ids, more than 5 tiers and gates after the start', async () => {
        const tier = (id: string) => buildTier({ id });
        expect(await invalidPaths(build({ tiers: [tier('a'), tier('a')] }))).toContain('tiers');
        const six = ['a', 'b', 'c', 'd', 'e', 'f'].map(tier);
        expect(await invalidPaths(build({ tiers: six }))).toContain('tiers');

        const startsAt = new Date(Date.now() + 86_400_000);
        const late = build({ startsAt, gatesAt: new Date(startsAt.getTime() + 60_000) });
        expect(await invalidPaths(late)).toContain('gatesAt');
    });

    it('rejects out-of-range text lengths and lists', async () => {
        expect(await invalidPaths(build({ title: 'x'.repeat(121) }))).toContain('title');
        expect(await invalidPaths(build({ title: '  ' }))).toContain('title');
        expect(await invalidPaths(build({ description: 'x'.repeat(201) }))).toContain(
            'description',
        );
        expect(await invalidPaths(build({ acts: Array(13).fill('Act') }))).toContain('acts');
        expect(await invalidPaths(build({ acts: ['x'.repeat(61)] }))).toContain('acts.0');
        expect(await invalidPaths(build({ status: 'live' as never }))).toContain('status');
        expect(await invalidPaths(build({ visibility: 'secret' as never }))).toContain(
            'visibility',
        );
    });

    it('lets a draft be blank, and requires title, start time and venue once it is not a draft (EBS-59)', async () => {
        const blank = { title: '', startsAt: undefined, venue: undefined, tiers: [] };
        expect(await invalidPaths(build({ ...blank, status: 'draft' } as never))).toEqual([]);

        const onSale = await invalidPaths(build({ ...blank, status: 'on_sale' } as never));
        expect(onSale).toEqual(expect.arrayContaining(['title', 'startsAt', 'venue']));
        const noLabel = build({ status: 'on_sale', venue: { label: '', city: '' } });
        expect(await invalidPaths(noLabel)).toEqual(
            expect.arrayContaining(['venue.label', 'venue.city']),
        );
    });

    it('accepts only the fixed category list, or none', async () => {
        for (const category of ['P-Pop', 'OPM', 'Bands', 'Comedy', 'Festivals']) {
            expect(await invalidPaths(build({ category }))).toEqual([]);
        }
        expect(await invalidPaths(build({ category: 'Free' }))).toContain('category');
        expect(await invalidPaths(build({ category: '' }))).toContain('category');
        const none = build();
        none.set('category', undefined);
        expect(await invalidPaths(none)).toEqual([]);
    });

    it('rejects a quantity below the tickets sold and a sales window that ends before it starts or after the show', async () => {
        expect(await invalidPaths(withTier({ quantity: 5, sold: 6, remaining: 0 }))).toContain(
            'tiers.0.quantity',
        );
        const now = Date.now(); // one clock reading: two calls can differ by 1 ms and make day(5) != day(5)
        const startsAt = new Date(now + 10 * 86_400_000);
        const day = (n: number): Date => new Date(now + n * 86_400_000);
        const window = (salesStartAt: Date, salesEndAt: Date) =>
            build({
                startsAt,
                gatesAt: new Date(startsAt.getTime() - 3_600_000),
                tiers: [{ ...buildTier(), salesStartAt, salesEndAt }],
            });
        expect(await invalidPaths(window(day(1), day(5)))).toEqual([]);
        expect(await invalidPaths(window(day(5), day(5)))).toContain('tiers.0.salesEndAt');
        expect(await invalidPaths(window(day(5), day(2)))).toContain('tiers.0.salesEndAt');
        expect(await invalidPaths(window(day(1), day(11)))).toContain('tiers.0.salesEndAt');
    });

    it('limits ageRule to 80 and releaseLabel to 40 characters', async () => {
        expect(await invalidPaths(withTier({ ageRule: 'x'.repeat(80) }))).toEqual([]);
        expect(await invalidPaths(withTier({ ageRule: 'x'.repeat(81) }))).toContain(
            'tiers.0.ageRule',
        );
        expect(await invalidPaths(withTier({ releaseLabel: 'x'.repeat(40) }))).toEqual([]);
        expect(await invalidPaths(withTier({ releaseLabel: 'x'.repeat(41) }))).toContain(
            'tiers.0.releaseLabel',
        );
    });
});
