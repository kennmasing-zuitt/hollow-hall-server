import { countByStatus } from './countByStatus.js';
import { findByRef } from './findByRef.js';
import { insertEnquiry } from './insertEnquiry.js';
import { listAdmin } from './listAdmin.js';

export type { EnquiryCounts } from './countByStatus.js';
export type { ListAdminFilter } from './listAdmin.js';
export type { NewEnquiry } from './insertEnquiry.js';

export const enquiriesRepository = {
    countByStatus,
    findByRef,
    insertEnquiry,
    listAdmin,
};
