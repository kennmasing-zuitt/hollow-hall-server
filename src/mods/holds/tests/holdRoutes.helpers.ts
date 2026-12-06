import mongoose from 'mongoose';
import type request from 'supertest';
import { app, csrfAgent, registerTestUser, signInAs } from '../../auth/tests/auth.helpers.js';
import {
    buildEvent,
    buildTier,
    type EventDoc,
    type TierDoc,
} from '../../../tests/fixtures/index.js';
import type { SessionClient } from '../../../tests/sessionClient.js';
import { HOLDS_URLS } from '../rest/v1/paths.js';
import { expectConserved, tierCounts, type TierCounts } from './holds.helpers.js';

export { app, HOLDS_URLS, expectConserved, tierCounts };

export const vipTier = (overrides: Partial<TierDoc> = {}): TierDoc =>
    buildTier({
        id: 'vip',
        name: 'VIP',
        type: 'vip',
        priceCentavos: 450_000,
        inclusions: ['Lounge access', 'Meet and greet'],
        sortOrder: 2,
        quantity: 50,
        ...overrides,
    });

// A tier with one ticket left, for the last-ticket race
export const lastTier = (): TierDoc =>
    buildTier({ id: 'last', name: 'Last Row', sortOrder: 3, quantity: 1, priceCentavos: 99_900 });

// An on-sale event: GA 100, VIP 50 and a `last` tier with 1 ticket
export async function insertHoldEvent(overrides: Partial<EventDoc> = {}): Promise<EventDoc> {
    const event = buildEvent({ tiers: [buildTier(), vipTier(), lastTier()], ...overrides });
    await mongoose.connection.collection('events').insertOne({ ...event });
    return event;
}

export interface HoldBuyer {
    client: SessionClient;
    userId: string;
}

let counter = 0;
// A signed-in customer. Every call makes a new user.
export async function holdBuyer(
    names: { firstName?: string; lastName?: string; email?: string } = {},
): Promise<HoldBuyer> {
    counter += 1;
    const { user } = await registerTestUser({
        firstName: names.firstName ?? 'Ana',
        lastName: names.lastName ?? 'Reyes',
        email: names.email ?? `holder-${counter}@example.com`,
    });
    const client = await csrfAgent(app);
    await signInAs(client, user.id);
    return { client, userId: user.id };
}

export const single = (event: Pick<EventDoc, '_id'>, tierId: string, qty: unknown) => ({
    eventId: String(event._id),
    tierId,
    qty,
});

export const withLines = (
    event: Pick<EventDoc, '_id'>,
    lines: { tierId: string; qty: unknown }[],
) => ({ eventId: String(event._id), lines });

export const postHold = (client: SessionClient, body: unknown, key?: string): request.Test => {
    const test = client.post(HOLDS_URLS.create).send(body as object);
    return key ? test.set('Idempotency-Key', key) : test;
};

export interface HoldBody {
    id: string;
    status: string;
    holdMinutes: number;
    expiresAt: string;
    serverNow: string;
    qty: number;
    total: number;
    items: { tierId: string; qty: number; unitPrice: number; name: string }[];
    [key: string]: unknown;
}

export const holdOfBody = (res: { body: unknown }): HoldBody =>
    (res.body as { hold: HoldBody }).hold;

export async function createdHold(
    client: SessionClient,
    body: unknown,
    key?: string,
): Promise<HoldBody> {
    return holdOfBody(await postHold(client, body, key).expect(201));
}

export const remaining = async (
    eventId: mongoose.Types.ObjectId,
    tierId: string,
): Promise<number> => ((await tierCounts(eventId))[tierId] as TierCounts).remaining;

export const holdCount = (): Promise<number> =>
    mongoose.connection.collection('holds').countDocuments();

export const storedHold = (id: string): Promise<Record<string, unknown> | null> =>
    mongoose.connection.collection('holds').findOne({ _id: new mongoose.Types.ObjectId(id) });
