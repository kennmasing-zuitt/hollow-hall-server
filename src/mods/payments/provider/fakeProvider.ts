import { randomUUID } from 'node:crypto';
import type { PaymentMethod } from '../db/payment.types.js';
import {
    ProviderRejectedError,
    ProviderUnavailableError,
    type CreatePaymentInput,
    type PaymentProvider,
    type ProviderPayment,
    type ProviderRefund,
    type ProviderStatus,
    type RefundInput,
} from './provider.types.js';

// A local double of the provider, for development, tests and `npm run verify`. It charges nobody.
// The token picks the outcome the way the client mock does (`simulate` is never read):
//   tok_test_declined_*   -> failed, card_declined       tok_test_nofunds_* -> failed, insufficient_funds
//   tok_test_pending_*    -> stays processing until `resolve()`   tok_test_ok_* or any other tok_ -> succeeded
//   a card without a `tok_` or `pm_` token -> refused (ProviderRejectedError)
// An e-wallet (gcash, maya) succeeds on the first read. The answer to a read comes on the first
// `retrieve` (create returns `processing`), so the service must read before it trusts anything.

interface Stored {
    payment: ProviderPayment;
    outcome: 'succeeded' | 'failed' | 'pending';
    failureCode?: string;
    reads: number;
}

export interface FakeProviderOptions {
    methods?: PaymentMethod[];
    // Runs inside createPayment before it answers (a test asserts the payment row exists)
    onCreate?: (input: CreatePaymentInput) => void | Promise<void>;
}

export class FakePaymentProvider implements PaymentProvider {
    readonly name = 'fake';
    readonly testMode = true;
    methods: PaymentMethod[];
    onCreate?: FakeProviderOptions['onCreate'];
    private readonly byId = new Map<string, Stored>();
    private readonly byKey = new Map<string, string>();
    private readonly failNext: { op: string; times: number; error?: Error }[] = [];
    readonly calls: { op: string; arg?: unknown }[] = [];
    // Every distinct refund the provider made (one per idempotency key), with its status now
    readonly refunds: ProviderRefund[] = [];
    private readonly refundByKey = new Map<string, ProviderRefund>();
    private readonly refundById = new Map<string, ProviderRefund>();
    private readonly lostAnswers: number[] = [];
    private readonly failRefunds: number[] = [];
    // true: a new refund stays `pending` until `resolveRefund()` (a provider that settles later)
    pendingRefunds = false;
    // Answer reads with this amount (a tampered or mismatching provider answer)
    amountOverride?: number;
    // false: findByKey finds nothing, as PayMongo cannot search by our key
    searchable = true;
    // true: a payment still waiting reads as never attached (PayMongo, attach never took effect)
    unattached = false;

    constructor(options: FakeProviderOptions = {}) {
        this.methods = options.methods ?? ['gcash', 'maya', 'card'];
        this.onCreate = options.onCreate;
    }

    // Makes the next `times` calls of `op` throw ProviderUnavailableError (a timeout), or `error`.
    // `attach` fails inside createPayment AFTER the payment exists and its id went to `onIntent`:
    // the buyer may have been charged and the answer is lost.
    failNextCalls(
        op:
            | 'capabilities'
            | 'createPayment'
            | 'attach'
            | 'retrieve'
            | 'cancel'
            | 'refund'
            | 'retrieveRefund',
        times = 1,
        error?: Error,
    ): void {
        this.failNext.push({ op, times, error });
    }

    // Decides the outcome of a payment that is waiting (`tok_test_pending_*`)
    resolve(
        providerPaymentId: string,
        outcome: 'succeeded' | 'failed',
        failureCode?: string,
    ): void {
        const stored = this.must(providerPaymentId);
        stored.outcome = outcome;
        stored.failureCode = failureCode;
    }

    // For tests that seed a payment straight into the database: makes the provider know a payment
    // that succeeded, so it can be refunded
    adopt(providerPaymentId: string, amountCentavos: number): void {
        this.byId.set(providerPaymentId, {
            payment: {
                id: providerPaymentId,
                status: 'succeeded',
                amountCentavos,
                currency: 'PHP',
                eventId: `${providerPaymentId}:adopted`,
            },
            outcome: 'succeeded',
            reads: 0,
        });
    }

    // The next `times` new refunds are accepted and then reported `failed` (a bank that returns it)
    failNextRefund(times = 1): void {
        this.failRefunds.push(times);
    }

    // The next `times` refund calls are APPLIED and then fail with a timeout: the answer is lost,
    // so the caller cannot tell whether the money moved (the same key must not refund twice)
    loseNextRefundAnswers(times = 1): void {
        this.lostAnswers.push(times);
    }

    // Decides a refund that is waiting (`pendingRefunds`)
    resolveRefund(providerRefundId: string, outcome: 'succeeded' | 'failed'): void {
        const refund = this.refundById.get(providerRefundId);
        if (!refund) throw new Error(`Unknown fake refund ${providerRefundId}`);
        refund.status = outcome;
        if (outcome === 'failed') refund.failureCode = 'refund_failed';
    }

    // Makes the next createPayment refuse the request for good (nothing is charged)
    rejectNext(failureCode: string): void {
        this.rejectCodes.push(failureCode);
    }

    private readonly rejectCodes: string[] = [];

    private maybeFail(op: string): void {
        const rule = this.failNext.find((r) => r.op === op && r.times > 0);
        if (rule) {
            rule.times -= 1;
            throw rule.error ?? new ProviderUnavailableError('fake timeout');
        }
    }

