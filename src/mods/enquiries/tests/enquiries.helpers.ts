import mongoose from 'mongoose';
import type { Express } from 'express';
import { createApp } from '../../../core/loaders/app.js';
import type { AppModule } from '../../../shared/shared.types.js';
import { app, registerTestUser, signInAs, csrfAgent } from '../../auth/tests/auth.helpers.js';
import { modsWithTestAuth } from '../../auth/tests/testAuth.module.js';
import { usersService } from '../../users/service/index.js';
import {
    buildTier,
    insertEnquiry,
    insertEvent,
    type EnquiryDoc,
    type EventDoc,
    type TierDoc,
} from '../../../tests/fixtures/index.js';
import type { SessionClient } from '../../../tests/sessionClient.js';
import { ADMIN_ENQUIRIES_URLS } from '../rest/v1/adminPaths.js';
import { createEnquiriesRouter } from '../rest/v1/enquiries.routes.js';
import { ENQUIRIES_BASE, ENQUIRIES_URLS } from '../rest/v1/paths.js';

export { app, ADMIN_ENQUIRIES_URLS, ENQUIRIES_URLS, insertEnquiry };

// The app with the enquiries router built with this per-account limit (EBS-105: the default is 5
// an hour). Tests about something else than the limit raise it, so one buyer can send many.
export const appWithEnquiryLimit = (enquiryLimit: number): Express => {
    const enquiries: AppModule = {
        name: 'enquiries',
        basePath: ENQUIRIES_BASE,
        routers: { v1: createEnquiriesRouter({ enquiryLimit }) },
    };
    // The real modules (CSRF and sign-in come from them) with this enquiries router swapped in
    const others = modsWithTestAuth.filter((mod) => mod.name !== 'enquiries');
    return createApp({ mods: [...others, enquiries] });
};

// A Skybox tier: no price, no stock (ERD: an enquiry tier has neither), a box of at most 6.
export const skyboxTier = (overrides: Partial<TierDoc> = {}): TierDoc =>
    buildTier({
        id: 'skybox',
        name: 'Skybox',
        type: 'enquire',
        priceCentavos: null,
        quantity: null,
        remaining: null,
        sortOrder: 2,
        maxParty: 6,
        ...overrides,
    });

// An upcoming, on-sale event with a general admission tier and a Skybox tier
export const insertSkyboxEvent = (
    overrides: Partial<EventDoc> = {},
    tier: Partial<TierDoc> = {},
): Promise<EventDoc> => insertEvent({ tiers: [buildTier(), skyboxTier(tier)], ...overrides });

export const enquiryBody = (
    event: Pick<EventDoc, '_id'>,
    overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
    eventId: String(event._id),
    tierId: 'skybox',
    partySize: 4,
    occasion: 'friends',
    company: '',
    mobile: '0917 555 0142',
    notes: '',
    newsOptIn: false,
    ...overrides,
});

export interface Buyer {
    client: SessionClient;
    userId: string;
    name: string;
    email: string;
}

// A signed-in customer with a known name and e-mail
export async function buyer(
    names: { firstName?: string; lastName?: string; email?: string } = {},
    forApp: Express = app,
): Promise<Buyer> {
    const { user } = await registerTestUser({
        firstName: names.firstName ?? 'Ana',
        lastName: names.lastName ?? 'Reyes',
        email: names.email ?? 'ana.reyes@example.com',
    });
    const client = await csrfAgent(forApp);
    await signInAs(client, user.id);
    return { client, userId: user.id, name: usersService.fullName(user), email: user.email };
}

export const enquiryDocs = (): Promise<Record<string, unknown>[]> =>
    mongoose.connection.collection('enquiries').find().sort({ ref: 1 }).toArray();

export const stockSnapshot = async (): Promise<string> => {
    const docs = await mongoose.connection
        .collection('events')
        .find({}, { projection: { tiers: 1, status: 1 } })
        .sort({ _id: 1 })
        .toArray();
    return JSON.stringify(docs);
};

export type { EnquiryDoc };
