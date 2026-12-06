import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { HoldEndedError, HoldNotActiveError } from '../service/errors.js';
import { holdsService } from '../service/index.js';
import { HOLDS_URLS, holdBuyer } from './holdRoutes.helpers.js';
import {
    QUANTITY,
    expectConserved,
    gaLine,
    holdOf,
    insertEventWithHeld,
    tierCounts,
} from './holds.helpers.js';
import { insertOverdueHolds, minutesFrom, remainingGa } from './expiry.helpers.js';

const past = (minutes = 5): Date => new Date(Date.now() - minutes * 60_000);
const oid = (id: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(id);

describe('competing expiry scans', () => {
    it('3 scanners on the same 20 overdue holds: each hold expires once and stock returns once', async () => {
        const { event } = await insertOverdueHolds(20, { qtyEach: 2, tierQuantity: 100 });
        expect(await remainingGa(event._id)).toBe(60);

        const results = await Promise.all([1, 2, 3].map(() => holdsService.expireOverdue()));

        expect(results.reduce((n, r) => n + r.expired, 0)).toBe(20);
        expect(results.every((r) => r.failed === 0)).toBe(true);
        expect(await remainingGa(event._id)).toBe(100);
        const stored = await mongoose.connection.collection('holds').find().toArray();
        expect(stored.every((h) => h.status === 'expired' && h.endedAt instanceof Date)).toBe(true);
        await expectConserved(event._id);
    });
});

describe('expiry against the hold routes', () => {
    it('expiry and DELETE on an overdue hold: one expired, stock once, DELETE is 204 (10 rounds)', async () => {
        const { client, userId } = await holdBuyer();
        for (let round = 0; round < 10; round++) {
            const { event, hold } = await insertEventWithHeld([gaLine(3)], {
                userId: oid(userId),
                expiresAt: past(),
            });

            const [scan, del] = await Promise.all([
                holdsService.expireOverdue(),
                client.delete(HOLDS_URLS.byId(String(hold._id))),
            ]);

            expect(del.status).toBe(204);
            expect(scan.failed).toBe(0);
            expect(await holdOf(hold._id)).toMatchObject({ status: 'expired' });
            expect(await remainingGa(event._id)).toBe(QUANTITY);
            await expectConserved(event._id);
        }
    });

    it('expiry and PUT on an overdue hold: PUT is 410 and the stock returns once (10 rounds)', async () => {
        const { client, userId } = await holdBuyer();
        for (let round = 0; round < 10; round++) {
            const { event, hold } = await insertEventWithHeld([gaLine(2)], {
                userId: oid(userId),
                expiresAt: past(),
            });

            const [scan, put] = await Promise.all([
                holdsService.expireOverdue(),
                client
                    .put(HOLDS_URLS.byId(String(hold._id)))
                    .send({ lines: [{ tierId: 'ga', qty: 4 }] }),
            ]);

            expect(put.status).toBe(410);
            expect(scan.failed).toBe(0);
            expect(await holdOf(hold._id)).toMatchObject({ status: 'expired' });
            expect(await remainingGa(event._id)).toBe(QUANTITY);
            await expectConserved(event._id);
        }
    });

    it('PUT on a live hold while expiry runs at its deadline: either the new tickets are returned or PUT is 410, never both (15 rounds)', async () => {
        const { client, userId } = await holdBuyer();
        const outcomes = new Set<number>();
        for (let round = 0; round < 15; round++) {
            const expiresAt = minutesFrom(new Date(), 5);
            const { event, hold } = await insertEventWithHeld([gaLine(2)], {
                userId: oid(userId),
                expiresAt,
            });

            const [scan, put] = await Promise.all([
                // The scan's clock is the deadline; the PUT still sees time before it
                holdsService.expireOverdue({ now: expiresAt }),
                client
                    .put(HOLDS_URLS.byId(String(hold._id)))
                    .send({ lines: [{ tierId: 'vip', qty: 3 }] }),
            ]);
            outcomes.add(put.status);

            expect([200, 410]).toContain(put.status);
            expect(scan.failed).toBe(0);
            // The hold ended and gave back whatever it held at that moment, GA or VIP
            expect(await holdOf(hold._id)).toMatchObject({ status: 'expired' });
            const counts = await tierCounts(event._id);
            expect(counts.ga).toMatchObject({ remaining: QUANTITY, sold: 0 });
            expect(counts.vip).toMatchObject({ remaining: QUANTITY, sold: 0 });
            await expectConserved(event._id);
        }
        expect([...outcomes].every((s) => s === 200 || s === 410)).toBe(true);
    });
});

describe('expiry against payment start', () => {
    it('markPaid and expiry on an overdue hold: exactly one wins (15 rounds)', async () => {
        const wins = { paid: 0, expired: 0 };
        for (let round = 0; round < 15; round++) {
            const { event, hold } = await insertEventWithHeld([gaLine(2)], { expiresAt: past() });

            const [paid, scan] = await Promise.allSettled([
                withTransaction((session) => holdsService.markPaid(hold._id, session)),
                holdsService.expireOverdue(),
            ]);

            const stored = await holdOf(hold._id);
            expect(scan.status).toBe('fulfilled');
            if (stored?.status === 'paid') {
                wins.paid += 1;
                expect(paid.status).toBe('fulfilled');
                expect(stored).not.toHaveProperty('endedAt');
                // A paid hold keeps its tickets: the expiry never returned them
                expect(await remainingGa(event._id)).toBe(QUANTITY - 2);
            } else {
                wins.expired += 1;
                expect(stored?.status).toBe('expired');
                expect(paid.status).toBe('rejected');
                expect((paid as PromiseRejectedResult).reason).toBeInstanceOf(HoldNotActiveError);
                expect(await remainingGa(event._id)).toBe(QUANTITY);
                await expectConserved(event._id);
            }
        }
        expect(wins.paid + wins.expired).toBe(15);
    });

    it('markPaid after the hold expired throws, so no booking can follow (rule 4)', async () => {
        const { hold } = await insertEventWithHeld([gaLine(2)], { expiresAt: past() });
        await holdsService.expireOverdue();

        await expect(
            withTransaction((session) => holdsService.markPaid(hold._id, session)),
        ).rejects.toBeInstanceOf(HoldNotActiveError);
        expect(await mongoose.connection.collection('bookings').countDocuments()).toBe(0);
        expect(await mongoose.connection.collection('payments').countDocuments()).toBe(0);
    });
});

describe('assertCheckoutOpen', () => {
    const now = new Date('2026-12-06T02:00:00.000Z');
    const hold = (status: 'active' | 'expired' | 'released' | 'paid', at: Date) => ({
        status,
        expiresAt: at,
    });

    it('lets an active hold before its deadline through', () => {
        expect(() =>
            holdsService.assertCheckoutOpen(hold('active', minutesFrom(now, 1)), now),
        ).not.toThrow();
    });

    it.each([
        ['active at its deadline', hold('active', now)],
        ['active and overdue (the timer has not run)', hold('active', minutesFrom(now, -1))],
        ['expired', hold('expired', minutesFrom(now, 10))],
        ['released', hold('released', minutesFrom(now, 10))],
        ['paid', hold('paid', minutesFrom(now, 10))],
    ])('is 410 for a hold that is %s', (_name, value) => {
        const attempt = (): void => holdsService.assertCheckoutOpen(value, now);
        expect(attempt).toThrow(HoldEndedError);
        try {
            attempt();
        } catch (err) {
            expect(err).toMatchObject({ status: 410, code: 'HOLD_ENDED' });
        }
    });
});
