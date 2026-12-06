import { describe, expect, it } from 'vitest';
import {
    TRANSITIONS,
    allowedFrom,
    assertTransition,
    canTransition,
    IllegalTransitionError,
    type LifecycleKind,
} from '../lifecycle/transitions.js';

describe('lifecycle transitions', () => {
    it.each<[LifecycleKind, string, string]>([
        ['hold', 'active', 'expired'],
        ['hold', 'active', 'released'],
        ['hold', 'active', 'paid'],
        ['booking', 'pending', 'confirmed'],
        ['booking', 'pending', 'failed'],
        ['booking', 'confirmed', 'cancelled'],
        ['payment', 'processing', 'succeeded'],
        ['payment', 'processing', 'failed'],
        ['refund', 'pending', 'refunded'],
        ['refund', 'pending', 'failed'],
        ['refund', 'failed', 'pending'],
        ['confirmationEmail', 'queued', 'sent'],
        ['confirmationEmail', 'queued', 'failed'],
        ['confirmationEmail', 'failed', 'queued'],
    ])('allows %s %s -> %s', (kind, from, to) => {
        expect(canTransition(kind, from, to)).toBe(true);
        expect(() => assertTransition(kind, from, to)).not.toThrow();
    });

    it.each<[LifecycleKind, string, string]>([
        // an ended hold never comes back, and a paid hold never expires
        ['hold', 'expired', 'active'],
        ['hold', 'released', 'active'],
        ['hold', 'paid', 'expired'],
        ['hold', 'paid', 'released'],
        ['hold', 'expired', 'paid'],
        ['hold', 'active', 'active'],
        // a booking is confirmed or failed from pending only; a cancelled one stays cancelled
        ['booking', 'failed', 'confirmed'],
        ['booking', 'cancelled', 'confirmed'],
        ['booking', 'pending', 'cancelled'],
        ['booking', 'confirmed', 'pending'],
        // a payment answer is final
        ['payment', 'succeeded', 'failed'],
        ['payment', 'failed', 'succeeded'],
        ['payment', 'succeeded', 'processing'],
        // a refunded refund is final
        ['refund', 'refunded', 'pending'],
        ['refund', 'refunded', 'failed'],
        ['refund', 'pending', 'pending'],
        // a sent e-mail is never queued again
        ['confirmationEmail', 'sent', 'queued'],
        ['confirmationEmail', 'sent', 'failed'],
        ['confirmationEmail', 'failed', 'sent'],
        // unknown statuses
        ['hold', 'nonsense', 'paid'],
    ])('refuses %s %s -> %s', (kind, from, to) => {
        expect(canTransition(kind, from, to)).toBe(false);
        expect(() => assertTransition(kind, from, to)).toThrow(IllegalTransitionError);
    });

    it('has no timer edge into payment succeeded or booking confirmed from a hold status', () => {
        expect(allowedFrom('payment', 'succeeded')).toEqual(['processing']);
        expect(allowedFrom('booking', 'confirmed')).toEqual(['pending']);
    });

    it('lists the statuses a conditional write may start from', () => {
        expect(allowedFrom('hold', 'paid')).toEqual(['active']);
        expect(allowedFrom('hold', 'expired')).toEqual(['active']);
        expect(allowedFrom('refund', 'pending')).toEqual(['failed']);
        expect(() => allowedFrom('hold', 'active')).toThrow(IllegalTransitionError);
    });

    it('has a row for every status of every lifecycle', () => {
        for (const table of Object.values(TRANSITIONS)) {
            const known = new Set(Object.keys(table));
            for (const targets of Object.values(table)) {
                for (const target of targets) expect(known.has(target)).toBe(true);
            }
        }
    });
});
