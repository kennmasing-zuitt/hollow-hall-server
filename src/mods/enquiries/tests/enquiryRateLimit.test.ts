import mongoose from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../core/loaders/app.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../../tests/logCapture.js';
import type { AppModule } from '../../../shared/shared.types.js';
import { csrfAgent } from '../../auth/tests/auth.helpers.js';
import { modsWithTestAuth } from '../../auth/tests/testAuth.module.js';
import { ENQUIRIES_BASE } from '../rest/v1/paths.js';
import { createEnquiriesRouter } from '../rest/v1/enquiries.routes.js';
import {
    ENQUIRIES_URLS,
    buyer,
    enquiryBody,
    enquiryDocs,
    insertSkyboxEvent,
} from './enquiries.helpers.js';

const appWith = (enquiryLimit: number) => {
    const enquiries: AppModule = {
        name: 'enquiries',
        basePath: ENQUIRIES_BASE,
        routers: { v1: createEnquiriesRouter({ enquiryLimit }) },
    };
    // The real modules (CSRF and sign-in come from them) with this enquiries router swapped in
    const others = modsWithTestAuth.filter((mod) => mod.name !== 'enquiries');
    return createApp({ mods: [...others, enquiries] });
};

const counterDocs = (): Promise<Record<string, unknown>[]> =>
    mongoose.connection.collection('counters').find().toArray();

const TOO_MANY = { message: 'Too many enquiries. Try again in an hour.' };

describe('POST /enquiries rate limit: 5 per account per hour (EBS-105)', () => {
    it('answers 201 five times and 429 the sixth, with no sixth enquiry and no counter step', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer({}, appWith(5));
        for (let i = 0; i < 5; i++) {
            await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);
        }
        const countersBefore = JSON.stringify(await counterDocs());

        const sixth = await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event));

        expect(sixth.status).toBe(429);
        expect(sixth.body).toEqual(TOO_MANY);
        expect(await enquiryDocs()).toHaveLength(5);
        expect(JSON.stringify(await counterDocs())).toBe(countersBefore);
    });

    it('is per account: a second buyer on the same address is not blocked by the first', async () => {
        const event = await insertSkyboxEvent();
        const app = appWith(2);
        const first = await buyer({ email: 'first@example.com' }, app);
        const second = await buyer({ email: 'second@example.com' }, app);
        for (let i = 0; i < 2; i++) {
            await first.client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);
        }
        await first.client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(429);

        await second.client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);
    });

    it('answers 401 when signed out, and that does not use up the budget', async () => {
        const event = await insertSkyboxEvent();
        const app = appWith(1);
        const anonymous = await csrfAgent(app);
        for (let i = 0; i < 3; i++) {
            await anonymous.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(401);
        }
        const { client } = await buyer({}, app);

        await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);
    });

    it('counts invalid bodies too (a 422 uses one of the five)', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer({}, appWith(2));
        await client.post(ENQUIRIES_URLS.create).send({}).expect(422);
        await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(201);

        await client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)).expect(429);
    });

    it('lets exactly five of eight competing requests through', async () => {
        const event = await insertSkyboxEvent();
        const { client } = await buyer({}, appWith(5));

        const results = await Promise.all(
            Array.from({ length: 8 }, () =>
                client.post(ENQUIRIES_URLS.create).send(enquiryBody(event)),
            ),
        );

        const statuses = results.map((r) => r.status);
        expect(statuses.filter((s) => s === 201)).toHaveLength(5);
        expect(statuses.filter((s) => s === 429)).toHaveLength(3);
        expect(await enquiryDocs()).toHaveLength(5);
    });
});

describe('enquiry rate limit log output', () => {
    let logs: LogCapture;
    beforeEach(() => {
        logs = captureLogs();
    });
    afterEach(() => {
        logs.restore();
    });

    it('logs no mobile, notes or e-mail on the 429 path', async () => {
        const SENTINEL_NOTES = 'SENTINEL-NOTES-ebs105';
        const SENTINEL_EMAIL = 'sentinel-limit-ebs105@example.com';
        const event = await insertSkyboxEvent();
        const { client } = await buyer({ email: SENTINEL_EMAIL }, appWith(1));
        const body = enquiryBody(event, { notes: SENTINEL_NOTES, mobile: '0917 555 1050' });
        await client.post(ENQUIRIES_URLS.create).send(body).expect(201);

        await client.post(ENQUIRIES_URLS.create).send(body).expect(429);

        expect(logs.text().length).toBeGreaterThan(0);
        expectNoSentinels(logs.text(), [SENTINEL_NOTES, SENTINEL_EMAIL, '555 1050', '5551050']);
    });
});
