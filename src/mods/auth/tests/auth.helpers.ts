import type { Express } from 'express';
import { createApp } from '../../../core/loaders/app.js';
import { authService } from '../service/index.js';
import { RoleKey } from '../../users/db/users.enum.js';
import { usersService } from '../../users/service/index.js';
import {
    bootstrappedClient,
    sessionClient,
    type SessionClient,
} from '../../../tests/sessionClient.js';
import { TEST_SIGN_IN_AS, modsWithTestAuth } from './testAuth.module.js';

export const app = createApp({ mods: modsWithTestAuth });
// A browser with an anonymous session: cookie and CSRF token are kept between calls
export const csrfAgent = (forApp: Express = app): Promise<SessionClient> =>
    bootstrappedClient(forApp);
export const plainClient = (): SessionClient => sessionClient(app);

export const testUser = {
    name: 'Test User',
    email: 'test@example.com',
    password: 'Password123!',
};

// Seeds a user directly through the service (no HTTP)
export async function registerTestUser(overrides: Partial<typeof testUser> = {}) {
    const body = { ...testUser, ...overrides };
    const user = await authService.register(body.name, body.email, body.password);
    return { user, body };
}

// Signs `client` in as the user (new session id, new CSRF token) and returns the new token
export async function signInAs(client: SessionClient, userId: string): Promise<string> {
    if (!client.token) await client.csrf();
    const res = await client.post(TEST_SIGN_IN_AS).send({ userId }).expect(200);
    client.token = (res.body as { token: string }).token;
    return client.token;
}

// A signed-in browser for a new user (an admin when asked)
export async function signedInClient(
    options: { admin?: boolean; email?: string; app?: Express } = {},
): Promise<{ client: SessionClient; userId: string }> {
    const { user } = await registerTestUser(options.email ? { email: options.email } : {});
    if (options.admin) await usersService.setRoles(user.id, [RoleKey.appAdmin]);
    const client = await csrfAgent(options.app);
    await signInAs(client, user.id);
    return { client, userId: user.id };
}
