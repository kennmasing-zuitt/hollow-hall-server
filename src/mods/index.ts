import { AppModule } from '../shared/shared.types.js';
import { accountModule } from './account/index.js';
import { authModule } from './auth/index.js';
import { adminEnquiriesModule, enquiriesModule } from './enquiries/index.js';
import { adminEventsModule, eventsModule } from './events/index.js';
import { holdsModule } from './holds/index.js';

export const mods: AppModule[] = [
    authModule,
    accountModule,
    eventsModule,
    adminEventsModule,
    enquiriesModule,
    adminEnquiriesModule,
    holdsModule,
];
