// Events for `npm run verify -- seed-events` and `flow events` (EBS-58). Fixed ObjectIds, dates
// relative to "now" so the events stay upcoming whenever the verify server is started.
// Prices are whole centavos, as the API stores them.

import mongoose from 'mongoose';

const DAY_MS = 24 * 60 * 60 * 1000;
const manilaDayFormat = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
});

// "YYYY-MM-DD" of the Manila calendar day `plusDays` days from `now`
export const manilaDate = (now, plusDays) =>
    manilaDayFormat.format(new Date(now.getTime() + plusDays * DAY_MS));

// 20:00 in Manila on that day
const eveningOf = (now, plusDays) => new Date(`${manilaDate(now, plusDays)}T20:00:00+08:00`);

const id = (n) => `65f0${'0'.repeat(16)}${n.toString(16).padStart(4, '0')}`;

export const EVENT_IDS = {
    show: (n) => id(n), // Verify Show 01..13 (n = 1..13), on day n
    pick: id(0x10),
    unlisted: id(0x20),
    draft: id(0x21),
    cancelled: id(0x22),
    past: id(0x23),
    soldOut: id(0x24),
    enquire: id(0x25),
    windows: id(0x26),
    // Only `flow holds` adds it (after the standard 21), so the counts of the other flows stay
    holds: id(0x27),
    // Only `flow bookings-cancel` adds them (EBS-105): one event 20 hours away, one to reschedule
    cancelSoon: id(0x28),
    cancelMoved: id(0x29),
    // Only `flow holds` adds it (EBS-105): the event whose sales close the flow moves
    holdCap: id(0x2a),
};

export const VENUES = {
    smdc: {
        label: 'SMDC Festival Grounds, Parañaque',
        name: 'SMDC Festival Grounds',
        address: 'Aseana City, Parañaque',
        detail: 'Shuttle from the mall',
        city: 'Parañaque',
    },
    araneta: {
        label: 'Araneta Coliseum, Quezon City',
        name: 'Araneta Coliseum',
        address: 'Cubao, Quezon City',
        detail: 'Gate 2 for general admission',
        city: 'Quezon City',
    },
};

const ga = (priceCentavos, extra = {}) => ({
    id: 'ga',
    name: 'General admission',
    type: 'ga',
    priceCentavos,
    quantity: 100,
    sold: 0,
    remaining: 100,
    sortOrder: 1,
    inclusions: ['Entry to the event', 'E-ticket by email'],
    ...extra,
});

export function buildVerifyEvents(now = new Date()) {
    const base = (key, n, title, extra) => ({
        _id: key,
        title,
        acts: [],
        description: `${title}: a verify-hh fixture event.`,
        startsAt: eveningOf(now, n),
        gatesAt: new Date(eveningOf(now, n).getTime() - 2 * 60 * 60 * 1000),
        venue: VENUES.araneta,
        category: 'Rock',
        status: 'on_sale',
        visibility: 'public',
        pick: false,
        featured: false,
        tiers: [ga(100_000)],
        createdAt: now,
        updatedAt: now,
        ...extra,
    });
    const docs = [];
    for (let n = 1; n <= 13; n++) {
        const label = String(n).padStart(2, '0');
        const first = n === 1;
        docs.push(
            base(EVENT_IDS.show(n), n, first ? 'Parañaque Nights' : `Verify Show ${label}`, {
                acts: first ? ['The Parañaque Players'] : [`Verify Act ${label}`],
                category: n % 2 ? 'P-Pop' : 'Rock',
                venue: n % 3 === 0 ? VENUES.smdc : VENUES.araneta,
                // 500, 750, 1000, ...: only the first two are under 1000 pesos
                tiers: [ga((500 + 250 * (n - 1)) * 100)],
            }),
        );
    }
    docs.push(
        base(EVENT_IDS.pick, 20, 'Wakas at Simula', {
            acts: ['SB19', 'Gloc-9'],
            category: 'P-Pop',
            venue: VENUES.smdc,
            pick: true,
            featured: true,
            tagline: 'The trilogy finale',
            tiers: [ga(150_000)],
        }),
        base(EVENT_IDS.unlisted, 5, 'Verify Unlisted', { visibility: 'unlisted' }),
        base(EVENT_IDS.draft, 6, 'Verify Draft', { status: 'draft' }),
        base(EVENT_IDS.cancelled, 21, 'Verify Cancelled', {
            status: 'cancelled',
            tiers: [ga(90_000)],
        }),
        // Started two days ago: past, not in any list, still readable by its link
        base(EVENT_IDS.past, -2, 'Verify Past Show', {}),
        base(EVENT_IDS.soldOut, 22, 'Verify Sold Out', {
            tiers: [ga(120_000, { quantity: 10, sold: 10, remaining: 0 })],
        }),
        base(EVENT_IDS.enquire, 23, 'Verify Skybox', {
            category: 'Jazz',
            tiers: [
                ga(250_000),
                {
                    id: 'skybox',
                    name: 'Skybox',
                    type: 'enquire',
                    priceCentavos: null,
                    quantity: null,
                    sold: 0,
                    remaining: null,
                    sortOrder: 2,
                    inclusions: [],
                },
            ],
        }),
        base(EVENT_IDS.windows, 24, 'Verify Sales Windows', {
            tiers: [
                ga(200_000, {
                    id: 'early',
                    name: 'Early bird',
                    salesEndAt: new Date(now.getTime() - DAY_MS),
                }),
                ga(250_000, {
                    id: 'regular',
                    name: 'Regular',
                    sortOrder: 2,
                    salesStartAt: new Date(now.getTime() + 3 * DAY_MS),
                }),
            ],
        }),
    );
    return docs.map((doc) => ({ ...doc, _id: new mongoose.Types.ObjectId(doc._id) }));
}

// The event `flow holds` takes tickets from (EBS-61): general admission 100, VIP 50 and a `last`
// tier with one ticket left, for the last-ticket case. It is not part of the standard set.
export function buildHoldsEvent(now = new Date()) {
    const startsAt = eveningOf(now, 25);
    return {
        _id: new mongoose.Types.ObjectId(EVENT_IDS.holds),
        title: 'Verify Holds',
        acts: ['The Hold Band'],
        description: 'Verify Holds: a verify-hh fixture event.',
        startsAt,
        gatesAt: new Date(startsAt.getTime() - 2 * 60 * 60 * 1000),
        venue: VENUES.araneta,
        category: 'Rock',
        status: 'on_sale',
        visibility: 'public',
        pick: false,
        featured: false,
        tiers: [
            ga(150_000),
            {
                ...ga(450_000),
                id: 'vip',
                name: 'VIP',
                type: 'vip',
                quantity: 50,
                remaining: 50,
                sortOrder: 2,
                inclusions: ['Lounge access', 'Meet and greet'],
            },
            ga(99_900, {
                id: 'last',
                name: 'Last row',
                quantity: 1,
                remaining: 1,
                sortOrder: 3,
            }),
        ],
        createdAt: now,
        updatedAt: now,
    };
}

// A copy of the Verify Holds event with its own id, title and start time (EBS-105: the cancel
// cutoff follows the live event and the hold cap reads the live sales close, so each case needs
// an event of its own).
export function buildCancelEvent(eventId, title, startsAt, now = new Date()) {
    return {
        ...buildHoldsEvent(now),
        _id: new mongoose.Types.ObjectId(eventId),
        title,
        startsAt,
        gatesAt: new Date(startsAt.getTime() - 60 * 60 * 1000),
    };
}
