// Test client with one browser's cookie and CSRF token. Supertest's agent cannot be used: the
// session cookie is Secure and the test server speaks plain http, so the agent never sends it
// back. This client keeps the `hh.sid` cookie itself and tells the API the request came over
// https (X-Forwarded-Proto, honoured because TRUST_PROXY is 1).
import type { Express } from 'express';
import request from 'supertest';
import { SESSION_COOKIE_NAME } from '../core/config/session.constants.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
export const CSRF_URL = '/api/v1/auth/csrf';

export class SessionClient {
    // `hh.sid=<signed value>`, or undefined when the browser has none
    cookie: string | undefined;
    // Sent as X-CSRF-Token on writes. Set it to undefined to send none.
    token: string | undefined;
    // Set-Cookie header lines of the latest response that had any
    lastSetCookie: string[] = [];

    constructor(private readonly app: Express) {}

    private remember(setCookie: unknown): void {
        if (!Array.isArray(setCookie) || setCookie.length === 0) return;
        this.lastSetCookie = setCookie.map(String);
        for (const line of this.lastSetCookie) {
            const [pair = ''] = line.split(';');
            const eq = pair.indexOf('=');
            if (pair.slice(0, eq) !== SESSION_COOKIE_NAME) continue;
            const value = pair.slice(eq + 1);
            const cleared = value === '' || /Expires=Thu, 01 Jan 1970/i.test(line);
            this.cookie = cleared ? undefined : pair;
        }
    }

    private send(method: Method, url: string): request.Test {
        const test = request(this.app)[method](url).set('X-Forwarded-Proto', 'https');
        if (this.cookie) test.set('Cookie', this.cookie);
        if (this.token && method !== 'get') test.set('X-CSRF-Token', this.token);
        test.on('response', (res: { headers: Record<string, unknown> }) =>
            this.remember(res.headers['set-cookie']),
        );
        return test;
    }

    get = (url: string): request.Test => this.send('get', url);
    post = (url: string): request.Test => this.send('post', url);
    put = (url: string): request.Test => this.send('put', url);
    patch = (url: string): request.Test => this.send('patch', url);
    delete = (url: string): request.Test => this.send('delete', url);

    // GET /auth/csrf: starts an anonymous session when there is none, and keeps the token.
    async csrf(): Promise<string> {
        const res = await this.get(CSRF_URL).expect(200);
        this.token = (res.body as { token: string }).token;
        return this.token;
    }

    // Another browser with the same cookie and token
    copy(): SessionClient {
        const other = new SessionClient(this.app);
        other.cookie = this.cookie;
        other.token = this.token;
        return other;
    }

    // The session id in the cookie (the signed value without the `s:` prefix and signature)
    get sid(): string | undefined {
        if (!this.cookie) return undefined;
        const value = decodeURIComponent(this.cookie.slice(SESSION_COOKIE_NAME.length + 1));
        return value.startsWith('s:') ? value.slice(2, value.lastIndexOf('.')) : undefined;
    }
}

export const sessionClient = (app: Express): SessionClient => new SessionClient(app);

// A client that already has an anonymous session and its CSRF token
export async function bootstrappedClient(app: Express): Promise<SessionClient> {
    const client = sessionClient(app);
    await client.csrf();
    return client;
}

// The Set-Cookie lines of a response as a list (superagent types the header as one string)
export const setCookieLines = (res: { headers: Record<string, unknown> }): string[] =>
    [res.headers['set-cookie']].flat().filter((line): line is string => typeof line === 'string');
