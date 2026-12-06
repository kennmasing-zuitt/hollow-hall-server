import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { buildBooking } from '../../../tests/fixtures/index.js';
import { BookingModel, QR_SECRET } from '../db/booking.model.js';
import { bookingsRepository } from '../db/repository/index.js';
import { makeQrSecret } from '../service/qrSecret.js';
import { insertEventWithHeld } from '../../holds/tests/holds.helpers.js';
import { bookingDoc, convert } from './bookings.helpers.js';

const ALPHABET = new Set('23456789ABCDEFGHJKMNPQRSTVWXYZ');

describe('qrSecret', () => {
    it('is 6 characters of Crockford base32 (no 0, O, 1, I, L, U)', () => {
        const seen = new Set<string>();
        for (let i = 0; i < 2000; i++) {
            const code = makeQrSecret();
            expect(code).toHaveLength(6);
            expect(code).toMatch(QR_SECRET);
            for (const char of code) expect(ALPHABET.has(char)).toBe(true);
            seen.add(code);
        }
        // 30^6 codes: 2000 draws never repeat in practice
        expect(seen.size).toBeGreaterThan(1990);
        for (const bad of ['0', 'O', '1', 'I', 'L', 'U']) {
            expect([...seen].some((code) => code.includes(bad))).toBe(false);
        }
    });

    it('uses every character of the alphabet', () => {
        const used = new Set<string>();
        for (let i = 0; i < 3000; i++) for (const char of makeQrSecret()) used.add(char);
        expect(used).toEqual(ALPHABET);
    });

    it('is made when the booking is confirmed, and differs for each booking', async () => {
        const first = await insertEventWithHeld();
        const second = await insertEventWithHeld();
        const a = await convert(first.hold);
        const b = await convert(second.hold);

        const codeA = (await bookingDoc(a.ref))?.qrSecret;
        const codeB = (await bookingDoc(b.ref))?.qrSecret;
        expect(codeA).toMatch(QR_SECRET);
        expect(codeB).toMatch(QR_SECRET);
        expect(codeA).not.toBe(codeB);
    });

    it('is not selected by a normal read: only the owner read returns it', async () => {
        const { hold } = await insertEventWithHeld();
        const booking = await convert(hold);
        const code = (await bookingDoc(booking.ref))?.qrSecret as string;

        expect(await BookingModel.findOne({ ref: booking.ref }).lean()).not.toHaveProperty(
            'qrSecret',
        );
        expect(await bookingsRepository.findByRef(booking.ref)).not.toHaveProperty('qrSecret');
        expect(await bookingsRepository.listOwned(hold.userId, { skip: 0, limit: 10 })).toSatisfy(
            (rows: object[]) => rows.length === 1 && rows.every((r) => !('qrSecret' in r)),
        );

        const owned = await bookingsRepository.findOwnedByRefWithSecret(booking.ref, hold.userId);
        expect(owned?.qrSecret).toBe(code);
        // another user does not get it, or the booking
        expect(
            await bookingsRepository.findOwnedByRefWithSecret(
                booking.ref,
                new mongoose.Types.ObjectId(),
            ),
        ).toBeNull();
    });

    it('is set once: an update or a save cannot change it', async () => {
        const doc = new BookingModel(buildBooking({ qrSecret: 'K7M2QX' }));
        await doc.save();

        await BookingModel.updateOne({ _id: doc._id }, { $set: { qrSecret: 'AAAAAA' } });
        expect(
            (await mongoose.connection.collection('bookings').findOne({ _id: doc._id }))?.qrSecret,
        ).toBe('K7M2QX');

        const loaded = await BookingModel.findById(doc._id).select('+qrSecret');
        if (!loaded) throw new Error('missing');
        loaded.qrSecret = 'BBBBBB';
        await loaded.save();
        expect(
            (await mongoose.connection.collection('bookings').findOne({ _id: doc._id }))?.qrSecret,
        ).toBe('K7M2QX');
    });
});
