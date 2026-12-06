import mongoose from 'mongoose';
import { newId, type ObjectId } from './ids.js';
import type { VenueDoc } from './event.js';

export type OrderLine = {
    tierId: string;
    name: string;
    qty: number;
    unitPriceCentavos: number;
    inclusions: string[];
};

export type HoldDoc = {
    _id: ObjectId;
    userId: ObjectId;
    eventId: ObjectId;
    status: 'active' | 'expired' | 'released' | 'paid';
    expiresAt: Date;
    holdMinutes: number;
    event: { id: ObjectId; title: string; startsAt: Date; venue: VenueDoc['label'] };
    purchaser: { name: string; email: string; mobile: string };
    items: OrderLine[];
    qty: number;
    totalCentavos: number;
    currency: 'PHP';
    createdAt: Date;
    endedAt?: Date;
};

export const sumQty = (items: OrderLine[]): number => items.reduce((n, line) => n + line.qty, 0);
export const sumCentavos = (items: OrderLine[]): number =>
    items.reduce((n, line) => n + line.qty * line.unitPriceCentavos, 0);

// 1 to 6 tickets in total across all lines, whole centavos (AGENTS section 4).
export function assertOrder(items: OrderLine[], qty: number, totalCentavos: number): void {
    if (!items.every((line) => Number.isInteger(line.qty) && line.qty >= 1)) {
        throw new Error('Every order line needs a whole quantity of at least 1');
    }
    if (qty < 1 || qty > 6) throw new Error(`An order has 1 to 6 tickets, got ${qty}`);
    if (qty !== sumQty(items)) throw new Error('qty does not equal the sum of the lines');
    if (!Number.isSafeInteger(totalCentavos) || totalCentavos !== sumCentavos(items)) {
        throw new Error('totalCentavos must be whole centavos and equal the sum of the lines');
    }
}

export function buildHold(overrides: Partial<HoldDoc> = {}): HoldDoc {
    const now = new Date();
    const items = overrides.items ?? [
        {
            tierId: 'ga',
            name: 'General Admission',
            qty: 2,
            unitPriceCentavos: 150_000,
            inclusions: [],
        },
    ];
    const status = overrides.status ?? 'active';
    const eventId = overrides.eventId ?? newId();
    const hold: HoldDoc = {
        _id: newId(),
        userId: newId(),
        eventId,
        status,
        expiresAt: new Date(now.getTime() + 20 * 60_000),
        holdMinutes: 20,
        event: {
            id: eventId,
            title: 'Hollow Hall Live',
            startsAt: new Date(now.getTime() + 30 * 24 * 60 * 60_000),
            venue: 'SMDC Festival Grounds, Parañaque',
        },
        purchaser: { name: 'Ana Reyes', email: 'ana@example.com', mobile: '+639171234567' },
        items,
        qty: sumQty(items),
        totalCentavos: sumCentavos(items),
        currency: 'PHP',
        createdAt: now,
        // endedAt is set when a hold expires or is released, never when it is paid
        ...(status === 'expired' || status === 'released' ? { endedAt: now } : {}),
        ...overrides,
    };
    assertOrder(hold.items, hold.qty, hold.totalCentavos);
    return hold;
}

export async function insertHold(overrides: Partial<HoldDoc> = {}): Promise<HoldDoc> {
    const doc = buildHold(overrides);
    await mongoose.connection.collection('holds').insertOne({ ...doc });
    return doc;
}
