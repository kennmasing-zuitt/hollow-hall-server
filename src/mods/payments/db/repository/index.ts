import { findByUserKey, findById, findOwned, findProcessingByHold } from './findPayment.js';
import { findStaleProcessing } from './findStaleProcessing.js';
import { insertPayment } from './insertPayment.js';
import { setProviderRef } from './setProviderRef.js';
import { noteProviderEvent, setBookingRef, settlePayment } from './settlePayment.js';

export type { NewPayment } from './insertPayment.js';
export type { Settlement } from './settlePayment.js';

export const paymentsRepository = {
    findById,
    findByUserKey,
    findOwned,
    findProcessingByHold,
    findStaleProcessing,
    insertPayment,
    noteProviderEvent,
    setBookingRef,
    setProviderRef,
    settlePayment,
};
