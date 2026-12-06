import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { withTransaction } from '../db/withTransaction.js';
import { insertEvent, insertHold } from '../../tests/fixtures/index.js';

const counters = () => mongoose.connection.collection<{ _id: string; seq: number }>('counters');

describe('database is transaction ready', () => {
    it('is a replica set with a writable primary', async () => {
        const hello = await mongoose.connection.db?.admin().command({ hello: 1 });

        expect(typeof hello?.setName).toBe('string');
        expect(hello?.isWritablePrimary).toBe(true);
    });
});

describe('withTransaction', () => {
    it('commits: both documents are visible after it returns', async () => {
        const result = await withTransaction(async (session) => {
            await counters().insertOne({ _id: 'HHB-261206', seq: 1 }, { session });
            await counters().insertOne({ _id: 'HHE-261206', seq: 1 }, { session });
            return 'done';
        });

        expect(result).toBe('done');
        expect(await counters().countDocuments()).toBe(2);
    });

    it('aborts when the function throws: nothing is saved and the error is rethrown', async () => {
        const failure = new Error('boom');

        await expect(
            withTransaction(async (session) => {
                await counters().insertOne({ _id: 'HHB-261206', seq: 1 }, { session });
                throw failure;
            }),
        ).rejects.toBe(failure);

        expect(await counters().countDocuments()).toBe(0);
    });

    it('rolls stock and hold status back together (statechart rule 1)', async () => {
        const event = await insertEvent();
        const hold = await insertHold({ eventId: event._id, status: 'active' });
        const events = mongoose.connection.collection('events');
        const holds = mongoose.connection.collection('holds');

        await expect(
            withTransaction(async (session) => {
                // The hold ends and its stock goes back, in one transaction ...
                await holds.updateOne(
                    { _id: hold._id, status: 'active' },
                    { $set: { status: 'expired', endedAt: new Date() } },
                    { session },
                );
                await events.updateOne(
                    { _id: event._id, 'tiers.id': 'ga' },
                    { $inc: { 'tiers.$.remaining': hold.qty } },
                    { session },
                );
                // ... and then something fails
                throw new Error('after the writes');
            }),
        ).rejects.toThrow('after the writes');

        // Neither write is visible
        expect((await holds.findOne({ _id: hold._id }))?.status).toBe('active');
        const stored = await events.findOne({ _id: event._id });
        expect(stored?.tiers[0].remaining).toBe(event.tiers[0]?.remaining);
    });

    it('runs the function again after a write conflict and then commits', async () => {
        await counters().insertOne({ _id: 'HHB-261206', seq: 0 });
        let attemptsOfB = 0;
        let started!: () => void;
        const aHasWritten = new Promise<void>((resolve) => (started = resolve));
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        // Safety net: if B were to wait for A instead of failing, let A finish anyway
        const fallback = setTimeout(() => release(), 3000);

        // A writes the counter and keeps its transaction open
        const a = withTransaction(async (session) => {
            await counters().updateOne({ _id: 'HHB-261206' }, { $inc: { seq: 1 } }, { session });
            started();
            await gate;
        });
        await aHasWritten;
        // B writes the same document at the same time: MongoDB aborts one of them
        const b = withTransaction(async (session) => {
            attemptsOfB += 1;
            if (attemptsOfB === 2) release();
            await counters().updateOne({ _id: 'HHB-261206' }, { $inc: { seq: 1 } }, { session });
        });
        await Promise.all([a, b]);
        clearTimeout(fallback);

        expect(attemptsOfB).toBeGreaterThanOrEqual(2);
        expect((await counters().findOne({ _id: 'HHB-261206' }))?.seq).toBe(2);
    });

    it('gives each of several competing transactions its own number', async () => {
        await counters().insertOne({ _id: 'HHB-261206', seq: 0 });

        const numbers = await Promise.all(
            Array.from({ length: 4 }, () =>
                withTransaction(async (session) => {
                    const next = await counters().findOneAndUpdate(
                        { _id: 'HHB-261206' },
                        { $inc: { seq: 1 } },
                        { session, returnDocument: 'after' },
                    );
                    return next?.seq;
                }),
            ),
        );

        expect([...numbers].sort()).toEqual([1, 2, 3, 4]);
        expect((await counters().findOne({ _id: 'HHB-261206' }))?.seq).toBe(4);
    });
});
