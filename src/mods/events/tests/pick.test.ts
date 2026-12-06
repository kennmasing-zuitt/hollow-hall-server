import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { atManila, insertEvent } from '../../../tests/fixtures/index.js';
import { inDays } from './events.helpers.js';
import {
    ADMIN_EVENTS_URLS,
    adminClient,
    createDraft,
    createPublished,
    eventOf,
    fullBody,
} from './admin.helpers.js';

const picked = async (): Promise<string[]> =>
    (
        await mongoose.connection
            .collection('events')
            .find({ pick: true })
            .project({ _id: 1 })
            .toArray()
    ).map((doc) => String(doc._id));

const adminPick = async (admin: Awaited<ReturnType<typeof adminClient>>) =>
    (await admin.get(ADMIN_EVENTS_URLS.pick).expect(200)).body as {
        event: { id: string; title: string } | null;
    };

describe('Pick of the week through PATCH', () => {
    it('GET /admin/events/pick is { event: null } when nobody is picked', async () => {
        const admin = await adminClient();
        expect(await adminPick(admin)).toEqual({ event: null });
    });

    it('a published, listed, upcoming event can be picked; GET pick and the public pick show it', async () => {
        const admin = await adminClient();
        const event = await createPublished(admin);
        const id = String(event.id);
        const res = await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ pick: true }).expect(200);
        expect(eventOf(res).pick).toBe(true);

        expect(await adminPick(admin)).toEqual({ event: { id, title: 'Verify Night' } });
        const pub = await admin.get('/api/v1/events/pick').expect(200);
        expect(pub.body.event.id).toBe(id);
    });

    it('picking a second event moves the pick: exactly one event has it', async () => {
        const admin = await adminClient();
        const first = String((await createPublished(admin, { title: 'First' })).id);
        const second = String((await createPublished(admin, { title: 'Second' })).id);
        await admin.patch(ADMIN_EVENTS_URLS.byId(first)).send({ pick: true }).expect(200);
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(second))
            .send({ pick: true })
            .expect(200);

        expect(eventOf(res).pick).toBe(true);
        expect(await picked()).toEqual([second]);
        const firstNow = await admin.get(ADMIN_EVENTS_URLS.byId(first)).expect(200);
        expect(eventOf(firstNow).pick).toBe(false);
        expect((await adminPick(admin)).event?.title).toBe('Second');
    });

    it('pick:false clears it', async () => {
        const admin = await adminClient();
        const id = String((await createPublished(admin)).id);
        await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ pick: true }).expect(200);
        await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ pick: false }).expect(200);
        expect(await picked()).toEqual([]);
        expect(await adminPick(admin)).toEqual({ event: null });
    });

    it('making the picked event unlisted clears the pick in the same write', async () => {
        const admin = await adminClient();
        const id = String((await createPublished(admin)).id);
        await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ pick: true }).expect(200);
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ visibility: 'unlisted' })
            .expect(200);
        expect(eventOf(res)).toMatchObject({ visibility: 'unlisted', pick: false });
        expect(await picked()).toEqual([]);
        expect(await adminPick(admin)).toEqual({ event: null });
        expect((await admin.get('/api/v1/events/pick').expect(200)).body).toEqual({ event: null });
    });

    it('pick:true together with visibility unlisted is refused', async () => {
        const admin = await adminClient();
        const id = String((await createPublished(admin)).id);
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ pick: true, visibility: 'unlisted' })
            .expect(422);
        expect(res.body.errors.pick).toBeTypeOf('string');
    });

    type Admin = Awaited<ReturnType<typeof adminClient>>;
    const cannotPick: [string, (admin: Admin) => Promise<string>, number][] = [
        ['a draft', async (admin) => String((await createDraft(admin, fullBody())).id), 422],
        [
            'unlisted',
            async (admin) => String((await createPublished(admin, { visibility: 'unlisted' })).id),
            422,
        ],
        [
            'already started',
            async () => String((await insertEvent({ startsAt: atManila('2026-12-01T20:00') }))._id),
            422,
        ],
        // a cancelled event cannot be changed at all
        ['cancelled', async () => String((await insertEvent({ status: 'cancelled' }))._id), 409],
    ];

    it.each(cannotPick)('cannot pick %s', async (_label, make, status) => {
        const admin = await adminClient();
        const id = await make(admin);
        const res = await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ pick: true })
            .expect(status);
        if (status === 422) {
            expect(res.body.message).toBe('Check the highlighted fields.');
            expect(res.body.errors.pick).toBe(
                'Only a published, listed event that has not started can be the pick.',
            );
        }
        expect(await picked()).toEqual([]);
    });

    it('a refused pick leaves the current pick where it was', async () => {
        const admin = await adminClient();
        const current = String((await createPublished(admin, { title: 'Current' })).id);
        const draft = String((await createDraft(admin, fullBody({ title: 'Draft' }))).id);
        await admin.patch(ADMIN_EVENTS_URLS.byId(current)).send({ pick: true }).expect(200);
        await admin.patch(ADMIN_EVENTS_URLS.byId(draft)).send({ pick: true }).expect(422);
        expect(await picked()).toEqual([current]);
    });

    it('the admin list shows pick only while it is eligible', async () => {
        const admin = await adminClient();
        const id = String((await createPublished(admin)).id);
        await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ pick: true }).expect(200);
        await mongoose.connection
            .collection('events')
            .updateOne({ pick: true }, { $set: { startsAt: inDays(-1), gatesAt: inDays(-2) } });
        const read = await admin.get(ADMIN_EVENTS_URLS.byId(id)).expect(200);
        expect(eventOf(read)).toMatchObject({ status: 'past', pick: false });
        expect(await adminPick(admin)).toEqual({ event: null });
    });

    it('10 simultaneous pick:true on 2 events: exactly one event ends with the pick', async () => {
        const admin = await adminClient();
        const a = String((await createPublished(admin, { title: 'A' })).id);
        const b = String((await createPublished(admin, { title: 'B' })).id);
        const results = await Promise.all(
            Array.from({ length: 10 }, (_, i) =>
                admin
                    .copy()
                    .patch(ADMIN_EVENTS_URLS.byId(i % 2 === 0 ? a : b))
                    .send({ pick: true }),
            ),
        );

        // each request is a success, or a "reload and try again" when the two kept colliding
        for (const res of results) expect([200, 409]).toContain(res.status);
        expect(results.some((res) => res.status === 200)).toBe(true);
        const winners = await picked();
        expect(winners).toHaveLength(1);
        expect([a, b]).toContain(winners[0]);
        expect((await adminPick(admin)).event?.id).toBe(winners[0]);
    });
});
