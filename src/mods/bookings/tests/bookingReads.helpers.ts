import mongoose from 'mongoose';
import {
    buildBooking,
    insertBooking,
    newId,
    type BookingDoc,
    type ObjectId,
} from '../../../tests/fixtures/index.js';
import type { SessionClient } from '../../../tests/sessionClient.js';
import { signedInClient } from '../../auth/tests/auth.helpers.js';
import { gaLine, vipLine } from '../../holds/tests/holds.helpers.js';
import { ADMIN_BOOKINGS_URLS } from '../rest/v1/adminPaths.js';
import { BOOKINGS_URLS } from '../rest/v1/paths.js';

export { ADMIN_BOOKINGS_URLS, BOOKINGS_URLS };
export { adminClient, customerClient } from '../../events/tests/admin.helpers.js';
export { csrfAgent } from '../../auth/tests/auth.helpers.js';

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

export interface Customer {
    client: SessionClient;
    userId: string;
    id: ObjectId;
}

// A signed-in customer. The email is the account's, so two customers need two emails.
export async function customer(email: string): Promise<Customer> {
    const { client, userId } = await signedInClient({ email });
    return { client, userId, id: new mongoose.Types.ObjectId(userId) };
}

// The event of a booking's snapshot. Bookings that share an `id` are for the same event.
export const snapshot = (
    id: ObjectId = newId(),
    title = 'Hollow Hall Live',
    startsAt: Date = new Date(Date.now() + 30 * DAY),
): BookingDoc['event'] => ({
    ...buildBooking().event,
    id,
    title,
    startsAt,
    doorsAt: new Date(startsAt.getTime() - 2 * HOUR),
});

// A booking in the database for `owner`, built by the fixture builder (a real stored shape)
export const bookFor = (
    owner: Pick<Customer, 'id'>,
    overrides: Partial<BookingDoc> = {},
): Promise<BookingDoc> => insertBooking({ userId: owner.id, ...overrides });

// A mixed order: 2 general admission and 1 VIP (3 tickets, 7 500 pesos)
export const MIXED_ITEMS: BookingDoc['items'] = [
    { ...gaLine(2), type: 'ga' },
    { ...vipLine(1), type: 'vip' },
];
export const MIXED = { items: MIXED_ITEMS, qty: 3, totalCentavos: 750_000 };

export const bookingStored = (ref: string): Promise<Record<string, unknown> | null> =>
    mongoose.connection.collection('bookings').findOne({ ref });

export interface LineBody {
    tierId: string;
    name: string;
    type: 'ga' | 'vip';
    qty: number;
    unitPrice: number;
    lineTotal: number;
    inclusions: string[];
}

export interface BookingBody {
    ref: string;
    status: string;
    name: string;
    email: string;
    qty: number;
    total: number;
    items: LineBody[];
    qrCode?: string;
    refund: Record<string, unknown> | null;
    cancelUntil: string;
    cancellable: boolean;
    serverNow: string;
    event: { id: string; title: string; startsAt: string };
    payment: Record<string, unknown>;
    [key: string]: unknown;
}

export interface MyPageBody {
    bookings: BookingBody[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
}

export interface AdminRowBody {
    ref: string;
    status: string;
    name: string;
    email: string;
    event: { id: string; title: string; startsAt: string; venue: string };
    tier: { name: string; vip: boolean };
    items: LineBody[];
    qty: number;
    total: number;
    payment: { method: string; ref: string; verifiedAt: string };
    createdAt: string;
}

export interface AdminPageBody {
    items: AdminRowBody[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    events: { id: string; title: string }[];
    allTotal: number;
}

// Every key of a JSON value, however deep (a private field cannot hide in a nested object)
export function allKeys(value: unknown, into: Set<string> = new Set()): Set<string> {
    if (Array.isArray(value)) value.forEach((item) => allKeys(item, into));
    else if (value && typeof value === 'object') {
        for (const [key, inner] of Object.entries(value)) {
            into.add(key);
            allKeys(inner, into);
        }
    }
    return into;
}

// The private fields no list, row or admin view may carry
export const PRIVATE_KEYS = ['qrSecret', 'qrCode', 'userId', 'holdId', 'paymentId', '_id'];

// Reads CSV text (RFC 4180: quoted cells may hold commas, quotes and line breaks) into rows
export function parseCsv(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i] as string;
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') {
                cell += '"';
                i += 1;
            } else if (ch === '"') quoted = false;
            else cell += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') {
            row.push(cell);
            cell = '';
        } else if (ch === '\r' && text[i + 1] === '\n') {
            row.push(cell);
            rows.push(row);
            row = [];
            cell = '';
            i += 1;
        } else cell += ch;
    }
    if (cell !== '' || row.length > 0) {
        row.push(cell);
        rows.push(row);
    }
    return rows;
}

// A whole stored collection, for "reads change nothing" checks
export const collectionDocs = (name: string): Promise<unknown[]> =>
    mongoose.connection.collection(name).find().sort({ _id: 1 }).toArray();
