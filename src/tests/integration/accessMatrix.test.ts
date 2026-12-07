// EBS-69, acceptance 2 and 6: access rules across all 41 pairs. Signed out -> 401 "Sign in
// required." on every signed-in and admin row; a customer -> 403 "Administrators only." on every
// admin row; customer B on customer A's hold, payment, booking or cancel -> 404 with the same answer
// as an id that does not exist (no leak of existence); no stack trace or database text in any body.
import mongoose from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import { usePaymentKit } from '../../mods/payments/tests/payments.helpers.js';
import { ENDPOINTS, pairKey } from './contract/endpoints.js';
import { anonClient, buildWorld, freshPaidRef, send, specFor, type World } from './world.js';

const kit = usePaymentKit();
let world: World;
beforeEach(async () => {
    world = await buildWorld(kit);
});

const LEAK = /node_modules|MongoServerError|MongoError|CastError|ValidationError|\bat .*\.ts:\d+/;
const noLeak = (res: { text: string }): void => expect(res.text).not.toMatch(LEAK);

// The same URL with an id that does not exist
const withUnknownId = (url: string): string =>
    url.replace(/\/(holds|payments|bookings)\/[^/]+/, (_m, kind: string) =>
        kind === 'bookings'
            ? '/bookings/HHB-000101-9999'
            : `/${kind}/${new mongoose.Types.ObjectId().toHexString()}`,
    );

describe('who may call what, for each of the 41 pairs', () => {
    it.each(ENDPOINTS.map((e) => [pairKey(e), e] as const))('%s', async (_name, e) => {
        const spec = await specFor(world, e);
        const anon = await anonClient();

        const asAnon = await send(anon, spec);
        noLeak(asAnon);
        if (e.access === 'public') {
            expect(asAnon.status).not.toBe(401);
            expect(asAnon.status).toBeLessThan(500);
            return;
        }
        expect(asAnon.status).toBe(401);
        expect(asAnon.body).toEqual({ message: 'Sign in required.' });

        if (e.access === 'admin') {
            const asCustomer = await send(world.a.client, spec);
            noLeak(asCustomer);
            expect(asCustomer.status).toBe(403);
            expect(asCustomer.body).toEqual({ message: 'Administrators only.' });
        }

        if (spec.owned) {
            const asOther = await send(world.b.client, spec);
            noLeak(asOther);
            expect(asOther.status).toBe(404);
            const unknown = await send(world.b.client, { ...spec, url: withUnknownId(spec.url) });
            expect(unknown.status).toBe(404);
            expect(asOther.body).toEqual(unknown.body);
        }
    });
});

describe('owner and admin denials across domains', () => {
    it("keeps customer A's booking out of customer B's list, detail and cancel", async () => {
        const ref = await freshPaidRef(world);

        const list = (await world.b.client.get('/api/v1/bookings').expect(200)).body as {
            bookings: { ref: string }[];
        };
        expect(list.bookings.map((i) => i.ref)).not.toContain(ref);
        await world.b.client.get(`/api/v1/bookings/${ref}`).expect(404);
        await world.b.client.post(`/api/v1/bookings/${ref}/cancel`).send({}).expect(404);

        const stored = await mongoose.connection.collection('bookings').findOne({ ref });
        expect(stored?.status).toBe('confirmed');
        expect(stored?.refund).toBeUndefined();
    });

    it("shows customer B no payment, hold or QR text of customer A's order", async () => {
        const ref = await freshPaidRef(world);
        const payment = await mongoose.connection
            .collection('payments')
            .findOne({ bookingRef: ref });
        const hold = await mongoose.connection
            .collection('holds')
            .findOne({ _id: payment?.holdId });

        await world.b.client.get(`/api/v1/payments/${String(payment?._id)}`).expect(404);
        await world.b.client.get(`/api/v1/holds/${String(hold?._id)}`).expect(404);
        await world.b.client.delete(`/api/v1/holds/${String(hold?._id)}`).expect(404);
        expect((await world.b.client.get(`/api/v1/bookings/${ref}`)).text + '').not.toContain(
            'HHB1:',
        );
    });

    it('lets a customer change only their own profile', async () => {
        await world.b.client
            .patch('/api/v1/account/profile')
            .send({ firstName: 'Changed', lastName: 'Name' })
            .expect(200);
        const a = (await world.a.client.get('/api/v1/account/profile').expect(200)).body as {
            profile: { firstName: string };
        };
        expect(a.profile.firstName).toBe('Ana');
    });

    it('refuses a customer on every admin read that holds personal data', async () => {
        for (const path of [
            '/admin/bookings',
            '/admin/bookings/export',
            '/admin/refunds',
            '/admin/enquiries',
        ]) {
            const res = await world.a.client.get(`/api/v1${path}`);
            expect(res.status, path).toBe(403);
            expect(res.text).not.toContain('@example.com');
        }
    });

    it('answers a role change in the body or the profile with no new rights', async () => {
        await world.a.client
            .patch('/api/v1/account/profile')
            .send({ firstName: 'Ana', lastName: 'Reyes', role: 'admin' })
            .then((res) => expect(res.status).toBeLessThan(500));
        await world.a.client.get('/api/v1/admin/bookings').expect(403);
    });
});
