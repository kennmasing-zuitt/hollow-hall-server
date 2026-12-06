import type { AdminGroup, AdminPage } from '../../db/repository/index.js';
import { eventsRepository } from '../../db/repository/index.js';

const PAGE_SIZE = 12;

export interface AdminEventsPage extends AdminPage {
    page: number;
    pageSize: number;
    totalPages: number;
}

// One page of events (12), counts that follow the search text only. A page past the end gives
// the last page, as the client mock does.
export const listAdminEvents = async (
    query: { q?: string; status?: AdminGroup; page: number },
    now: Date = new Date(),
): Promise<AdminEventsPage> => {
    const filter = { now, q: query.q, status: query.status, pageSize: PAGE_SIZE };
    let page = query.page;
    let result = await eventsRepository.listAdmin({ ...filter, page });
    const totalPages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
    if (page > totalPages) {
        page = totalPages;
        result = await eventsRepository.listAdmin({ ...filter, page });
    }
    return { ...result, page, pageSize: PAGE_SIZE, totalPages };
};
