import mongoose from 'mongoose';
import { app, signedInClient } from '../../auth/tests/auth.helpers.js';
import type { SessionClient } from '../../../tests/sessionClient.js';
import { ADMIN_EVENTS_URLS } from '../rest/v1/adminPaths.js';
import { inDays } from './events.helpers.js';

export { app, ADMIN_EVENTS_URLS, inDays };

export const adminClient = async (): Promise<SessionClient> =>
    (await signedInClient({ admin: true, email: 'admin@example.com' })).client;

export const customerClient = async (): Promise<SessionClient> =>
    (await signedInClient({ email: 'customer@example.com' })).client;

export interface EventBody {
    [key: string]: unknown;
}

// A complete event as the editor sends it (pesos, flat venue fields), ready to publish.
export const fullBody = (overrides: EventBody = {}): EventBody => ({
    title: 'Verify Night',
    category: 'Bands',
    description: 'One night at the hall.',
    startsAt: inDays(30).toISOString(),
    gatesAt: new Date(inDays(30).getTime() - 2 * 60 * 60 * 1000).toISOString(),
    venue: 'Hall A, Manila',
    venueName: 'Hall A',
    venueAddress: '1 Main Street',
    venueDetail: 'Gate 2',
    city: 'Manila',
    tiers: [{ name: 'General admission', type: 'ga', price: 1500, quantity: 100 }],
    ...overrides,
});

export const eventOf = (res: { body: unknown }): Record<string, unknown> =>
    (res.body as { event: Record<string, unknown> }).event;

// A draft made through the API, filled in with `body` (nothing sent when `body` is undefined)
export async function createDraft(
    client: SessionClient,
    body?: EventBody,
): Promise<Record<string, unknown>> {
    const created = eventOf(await client.post(ADMIN_EVENTS_URLS.list).expect(201));
    if (!body) return created;
    return eventOf(
        await client
            .patch(ADMIN_EVENTS_URLS.byId(String(created.id)))
            .send(body)
            .expect(200),
    );
}

// A published event made through the API
export async function createPublished(
    client: SessionClient,
    overrides: EventBody = {},
): Promise<Record<string, unknown>> {
    const draft = await createDraft(client, fullBody(overrides));
    return eventOf(await client.post(ADMIN_EVENTS_URLS.publish(String(draft.id))).expect(200));
}

// The stored document, as MongoDB holds it (no model, so nothing is hidden or renamed)
export const stored = (id: string) =>
    mongoose.connection.collection('events').findOne({ _id: new mongoose.Types.ObjectId(id) });
