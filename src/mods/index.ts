import { AppModule } from '../shared/shared.types.js';
import { accountModule } from './account/index.js';
import { authModule } from './auth/index.js';
import { adminBookingsModule, bookingsModule } from './bookings/index.js';
import { adminEnquiriesModule, enquiriesModule } from './enquiries/index.js';
import { adminEventsModule, eventsModule } from './events/index.js';
import { holdsModule } from './holds/index.js';
import { paymentsModule } from './payments/index.js';
import { adminRefundsModule } from './refunds/index.js';

export const mods: AppModule[] = [
    authModule,
    accountModule,
    eventsModule,
    adminEventsModule,
    enquiriesModule,
    adminEnquiriesModule,
    holdsModule,
    paymentsModule,
    adminRefundsModule,
    bookingsModule,
    adminBookingsModule,
];
