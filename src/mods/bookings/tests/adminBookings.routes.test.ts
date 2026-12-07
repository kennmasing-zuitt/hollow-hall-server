import { describe, expect, it } from 'vitest';
import { adminBookingsRouter } from '../rest/v1/admin-bookings.routes.js';
import { ADMIN_BOOKINGS_PATHS } from '../rest/v1/adminPaths.js';
import { CSV_COLUMNS } from '../rest/v1/dto/bookingsCsv.js';
import { ADMIN_BOOKINGS_URLS, adminClient } from './bookingReads.helpers.js';

describe('admin booking routes: /export before /:id', () => {
    it('registers /export before /:id in the router', () => {
        const paths = (adminBookingsRouter.stack as unknown as { route?: { path: string } }[])
            .map((layer) => layer.route?.path)
            .filter(Boolean);

        expect(paths).toEqual([
            ADMIN_BOOKINGS_PATHS.list,
            ADMIN_BOOKINGS_PATHS.export,
            ADMIN_BOOKINGS_PATHS.byId,
        ]);
    });

    it('answers /admin/bookings/export with the CSV, not with "Booking not found."', async () => {
        const admin = await adminClient();

        const res = await admin.get(ADMIN_BOOKINGS_URLS.export);

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('text/csv');
        expect(res.text.startsWith(CSV_COLUMNS[0])).toBe(true);
    });

    it('still answers a reference on the same base path as a booking id', async () => {
        const admin = await adminClient();

        const res = await admin.get(ADMIN_BOOKINGS_URLS.byId('HHB-000000-0000'));

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: 'Booking not found.' });
    });

    it('answers the v2 twins of the five routes from the v1 routers', async () => {
        const admin = await adminClient();
        for (const path of ['/api/v2/admin/bookings', '/api/v2/admin/bookings/export']) {
            expect((await admin.get(path)).status, path).toBe(200);
        }
        expect((await admin.get('/api/v2/admin/bookings/HHB-000000-0000')).status).toBe(404);
        expect((await admin.get('/api/v2/bookings')).status).toBe(200);
        expect((await admin.get('/api/v2/bookings/HHB-000000-0000')).status).toBe(404);
    });
});
