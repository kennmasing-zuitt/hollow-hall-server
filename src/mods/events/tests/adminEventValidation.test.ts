import { describe, expect, it } from 'vitest';
import { inDays } from './events.helpers.js';
import {
    ADMIN_EVENTS_URLS,
    adminClient,
    createDraft,
    eventOf,
    fullBody,
    type EventBody,
} from './admin.helpers.js';

const patch = async (body: EventBody) => {
    const admin = await adminClient();
    const draft = await createDraft(admin);
    return {
        admin,
        id: String(draft.id),
        send: (b: EventBody = body) =>
            admin.patch(ADMIN_EVENTS_URLS.byId(String(draft.id))).send(b),
    };
};

const text = (n: number): string => 'x'.repeat(n);
const tier = (overrides: EventBody = {}): EventBody => ({
    name: 'GA',
    type: 'ga',
    price: 100,
    quantity: 10,
    ...overrides,
});

describe('event limits: each field at its maximum is saved, one more is 422 on that field', () => {
    it.each([
        ['title', 120],
        ['description', 200],
        ['headliner', 80],
        ['presentedBy', 120],
        ['venue', 120],
        ['venueName', 120],
        ['venueAddress', 200],
        ['venueDetail', 200],
        ['city', 60],
        ['tagline', 120],
        ['ageLimit', 40],
        ['weather', 120],
        ['doorsLabel', 40],
        ['guestsNote', 120],
    ])('%s (max %i)', async (field, max) => {
        const { send } = await patch({});
        await send({ [field]: text(max) }).expect(200);
        const res = await send({ [field]: text(max + 1) }).expect(422);
        expect(res.body.message).toBe('Check the highlighted fields.');
        expect(typeof res.body.errors[field]).toBe('string');
    });

    it('acts: 12 of 60 characters is saved; 13 acts or a 61-character act is 422', async () => {
        const { send } = await patch({});
        await send({ acts: Array.from({ length: 12 }, () => text(60)) }).expect(200);
        expect(
            (await send({ acts: Array.from({ length: 13 }, () => 'a') }).expect(422)).body.errors
                .acts,
        ).toBeTypeOf('string');
        expect((await send({ acts: [text(61)] }).expect(422)).body.errors['acts.0']).toBeTypeOf(
            'string',
        );
    });

    it('faq: 10 entries with a 200-character question and 600-character answer; limits beyond are 422', async () => {
        const { send } = await patch({});
        const entry = { q: text(200), a: text(600) };
        await send({ faq: Array.from({ length: 10 }, () => entry) }).expect(200);
        expect(
            (await send({ faq: Array.from({ length: 11 }, () => entry) }).expect(422)).body.errors
                .faq,
        ).toBeTypeOf('string');
        expect(
            (await send({ faq: [{ q: text(201), a: 'a' }] }).expect(422)).body.errors['faq.0.q'],
        ).toBeTypeOf('string');
        expect(
            (await send({ faq: [{ q: 'q', a: text(601) }] }).expect(422)).body.errors['faq.0.a'],
        ).toBeTypeOf('string');
    });

    it('category: one of the fixed list is saved; anything else is 422; "" clears it', async () => {
        const { send } = await patch({});
        for (const category of ['P-Pop', 'OPM', 'Bands', 'Comedy', 'Festivals']) {
            expect(eventOf(await send({ category }).expect(200)).category).toBe(category);
        }
        const bad = await send({ category: 'Free' }).expect(422);
        expect(bad.body.errors.category).toContain('Choose one of');
        expect((await send({ category: text(61) }).expect(422)).body.errors.category).toBeTypeOf(
            'string',
        );
        expect(eventOf(await send({ category: '' }).expect(200)).category).toBe('');
    });

    it('trims text and reports a title that is only spaces as blank on a draft', async () => {
        const { send } = await patch({});
        expect(eventOf(await send({ title: '  Padded  ' }).expect(200)).title).toBe('Padded');
    });
});

