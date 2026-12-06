import { describe, expect, it } from 'vitest';
import { withTransaction } from '../../../core/db/withTransaction.js';
import { AUTH_URLS } from '../rest/v1/paths.js';
import { authService } from '../service/index.js';
import { csrfAgent, registerTestUser, signInAs } from './auth.helpers.js';
import { sessionCount } from './sessionDocs.js';

async function threeSessionsAndOne() {
    const a = await registerTestUser({ email: 'a@example.com' });
    const b = await registerTestUser({ email: 'b@example.com' });
    const aClients = [await csrfAgent(), await csrfAgent(), await csrfAgent()];
    for (const client of aClients) await signInAs(client, a.user.id);
    const bClient = await csrfAgent();
    await signInAs(bClient, b.user.id);
    return { aId: a.user.id as string, aClients, bClient };
}

describe('authService.endAllUserSessions', () => {
    it('ends every session of one user and no other', async () => {
        const { aId, aClients, bClient } = await threeSessionsAndOne();

        const ended = await authService.endAllUserSessions(aId);

        expect(ended).toBe(3);
        for (const client of aClients) expect((await client.get(AUTH_URLS.me)).status).toBe(401);
        expect((await bClient.get(AUTH_URLS.me)).status).toBe(200);
        expect(await sessionCount()).toBe(1);
    });

    it('returns 0 for a user with no session', async () => {
        expect(await authService.endAllUserSessions('64b7f0c2a1b2c3d4e5f60718')).toBe(0);
    });

    it('runs inside a transaction: commit ends them, a failed transaction keeps them', async () => {
        const { aId, aClients } = await threeSessionsAndOne();

        await expect(
            withTransaction(async (session) => {
                await authService.endAllUserSessions(aId, { session });
                throw new Error('rollback');
            }),
        ).rejects.toThrow('rollback');
        expect((await aClients[0]!.get(AUTH_URLS.me)).status).toBe(200);

        const ended = await withTransaction((session) =>
            authService.endAllUserSessions(aId, { session }),
        );
        expect(ended).toBe(3);
        expect((await aClients[0]!.get(AUTH_URLS.me)).status).toBe(401);
    });
});
