import { createEnquiry } from './createEnquiry.js';
import { getAdminEnquiry } from './getAdminEnquiry.js';
import { listAdminEnquiries } from './listAdminEnquiries.js';
import { recoverQueuedReplies } from './recoverQueuedReplies.js';
import { replyToEnquiry } from './replyToEnquiry.js';

export type { EnquiryInputData } from './createEnquiry.js';
export type { AdminEnquiriesPage } from './listAdminEnquiries.js';
export type { EnquiryWithEvent } from './withEvents.js';

export const enquiriesService = {
    createEnquiry,
    getAdminEnquiry,
    listAdminEnquiries,
    recoverQueuedReplies,
    replyToEnquiry,
};