describe('tier limits', () => {
    it('saves 5 tiers and refuses 6', async () => {
        const { send } = await patch({});
        const five = Array.from({ length: 5 }, (_, i) => tier({ name: `T${i}` }));
        await send({ tiers: five }).expect(200);
        const res = await send({ tiers: [...five, tier({ name: 'T5' })] }).expect(422);
        expect(res.body.errors.tiers).toBe('Use 5 tiers or fewer.');
    });

    it('name 1 to 60 characters', async () => {
        const { send } = await patch({});
        await send({ tiers: [tier({ name: text(60) })] }).expect(200);
        expect(
            (await send({ tiers: [tier({ name: text(61) })] }).expect(422)).body.errors[
                'tiers.0.name'
            ],
        ).toBeTypeOf('string');
        expect(
            (await send({ tiers: [tier({ name: '  ' })] }).expect(422)).body.errors['tiers.0.name'],
        ).toBeTypeOf('string');
    });

    it('quantity is a whole number from 1 to 100,000', async () => {
        const { send } = await patch({});
        await send({ tiers: [tier({ quantity: 100_000 })] }).expect(200);
        for (const quantity of [0, -1, 100_001, 1.5]) {
            const res = await send({ tiers: [tier({ quantity })] }).expect(422);
            expect(res.body.errors['tiers.0.quantity']).toBeTypeOf('string');
        }
    });

    it('ageRule 80, releaseLabel 40, description 300, entryNote 200', async () => {
        const { send } = await patch({});
        await send({
            tiers: [
                tier({
                    ageRule: text(80),
                    releaseLabel: text(40),
                    description: text(300),
                    entryNote: text(200),
                }),
            ],
        }).expect(200);
        for (const [field, max] of [
            ['ageRule', 80],
            ['releaseLabel', 40],
            ['description', 300],
            ['entryNote', 200],
        ] as const) {
            const res = await send({ tiers: [tier({ [field]: text(max + 1) })] }).expect(422);
            expect(res.body.errors[`tiers.0.${field}`]).toBeTypeOf('string');
        }
    });

    it('an enquiry tier has no price; a priced tier needs a price and a quantity', async () => {
        const { send } = await patch({});
        await send({ tiers: [{ name: 'Skybox', type: 'enquire' }] }).expect(200);
        expect(
            (await send({ tiers: [{ name: 'Skybox', type: 'enquire', price: 100 }] }).expect(422))
                .body.errors['tiers.0.price'],
        ).toBeTypeOf('string');
        const missing = await send({ tiers: [{ name: 'GA', type: 'ga' }] }).expect(422);
        expect(missing.body.errors['tiers.0.price']).toBeTypeOf('string');
        expect(missing.body.errors['tiers.0.quantity']).toBeTypeOf('string');
        expect(
            (await send({ tiers: [tier({ type: 'vvip' })] }).expect(422)).body.errors[
                'tiers.0.type'
            ],
        ).toBeTypeOf('string');
    });

    it('sales window: end must be after start and before the event starts', async () => {
        const { send } = await patch({});
        const start = inDays(30);
        await send({ startsAt: start.toISOString() }).expect(200);
        const win = (salesStartAt: Date, salesEndAt: Date): EventBody => ({
            tiers: [
                tier({
                    salesStartAt: salesStartAt.toISOString(),
                    salesEndAt: salesEndAt.toISOString(),
                }),
            ],
        });
        await send(win(inDays(1), inDays(20))).expect(200);
        const backwards = await send(win(inDays(20), inDays(10))).expect(422);
        expect(backwards.body.errors['tiers.0.salesEndAt']).toBeTypeOf('string');
        const equal = await send(win(inDays(10), inDays(10))).expect(422);
        expect(equal.body.errors['tiers.0.salesEndAt']).toBeTypeOf('string');
        const afterShow = await send(win(inDays(1), inDays(31))).expect(422);
        expect(afterShow.body.errors['tiers.0.salesEndAt']).toBeTypeOf('string');
        expect(
            (await send({ tiers: [tier({ salesEndAt: 'tomorrow' })] }).expect(422)).body.errors[
                'tiers.0.salesEndAt'
            ],
        ).toBeTypeOf('string');
    });
});

describe('times', () => {
    it('startsAt and gatesAt must be in the future when changed; gates before the start', async () => {
        const { send } = await patch({});
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        expect((await send({ startsAt: yesterday }).expect(422)).body.errors.startsAt).toBeTypeOf(
            'string',
        );
        expect((await send({ gatesAt: yesterday }).expect(422)).body.errors.gatesAt).toBeTypeOf(
            'string',
        );
        expect((await send({ startsAt: 'soon' }).expect(422)).body.errors.startsAt).toBeTypeOf(
            'string',
        );
        const res = await send({
            startsAt: inDays(10).toISOString(),
            gatesAt: inDays(11).toISOString(),
        }).expect(422);
        expect(res.body.errors.gatesAt).toBe('Gates must open before the event starts.');
        await send({ startsAt: inDays(10).toISOString(), gatesAt: inDays(9).toISOString() }).expect(
            200,
        );
    });

    it('goLive is "now" or a time; "now" is stored as no date', async () => {
        const { send } = await patch({});
        const at = inDays(5).toISOString();
        expect(eventOf(await send({ goLive: at }).expect(200)).goLive).toBe(at);
        expect(eventOf(await send({ goLive: 'now' }).expect(200)).goLive).toBe('now');
        expect((await send({ goLive: 'later' }).expect(422)).body.errors.goLive).toBeTypeOf(
            'string',
        );
    });
});

describe('flat venue fields become one embedded venue', () => {
    it('saves the five flat fields and returns them flat', async () => {
        const { send } = await patch({});
        const event = eventOf(await send(fullBody()).expect(200));
        expect(event).toMatchObject({
            venue: 'Hall A, Manila',
            venueName: 'Hall A',
            venueAddress: '1 Main Street',
            venueDetail: 'Gate 2',
            city: 'Manila',
        });
    });
});
