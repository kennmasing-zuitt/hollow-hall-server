import { connectDB, disconnectDB } from './core/loaders/connectToMongo.js';
import { startServer } from './core/loaders/bootstrap.js';
import gracefulShutdown from './core/loaders/gracefulShutdown.js';
import startExpress from './core/loaders/startExpress.js';
import { checkDatabaseReady } from './core/db/readiness.js';
import { env } from './core/config/env.js';
import { startEventCancelTimer } from './mods/bookings/service/index.js';
import { startHoldExpiryTimer } from './mods/holds/service/index.js';
import { startPaymentReconcileTimer, waitForConfirmations } from './mods/payments/service/index.js';
import { startRefundTimer, waitForRefundSends } from './mods/refunds/service/index.js';
import { enquiriesService } from './mods/enquiries/service/index.js';

const server = await startServer({
    connect: connectDB,
    checkReady: () => checkDatabaseReady(),
    recover: async () => void (await enquiriesService.recoverQueuedReplies()),
    listen: () => startExpress(),
    disconnect: disconnectDB,
    exit: (code) => process.exit(code),
});
if (server) {
    // Hold expiry runs in this process: once at start (recovery after a restart), then on a timer
    const holdExpiry = startHoldExpiryTimer({
        intervalMs: env.HOLD_EXPIRY_INTERVAL_SECONDS * 1000,
    });
    // Payment reconcile (EBS-63): settles attempts the client no longer polls, ends stuck ones
    const paymentReconcile = startPaymentReconcileTimer({
        intervalMs: env.PAYMENT_RECONCILE_INTERVAL_SECONDS * 1000,
    });
    // Refund reconcile (EBS-65): sends refund intents, reads back pending ones, recovers after a restart
    const refundReconcile = startRefundTimer({
        intervalMs: env.PAYMENT_RECONCILE_INTERVAL_SECONDS * 1000,
    });
    // Event cancel (EBS-67): finishes the holds and bookings of a cancelled event that a restart or
    // a failure left behind. The data is the work list, so no new setting is needed.
    const eventCancelResume = startEventCancelTimer({
        intervalMs: env.PAYMENT_RECONCILE_INTERVAL_SECONDS * 1000,
    });
    gracefulShutdown(server, async () => {
        await Promise.all([
            holdExpiry.stop(),
            paymentReconcile.stop(),
            refundReconcile.stop(),
            eventCancelResume.stop(),
        ]);
        await waitForRefundSends();
        // Confirmation e-mails started after a payment settled finish before MongoDB closes
        await waitForConfirmations();
    });
}
