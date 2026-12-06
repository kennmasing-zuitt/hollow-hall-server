// Test-only module: bookings has no routes yet (EBS-63, EBS-64 add them), so the log-safety test
// mounts two throwaway GET routes that run the real service, repository and DTO code.
import { Router } from 'express';
import mongoose from 'mongoose';
import { withTransaction } from '../../../core/db/withTransaction.js';
import type { AppModule } from '../../../shared/shared.types.js';
import { mods } from '../../index.js';
import { bookingsRepository } from '../db/repository/index.js';
import { toBookingDetail } from '../rest/v1/dto/booking.dto.js';
import { bookingsService } from '../service/index.js';
import { payment } from './bookings.helpers.js';

const router = Router();

router.get('/convert/:holdId/:paymentId', async (req, res) => {
    const { holdId, paymentId } = req.params as { holdId: string; paymentId: string };
    const booking = await withTransaction((session) =>
        bookingsService.convertHold(
            { holdId, paymentId: new mongoose.Types.ObjectId(paymentId), payment: payment() },
            session,
        ),
    );
    res.json({ ref: booking.ref });
});

router.get('/read/:ref/:userId', async (req, res) => {
    const { ref, userId } = req.params as { ref: string; userId: string };
    const booking = await bookingsRepository.findOwnedByRefWithSecret(ref, userId);
    res.json(booking ? toBookingDetail(booking, userId) : { message: 'not found' });
});

router.get('/crash/:text', (req) => {
    throw new Error(`crash ${String(req.params.text)}`);
});

export const TEST_BOOKINGS = '/api/v1/test-bookings';
export const testBookingsModule: AppModule = {
    name: 'test-bookings',
    basePath: '/test-bookings',
    routers: { v1: router },
};
export const modsWithTestBookings: AppModule[] = [...mods, testBookingsModule];
