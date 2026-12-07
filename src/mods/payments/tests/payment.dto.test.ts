import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../../shared/errors/AppError.js';
import { toPaymentView } from '../rest/v1/dto/payment.dto.js';
import { parseStartPaymentBody } from '../rest/v1/dto/paymentInput.dto.js';
import { buildPayment } from '../../../tests/fixtures/index.js';
import type { PaymentRecord } from '../db/payment.types.js';

const record = (overrides: Record<string, unknown> = {}): PaymentRecord =>
    buildPayment(overrides as never) as unknown as PaymentRecord;

describe('toPaymentView', () => {
    it('shows pesos and the mock shape, nothing private', () => {
        const view = toPaymentView(record({ amountCentavos: 300_050 }));

        expect(view).toEqual({
            id: expect.any(String),
            method: 'gcash',
            status: 'processing',
            amount: 3000.5,
            ref: expect.stringMatching(/^HHP-/),
        });
        expect(JSON.stringify(view)).not.toMatch(
            /userId|holdId|provider|idempotency|Centavos|verifiedAt/,
        );
    });

    it('failureCode only when failed, bookingRef only when succeeded', () => {
        const failed = toPaymentView(
            record({
                status: 'failed',
                failureCode: 'card_declined',
                bookingRef: 'HHB-261206-0001',
            }),
        );
        const ok = toPaymentView(
            record({ status: 'succeeded', failureCode: 'x', bookingRef: 'HHB-261206-0001' }),
        );

        expect(failed).toMatchObject({ failureCode: 'card_declined' });
        expect(failed).not.toHaveProperty('bookingRef');
        expect(ok).toMatchObject({ bookingRef: 'HHB-261206-0001' });
        expect(ok).not.toHaveProperty('failureCode');
    });
});

describe('parseStartPaymentBody', () => {
    it('keeps the method and the token, ignores newsOptIn and simulate', () => {
        expect(
            parseStartPaymentBody({
                method: 'card',
                token: 'tok_test_1',
                newsOptIn: true,
                simulate: 'fail',
            }),
        ).toEqual({ method: 'card', token: 'tok_test_1' });
        expect(parseStartPaymentBody({ method: 'gcash' })).toEqual({ method: 'gcash' });
    });

    const errorsOf = (body: unknown): Record<string, string> => {
        try {
            parseStartPaymentBody(body);
        } catch (err) {
            return (err as ValidationError).errors ?? {};
        }
        throw new Error('expected a ValidationError');
    };

    it('names the bad field', () => {
        expect(errorsOf({ method: 'cash' })).toEqual({ method: 'Invalid.' });
        expect(errorsOf({})).toHaveProperty('method');
        expect(errorsOf({ method: 'card', token: '' })).toHaveProperty('token');
        expect(errorsOf({ method: 'card', token: '4242 4242' })).toHaveProperty('token');
        expect(errorsOf({ method: 'card', token: 'tok_' + 'a'.repeat(300) })).toHaveProperty(
            'token',
        );
    });

    it('refuses unknown fields by name, without their values', () => {
        const errors = errorsOf({
            method: 'card',
            token: 'tok_1',
            number: '4242424242424242',
            cvc: '123',
        });

        expect(Object.keys(errors).sort()).toEqual(['cvc', 'number']);
        expect(JSON.stringify(errors)).not.toContain('4242');
    });
});
