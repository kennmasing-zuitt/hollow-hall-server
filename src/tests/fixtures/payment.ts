import mongoose from 'mongoose';
import { makeRef, newId, nextNumber, type ObjectId } from './ids.js';

export type PaymentDoc = {
    _id: ObjectId;
    holdId: ObjectId;
    userId: ObjectId;
    method: 'gcash' | 'maya' | 'card';
    status: 'processing' | 'succeeded' | 'failed';
    amountCentavos: number;
    ref: string;
    failureCode?: string;
    bookingRef?: string;
    provider: string;
    providerPaymentId?: string;
    currency: 'PHP';
    verifiedAt?: Date;
    idempotencyKey: string;
    providerEventIds: string[];
    createdAt: Date;
    updatedAt: Date;
};

export function buildPayment(overrides: Partial<PaymentDoc> = {}): PaymentDoc {
    const n = nextNumber();
    const now = new Date();
    const status = overrides.status ?? 'processing';
    const payment: PaymentDoc = {
        _id: newId(),
        holdId: newId(),
        userId: newId(),
        method: 'gcash',
        status,
        amountCentavos: 300_000,
        ref: makeRef('HHP', n, now),
        provider: 'paymongo',
        // A payment that succeeded was verified with the provider
        ...(status === 'succeeded' ? { providerPaymentId: `pay_test_${n}`, verifiedAt: now } : {}),
        currency: 'PHP',
        idempotencyKey: `test-key-${n}`,
        providerEventIds: [],
        createdAt: now,
        updatedAt: now,
        ...overrides,
    };
    if (!Number.isSafeInteger(payment.amountCentavos) || payment.amountCentavos <= 0) {
        throw new Error('amountCentavos must be a whole number of centavos above 0');
    }
    return payment;
}

export async function insertPayment(overrides: Partial<PaymentDoc> = {}): Promise<PaymentDoc> {
    const doc = buildPayment(overrides);
    await mongoose.connection.collection('payments').insertOne({ ...doc });
    return doc;
}
