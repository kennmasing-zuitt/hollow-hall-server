// EBS-69, acceptance 2: one success call for every one of the 41 pairs, with the status and the
// response keys of the Confluence page. A new row is needed for a new pair: the last test fails
// when the table and ENDPOINTS differ. Each call has a fresh row behind it (see `specFor`).
import { beforeEach, describe, expect, it } from 'vitest';
import { usePaymentKit } from '../../mods/payments/tests/payments.helpers.js';
import { ENDPOINTS, pairKey } from './contract/endpoints.js';
import { buildWorld, clientOf, send, specFor, type World } from './world.js';

const kit = usePaymentKit();
let world: World;
beforeEach(async () => {
    world = await buildWorld(kit);
});

const CSV_HEADER =
    'Booking,Buyer name,Buyer email,Event,Event date (PHT),Tier,Qty,Unit price (PHP),Line total (PHP),Booking total (PHP),Status,Booked at (PHT)';

describe('the success call of every endpoint', () => {
    it.each(ENDPOINTS.map((e) => [pairKey(e), e] as const))('%s', async (_name, e) => {
        const spec = await specFor(world, e);
        const res = await send(await clientOf(world, spec.who), spec);

        expect(res.status, JSON.stringify(res.body).slice(0, 200)).toBe(e.success);
        if (spec.keys) {
            expect(Object.keys(res.body as object)).toEqual(expect.arrayContaining(spec.keys));
        }
        // No stack trace, no raw database text in any answer
        expect(JSON.stringify(res.body) + res.text).not.toMatch(
            /node_modules|MongoServerError|\bat .*\.ts:\d+/,
        );
        if (e.success === 204) expect(res.text).toBe('');
        if (e.path === '/admin/bookings/export') {
            expect(res.headers['content-type']).toMatch(/text\/csv/);
            expect(
                res.text
                    .split('\n')[0]
                    ?.replace(/^\uFEFF/, '')
                    .trim(),
            ).toBe(CSV_HEADER);
        }
    });

    it('answers the list reads with the paging of the page', async () => {
        const admin = world.admin.client;
        const page = (await admin.get('/api/v1/admin/events').expect(200)).body as {
            page: number;
            pageSize: number;
            totalPages: number;
        };
        expect(page).toMatchObject({ page: 1 });
        expect(page.pageSize).toBeGreaterThan(0);
        expect(page.totalPages).toBeGreaterThanOrEqual(1);
    });

    it('has one row for each of the 41 pairs', () => {
        expect(ENDPOINTS).toHaveLength(41);
    });
});
