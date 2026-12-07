import { describe, expect, it } from 'vitest';
import { cancelUntil } from '../service/cancelCutoff.js';

const HOUR = 60 * 60 * 1000;
const T0 = new Date('2027-03-01T00:00:00.000Z');
const after = (hours: number): Date => new Date(T0.getTime() + hours * HOUR);

// The cancel cutoff (EBS-105, decision 1C), worked out for the cases of the ticket
describe('cancelUntil', () => {
    it('is the start minus 24 hours when the event was never rescheduled', () => {
        expect(cancelUntil({ startsAt: after(100) })).toEqual(after(76));
        expect(cancelUntil({ startsAt: after(100), rescheduledAt: null })).toEqual(after(76));
    });

    it('is the new start minus 24 hours when it was moved far out (later than change + 24 h)', () => {
        // moved at T0 to 5 days ahead: start - 24 h = T0 + 96 h, change + 24 h = T0 + 24 h
        expect(cancelUntil({ startsAt: after(120), rescheduledAt: T0 })).toEqual(after(96));
    });

    it('is change + 24 hours when that is later than start - 24 hours (30 h to 40 h)', () => {
        // start - 24 h = T0 + 16 h, change + 24 h = T0 + 24 h
        expect(cancelUntil({ startsAt: after(40), rescheduledAt: T0 })).toEqual(after(24));
    });

    it('is the start when it was moved closer than 24 hours away: never later than the start', () => {
        // moved at T0 to 10 h ahead: change + 24 h would be after the start
        expect(cancelUntil({ startsAt: after(10), rescheduledAt: T0 })).toEqual(after(10));
    });

    it('falls back to start - 24 hours when the reschedule is long past', () => {
        expect(cancelUntil({ startsAt: after(200), rescheduledAt: after(-500) })).toEqual(
            after(176),
        );
    });

    it('is never later than the start, whatever the reschedule time', () => {
        for (const start of [1, 10, 24, 25, 48, 500]) {
            for (const change of [-1000, -24, -1, 0, 5, 30]) {
                const until = cancelUntil({ startsAt: after(start), rescheduledAt: after(change) });
                expect(until.getTime()).toBeLessThanOrEqual(after(start).getTime());
                expect(until.getTime()).toBeGreaterThanOrEqual(after(start).getTime() - 24 * HOUR);
            }
        }
    });
});
