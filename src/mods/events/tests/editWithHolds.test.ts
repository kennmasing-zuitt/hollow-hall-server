import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ADMIN_EVENTS_URLS, adminClient, createDraft, fullBody } from './admin.helpers.js';

// Statechart rules 1 and 2 (stock is conserved, never oversold) as far as this ticket touches
// stock: a quantity edit racing with hold takes. The hold write is the shape EBS-61 will use: a
// conditional decrement of `remaining`.
const oid = (id: string) => new mongoose.Types.ObjectId(id);

async function takeOne(id: string): Promise<boolean> {
    const result = await mongoose.connection
        .collection('events')
        .updateOne(
            { _id: oid(id) },
            { $inc: { 'tiers.$[t].remaining': -1 } },
            { arrayFilters: [{ 't.id': 'ga', 't.remaining': { $gte: 1 } }] },
        );
    return result.modifiedCount === 1;
}

describe('quantity edits while tickets are held', () => {
    it('keeps quantity = sold + held + remaining and never oversells, under 20 competing requests', async () => {
        const admin = await adminClient();
        const draft = await createDraft(
            admin,
            fullBody({ tiers: [{ id: 'ga', name: 'GA', type: 'ga', price: 100, quantity: 10 }] }),
        );
        const id = String(draft.id);
        // quantity 10, 3 sold, one hold of 4 active: remaining 3
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: oid(id) }, { $set: { 'tiers.0.sold': 3, 'tiers.0.remaining': 3 } });

        // quantities below 7 (sold 3 + held 4) must never land; 7 is the least that can
        const quantities = [5, 12, 9, 20, 6, 15, 7, 30, 4, 11];
        const jobs: Promise<{ kind: 'edit' | 'take'; ok: boolean; status?: number }>[] = [];
        for (let i = 0; i < 20; i++) {
            if (i % 2 === 0) {
                const quantity = quantities[i / 2] as number;
                jobs.push(
                    admin
                        .copy()
                        .patch(ADMIN_EVENTS_URLS.byId(id))
                        .send({
                            tiers: [{ id: 'ga', name: 'GA', type: 'ga', price: 100, quantity }],
                        })
                        .then((res) => ({
                            kind: 'edit' as const,
                            ok: res.status === 200,
                            status: res.status,
                        })),
                );
            } else {
                jobs.push(takeOne(id).then((ok) => ({ kind: 'take' as const, ok })));
            }
        }
        const results = await Promise.all(jobs);

        // an edit is saved, refused because tickets are held (409), or asked to reload (409)
        for (const r of results.filter((x) => x.kind === 'edit')) {
            expect([200, 409]).toContain(r.status);
        }
        const takes = results.filter((r) => r.kind === 'take' && r.ok).length;

        const doc = await mongoose.connection.collection('events').findOne({ _id: oid(id) });
        const tier = doc?.tiers[0] as { quantity: number; sold: number; remaining: number };
        const held = 4 + takes;
        expect(tier.sold).toBe(3);
        expect(tier.remaining).toBeGreaterThanOrEqual(0);
        expect(tier.remaining).toBeLessThanOrEqual(tier.quantity);
        // conservation: every ticket is sold, held or available
        expect(tier.quantity).toBe(tier.sold + held + tier.remaining);
        // a reduction below sold + held at the time of the edit never landed
        expect(tier.quantity).toBeGreaterThanOrEqual(tier.sold + held);
    });

    it('an edit that misses because a hold changed the tier reads again and lands', async () => {
        const admin = await adminClient();
        const draft = await createDraft(
            admin,
            fullBody({ tiers: [{ id: 'ga', name: 'GA', type: 'ga', price: 100, quantity: 10 }] }),
        );
        const id = String(draft.id);
        expect(await takeOne(id)).toBe(true); // 1 held, remaining 9
        await admin
            .patch(ADMIN_EVENTS_URLS.byId(id))
            .send({ tiers: [{ id: 'ga', name: 'GA', type: 'ga', price: 100, quantity: 12 }] })
            .expect(200);
        const doc = await mongoose.connection.collection('events').findOne({ _id: oid(id) });
        expect(doc?.tiers[0]).toMatchObject({ quantity: 12, sold: 0, remaining: 11 });
    });

    it('editing text fields while a hold exists leaves stock alone', async () => {
        const admin = await adminClient();
        const draft = await createDraft(admin, fullBody());
        const id = String(draft.id);
        await mongoose.connection
            .collection('events')
            .updateOne({ _id: oid(id) }, { $set: { 'tiers.0.remaining': 90 } });
        await admin.patch(ADMIN_EVENTS_URLS.byId(id)).send({ title: 'Renamed' }).expect(200);
        const doc = await mongoose.connection.collection('events').findOne({ _id: oid(id) });
        expect(doc?.tiers[0]).toMatchObject({ quantity: 100, remaining: 90, sold: 0 });
        for (const name of ['holds', 'payments', 'bookings']) {
            expect(await mongoose.connection.collection(name).countDocuments()).toBe(0);
        }
    });
});
