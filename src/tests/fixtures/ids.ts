import mongoose from 'mongoose';
import { manilaYYMMDD } from './clock.js';

export type ObjectId = mongoose.Types.ObjectId;
export const newId = (): ObjectId => new mongoose.Types.ObjectId();

export type RefPrefix = 'HHB' | 'HHE' | 'HHP';

// HHB-261206-0001: prefix, the Manila day the record was made, a daily counter of 4+ digits.
export function makeRef(prefix: RefPrefix, seq = 1, madeAt: Date = new Date()): string {
    return `${prefix}-${manilaYYMMDD(madeAt)}-${String(seq).padStart(4, '0')}`;
}

let counter = 0;
export const nextNumber = (): number => ++counter;
