import { cancelMyBooking } from './cancelMyBooking.js';
import { exportAdminBookings } from './exportAdminBookings.js';
import { getAdminBooking } from './getAdminBooking.js';
import { getMyBooking } from './getMyBooking.js';
import { listAdminBookings } from './listAdminBookings.js';
import { listMyBookings } from './listMyBookings.js';

export { createExportAdminBookings } from './exportAdminBookings.js';

export const bookingsController = {
    cancelMyBooking,
    exportAdminBookings,
    getAdminBooking,
    getMyBooking,
    listAdminBookings,
    listMyBookings,
};
