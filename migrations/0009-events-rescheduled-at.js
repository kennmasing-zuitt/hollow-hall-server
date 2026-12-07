// 0009: `events.rescheduledAt` (EBS-105, decision 1C). An optional private date: when the admin last
// changed the start of an on-sale event. A buyer can cancel until the later of (start - 24 hours)
// and (the earlier of rescheduledAt + 24 hours and the start). A missing value means "never
// rescheduled", so there is no data to move and no index to build: up and down change nothing.
// The migration is here so the change of the stored shape has its number.
// TODO(EBS-105): the field is not in the approved ERD v7 yet; the lead adds it.

export async function up() {}

export async function down() {}
