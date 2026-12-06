import mongoose from 'mongoose';
import { afterEach } from 'vitest';
import { createSmtpTransport, setMailTransport, type SmtpConfig } from '../../email/index.js';
import { catcherConfig } from '../../email/tests/fixtures.js';
import {
    startMailCatcher,
    type CatcherOptions,
    type MailCatcher,
} from '../../email/tests/mailCatcher.js';
import { adminClient } from '../../events/tests/admin.helpers.js';
import { newId, type EnquiryDoc } from '../../../tests/fixtures/index.js';
import type { SessionClient } from '../../../tests/sessionClient.js';
import {
    ADMIN_ENQUIRIES_URLS,
    buyer,
    insertEnquiry,
    insertSkyboxEvent,
    type Buyer,
} from './enquiries.helpers.js';

export { ADMIN_ENQUIRIES_URLS };

const running: MailCatcher[] = [];

afterEach(async () => {
    setMailTransport(null);
    await Promise.all(running.splice(0).map((c) => c.stop()));
});

// A real SMTP server on 127.0.0.1 that the API's mail transport talks to. Stopped after the test.
export async function useCatcher(
    options: CatcherOptions = {},
    smtp: Partial<SmtpConfig> = {},
): Promise<MailCatcher> {
    const catcher = await startMailCatcher(options);
    running.push(catcher);
    setMailTransport(createSmtpTransport(catcherConfig(catcher.port, smtp)));
    return catcher;
}

export interface ReplyRig {
    admin: SessionClient;
    adminId: string;
    buyer: Buyer;
    catcher: MailCatcher;
    doc: EnquiryDoc;
    url: string;
}

// An admin, a buyer with a saved enquiry about a Skybox, and a catcher
export async function replyRig(
    options: {
        catcher?: CatcherOptions;
        enquiry?: Partial<EnquiryDoc>;
        buyer?: { firstName: string; lastName: string; email: string };
    } = {},
): Promise<ReplyRig> {
    const catcher = await useCatcher(options.catcher);
    const event = await insertSkyboxEvent({ title: 'Skybox Night' });
    const who = await buyer(
        options.buyer ?? { firstName: 'Priya', lastName: 'Santos', email: 'priya@example.com' },
    );
    const doc = await insertEnquiry({
        eventId: event._id,
        userId: new mongoose.Types.ObjectId(who.userId),
        name: who.name,
        email: who.email,
        ...options.enquiry,
    });
    const admin = await adminClient();
    const row = await mongoose.connection
        .collection('users')
        .findOne({ email: 'admin@example.com' });
    return {
        admin,
        adminId: String(row?._id),
        buyer: who,
        catcher,
        doc,
        url: ADMIN_ENQUIRIES_URLS.replies(doc.ref),
    };
}

export const savedEnquiry = async (
    ref: string,
): Promise<Record<string, unknown> & { replies: Record<string, unknown>[] }> => {
    const doc = await mongoose.connection.collection('enquiries').findOne({ ref });
    return doc as unknown as Record<string, unknown> & { replies: Record<string, unknown>[] };
};

// A reply entry as stored, for tests that need a full enquiry
export const storedReply = (
    n: number,
    overrides: Partial<EnquiryDoc['replies'][number]> = {},
): EnquiryDoc['replies'][number] => ({
    message: `Earlier reply ${n}`,
    sentAt: new Date('2026-12-06T04:00:00Z'),
    by: 'Hollow Hall Admin',
    toEmail: 'ana@example.com',
    deliveryStatus: 'sent',
    adminUserId: newId(),
    ...overrides,
});
