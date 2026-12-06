// verify-hh flow `enquiries` (EBS-68): Skybox enquiries and the administrator inbox.
// Seeds the fixed events first (the same set as `flow events`), empties the enquiry rows and the
// HHE counters of the verify database, signs in a customer, an administrator and a visitor, then
// drives the routes (and their /api/v2 twins) with success and the main failures. The reply steps
// (EBS-70) use the verify mail catcher: one mail per accepted reply, none for a refused one.
import { EVENT_IDS } from '../fixtures/events.mjs';
import { seedEvents } from './events.mjs';

const BASE = '/api/v1/enquiries';
const V2 = '/api/v2/enquiries';
const ADMIN = '/api/v1/admin/enquiries';
const ADMIN_V2 = '/api/v2/admin/enquiries';
const NOT_BY_ENQUIRY = 'This ticket type is not taken by enquiry.';
const NO_ENQUIRY = 'Enquiry not found.';
const FIELDS = 'Check the highlighted fields.';
const NOT_SENT = 'The reply is saved but the email was not sent. Try again.';
// Also in LOG_SENTINELS (project.mjs): `flow logging` fails when this text is in the server log
const REPLY_TEXT = 'SENTINEL-REPLY-ebs70';
const REPLY_KEYS = ['by', 'deliveryStatus', 'message', 'sentAt', 'toEmail'];

// The Asia/Manila calendar day as YYMMDD (the date part of an HHE reference)
const manilaYYMMDD = (at = new Date()) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: '2-digit',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(at);
    const part = (type) => parts.find((p) => p.type === type)?.value ?? '';
    return `${part('year')}${part('month')}${part('day')}`;
};

// Removes every enquiry and every HHE counter. Only the verify database: the name is checked,
// so a wrong connection string can never wipe another one. `flow admin-events` calls this too,
// because it proves that its routes write no enquiry.
export async function resetEnquiries(db) {
    if (db.databaseName !== 'hollow-hall-verify') {
        throw new Error(`Refusing to reset "${db.databaseName}": not the verify database.`);
    }
    const enquiries = await db.collection('enquiries').deleteMany({});
    const counters = await db.collection('counters').deleteMany({ _id: { $regex: '^HHE-' } });
    return { enquiries: enquiries.deletedCount, counters: counters.deletedCount };
}

const body = (overrides = {}) => ({
    eventId: EVENT_IDS.enquire,
    tierId: 'skybox',
    partySize: 4,
    occasion: 'friends',
    company: '',
    mobile: '0917 555 0142',
    notes: '',
    newsOptIn: false,
    ...overrides,
});

const sameKeys = (a, keys) =>
    Object.keys(a ?? {})
        .sort()
        .join() === [...keys].sort().join();
const ENQUIRY_KEYS = [
    'company',
    'createdAt',
    'email',
    'eventId',
    'mobile',
    'name',
    'newsOptIn',
    'notes',
    'occasion',
    'partySize',
    'ref',
    'replies',
    'status',
    'tierId',
    'tierName',
];
const invalid = (b, field) => b?.message === FIELDS && typeof b?.errors?.[field] === 'string';

