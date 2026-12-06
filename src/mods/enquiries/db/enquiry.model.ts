import { model, Schema } from 'mongoose';
import { PH_MOBILE_STORED } from '../../users/db/mobile.js';

// ERD v7 `enquiries`: a signed-in buyer asks about an enquiry (Skybox) tier. An enquiry only
// records the request. It never changes stock and never makes a hold, a booking or a payment.
// The buyer's name and e-mail are copied from the user at the time of the request.
//
// Immutable (an update that sets them is ignored): ref, eventId, tierId, tierName and userId.
// `status` and `replies` change only through the reply route (EBS-70) and the start-up repair of
// `queued` replies (both in the enquiries repository). Indexes come from migrations (0001 and 0007), as for bookings.

export const ENQUIRY_STATUSES = ['new', 'replied'] as const;
export const OCCASIONS = ['friends', 'company', 'other'] as const;
export const REPLY_DELIVERY_STATUSES = ['queued', 'sent', 'failed'] as const;

export const COMPANY_MAX = 80;
export const NOTES_MAX = 500;
export const REPLY_MAX = 2000;

const frozen = { immutable: true } as const;

// One reply by an administrator (written by EBS-70). `sentAt` is set only when the SMTP server
// accepted the message.
const ReplySchema = new Schema(
    {
        message: { type: String, trim: true, required: true, minlength: 1, maxlength: REPLY_MAX },
        sentAt: { type: Date, default: null },
        by: { type: String, trim: true, required: true, maxlength: 101 },
        toEmail: { type: String, trim: true, required: true, maxlength: 254 },
        deliveryStatus: { type: String, enum: REPLY_DELIVERY_STATUSES, required: true },
        adminUserId: { type: Schema.Types.ObjectId, required: true },
    },
    { _id: false },
);

export const EnquirySchema = new Schema(
    {
        ref: { type: String, required: true, ...frozen, match: /^HHE-\d{6}-\d{4,}$/ },
        eventId: { type: Schema.Types.ObjectId, required: true, ...frozen },
        tierId: {
            type: String,
            trim: true,
            required: true,
            minlength: 1,
            maxlength: 40,
            ...frozen,
        },
        // The tier name as it was when the buyer asked
        tierName: { type: String, trim: true, required: true, maxlength: 60, ...frozen },
        userId: { type: Schema.Types.ObjectId, required: true, ...frozen },
        // The buyer as they were at the time of the request
        name: { type: String, trim: true, required: true, maxlength: 101 },
        email: { type: String, trim: true, lowercase: true, required: true, maxlength: 254 },
        mobile: { type: String, trim: true, required: true, match: PH_MOBILE_STORED },
        partySize: {
            type: Number,
            required: true,
            min: 1,
            validate: { validator: Number.isSafeInteger, message: 'Use a whole number.' },
        },
        occasion: { type: String, enum: OCCASIONS, required: true },
        company: { type: String, trim: true, maxlength: COMPANY_MAX },
        notes: { type: String, trim: true, maxlength: NOTES_MAX },
        newsOptIn: { type: Boolean, default: false },
        status: { type: String, enum: ENQUIRY_STATUSES, required: true, default: 'new' },
        replies: { type: [ReplySchema], default: [] },
    },
    // Only `createdAt`: a reply is its own entry with its own time
    {
        collection: 'enquiries',
        timestamps: { createdAt: true, updatedAt: false },
        versionKey: false,
    },
);

export const EnquiryModel = model('Enquiry', EnquirySchema);
