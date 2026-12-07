import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMailTransport, createSmtpTransport } from '../../email/index.js';
import { catcherConfig } from '../../email/tests/fixtures.js';
import { startMailCatcher, type MailCatcher } from '../../email/tests/mailCatcher.js';
import { waitForConfirmations } from '../service/index.js';
import { setPaymentProvider } from '../provider/selectProvider.js';
import { FakePaymentProvider } from '../provider/fakeProvider.js';
import { setPollInterval } from '../service/getPayment.js';
import { clearMethodCache } from '../service/provider.js';
import { paymentsService } from '../service/index.js';
import {
    bookingDocs,
    checkout,
    createdHold,
    withLines,
    paymentDoc,
    paymentOfBody,
    readPayment,
    startedPayment,
} from './payments.helpers.js';

let catcher: MailCatcher | null = null;
const fake = new FakePaymentProvider();

beforeEach(() => {
    catcher = null;
    setPaymentProvider(fake);
    setPollInterval(0);
    clearMethodCache();
});
afterEach(async () => {
    await waitForConfirmations();
    setPaymentProvider(null);
    setMailTransport(null);
    setPollInterval(5_000);
    await catcher?.stop();
});

async function useCatcher(options?: Parameters<typeof startMailCatcher>[0]): Promise<MailCatcher> {
    catcher = await startMailCatcher(options);
    setMailTransport(createSmtpTransport(catcherConfig(catcher.port)));
    return catcher;
}

const bookingEmail = async (): Promise<Record<string, unknown>> => {
    const [booking] = await bookingDocs();
    return (booking as { confirmationEmail: Record<string, unknown> }).confirmationEmail;
};

describe('the booking confirmation e-mail (AC1, AC2)', () => {
    it('sends one e-mail after the commit: ref, event, every line, total and a ticket link, no QR', async () => {
        const mail = await useCatcher();
        const c = await checkout(2);
        // a second tier line: VIP 1
        const hold = await createdHold(
            c.buyer.client,
            withLines(c.event, [
                { tierId: 'ga', qty: 2 },
                { tierId: 'vip', qty: 1 },
            ]),
        );
        const started = await startedPayment({ buyer: c.buyer, hold });

        const { bookingRef } = paymentOfBody(
            await readPayment(c.buyer.client, started.id).expect(200),
        );
        await waitForConfirmations();

        expect(mail.messages).toHaveLength(1);
        const [message] = mail.messages;
        expect(message?.to).toEqual([expect.stringMatching(/^holder-\d+@example\.com$/)]);
        expect(message?.subject).toContain(String(bookingRef));
        const text = message?.text ?? '';
        expect(text).toContain(String(bookingRef));
        expect(text).toContain('Hollow Hall Live');
        expect(text).toContain('2 x General Admission');
        expect(text).toContain('1 x VIP');
        expect(text).toContain('₱7,500.00');
        expect(text).toContain(`/bookings/${String(bookingRef)}`);
        const [booking] = await bookingDocs();
        expect(text).not.toMatch(/HHB1:/);
        expect(text).not.toContain(String(booking?.qrSecret));
    });

    it('records queued -> sent with sentAt after the SMTP server accepted it', async () => {
        await useCatcher();
        const c = await checkout();
        const started = await startedPayment(c);
        await readPayment(c.buyer.client, started.id).expect(200);
        // right after the commit the e-mail is queued or already sent; never failed
        await waitForConfirmations();

        expect(await bookingEmail()).toMatchObject({ status: 'sent' });
        expect((await bookingEmail()).sentAt).toBeInstanceOf(Date);
    });

    it('a refused e-mail never reverses or blocks the booking: failed, sentAt null', async () => {
        await useCatcher({ rejectDataWith: 'mailbox refused' });
        const c = await checkout();
        const started = await startedPayment(c);

        const payment = paymentOfBody(await readPayment(c.buyer.client, started.id).expect(200));
        await waitForConfirmations();

        expect(payment.status).toBe('succeeded');
        expect(await bookingDocs()).toHaveLength(1);
        expect((await bookingDocs())[0]?.status).toBe('confirmed');
        expect(await bookingEmail()).toMatchObject({ status: 'failed', sentAt: null });
    });

    it('does not wait for the SMTP server before the answer', async () => {
        await useCatcher({ acceptDelayMs: 800 });
        const c = await checkout();
        const started = await startedPayment(c);

        const begun = Date.now();
        const res = await readPayment(c.buyer.client, started.id).expect(200);
        const took = Date.now() - begun;

        expect(paymentOfBody(res).status).toBe('succeeded');
        expect(took).toBeLessThan(700);
        expect((await bookingEmail()).status).toBe('queued');
        await waitForConfirmations();
        expect((await bookingEmail()).status).toBe('sent');
    });

    it('a replay and competing settles send no second e-mail', async () => {
        const mail = await useCatcher({ acceptDelayMs: 100 });
        const c = await checkout();
        const started = await startedPayment(c);
        const row = await paymentDoc(started.id);
        const observed = {
            id: String(row?.providerPaymentId),
            status: 'succeeded' as const,
            amountCentavos: 300_000,
            currency: 'PHP',
            eventId: 'evt-1',
        };

        await Promise.all([
            paymentsService.settleFromProvider(started.id, observed),
            paymentsService.settleFromProvider(started.id, observed),
            readPayment(c.buyer.client, started.id),
        ]);
        await paymentsService.settleFromProvider(started.id, observed);
        await readPayment(c.buyer.client, started.id).expect(200);
        await waitForConfirmations();

        expect(mail.messages).toHaveLength(1);
    });
});
