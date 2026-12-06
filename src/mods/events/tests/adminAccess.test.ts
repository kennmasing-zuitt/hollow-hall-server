import { describe, expect, it } from 'vitest';
import { newId } from '../../../tests/fixtures/index.js';
import { sessionClient } from '../../../tests/sessionClient.js';
import {
    ADMIN_EVENTS_URLS,
    adminClient,
    app,
    createDraft,
    createPublished,
    customerClient,
    fullBody,
} from './admin.helpers.js';

// Every admin route: no session 401, customer 403, admin ok. Writes also need the CSRF token.
describe('admin events access', () => {
    it('answers 401 { message } to a visitor with no session, on every route', async () => {
        const visitor = sessionClient(app);
        const id = String(newId());
        const calls = [
            visitor.get(ADMIN_EVENTS_URLS.list),
            visitor.post(ADMIN_EVENTS_URLS.list),
            visitor.get(ADMIN_EVENTS_URLS.pick),
            visitor.get(ADMIN_EVENTS_URLS.byId(id)),
            visitor.patch(ADMIN_EVENTS_URLS.byId(id)).send({ title: 'x' }),
            visitor.post(ADMIN_EVENTS_URLS.publish(id)),
        ];
        // a write with no session also has no CSRF token: the CSRF check answers first (403)
        const [list, create, pick, read, patch, publish] = await Promise.all(calls);
        for (const res of [list, pick, read]) {
            expect(res?.status).toBe(401);
            expect(res?.body).toEqual({ message: 'Sign in required.' });
        }
        for (const res of [create, patch, publish]) {
            expect(res?.status).toBe(403);
            expect(res?.body).toEqual({ message: 'Invalid CSRF token.' });
        }
    });

    it('answers 401 to a signed-out browser that has a CSRF token', async () => {
        const anon = sessionClient(app);
        await anon.csrf();
        const id = String(newId());
        for (const res of [
            await anon.post(ADMIN_EVENTS_URLS.list),
            await anon.patch(ADMIN_EVENTS_URLS.byId(id)).send({ title: 'x' }),
            await anon.post(ADMIN_EVENTS_URLS.publish(id)),
        ]) {
            expect(res.status).toBe(401);
            expect(res.body).toEqual({ message: 'Sign in required.' });
        }
    });

    it('answers 403 "Administrators only." to a customer, on every route', async () => {
        const customer = await customerClient();
        const id = String(newId());
        for (const res of [
            await customer.get(ADMIN_EVENTS_URLS.list),
            await customer.post(ADMIN_EVENTS_URLS.list),
            await customer.get(ADMIN_EVENTS_URLS.pick),
            await customer.get(ADMIN_EVENTS_URLS.byId(id)),
            await customer.patch(ADMIN_EVENTS_URLS.byId(id)).send({ title: 'x' }),
            await customer.post(ADMIN_EVENTS_URLS.publish(id)),
        ]) {
            expect(res.status).toBe(403);
            expect(res.body).toEqual({ message: 'Administrators only.' });
        }
    });

    it('lets an administrator in: 200 reads, 201 create, 200 write', async () => {
        const admin = await adminClient();
        await admin.get(ADMIN_EVENTS_URLS.list).expect(200);
        await admin.get(ADMIN_EVENTS_URLS.pick).expect(200);
        const draft = await createDraft(admin);
        await admin.get(ADMIN_EVENTS_URLS.byId(String(draft.id))).expect(200);
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(String(draft.id)))
            .send({ title: 'x' })
            .expect(200);
    });

    it('refuses a write without the CSRF token, an administrator included', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        admin.token = undefined;
        for (const res of [
            await admin.post(ADMIN_EVENTS_URLS.list),
            await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ title: 'No token' }),
            await admin.post(ADMIN_EVENTS_URLS.publish(id)),
        ]) {
            expect(res.status).toBe(403);
            expect(res.body).toEqual({ message: 'Invalid CSRF token.' });
        }
        await admin.csrf();
        // nothing changed
        const after = await admin.get(ADMIN_EVENTS_URLS.byId(id)).expect(200);
        expect(after.body.event).toMatchObject({ title: 'Verify Night', status: 'draft' });
    });

    it('serves the same routes under /api/v2 (fallback to v1)', async () => {
        const admin = await adminClient();
        await createPublished(admin);
        const res = await admin.get('/api/v2/admin/events').expect(200);
        expect(res.body.total).toBe(1);
        await admin.get('/api/v2/admin/events/pick').expect(200);
    });
});
