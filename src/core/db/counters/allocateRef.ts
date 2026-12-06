import { manilaYYMMDD } from '../../../shared/time/manilaDate.js';
import type { Session } from '../withTransaction.js';
import { CounterModel } from './counter.model.js';

export type RefPrefix = 'HHB' | 'HHE' | 'HHP';

const MIN_DIGITS = 4;

// The next reference, e.g. HHB-261206-0001: prefix, the Manila day it is made, a daily counter
// of at least 4 digits (it grows past 9999, it never wraps). The one entry point to the
// `counters` collection. The atomic `$inc` runs in the caller's transaction, so when the
// transaction aborts the number is given back and no reference has a gap. Two transactions that
// want the same counter conflict, and `withTransaction` runs the loser again.
export async function allocateRef(
    prefix: RefPrefix,
    session: Session,
    now: Date = new Date(),
): Promise<string> {
    const key = `${prefix}-${manilaYYMMDD(now)}`;
    const counter = await CounterModel.findOneAndUpdate(
        { _id: key },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after', session },
    ).lean<{ _id: string; seq: number }>();
    if (!counter) throw new Error(`Counter ${key} was not allocated`);
    return `${key}-${String(counter.seq).padStart(MIN_DIGITS, '0')}`;
}
