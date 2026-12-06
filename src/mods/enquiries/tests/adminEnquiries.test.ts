import { describe, expect, it } from 'vitest';
import { newId, type EnquiryDoc } from '../../../tests/fixtures/index.js';
import { sessionClient } from '../../../tests/sessionClient.js';
import { adminClient, customerClient } from '../../events/tests/admin.helpers.js';
import {
    ADMIN_ENQUIRIES_URLS,
    app,
    insertEnquiry,
    insertSkyboxEvent,
} from './enquiries.helpers.js';

const HOUR = 60 * 60 * 1000;
const at = (hoursAgo: number): Date => new Date(Date.now() - hoursAgo * HOUR);

interface Page {
    items: { ref: string; status: string; event: Record<string, unknown> }[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    counts: { all: number; new: number; replied: number };
}
const refs = (body: unknown): string[] => (body as Page).items.map((i) => i.ref);

const REPLY: EnquiryDoc['replies'][number] = {
    message: 'Thanks for asking. We can hold a box for you.',
    sentAt: new Date('2026-12-06T04:00:00Z'),
    by: 'Hollow Hall Admin',
    toEmail: 'ana@example.com',
    deliveryStatus: 'sent',
    adminUserId: newId(),
};

describe('GET /admin/enquiries', () => {
    it('lists newest first, 12 a page, with the event joined in and counts', async () => {
        const event = await insertSkyboxEvent({ title: 'Skybox Night' });
        const admin = await adminClient();
        for (let i = 0; i < 14; i += 1) {
            await insertEnquiry({
                ref: `HHE-261206-${String(i + 1).padStart(4, '0')}`,
                eventId: event._id,
                createdAt: at(30 - i),
                status: i % 2 === 0 ? 'new' : 'replied',
            });
        }

        const res = await admin.get(ADMIN_ENQUIRIES_URLS.list).expect(200);
        const body = res.body as Page;

        expect(Object.keys(body).sort()).toEqual(
            ['counts', 'items', 'page', 'pageSize', 'total', 'totalPages'].sort(),
        );
        expect(body).toMatchObject({
            page: 1,
            pageSize: 12,
            total: 14,
            totalPages: 2,
            counts: { all: 14, new: 7, replied: 7 },
        });
        expect(refs(body)[0]).toBe('HHE-261206-0014');
        expect(refs(body)).toHaveLength(12);
        expect(body.items[0]?.event).toEqual({
            id: String(event._id),
            title: 'Skybox Night',
            startsAt: event.startsAt.toISOString(),
            venue: event.venue.label,
        });
        expect(JSON.stringify(res.body)).not.toMatch(/userId|adminUserId|"_id"/);
    });

    it('breaks a tie of equal times by the larger reference first', async () => {
        const event = await insertSkyboxEvent();
        const admin = await adminClient();
        const same = at(2);
        for (const ref of ['HHE-261206-0002', 'HHE-261206-0010', 'HHE-261206-0001']) {
            await insertEnquiry({ ref, eventId: event._id, createdAt: same });
        }

        const res = await admin.get(ADMIN_ENQUIRIES_URLS.list).expect(200);

        expect(refs(res.body)).toEqual(['HHE-261206-0010', 'HHE-261206-0002', 'HHE-261206-0001']);
    });

    it('filters by status and keeps the counts for all of them', async () => {
        const event = await insertSkyboxEvent();
        const admin = await adminClient();
        await insertEnquiry({ ref: 'HHE-261206-0001', eventId: event._id, status: 'new' });
        await insertEnquiry({
            ref: 'HHE-261206-0002',
            eventId: event._id,
            status: 'replied',
            replies: [REPLY],
        });
        await insertEnquiry({ ref: 'HHE-261206-0003', eventId: event._id, status: 'new' });

        const onlyNew = (await admin.get(`${ADMIN_ENQUIRIES_URLS.list}?status=new`).expect(200))
            .body as Page;
        const onlyReplied = (
            await admin.get(`${ADMIN_ENQUIRIES_URLS.list}?status=replied`).expect(200)
        ).body as Page;
        const empty = (await admin.get(`${ADMIN_ENQUIRIES_URLS.list}?status=&page=`).expect(200))
            .body as Page;

        expect(onlyNew.items.every((i) => i.status === 'new')).toBe(true);
        expect(onlyNew.total).toBe(2);
        expect(onlyReplied.total).toBe(1);
        for (const page of [onlyNew, onlyReplied, empty]) {
            expect(page.counts).toEqual({ all: 3, new: 2, replied: 1 });
        }
        expect(empty.total).toBe(3);
    });

    it('serves page 2, clamps a page past the end to the last page, and an empty inbox is one empty page', async () => {
        const event = await insertSkyboxEvent();
        const admin = await adminClient();

        const empty = (await admin.get(ADMIN_ENQUIRIES_URLS.list).expect(200)).body as Page;
        expect(empty).toMatchObject({
            items: [],
            total: 0,
            page: 1,
            totalPages: 1,
            counts: { all: 0, new: 0, replied: 0 },
        });

        for (let i = 0; i < 13; i += 1) {
            await insertEnquiry({
                ref: `HHE-261206-${String(i + 1).padStart(4, '0')}`,
                eventId: event._id,
                createdAt: at(20 - i),
            });
        }
        const two = (await admin.get(`${ADMIN_ENQUIRIES_URLS.list}?page=2`).expect(200))
            .body as Page;
        const past = (await admin.get(`${ADMIN_ENQUIRIES_URLS.list}?page=99`).expect(200))
            .body as Page;

        expect(two).toMatchObject({ page: 2, total: 13 });
        expect(refs(two)).toEqual(['HHE-261206-0001']);
        expect(past.page).toBe(2);
        expect(refs(past)).toEqual(['HHE-261206-0001']);
    });

    it.each([
        ['?status=bogus', 'status'],
        ['?status=NEW', 'status'],
        ['?page=0', 'page'],
        ['?page=1.5', 'page'],
        ['?page=abc', 'page'],
    ])('answers 422 { message, errors } for %s', async (query, field) => {
        const admin = await adminClient();
        const res = await admin.get(`${ADMIN_ENQUIRIES_URLS.list}${query}`).expect(422);
        expect(res.body).toMatchObject({ message: 'Check the highlighted fields.' });
        expect(typeof (res.body as { errors: Record<string, string> }).errors[field]).toBe(
            'string',
        );
    });

    it('does not pass a MongoDB operator in the query to the database', async () => {
        const event = await insertSkyboxEvent();
        const admin = await adminClient();
        await insertEnquiry({ ref: 'HHE-261206-0001', eventId: event._id, status: 'new' });
        await insertEnquiry({ ref: 'HHE-261206-0002', eventId: event._id, status: 'replied' });

        const res = await admin.get(`${ADMIN_ENQUIRIES_URLS.list}?status[$ne]=new`).expect(200);

        // the key is not the `status` filter, so nothing is filtered and nothing is evaluated
        expect((res.body as Page).total).toBe(2);
    });

    it('shows blanks for an event that no longer exists, as the client mock does', async () => {
        const admin = await adminClient();
        const eventId = newId();
        await insertEnquiry({ eventId });

        const res = await admin.get(ADMIN_ENQUIRIES_URLS.list).expect(200);

        expect((res.body as Page).items[0]?.event).toEqual({
            id: String(eventId),
            title: '',
            startsAt: null,
            venue: '',
        });
    });

    it('answers 403 to a customer and 401 with no session', async () => {
        const customer = await customerClient();
        const forbidden = await customer.get(ADMIN_ENQUIRIES_URLS.list).expect(403);
        expect(forbidden.body).toEqual({ message: 'Administrators only.' });

        const visitor = sessionClient(app);
        const anonymous = await visitor.get(ADMIN_ENQUIRIES_URLS.list).expect(401);
        expect(anonymous.body).toEqual({ message: 'Sign in required.' });
    });
});

describe('GET /admin/enquiries/:id (the HHE reference)', () => {
    it('answers 200 { enquiry } with the event, the replies as the inbox shows them and no private ids', async () => {
        const event = await insertSkyboxEvent({ title: 'Skybox Night' });
        const admin = await adminClient();
        const doc = await insertEnquiry({
            ref: 'HHE-261206-0007',
            eventId: event._id,
            status: 'replied',
            replies: [
                REPLY,
                { ...REPLY, message: 'Second', sentAt: undefined, deliveryStatus: 'queued' },
            ],
        });

        const res = await admin.get(ADMIN_ENQUIRIES_URLS.byRef(doc.ref)).expect(200);

        expect(Object.keys(res.body as object)).toEqual(['enquiry']);
        const enquiry = (res.body as { enquiry: Record<string, unknown> }).enquiry;
        expect(enquiry).toMatchObject({
            ref: 'HHE-261206-0007',
            eventId: String(event._id),
            status: 'replied',
            name: doc.name,
            email: doc.email,
            event: { id: String(event._id), title: 'Skybox Night', venue: event.venue.label },
            replies: [
                {
                    message: REPLY.message,
                    sentAt: '2026-12-06T04:00:00.000Z',
                    by: 'Hollow Hall Admin',
                    toEmail: 'ana@example.com',
                    deliveryStatus: 'sent',
                },
                { message: 'Second', sentAt: null, deliveryStatus: 'queued' },
            ],
        });
        for (const reply of enquiry.replies as Record<string, unknown>[]) {
            expect(Object.keys(reply).sort()).toEqual(
                ['by', 'deliveryStatus', 'message', 'sentAt', 'toEmail'].sort(),
            );
        }
        expect(JSON.stringify(res.body)).not.toMatch(/userId|adminUserId|"_id"/);
    });

    it('answers 404 { message } for an unknown reference and for text that is not a reference', async () => {
        const admin = await adminClient();
        for (const ref of ['HHE-000000-0000', 'nope', 'HHB-261206-0001', 'HHE-26120-1']) {
            const res = await admin.get(ADMIN_ENQUIRIES_URLS.byRef(ref)).expect(404);
            expect(res.body).toEqual({ message: 'Enquiry not found.' });
        }
    });

    it('answers 403 to a customer, even for their own enquiry, and 401 with no session', async () => {
        const event = await insertSkyboxEvent();
        const doc = await insertEnquiry({ eventId: event._id });
        const customer = await customerClient();
        const forbidden = await customer.get(ADMIN_ENQUIRIES_URLS.byRef(doc.ref)).expect(403);
        expect(forbidden.body).toEqual({ message: 'Administrators only.' });

        const anonymous = await sessionClient(app)
            .get(ADMIN_ENQUIRIES_URLS.byRef(doc.ref))
            .expect(401);
        expect(anonymous.body).toEqual({ message: 'Sign in required.' });
    });
});
