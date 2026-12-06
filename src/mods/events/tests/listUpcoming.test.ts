import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { atManila, useFakeClock, type FakeClock } from '../../../tests/fixtures/index.js';
import { EVENTS_URLS } from '../rest/v1/paths.js';
import { get, insertListed } from './events.helpers.js';

let clock: FakeClock;
beforeEach(() => {
    clock = useFakeClock('2026-12-06T10:00');
});
afterEach(() => clock.restore());

const list = async (): Promise<{ title: string; status: string }[]> =>
    (await get(EVENTS_URLS.list).expect(200)).body as { title: string; status: string }[];

describe('GET /events', () => {
    it('returns upcoming listed events as an array, earliest first', async () => {
        await insertListed('Third', { startsAt: atManila('2026-12-30T20:00') });
        await insertListed('First', { startsAt: atManila('2026-12-07T20:00') });
        await insertListed('Second', { startsAt: atManila('2026-12-15T20:00') });

        expect((await list()).map((e) => e.title)).toEqual(['First', 'Second', 'Third']);
    });

    it('leaves out past, unlisted and draft events, and keeps cancelled ones with their status', async () => {
        await insertListed('Past', { startsAt: atManila('2026-12-06T09:59') });
        await insertListed('Unlisted', { visibility: 'unlisted' });
        await insertListed('Draft', { status: 'draft' });
        await insertListed('Cancelled', { status: 'cancelled' });
        await insertListed('Open', { startsAt: atManila('2027-01-20T20:00') });

        expect(await list()).toMatchObject([
            { title: 'Cancelled', status: 'cancelled' },
            { title: 'Open', status: 'scheduled' },
        ]);
    });

    it('stops at 100 events', async () => {
        const base = atManila('2026-12-07T20:00').getTime();
        for (let i = 0; i < 101; i++) {
            await insertListed(`Show ${i}`, { startsAt: new Date(base + i * 60_000) });
        }

        const events = await list();
        expect(events).toHaveLength(100);
        expect(events[0]?.title).toBe('Show 0');
    });
});
