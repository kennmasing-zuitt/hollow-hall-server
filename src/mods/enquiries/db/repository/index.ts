import { claimReply } from './claimReply.js';
import { countByStatus } from './countByStatus.js';
import { findByRef } from './findByRef.js';
import { finishReply } from './finishReply.js';
import { insertEnquiry } from './insertEnquiry.js';
import { listAdmin } from './listAdmin.js';
import { recoverQueued } from './recoverQueued.js';

export type { ClaimResult, ReplyClaim } from './claimReply.js';
export type { EnquiryCounts } from './countByStatus.js';
export type { ReplyFinish } from './finishReply.js';
export type { ListAdminFilter } from './listAdmin.js';
export type { NewEnquiry } from './insertEnquiry.js';

export const enquiriesRepository = {
    claimReply,
    countByStatus,
    findByRef,
    finishReply,
    insertEnquiry,
    listAdmin,
    recoverQueued,
};
