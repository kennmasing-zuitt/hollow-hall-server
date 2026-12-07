// EBS-69, acceptance 2: every write of the 41 (POST, PUT, PATCH, DELETE, the auth routes included)
// answers 403 "Invalid CSRF token." with no token, with a wrong token and with no session at all, and
// changes nothing: a digest of every data collection is the same before and after.
import mongoose from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';
import { usePaymentKit } from '../../mods/payments/tests/payments.helpers.js';
import { SessionClient } from '../sessionClient.js';
import { ENDPOINTS, pairKey } from './contract/endpoints.js';
import { buildWorld, clientOf, send, specFor, type World } from './world.js';

const kit = usePaymentKit();
let world: World;
beforeEach(async () => {
    world = await buildWorld(kit);
});

const DATA = [
    'users',
    'events',
    'holds',
    'bookings',
    'payments',
    'enquiries',
    'passwordResets',
    'counters',
];

// Every document of the data collections, in a fixed order
async function digest(): Promise<string> {
    const out: Record<string, unknown[]> = {};
    for (const name of DATA) {
        out[name] = await mongoose.connection.collection(name).find().sort({ _id: 1 }).toArray();
    }
    return JSON.stringify(out);
}

const WRITES = ENDPOINTS.filter((e) => e.write);
const INVALID = { message: 'Invalid CSRF token.' };

describe('CSRF on every write', () => {
    it('covers 20 of the 41 pairs (every POST, PUT, PATCH and DELETE)', () => {
        expect(WRITES.map(pairKey).filter((k) => k.startsWith('GET'))).toEqual([]);
        expect(WRITES).toHaveLength(ENDPOINTS.filter((e) => e.method !== 'GET').length);
        expect(WRITES.length).toBe(20);
    });

    it.each(WRITES.map((e) => [pairKey(e), e] as const))('%s', async (_name, e) => {
        const spec = await specFor(world, e);
        const base = await clientOf(world, spec.who);
        const before = await digest();

        // 1. A signed-in (or anonymous) browser that sends no token
        const none = base.copy();
        none.token = undefined;
        const noToken = await send(none, spec);
        expect(noToken.status).toBe(403);
        expect(noToken.body).toEqual(INVALID);

        // 2. A token that is not this session's
        const wrong = base.copy();
        wrong.token = 'not-the-token-of-this-session-0000000000000000';
        const wrongToken = await send(wrong, spec);
        expect(wrongToken.status).toBe(403);
        expect(wrongToken.body).toEqual(INVALID);

        // 3. A browser with no session at all (no cookie, no token)
        const bare = new SessionClient(world.app);
        const noSession = await send(bare, spec);
        expect(noSession.status).toBe(403);
        expect(noSession.body).toEqual(INVALID);

        expect(await digest()).toBe(before);
    });

    it('lets the same requests through with the right token (the rule is the token, nothing else)', async () => {
        const e = ENDPOINTS.find((x) => pairKey(x) === 'POST /holds');
        if (!e) throw new Error('POST /holds is missing');
        const spec = await specFor(world, e);
        const res = await send(world.a.client, spec);
        expect(res.status).toBe(201);
    });

    it('does not ask for a token on a read', async () => {
        const none = world.a.client.copy();
        none.token = undefined;
        await none.get('/api/v1/auth/me').expect(200);
    });
});
