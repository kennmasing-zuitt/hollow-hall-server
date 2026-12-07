import { describe, expect, it } from 'vitest';
import { seedPaidBooking } from '../../../tests/fixtures/index.js';
import { app, csrfAgent } from '../../auth/tests/auth.helpers.js';
import {
    ADMIN_REFUNDS_URLS,
    adminClient,
    customerClient,
    refundCase,
    useRefundKit,
    type RefundPageBody,
} from './refunds.helpers.js';

const kit = useRefundKit();
const HOUR = 60 * 60 * 1000;
const at = (hoursAgo: number): Date => new Date(Date.now() - hoursAgo * HOUR);
const refs = (body: unknown): string[] => (body as RefundPageBody).items.map((i) => i.ref);

describe('GET /admin/refunds', () => {
    it('lists newest refund update first, 12 a page, with counts and the mock row shape', async () => {
        const admin = await adminClient();
        const cases = [];
        for (let i = 0; i < 13; i += 1) {
            cases.push(
                await refundCase(kit, {
                    status: (['pending', 'refunded', 'failed'] as const)[i % 3],
                    updatedAt: at(40 - i),
                }),
            );
        }

        const first = (await admin.get(ADMIN_REFUNDS_URLS.list).expect(200)).body as RefundPageBody;
        const second = (await admin.get(`${ADMIN_REFUNDS_URLS.list}?page=2`).expect(200))
            .body as RefundPageBody;

        expect(Object.keys(first).sort()).toEqual(
            ['counts', 'items', 'page', 'pageSize', 'total', 'totalPages'].sort(),
        );
        expect(first).toMatchObject({
            page: 1,
            pageSize: 12,
            total: 13,
            totalPages: 2,
            counts: { all: 13, pending: 5, refunded: 4, failed: 4 },
        });
        expect(first.items).toHaveLength(12);
        expect(first.items[0]?.ref).toBe(cases[12]?.ref);
        expect(second.items.map((i) => i.ref)).toEqual([cases[0]?.ref]);
        const row = first.items[0];
        expect(Object.keys(row ?? {}).sort()).toEqual(
            [
                'amount',
                'attempts',
                'event',
                'name',
                'paid',
                'reason',
                'ref',
                'status',
                'updatedAt',
            ].sort(),
        );
        expect(row).toMatchObject({
            name: cases[12]?.booking.name,
            event: { id: String(cases[12]?.event._id), title: cases[12]?.event.title },
            amount: 3000,
            paid: 3000,
            reason: 'buyer_cancel',
            attempts: 1,
        });
        expect(Date.parse(row?.updatedAt ?? '')).not.toBeNaN();
    });

    it('filters by status; the counts still cover every refund', async () => {
        const admin = await adminClient();
        await refundCase(kit, { status: 'failed' });
        await refundCase(kit, { status: 'pending' });
        await refundCase(kit, { status: 'refunded' });

        const body = (await admin.get(`${ADMIN_REFUNDS_URL}?status=failed&page=1`).expect(200))
            .body as RefundPageBody;

        expect(body.items.map((i) => i.status)).toEqual(['failed']);
        expect(body.total).toBe(1);
        expect(body.counts).toEqual({ all: 3, pending: 1, refunded: 1, failed: 1 });
    });

    it('treats empty filters as not set (the client sends them all)', async () => {
        const admin = await adminClient();
        await refundCase(kit);

        const body = (await admin.get(`${ADMIN_REFUNDS_URL}?status=&page=`).expect(200))
            .body as RefundPageBody;

        expect(body.total).toBe(1);
    });

    it('breaks a tie of equal times by the larger reference first', async () => {
        const admin = await adminClient();
        const same = at(2);
        const a = await refundCase(kit, { updatedAt: same });
        const b = await refundCase(kit, { updatedAt: same });
        const c = await refundCase(kit, { updatedAt: same });

        const body = (await admin.get(ADMIN_REFUNDS_URLS.list).expect(200)).body;

        expect(refs(body)).toEqual([a.ref, b.ref, c.ref].sort().reverse());
    });

    it('gives the last page for a page past the end, and an empty list when there is none', async () => {
        const admin = await adminClient();
        const empty = (await admin.get(`${ADMIN_REFUNDS_URL}?page=5`).expect(200))
            .body as RefundPageBody;
        expect(empty).toMatchObject({
            items: [],
            page: 1,
            total: 0,
            totalPages: 1,
            counts: { all: 0, pending: 0, refunded: 0, failed: 0 },
        });

        await refundCase(kit);
        const last = (await admin.get(`${ADMIN_REFUNDS_URL}?page=9`).expect(200))
            .body as RefundPageBody;
        expect(last.page).toBe(1);
        expect(last.items).toHaveLength(1);
    });

    it('leaves out bookings without a refund', async () => {
        const admin = await adminClient();
        await seedPaidBooking();
        await refundCase(kit);

        const body = (await admin.get(ADMIN_REFUNDS_URLS.list).expect(200)).body as RefundPageBody;

        expect(body.total).toBe(1);
        expect(body.counts.all).toBe(1);
    });

    it('never shows a provider id, key, payment id, e-mail or ticket code', async () => {
        const admin = await adminClient();
        const c = await refundCase(kit, {
            providerRefundId: 're_secret_sentinel',
            idempotencyKey: 'refund-key-sentinel',
        });

        const text = JSON.stringify((await admin.get(ADMIN_REFUNDS_URLS.list).expect(200)).body);

        for (const hidden of [
            're_secret_sentinel',
            'refund-key-sentinel',
            String(c.payment._id),
            c.payment.providerPaymentId ?? 'x',
            c.booking.email,
            c.booking.qrSecret,
            'qrSecret',
            'idempotencyKey',
            'providerRefundId',
            'paymentId',
            'userId',
        ]) {
            expect(text).not.toContain(hidden);
        }
    });

    it('answers 422 for a status that does not exist and for a bad page', async () => {
        const admin = await adminClient();

        const status = await admin.get(`${ADMIN_REFUNDS_URL}?status=bogus`).expect(422);
        expect(status.body).toMatchObject({ errors: { status: expect.any(String) } });
        await admin.get(`${ADMIN_REFUNDS_URL}?page=0`).expect(422);
        await admin.get(`${ADMIN_REFUNDS_URL}?page=abc`).expect(422);
        await admin.get(`${ADMIN_REFUNDS_URL}?page=1.5`).expect(422);
    });

    it('is for administrators: 401 signed out, 403 for a customer', async () => {
        await refundCase(kit);

        await (await csrfAgent(app)).get(ADMIN_REFUNDS_URLS.list).expect(401);
        await (await customerClient()).get(ADMIN_REFUNDS_URLS.list).expect(403);
    });
});

const ADMIN_REFUNDS_URL = ADMIN_REFUNDS_URLS.list;
