import mongoose from 'mongoose';
import { afterEach, describe, expect, it } from 'vitest';
import { allocateRef } from '../db/counters/allocateRef.js';
import { withTransaction } from '../db/withTransaction.js';
import { atManila, useFakeClock, type FakeClock } from '../../tests/fixtures/index.js';

const counters = () => mongoose.connection.collection<{ _id: string; seq: number }>('counters');
const next = (prefix: 'HHB' | 'HHE' | 'HHP', at?: Date): Promise<string> =>
    withTransaction((session) => allocateRef(prefix, session, at));

let clock: FakeClock | undefined;
afterEach(() => {
    clock?.restore();
    clock = undefined;
});

describe('allocateRef', () => {
    it('gives PREFIX-YYMMDD-NNNN with the Manila day and a counter from 0001', async () => {
        clock = useFakeClock('2026-12-06T10:00');
        expect(await next('HHB')).toBe('HHB-261206-0001');
        expect(await next('HHB')).toBe('HHB-261206-0002');
        expect(await counters().findOne({ _id: 'HHB-261206' })).toMatchObject({ seq: 2 });
    });

    it('starts a new counter at midnight in Manila, not in UTC', async () => {
        expect(await next('HHB', atManila('2026-12-06T23:59'))).toBe('HHB-261206-0001');
        expect(await next('HHB', atManila('2026-12-07T00:00'))).toBe('HHB-261207-0001');
        expect(await next('HHB', atManila('2026-12-06T23:59:59'))).toBe('HHB-261206-0002');
        // 16:30 UTC on the 6th is already 00:30 on the 7th in Manila
        expect(await next('HHB', new Date('2026-12-06T16:30:00Z'))).toBe('HHB-261207-0002');
        // 15:59 UTC is still the 6th
        expect(await next('HHB', new Date('2026-12-06T15:59:00Z'))).toBe('HHB-261206-0003');
    });

    it('uses the clock when no time is given', async () => {
        clock = useFakeClock('2026-01-31T23:30');
        expect(await next('HHP')).toBe('HHP-260131-0001');
        clock.advance(60);
        expect(await next('HHP')).toBe('HHP-260201-0001');
    });

    it('grows past 9999 to 5 digits and never wraps', async () => {
        await counters().insertOne({ _id: 'HHB-261206', seq: 9998 });
        const at = atManila('2026-12-06T10:00');
        expect(await next('HHB', at)).toBe('HHB-261206-9999');
        expect(await next('HHB', at)).toBe('HHB-261206-10000');
        expect(await next('HHB', at)).toBe('HHB-261206-10001');
    });

    it('keeps HHB, HHE and HHP counters apart', async () => {
        const at = atManila('2026-12-06T10:00');
        expect(await next('HHB', at)).toBe('HHB-261206-0001');
        expect(await next('HHE', at)).toBe('HHE-261206-0001');
        expect(await next('HHP', at)).toBe('HHP-261206-0001');
        expect(await next('HHE', at)).toBe('HHE-261206-0002');
        expect(await counters().countDocuments()).toBe(3);
    });

    it('gives 20 competing transactions 20 different, contiguous references', async () => {
        const at = atManila('2026-12-06T10:00');
        const refs = await Promise.all(Array.from({ length: 20 }, () => next('HHB', at)));

        expect(new Set(refs).size).toBe(20);
        const numbers = refs.map((ref) => Number(ref.split('-')[2])).sort((a, b) => a - b);
        expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
        expect(await counters().findOne({ _id: 'HHB-261206' })).toMatchObject({ seq: 20 });
    });

    it('gives the number back when the transaction aborts (no gap)', async () => {
        const at = atManila('2026-12-06T10:00');
        expect(await next('HHB', at)).toBe('HHB-261206-0001');

        await expect(
            withTransaction(async (session) => {
                await allocateRef('HHB', session, at);
                throw new Error('boom');
            }),
        ).rejects.toThrow('boom');

        expect(await counters().findOne({ _id: 'HHB-261206' })).toMatchObject({ seq: 1 });
        expect(await next('HHB', at)).toBe('HHB-261206-0002');
    });

    it('does not create a counter when the first transaction of a day aborts', async () => {
        const at = atManila('2026-12-06T10:00');
        await expect(
            withTransaction(async (session) => {
                await allocateRef('HHB', session, at);
                throw new Error('boom');
            }),
        ).rejects.toThrow('boom');

        expect(await counters().countDocuments()).toBe(0);
    });
});
