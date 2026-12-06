import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../../../core/loaders/app.js';
import {
    atManila,
    buildTier,
    insertEvent,
    type EventDoc,
    type TierDoc,
} from '../../../tests/fixtures/index.js';

// The product app: the events routes are public, so no session or CSRF token is needed.
export const app: Express = createApp();

export const get = (url: string): request.Test =>
    request(app).get(url).set('X-Forwarded-Proto', 'https');

export const DAY_MS = 24 * 60 * 60 * 1000;
export const inDays = (days: number, from: Date = new Date()): Date =>
    new Date(from.getTime() + days * DAY_MS);

// A listed, upcoming event with one GA tier. `price` is in pesos.
export async function insertListed(
    title: string,
    overrides: Partial<EventDoc> = {},
): Promise<EventDoc> {
    return insertEvent({ title, ...overrides });
}

export const gaTier = (pricePesos: number, overrides: Partial<TierDoc> = {}): TierDoc =>
    buildTier({ priceCentavos: pricePesos * 100, ...overrides });

export { atManila, buildTier, insertEvent };
