import { describe, expect, it } from 'vitest';
import { ADMIN_EVENTS_URLS, adminClient, eventOf, stored } from './admin.helpers.js';

describe('POST /admin/events', () => {
    it('makes an empty draft: 201 { event } with no title, no tiers, goLive now, public', async () => {
        const admin = await adminClient();
        const res = await admin.post(ADMIN_EVENTS_URLS.list).expect(201);
        const event = eventOf(res);

        expect(event).toMatchObject({
            title: '',
            status: 'draft',
            visibility: 'public',
            goLive: 'now',
            startsAt: '',
            venue: '',
            city: '',
            pick: false,
            tiers: [],
            capacity: 0,
            sold: 0,
            gross: 0,
            bookingCount: 0,
            refundedCount: 0,
        });
        expect(String(event.id)).toMatch(/^[0-9a-f]{24}$/);
    });

    it('stores a draft that is not public and is not in the public list', async () => {
        const admin = await adminClient();
        const id = String(eventOf(await admin.post(ADMIN_EVENTS_URLS.list).expect(201)).id);

        expect(await stored(id)).toMatchObject({ status: 'draft', pick: false, tiers: [] });
        await admin.get(`/api/v1/events/${id}`).expect(404);
        const list = await admin.get('/api/v1/events').expect(200);
        expect(list.body).toEqual([]);
    });

    it('ignores a body: status, sold and pick cannot be set on create', async () => {
        const admin = await adminClient();
        const res = await admin
            .post(ADMIN_EVENTS_URLS.list)
            .send({ status: 'on_sale', pick: true, title: 'Sneaky' })
            .expect(201);
        expect(eventOf(res)).toMatchObject({ status: 'draft', pick: false, title: '' });
    });
});