export function enquiriesFlow({ withVerifyDb, signInAs, Browser, mail }) {
    const today = manilaYYMMDD();
    const ref = (n) => `HHE-${today}-${String(n).padStart(4, '0')}`;
    const step = (name, route, request, status, check) => ({ name, route, request, status, check });
    const create = (name, overrides, status, check, options = { browser: 'cust' }) =>
        step(
            name,
            `POST ${BASE}`,
            () => ['POST', BASE, body(overrides), {}, options],
            status,
            check,
        );
    const adminRead = (name, path, status, check, browser = 'admin', route = `GET ${ADMIN}`) =>
        step(name, route, () => ['GET', path, undefined, {}, { browser }], status, check);
    const reply = (name, enquiryRef, payload, status, check, options = { browser: 'admin' }) =>
        step(
            name,
            `POST ${ADMIN}/:id/replies`,
            () => ['POST', `${ADMIN}/${enquiryRef}/replies`, payload, {}, options],
            status,
            check,
        );
    const tiersOf = (b) => JSON.stringify(b?.tiers);

    return {
        about: 'Skybox enquiries: seed, create 201 (HHE reference with the Manila day, mobile +639, name and e-mail from the session), second reference, 422 (party size, mobile, occasion, notes, company), 404, 409, 401, CSRF 403, tier numbers unchanged, admin inbox (401, 403, newest first, counts, status filter, page, 422), detail by reference (200, 404, 403), replies by the administrator (401, 403, CSRF 403, 201 with one mail to the saved e-mail, replay with no second mail, 422, 404, 502 while the mail server refuses and the same entry sent on retry, v2 twin), v2 twins, no hold, payment or booking written',
        steps: [
            {
                name: 'seed the verify database, empty the enquiries, and sign in a customer and an administrator',
                custom: async (ctx) => {
                    const { inserted } = await withVerifyDb((db) => seedEvents(db));
                    await withVerifyDb((db) => resetEnquiries(db));
                    ctx.cust = new Browser(ctx.browser.origin);
                    ctx.admin = new Browser(ctx.browser.origin);
                    ctx.anon = new Browser(ctx.browser.origin);
                    await signInAs(ctx.cust, 'verify-cust@example.com');
                    await signInAs(ctx.admin, 'verify-admin@example.com', { admin: true });
                    return { ok: inserted === 21 && Boolean(ctx.cust.sid && ctx.admin.sid) };
                },
            },
            step(
                'the event before: the Skybox tier has no price and no stock numbers',
                'GET /api/v1/events/:id',
                () => [
                    'GET',
                    `/api/v1/events/${EVENT_IDS.enquire}`,
                    undefined,
                    {},
                    { browser: 'anon' },
                ],
                200,
                (b, ctx) => {
                    ctx.tiersBefore = tiersOf(b);
                    const skybox = b.tiers.find((t) => t.id === 'skybox');
                    return skybox?.onRequest === true && skybox.remaining === null;
                },
            ),

            // ----- who may ask
            create(
                'create with no session: 401',
                {},
                401,
                (b) => b?.message === 'Sign in required.',
                {
                    browser: 'anon',
                },
            ),
            create(
                'create with no CSRF token: 403',
                {},
                403,
                (b) => b?.message === 'Invalid CSRF token.',
                { browser: 'cust', csrf: 'none' },
            ),

            // ----- create
            create(
                `create: 201 { enquiry }, ${ref(1)}, mobile +639175550142, name and e-mail from the session`,
                {
                    partySize: 4,
                    mobile: '0917 555 0142',
                    notes: ' Birthday ',
                    // fields the server must ignore
                    name: 'Mallory',
                    email: 'mallory@example.com',
                    userId: '0'.repeat(24),
                    status: 'replied',
                },
                201,
                (b, ctx) => {
                    ctx.ref1 = b?.enquiry?.ref;
                    return (
                        sameKeys(b, ['enquiry']) &&
                        sameKeys(b.enquiry, ENQUIRY_KEYS) &&
                        b.enquiry.ref === ref(1) &&
                        b.enquiry.mobile === '+639175550142' &&
                        b.enquiry.name === 'Verify User' &&
                        b.enquiry.email === 'verify-cust@example.com' &&
                        b.enquiry.status === 'new' &&
                        b.enquiry.notes === 'Birthday' &&
                        b.enquiry.tierName === 'Skybox' &&
                        b.enquiry.partySize === 4 &&
                        b.enquiry.eventId === EVENT_IDS.enquire &&
                        JSON.stringify(b.enquiry.replies) === '[]' &&
                        !/userId|_id/.test(JSON.stringify(b))
                    );
                },
            ),
            create(
                `create again: 201 ${ref(2)} (the next number)`,
                { mobile: '+63 917 555 0142', occasion: 'company', company: 'Acme' },
                201,
                (b, ctx) => {
                    ctx.ref2 = b?.enquiry?.ref;
                    return b?.enquiry?.ref === ref(2) && b.enquiry.company === 'Acme';
                },
            ),
            create(
                'create with party size 8 (no maxParty: the limit is 8): 201',
                { partySize: 8 },
                201,
                (b) => b?.enquiry?.ref === ref(3),
            ),

            // ----- 422
            create('party size 9: 422 errors.partySize', { partySize: 9 }, 422, (b) =>
                invalid(b, 'partySize'),
            ),
            create('party size 0: 422 errors.partySize', { partySize: 0 }, 422, (b) =>
                invalid(b, 'partySize'),
            ),
            create('party size 1.5: 422 errors.partySize', { partySize: 1.5 }, 422, (b) =>
                invalid(b, 'partySize'),
            ),
            create('mobile "12345": 422 errors.mobile', { mobile: '12345' }, 422, (b) =>
                invalid(b, 'mobile'),
            ),
            create('no mobile: 422 errors.mobile', { mobile: '' }, 422, (b) =>
                invalid(b, 'mobile'),
            ),
            create('occasion "party": 422 errors.occasion', { occasion: 'party' }, 422, (b) =>
                invalid(b, 'occasion'),
            ),
            create(
                'notes of 501 characters: 422 errors.notes',
                { notes: 'n'.repeat(501) },
                422,
                (b) => invalid(b, 'notes'),
            ),
            create(
                'company of 81 characters: 422 errors.company',
                { company: 'c'.repeat(81) },
                422,
                (b) => invalid(b, 'company'),
            ),

            // ----- 404 and 409
            create(
                'an event id that does not exist: 404 { message }',
                { eventId: '000000000000000000000000' },
                404,
                (b) => b?.message === 'Event not found.',
            ),
            create(
                'a malformed event id: 404 { message }',
                { eventId: 'not-an-id' },
                404,
                (b) => b?.message === 'Event not found.',
            ),
            create(
                'a draft event: 404 { message }',
                { eventId: EVENT_IDS.draft },
                404,
                (b) => b?.message === 'Event not found.',
            ),
            create(
                'a general admission tier: 409',
                { tierId: 'ga' },
                409,
                (b) => b?.message === NOT_BY_ENQUIRY,
            ),
            create(
                'a tier that does not exist: 409',
                { tierId: 'no-such-tier' },
                409,
                (b) => b?.message === NOT_BY_ENQUIRY,
            ),
            create(
                'a cancelled event: 409 (TODO(EBS-68): same message)',
                { eventId: EVENT_IDS.cancelled },
                409,
                (b) => b?.message === NOT_BY_ENQUIRY,
            ),

            step(
                'the event after: every tier number is the same as before',
                'GET /api/v1/events/:id',
                () => [
                    'GET',
                    `/api/v1/events/${EVENT_IDS.enquire}`,
                    undefined,
                    {},
                    { browser: 'anon' },
                ],
                200,
                (b, ctx) => tiersOf(b) === ctx.tiersBefore,
            ),

            // ----- admin inbox
            adminRead(
                'inbox with no session: 401',
                ADMIN,
                401,
                (b) => b?.message === 'Sign in required.',
                'anon',
            ),
            adminRead(
                'inbox as a customer: 403',
                ADMIN,
                403,
                (b) => b?.message === 'Administrators only.',
                'cust',
            ),
            adminRead(
                'inbox: 200 envelope, 3 enquiries newest first, counts, the event joined in',
                ADMIN,
                200,
                (b) =>
                    sameKeys(b, ['items', 'page', 'pageSize', 'total', 'totalPages', 'counts']) &&
                    b.pageSize === 12 &&
                    b.total === 3 &&
                    b.totalPages === 1 &&
                    JSON.stringify(b.items.map((i) => i.ref)) ===
                        JSON.stringify([ref(3), ref(2), ref(1)]) &&
                    JSON.stringify(b.counts) === JSON.stringify({ all: 3, new: 3, replied: 0 }) &&
                    b.items[0].event.id === EVENT_IDS.enquire &&
                    b.items[0].event.title === 'Verify Skybox' &&
                    typeof b.items[0].event.venue === 'string' &&
                    !/userId|adminUserId|_id/.test(JSON.stringify(b)),
            ),
            adminRead(
                'inbox status=new page=1: 200, 3 new',
                `${ADMIN}?status=new&page=1`,
                200,
                (b) => b.total === 3 && b.items.every((i) => i.status === 'new'),
            ),
            adminRead(
                'inbox status=replied: 200, none, the counts still cover all',
                `${ADMIN}?status=replied`,
                200,
                (b) =>
                    b.total === 0 &&
                    b.items.length === 0 &&
                    b.counts.all === 3 &&
                    b.counts.new === 3,
            ),
            adminRead(
                'inbox page=99: 200, clamped to page 1',
                `${ADMIN}?page=99`,
                200,
                (b) => b.page === 1 && b.items.length === 3,
            ),
            adminRead('inbox status=bogus: 422 errors.status', `${ADMIN}?status=bogus`, 422, (b) =>
                invalid(b, 'status'),
            ),
            adminRead('inbox page=0: 422 errors.page', `${ADMIN}?page=0`, 422, (b) =>
                invalid(b, 'page'),
            ),

            // ----- admin detail
            adminRead(
                'detail by reference: 200 { enquiry } with the event and no replies yet',
                `${ADMIN}/${ref(1)}`,
                200,
                (b) =>
                    sameKeys(b, ['enquiry']) &&
                    b.enquiry.ref === ref(1) &&
                    b.enquiry.name === 'Verify User' &&
                    b.enquiry.event.title === 'Verify Skybox' &&
                    JSON.stringify(b.enquiry.replies) === '[]',
                'admin',
                `GET ${ADMIN}/:id`,
            ),
            adminRead(
                'detail of an unknown reference: 404',
                `${ADMIN}/HHE-000000-0000`,
                404,
                (b) => b?.message === NO_ENQUIRY,
                'admin',
                `GET ${ADMIN}/:id`,
            ),
            adminRead(
                'detail of text that is no reference: 404',
                `${ADMIN}/nope`,
                404,
                (b) => b?.message === NO_ENQUIRY,
                'admin',
                `GET ${ADMIN}/:id`,
            ),
            adminRead(
                'detail as a customer: 403',
                `${ADMIN}/${ref(1)}`,
                403,
                (b) => b?.message === 'Administrators only.',
                'cust',
                `GET ${ADMIN}/:id`,
            ),
            adminRead(
                'detail with no session: 401',
                `${ADMIN}/${ref(1)}`,
                401,
                (b) => b?.message === 'Sign in required.',
                'anon',
                `GET ${ADMIN}/:id`,
            ),

            // ----- v2 twins
            step(
                `v2 create twin: 201 ${ref(4)}`,
                `POST ${V2}`,
                () => ['POST', V2, body(), {}, { browser: 'cust' }],
                201,
                (b) => b?.enquiry?.ref === ref(4),
            ),
            adminRead(
                'v2 inbox twin: 200, 4 enquiries',
                ADMIN_V2,
                200,
                (b) => b.total === 4,
                'admin',
                `GET ${ADMIN_V2}`,
            ),
            adminRead(
                'v2 detail twin: 200',
                `${ADMIN_V2}/${ref(4)}`,
                200,
                (b) => b.enquiry.ref === ref(4),
                'admin',
                `GET ${ADMIN_V2}/:id`,
            ),

            // ----- replies (EBS-70)
            {
                name: 'replies: empty the mail catcher and let it accept again',
                custom: async () => {
                    await mail.clear();
                    const state = await mail.refuse(false);
                    return { ok: state.refusing === false && state.messages.length === 0 };
                },
            },
            reply(
                'reply with no session: 401',
                ref(1),
                { message: 'hi' },
                401,
                (b) => b?.message === 'Sign in required.',
                { browser: 'anon' },
            ),
            reply(
                'reply as a customer: 403',
                ref(1),
                { message: 'hi' },
                403,
                (b) => b?.message === 'Administrators only.',
                { browser: 'cust' },
            ),
            reply(
                'reply with no CSRF token: 403',
                ref(1),
                { message: 'hi' },
                403,
                (b) => b?.message === 'Invalid CSRF token.',
                { browser: 'admin', csrf: 'none' },
            ),
            reply(
                `reply to ${ref(1)}: 201 { enquiry }, status replied, one sent reply, trimmed, a recipient in the body is ignored`,
                ref(1),
                {
                    message: `  ${REPLY_TEXT} We can hold a box for six.  `,
                    toEmail: 'evil@example.com',
                },
                201,
                (b) =>
                    sameKeys(b, ['enquiry']) &&
                    b.enquiry.ref === ref(1) &&
                    b.enquiry.status === 'replied' &&
                    b.enquiry.replies.length === 1 &&
                    sameKeys(b.enquiry.replies[0], REPLY_KEYS) &&
                    b.enquiry.replies[0].message === `${REPLY_TEXT} We can hold a box for six.` &&
                    b.enquiry.replies[0].deliveryStatus === 'sent' &&
                    b.enquiry.replies[0].toEmail === 'verify-cust@example.com' &&
                    typeof b.enquiry.replies[0].by === 'string' &&
                    b.enquiry.replies[0].by !== '' &&
                    !Number.isNaN(Date.parse(b.enquiry.replies[0].sentAt)) &&
                    !/userId|adminUserId|_id/.test(JSON.stringify(b)),
            ),
            {
                name: 'the catcher has exactly one mail, to the e-mail saved on the enquiry, with the reference in the subject',
                custom: async () => {
                    const { messages } = await mail.list();
                    const [m] = messages;
                    return {
                        ok:
                            messages.length === 1 &&
                            JSON.stringify(m.to) === '["verify-cust@example.com"]' &&
                            m.subject.includes(ref(1)) &&
                            m.textLength > 0,
                        detail: JSON.stringify(messages),
                    };
                },
            },
            reply(
                'the same reply again: 201 (replayed), still one reply',
                ref(1),
                { message: `${REPLY_TEXT} We can hold a box for six.` },
                201,
                (b) => b?.enquiry?.replies?.length === 1,
            ),
            {
                name: 'the replay sent no second mail',
                custom: async () => ({ ok: (await mail.list()).messages.length === 1 }),
            },
            reply(
                'a blank reply: 422 { message, errors.message }',
                ref(1),
                { message: '   ' },
                422,
                (b) =>
                    b?.message === 'Write a reply before you send it.' &&
                    b.errors?.message === b.message,
            ),
            reply(
                'a reply of 2001 characters: 422',
                ref(1),
                { message: 'a'.repeat(2001) },
                422,
                (b) => b?.message === 'Use 2000 characters or fewer.',
            ),
            reply(
                'no message: 422',
                ref(1),
                {},
                422,
                (b) => b?.message === 'Write a reply before you send it.',
            ),
            reply(
                'an unknown reference: 404',
                'HHE-000000-0000',
                { message: 'hi' },
                404,
                (b) => b?.message === NO_ENQUIRY,
            ),
            reply(
                'text that is no reference: 404',
                'nope',
                { message: 'hi' },
                404,
                (b) => b?.message === NO_ENQUIRY,
            ),
            {
                name: 'the catcher refuses recipients (550)',
                custom: async () => ({ ok: (await mail.refuse(true)).refusing === true }),
            },
            reply(
                `reply to ${ref(2)} while the server refuses: 502, no provider text`,
                ref(2),
                { message: 'Second note' },
                502,
                (b) => JSON.stringify(b) === JSON.stringify({ message: NOT_SENT }),
            ),
            adminRead(
                `${ref(2)} after the failure: still new, one failed reply with no sentAt`,
                `${ADMIN}/${ref(2)}`,
                200,
                (b) =>
                    b.enquiry.status === 'new' &&
                    b.enquiry.replies.length === 1 &&
                    b.enquiry.replies[0].deliveryStatus === 'failed' &&
                    b.enquiry.replies[0].sentAt === null,
                'admin',
                `GET ${ADMIN}/:id`,
            ),
            {
                name: 'the catcher accepts again',
                custom: async () => ({ ok: (await mail.refuse(false)).refusing === false }),
            },
            reply(
                `the same text again: 201, the failed entry is reused and now sent, ${ref(2)} replied`,
                ref(2),
                { message: 'Second note' },
                201,
                (b) =>
                    b?.enquiry?.status === 'replied' &&
                    b.enquiry.replies.length === 1 &&
                    b.enquiry.replies[0].deliveryStatus === 'sent' &&
                    !Number.isNaN(Date.parse(b.enquiry.replies[0].sentAt)),
            ),
            step(
                `v2 reply twin: 201 on ${ref(3)}`,
                `POST ${ADMIN_V2}/:id/replies`,
                () => [
                    'POST',
                    `${ADMIN_V2}/${ref(3)}/replies`,
                    { message: 'Via v2' },
                    {},
                    { browser: 'admin' },
                ],
                201,
                (b) => b?.enquiry?.ref === ref(3) && b.enquiry.status === 'replied',
            ),
            {
                name: 'the catcher has three mails in all (one per accepted send, none refused)',
                custom: async () => {
                    const { messages } = await mail.list();
                    return { ok: messages.length === 3, detail: String(messages.length) };
                },
            },
            adminRead(
                'inbox after the replies: counts { all: 4, new: 1, replied: 3 }',
                ADMIN,
                200,
                (b) => JSON.stringify(b.counts) === JSON.stringify({ all: 4, new: 1, replied: 3 }),
            ),

            {
                name: 'no hold, payment or booking was written, and every enquiry is stored for the customer',
                custom: async () => {
                    const result = await withVerifyDb(async (db) => {
                        const counts = {};
                        for (const name of ['holds', 'payments', 'bookings']) {
                            counts[name] = await db.collection(name).countDocuments();
                        }
                        const cust = await db
                            .collection('users')
                            .findOne({ email: 'verify-cust@example.com' });
                        const enquiries = await db.collection('enquiries').find().toArray();
                        const counter = await db
                            .collection('counters')
                            .findOne({ _id: `HHE-${today}` });
                        return { counts, cust, enquiries, counter };
                    });
                    const noOther = Object.values(result.counts).every((n) => n === 0);
                    const mine =
                        result.enquiries.length === 4 &&
                        result.enquiries.every(
                            (e) => String(e.userId) === String(result.cust?._id),
                        );
                    return {
                        ok: noOther && mine && result.counter?.seq === 4,
                        detail: JSON.stringify({
                            counts: result.counts,
                            stored: result.enquiries.length,
                            seq: result.counter?.seq,
                        }),
                    };
                },
            },
        ],
    };
}
