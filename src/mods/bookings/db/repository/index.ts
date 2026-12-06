import { findByRef, findOwnedByRefWithSecret } from './findBooking.js';
import { insertBooking } from './insertBooking.js';
import { listOwned } from './listOwned.js';
import { setConfirmationEmail } from './setConfirmationEmail.js';

export type { NewBooking } from './insertBooking.js';
export type { OwnedPage } from './listOwned.js';

export const bookingsRepository = {
    findByRef,
    findOwnedByRefWithSecret,
    insertBooking,
    listOwned,
    setConfirmationEmail,
};
