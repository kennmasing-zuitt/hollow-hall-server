import { randomUUID } from 'node:crypto';
import { allocateRef } from '../../../core/db/counters/allocateRef.js';
import { withTransaction, type Session } from '../../../core/db/withTransaction.js';
import { logger } from '../../../core/logger.js';
import { safeError } from '../../../core/logging/safeError.js';
import { NotFoundError, ValidationError } from '../../../shared/errors/AppError.js';
import { orderProblems } from '../../../shared/orders.js';
import type { HoldRecord } from '../../holds/db/hold.types.js';
import { eventsService } from '../../events/service/index.js';
import { HoldEndedError, holdsService } from '../../holds/service/index.js';
import type { PaymentMethod, PaymentRecord } from '../db/payment.types.js';
import { paymentsRepository } from '../db/repository/index.js';
import { ProviderRejectedError } from '../provider/provider.types.js';
import {
    HoldPaidError,
    IdempotencyKeyReusedError,
    PaymentInProgressError,
    ProviderIdNotSavedError,
} from './errors.js';
import { availableMethods, requireProvider } from './provider.js';
import { failProcessing } from './settlePayment.js';

export interface StartPaymentInput {
    method: PaymentMethod;
    // Card only: the provider's one-time token. Never stored, never logged.
    token?: string;
}

export interface StartedPayment {
    payment: PaymentRecord;
    // false when an Idempotency-Key found the attempt this user already made
    created: boolean;
    // E-wallets: where the buyer approves the payment (not stored: only the start answer has it)
    redirectUrl?: string;
}

// What must hold before an attempt is saved. Used twice: for a quick answer, and again inside the
// transaction that saves the attempt (the hold may have changed in between).
function assertPayable(hold: HoldRecord, now: Date): void {
    if (hold.status === 'paid') throw new HoldPaidError();
    holdsService.assertCheckoutOpen(hold, now);
    // 1 to 6 tickets in total, whole centavos, a total that equals the lines: checked again here,
    // so a hold changed outside the API cannot be charged
    const [problem] = orderProblems(hold.items, hold.qty, hold.totalCentavos);
    if (problem) throw new ValidationError({ qty: problem[1] }, problem[1]);
}

// A payment cannot start for a cancelled event (EBS-67): the hold is as good as ended (410). Read
// inside the attempt's transaction too, where it conflicts with a cancel that commits meanwhile.
async function assertEventOpen(hold: HoldRecord, session?: Session): Promise<void> {
    if ((await eventsService.isCancelled(hold.eventId, session)) !== false) {
        throw new HoldEndedError();
    }
}

const isDuplicateKey = (err: unknown): boolean =>
    (err as { code?: unknown } | null)?.code === 11000;

// POST /holds/:id/payments. The attempt is saved BEFORE the provider is called (short transaction
// 1: owned, active, before `expiresAt`, 1-6 tickets, amount from the hold, no attempt in flight,
// the hold written so an expiry that commits first makes this one run again), then the provider
// is called with no transaction open, then the provider's id is saved. The answer is always the
// saved attempt as `processing` (or `failed` when the provider refused the request): only a
// verified provider read settles it (settleFromProvider). A provider that does not answer leaves
// the attempt `processing` for the reconcile scan.
export async function startPayment(
    userId: string,
    holdId: string,
    input: StartPaymentInput,
    idempotencyKey?: string,
    now: Date = new Date(),
): Promise<StartedPayment> {
    const hold = await holdsService.findOwnedHold(holdId, userId);
    if (!hold) throw new NotFoundError('Hold not found.');

    if (idempotencyKey) {
        const known = await paymentsRepository.findByUserKey(userId, idempotencyKey);
        if (known) {
            if (String(known.holdId) !== holdId) throw new IdempotencyKeyReusedError();
            return { payment: known, created: false };
        }
    }

    assertPayable(hold, now);
    await assertEventOpen(hold);
    if (await paymentsRepository.findProcessingByHold(hold._id)) throw new PaymentInProgressError();

    const provider = requireProvider();
    if (!(await availableMethods(provider)).includes(input.method)) {
        throw new ValidationError({ method: 'Invalid.' }, 'That way to pay is not available.');
    }
    if (input.method === 'card' && !input.token) {
        throw new ValidationError({ token: 'Required.' }, 'Card details are missing.');
    }

    let saved: PaymentRecord;
    try {
        saved = await withTransaction(async (session) => {
            const current = await holdsService.findOwnedHold(holdId, userId, session);
            if (!current) throw new NotFoundError('Hold not found.');
            assertPayable(current, now);
            await assertEventOpen(current, session);
            if (await paymentsRepository.findProcessingByHold(current._id, session)) {
                throw new PaymentInProgressError();
            }
            await holdsService.touchActive(current._id, session, now);
            return paymentsRepository.insertPayment(
                {
                    holdId: current._id,
                    userId: current.userId,
                    method: input.method,
                    amountCentavos: current.totalCentavos,
                    currency: current.currency,
                    ref: await allocateRef('HHP', session, now),
                    provider: provider.name,
                    idempotencyKey: idempotencyKey ?? randomUUID(),
                },
                session,
            );
        });
    } catch (err) {
        // Two starts at once: the unique indexes let one in. A repeated key finds its attempt.
        if (!isDuplicateKey(err)) throw err;
        const known = idempotencyKey
            ? await paymentsRepository.findByUserKey(userId, idempotencyKey)
            : null;
        if (known && String(known.holdId) === holdId) return { payment: known, created: false };
        throw new PaymentInProgressError();
    }

    // No transaction is open from here on
    let redirectUrl: string | undefined;
    try {
        const provided = await provider.createPayment({
            attemptId: String(saved._id),
            idempotencyKey: saved.idempotencyKey,
            amountCentavos: saved.amountCentavos,
            currency: saved.currency,
            method: saved.method,
            ...(input.method === 'card' ? { token: input.token } : {}),
            reference: saved.ref,
            description: `Hollow Hall tickets: ${hold.event.title}`,
            // Saved before the provider can charge: if the answer is lost after that, reconcile
            // still reads this payment. A save that fails or matches nothing (the attempt is no
            // longer `processing`, or already has an id) stops the provider before it charges.
            onIntent: async (providerPaymentId) => {
                if (!(await paymentsRepository.setProviderRef(saved._id, providerPaymentId))) {
                    throw new ProviderIdNotSavedError();
                }
            },
        });
        redirectUrl = provided.redirectUrl;
        await paymentsRepository.setProviderRef(saved._id, provided.id);
    } catch (err) {
        if (err instanceof ProviderRejectedError) {
            // The provider refused the request itself: nothing was charged
            await failProcessing(String(saved._id), err.failureCode, now);
            if (err.failureCode === 'amount_too_small') {
                throw new ValidationError(
                    { amount: 'Below the smallest amount the payment provider accepts.' },
                    'The total is below the smallest amount the payment provider accepts.',
                );
            }
        } else {
            // Unknown outcome (no answer, an error): the attempt stays `processing` and the
            // reconcile scan asks the provider. Only the error's name and frames are logged.
            logger.warn('Payment provider call did not complete', {
                paymentId: String(saved._id),
                error: safeError(err),
            });
        }
    }
    const latest = (await paymentsRepository.findById(saved._id)) ?? saved;
    return { payment: latest, created: true, ...(redirectUrl ? { redirectUrl } : {}) };
}
