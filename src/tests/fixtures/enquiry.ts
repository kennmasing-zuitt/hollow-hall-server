import mongoose from 'mongoose';
import { makeRef, newId, nextNumber, type ObjectId } from './ids.js';

export type EnquiryDoc = {
    _id: ObjectId;
    ref: string;
    eventId: ObjectId;
    tierId: string;
    tierName: string;
    userId: ObjectId;
    name: string;
    email: string;
    mobile: string;
    partySize: number;
    occasion: 'friends' | 'company' | 'other';
    newsOptIn: boolean;
    status: 'new' | 'replied';
    createdAt: Date;
    replies: {
        message: string;
        sentAt?: Date;
        by: string;
        toEmail: string;
        deliveryStatus: 'queued' | 'sent' | 'failed';
        adminUserId: ObjectId;
    }[];
};

export function buildEnquiry(overrides: Partial<EnquiryDoc> = {}): EnquiryDoc {
    const n = nextNumber();
    const now = new Date();
    return {
        _id: newId(),
        ref: makeRef('HHE', n, now),
        eventId: newId(),
        tierId: 'skybox',
        tierName: 'Skybox',
        userId: newId(),
        name: 'Ana Reyes',
        email: 'ana@example.com',
        mobile: '+639171234567',
        partySize: 6,
        occasion: 'friends',
        newsOptIn: false,
        status: 'new',
        createdAt: now,
        replies: [],
        ...overrides,
    };
}

export async function insertEnquiry(overrides: Partial<EnquiryDoc> = {}): Promise<EnquiryDoc> {
    const doc = buildEnquiry(overrides);
    await mongoose.connection.collection('enquiries').insertOne({ ...doc });
    return doc;
}
