import { describe, expect, it } from 'vitest';
import { insertEnquiry } from '../../../tests/fixtures/index.js';
import { enquiriesService } from '../service/index.js';
import { savedEnquiry, storedReply } from './reply.helpers.js';

describe('recoverQueuedReplies (start-up)', () => {
    it('turns every queued reply into failed, with no sentAt, and leaves status and sent replies alone', async () => {
        const cutOff = await insertEnquiry({
            replies: [
                storedReply(1),
                storedReply(2, { deliveryStatus: 'queued', sentAt: undefined }),
                storedReply(3, { deliveryStatus: 'queued', sentAt: undefined }),
            ],
            status: 'replied',
        });
        const other = await insertEnquiry({
            replies: [storedReply(4, { deliveryStatus: 'queued', sentAt: undefined })],
        });
        const clean = await insertEnquiry({
            replies: [storedReply(5, { deliveryStatus: 'failed', sentAt: undefined })],
        });

        const changed = await enquiriesService.recoverQueuedReplies();

        expect(changed).toBe(2); // enquiries changed (3 replies)
        const a = await savedEnquiry(cutOff.ref);
        expect(a.status).toBe('replied');
        expect(a.replies.map((r) => r.deliveryStatus)).toEqual(['sent', 'failed', 'failed']);
        expect(a.replies[0]?.sentAt).toBeInstanceOf(Date);
        expect(a.replies[1]?.sentAt ?? null).toBeNull();
        const b = await savedEnquiry(other.ref);
        expect(b.status).toBe('new');
        expect(b.replies[0]).toMatchObject({ deliveryStatus: 'failed' });
        expect((await savedEnquiry(clean.ref)).replies[0]).toMatchObject({
            deliveryStatus: 'failed',
        });
    });

    it('changes nothing and sends nothing when no reply is queued', async () => {
        await insertEnquiry({ replies: [storedReply(1)] });

        expect(await enquiriesService.recoverQueuedReplies()).toBe(0);
    });
});
