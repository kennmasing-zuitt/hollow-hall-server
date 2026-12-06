export const PAGE_SIZE = 12;

export interface Page<T> {
    items: T[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
}

// One page of a list. The requested page is kept inside 1..totalPages, as the client mock does.
export function paginate<T>(list: T[], page: number, pageSize = PAGE_SIZE): Page<T> {
    const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
    const current = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
    return {
        items: list.slice((current - 1) * pageSize, current * pageSize),
        page: current,
        pageSize,
        total: list.length,
        totalPages,
    };
}
