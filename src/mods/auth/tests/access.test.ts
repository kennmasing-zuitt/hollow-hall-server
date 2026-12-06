import { Router } from 'express';
import { describe, expect, it } from 'vitest';
import { assertOwner, currentUser } from '../../../core/auth/identity.js';
import { createApp } from '../../../core/loaders/app.js';
import { authenticate } from '../../../core/middleware/authenticate.js';
import { requireAdmin } from '../../../core/middleware/requireAdmin.js';
import type { AppModule } from '../../../shared/shared.types.js';
import { sessionClient } from '../../../tests/sessionClient.js';
import { signedInClient } from './auth.helpers.js';
import { modsWithTestAuth } from './testAuth.module.js';

// Routes that stand in for the real holds, bookings and admin routes of later tickets.
const router = Router();
router.get('/customer', authenticate, (req, res) => void res.json(currentUser(req)));
router.get('/admin', authenticate, requireAdmin, (_req, res) => void res.json({ ok: true }));
router.get('/owned/:ownerId', authenticate, (req, res) => {
    assertOwner(req, req.params['ownerId']);
    res.json({ ok: true });
});
const access: AppModule = { name: 'access', basePath: '/access', routers: { v1: router } };
const app = createApp({ mods: [...modsWithTestAuth, access] });
const BASE = '/api/v1/access';

describe('authenticate', () => {
    it('is 401 with no cookie, with an anonymous session', async () => {
        const none = await sessionClient(app).get(`${BASE}/customer`);
        const anonymous = sessionClient(app);
        await anonymous.csrf();

        expect(none.status).toBe(401);
        expect(none.body).toEqual({ message: 'Sign in required.' });
        expect((await anonymous.get(`${BASE}/customer`)).status).toBe(401);
    });

    it('sets the user id and role from the database, not from the request', async () => {
        const { client, userId } = await signedInClient({ app });

        const res = await client.get(`${BASE}/customer`).set('X-User-Role', 'admin');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ id: userId, role: 'customer' });
    });
});

describe('requireAdmin', () => {
    it('is 401 anonymous, 403 for a customer, 200 for an administrator', async () => {
        const customer = await signedInClient({ email: 'c@example.com', app });
        const admin = await signedInClient({ admin: true, email: 'admin@example.com', app });

        expect((await sessionClient(app).get(`${BASE}/admin`)).status).toBe(401);
        const denied = await customer.client.get(`${BASE}/admin`);
        expect(denied.status).toBe(403);
        expect(denied.body).toEqual({ message: 'Administrators only.' });
        expect((await admin.client.get(`${BASE}/admin`)).status).toBe(200);
    });

    it('follows a role change at once, in the same session', async () => {
        const { client, userId } = await signedInClient({ app });
        expect((await client.get(`${BASE}/admin`)).status).toBe(403);

        const { usersService } = await import('../../users/service/index.js');
        const { RoleKey } = await import('../../users/db/users.enum.js');
        await usersService.setRoles(userId, [RoleKey.appAdmin]);

        expect((await client.get(`${BASE}/admin`)).status).toBe(200);
    });
});

describe('assertOwner', () => {
    it('lets a customer reach their own resource and gives 404 for another user’s', async () => {
        const mine = await signedInClient({ email: 'mine@example.com', app });
        const other = await signedInClient({ email: 'other@example.com', app });

        const own = await mine.client.get(`${BASE}/owned/${mine.userId}`);
        const foreign = await mine.client.get(`${BASE}/owned/${other.userId}`);

        expect(own.status).toBe(200);
        expect(foreign.status).toBe(404);
        expect(foreign.body).toEqual({ message: 'Not found.' });
    });

    it('does not let an administrator through a customer route', async () => {
        const admin = await signedInClient({ admin: true, email: 'admin2@example.com', app });
        const customer = await signedInClient({ email: 'c2@example.com', app });

        expect((await admin.client.get(`${BASE}/owned/${customer.userId}`)).status).toBe(404);
    });

    it('is 401 when nobody is signed in', async () => {
        const res = await sessionClient(app).get(`${BASE}/owned/64b7f0c2a1b2c3d4e5f60718`);

        expect(res.status).toBe(401);
    });
});
