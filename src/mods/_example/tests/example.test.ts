import { beforeEach, describe, it, expect } from 'vitest';
import { createApp } from '../../../core/loaders/app.js';
import { authModule } from '../../auth/index.js';
import { exampleModule } from '../index.js';
import { EXAMPLE_URLS } from '../rest/v1/paths.js';
import { bootstrappedClient, type SessionClient } from '../../../tests/sessionClient.js';

// The example module is a template: it is mounted here only, never in the product app.
const app = createApp({ mods: [authModule, exampleModule] });
// One browser: the writes need its session cookie and CSRF token
let client: SessionClient;
beforeEach(async () => {
    client = await bootstrappedClient(app);
});
const api = (): SessionClient => client;

const MISSING_ID = '64b7f0c2a1b2c3d4e5f60718';

async function seed(firstName = 'Ada', lastName = 'Lovelace'): Promise<string> {
    const res = await api().post(EXAMPLE_URLS.collection).send({ firstName, lastName });
    return res.body.doc.id as string;
}

describe(`POST ${EXAMPLE_URLS.collection}`, () => {
    it('creates an example and returns the DTO, not the raw document', async () => {
        const res = await api()
            .post(EXAMPLE_URLS.collection)
            .send({ firstName: ' Ada ', lastName: 'Lovelace' });

        expect(res.status).toBe(201);
        expect(res.body).toEqual({
            doc: {
                id: expect.stringMatching(/^[0-9a-f]{24}$/),
                firstName: 'Ada',
                lastName: 'Lovelace',
            },
        });
    });

    it('rejects an empty firstName with 422 and errors.firstName', async () => {
        const res = await api()
            .post(EXAMPLE_URLS.collection)
            .send({ firstName: '', lastName: 'L' });

        expect(res.status).toBe(422);
        expect(res.body.message).toBe('Check the highlighted fields.');
        expect(Object.keys(res.body.errors)).toEqual(['firstName']);
    });
});

describe(`GET ${EXAMPLE_URLS.collection}`, () => {
    it('lists with pagination', async () => {
        await seed('A', 'One');
        await seed('B', 'Two');
        await seed('C', 'Three');

        const res = await api().get(`${EXAMPLE_URLS.collection}?page=2&limit=2`);

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ page: 2, limit: 2, total: 3, totalPages: 2 });
        expect(res.body.data).toHaveLength(1);
        expect(Object.keys(res.body.data[0]).sort()).toEqual(['firstName', 'id', 'lastName']);
    });

    it('rejects page=0 with 422', async () => {
        const res = await api().get(`${EXAMPLE_URLS.collection}?page=0`);

        expect(res.status).toBe(422);
        expect(res.body.errors).toHaveProperty('page');
    });
});

describe('GET /example/:id', () => {
    it('returns one example', async () => {
        const id = await seed();
        const res = await api().get(EXAMPLE_URLS.byId(id));

        expect(res.status).toBe(200);
        expect(res.body.doc).toEqual({ id, firstName: 'Ada', lastName: 'Lovelace' });
    });

    it('returns 404 { message } for a missing id', async () => {
        const res = await api().get(EXAMPLE_URLS.byId(MISSING_ID));

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: 'Example not found.' });
    });

    it('returns 422 errors.id for a malformed id', async () => {
        const res = await api().get(EXAMPLE_URLS.byId('not-an-id'));

        expect(res.status).toBe(422);
        expect(res.body.errors).toEqual({ id: 'Invalid ID.' });
    });
});

describe('PATCH /example/:id', () => {
    it('changes only the sent field', async () => {
        const id = await seed();
        const res = await api().patch(EXAMPLE_URLS.byId(id)).send({ lastName: 'King' });

        expect(res.status).toBe(200);
        expect(res.body.doc).toEqual({ id, firstName: 'Ada', lastName: 'King' });

        const again = await api().get(EXAMPLE_URLS.byId(id));
        expect(again.body.doc.lastName).toBe('King');
    });

    it('returns 404 for a missing id (the missing-await regression)', async () => {
        const res = await api().patch(EXAMPLE_URLS.byId(MISSING_ID)).send({ firstName: 'Ada' });

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: 'Example not found.' });
    });

    it('rejects an empty body with 422', async () => {
        const id = await seed();
        const res = await api().patch(EXAMPLE_URLS.byId(id)).send({});

        expect(res.status).toBe(422);
        expect(res.body.errors).toHaveProperty('_');
    });

    it('ignores update operators and unknown fields', async () => {
        const id = await seed();
        const res = await api()
            .patch(EXAMPLE_URLS.byId(id))
            .send({ firstName: 'Grace', $set: { lastName: 'X' }, role: 'admin' });

        expect(res.status).toBe(200);
        expect(res.body.doc).toEqual({ id, firstName: 'Grace', lastName: 'Lovelace' });
    });
});

describe('DELETE /example/:id', () => {
    it('deletes with 204 and no body, then reads 404', async () => {
        const id = await seed();
        const res = await api().delete(EXAMPLE_URLS.byId(id));

        expect(res.status).toBe(204);
        expect(res.text).toBe('');
        expect((await api().get(EXAMPLE_URLS.byId(id))).status).toBe(404);
    });

    it('returns 404 for a missing id', async () => {
        const res = await api().delete(EXAMPLE_URLS.byId(MISSING_ID));

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ message: 'Example not found.' });
    });
});
