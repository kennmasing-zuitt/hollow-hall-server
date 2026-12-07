import { bookingsService } from '../../bookings/service/index.js';
import type { RefundCounts } from '../../bookings/service/index.js';
import type { RefundListRecord, RefundStatus } from '../../bookings/db/booking.types.js';

// The admin refunds page shows 12 rows, like the other admin lists
export const ADMIN_REFUNDS_PAGE_SIZE = 12;

export interface AdminRefundsPage {
    items: RefundListRecord[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    counts: RefundCounts;
}

// One page of refunds, newest refund update first. A page past the end gives the last page, as the
// client mock does. The counts cover every refund, whatever the status filter says.
export const listAdminRefunds = async (query: {
    status?: RefundStatus;
    page: number;
}): Promise<AdminRefundsPage> => {
    const filter = { status: query.status, pageSize: ADMIN_REFUNDS_PAGE_SIZE };
    let page = query.page;
    let result = await bookingsService.listRefunds({ ...filter, page });
    const totalPages = Math.max(1, Math.ceil(result.total / ADMIN_REFUNDS_PAGE_SIZE));
    if (page > totalPages) {
        page = totalPages;
        result = await bookingsService.listRefunds({ ...filter, page });
    }
    const counts = await bookingsService.countRefunds();
    return {
        items: result.items,
        page,
        pageSize: ADMIN_REFUNDS_PAGE_SIZE,
        total: result.total,
        totalPages,
        counts,
    };
};
