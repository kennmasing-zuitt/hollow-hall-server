// Seats in one box when the tier does not say (the client mock: `tier.maxParty ?? 8`)
export const DEFAULT_MAX_PARTY = 8;

// The admin inbox shows 12 enquiries a page, like the other admin lists
export const ADMIN_PAGE_SIZE = 12;

// The contract's message for a tier that cannot be asked about
export const NOT_BY_ENQUIRY = 'This ticket type is not taken by enquiry.';

// The most replies one enquiry keeps, failed ones included (they stay with the enquiry, no TTL).
// 50 replies: confirmed 2026-12-07 (EBS-105).
export const MAX_REPLIES = 50;

export const REPLY_IN_FLIGHT = 'This reply is already being sent.';
export const REPLY_CAP_REACHED = 'This enquiry has too many replies.';
