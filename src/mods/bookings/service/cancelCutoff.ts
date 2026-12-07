// A whole-booking cancel closes 24 hours before the event starts: the service refuses from then on
// and the booking view shows the same moment as `cancelUntil`.
export const CANCEL_CUTOFF_MS = 24 * 60 * 60 * 1000;