    private must(id: string): Stored {
        const stored = this.byId.get(id);
        if (!stored) throw new ProviderUnavailableError('unknown payment');
        return stored;
    }

    private view(stored: Stored, status: ProviderStatus): ProviderPayment {
        const { payment } = stored;
        return {
            ...payment,
            status,
            eventId: `${payment.id}:${status}:${stored.reads}`,
            amountCentavos: this.amountOverride ?? payment.amountCentavos,
            ...(status === 'failed' ? { failureCode: stored.failureCode ?? 'payment_failed' } : {}),
            ...(this.unattached && status === 'processing' ? { unattached: true } : {}),
        };
    }

    async capabilities(): Promise<PaymentMethod[]> {
        this.calls.push({ op: 'capabilities' });
        this.maybeFail('capabilities');
        return [...this.methods];
    }

    async createPayment(input: CreatePaymentInput): Promise<ProviderPayment> {
        this.calls.push({ op: 'createPayment', arg: input });
        this.maybeFail('createPayment');
        await this.onCreate?.(input);
        const rejected = this.rejectCodes.shift();
        if (rejected) throw new ProviderRejectedError(rejected);
        const known = this.byKey.get(input.idempotencyKey);
        if (known) return this.view(this.must(known), 'processing');

        let outcome: Stored['outcome'] = 'succeeded';
        let failureCode: string | undefined;
        if (input.method === 'card') {
            const token = input.token ?? '';
            if (!/^(tok|pm)_/.test(token)) throw new ProviderRejectedError('invalid_token');
            if (token.startsWith('tok_test_declined_'))
                [outcome, failureCode] = ['failed', 'card_declined'];
            else if (token.startsWith('tok_test_nofunds_'))
                [outcome, failureCode] = ['failed', 'insufficient_funds'];
            else if (token.startsWith('tok_test_pending_')) outcome = 'pending';
        }
        const id = `pay_fake_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
        const stored: Stored = {
            payment: {
                id,
                status: 'processing',
                amountCentavos: input.amountCentavos,
                currency: input.currency,
                eventId: `${id}:created`,
                statementDescriptor: 'HOLLOW HALL TEST',
                ...(input.method === 'card'
                    ? {}
                    : { redirectUrl: `https://fake-pay.invalid/approve/${id}` }),
            },
            outcome,
            failureCode,
            reads: 0,
        };
        this.byId.set(id, stored);
        this.byKey.set(input.idempotencyKey, id);
        await input.onIntent?.(id);
        this.maybeFail('attach');
        return { ...this.view(stored, 'processing'), redirectUrl: stored.payment.redirectUrl };
    }

    async retrieve(providerPaymentId: string): Promise<ProviderPayment> {
        this.calls.push({ op: 'retrieve', arg: providerPaymentId });
        this.maybeFail('retrieve');
        const stored = this.must(providerPaymentId);
        stored.reads += 1;
        return this.view(stored, stored.outcome === 'pending' ? 'processing' : stored.outcome);
    }

    async findByKey(idempotencyKey: string): Promise<ProviderPayment | null> {
        this.calls.push({ op: 'findByKey', arg: idempotencyKey });
        if (!this.searchable) return null;
        const id = this.byKey.get(idempotencyKey);
        return id ? this.retrieve(id) : null;
    }

    async cancel(providerPaymentId: string): Promise<ProviderPayment> {
        this.calls.push({ op: 'cancel', arg: providerPaymentId });
        this.maybeFail('cancel');
        const stored = this.must(providerPaymentId);
        // A payment that already succeeded cannot be cancelled: the answer says so
        if (stored.outcome === 'pending') {
            stored.outcome = 'failed';
            stored.failureCode = 'cancelled';
        }
        return this.retrieve(providerPaymentId);
    }

    async refund(input: RefundInput): Promise<ProviderRefund> {
        this.calls.push({ op: 'refund', arg: input });
        this.maybeFail('refund');
        // The same idempotency key is the same refund, however often it is sent
        const known = this.refundByKey.get(input.idempotencyKey);
        if (known) return this.answerRefund(known);
        const stored = this.must(input.providerPaymentId);
        if (
            stored.outcome !== 'succeeded' ||
            input.amountCentavos > stored.payment.amountCentavos
        ) {
            throw new ProviderRejectedError('refund_refused');
        }
        const failing = this.takeCount(this.failRefunds);
        const refund: ProviderRefund = {
            id: `re_fake_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
            status: failing ? 'failed' : this.pendingRefunds ? 'pending' : 'succeeded',
            amountCentavos: input.amountCentavos,
            ...(failing ? { failureCode: 'refund_failed' } : {}),
        };
        this.refunds.push(refund);
        this.refundByKey.set(input.idempotencyKey, refund);
        this.refundById.set(refund.id, refund);
        return this.answerRefund(refund);
    }

    async retrieveRefund(providerRefundId: string): Promise<ProviderRefund> {
        this.calls.push({ op: 'retrieveRefund', arg: providerRefundId });
        this.maybeFail('retrieveRefund');
        const refund = this.refundById.get(providerRefundId);
        if (!refund) throw new ProviderUnavailableError('unknown refund');
        return { ...refund };
    }

    // The answer to a send: lost (after the refund was made) when a test asked for it
    private answerRefund(refund: ProviderRefund): ProviderRefund {
        if (this.takeCount(this.lostAnswers)) throw new ProviderUnavailableError('fake timeout');
        return { ...refund };
    }

    private takeCount(counts: number[]): boolean {
        const index = counts.findIndex((n) => n > 0);
        if (index < 0) return false;
        counts[index] = (counts[index] ?? 1) - 1;
        return true;
    }
}
