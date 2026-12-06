import type { EnquiryCounts } from '../db/repository/index.js';
import type { EnquiryStatus } from '../db/enquiry.types.js';
import { enquiriesRepository } from '../db/repository/index.js';
import { ADMIN_PAGE_SIZE } from './constants.js';
import { withEvents, type EnquiryWithEvent } from './withEvents.js';

export interface AdminEnquiriesPage {
    items: EnquiryWithEvent[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    counts: EnquiryCounts;
}

// One page of the inbox (12), newest first. A page past the end gives the last page, as the
// client mock does. The counts cover every enquiry, whatever the status filter says.
export const listAdminEnquiries = async (query: {
    status?: EnquiryStatus;
    page: number;
}): Promise<AdminEnquiriesPage> => {
    const filter = { status: query.status, pageSize: ADMIN_PAGE_SIZE };
    let page = query.page;
    let result = await enquiriesRepository.listAdmin({ ...filter, page });
    const totalPages = Math.max(1, Math.ceil(result.total / ADMIN_PAGE_SIZE));
    if (page > totalPages) {
        page = totalPages;
        result = await enquiriesRepository.listAdmin({ ...filter, page });
    }
    const counts = await enquiriesRepository.countByStatus();
    return {
        items: await withEvents(result.items),
        page,
        pageSize: ADMIN_PAGE_SIZE,
        total: result.total,
        totalPages,
        counts,
    };
};
