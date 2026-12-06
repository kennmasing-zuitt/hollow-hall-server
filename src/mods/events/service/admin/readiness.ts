import type { EventRecord, TierRecord } from '../../db/event.types.js';
import { MAX_QUANTITY, MAX_TIERS } from '../../db/event.model.js';

const isWhole = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value);

function tierProblems(tier: TierRecord, startsAt: Date | undefined): string[] {
    const label = `Tier "${tier.name}"`;
    const problems: string[] = [];
    if (tier.type !== 'enquire') {
        if (!isWhole(tier.priceCentavos) || tier.priceCentavos <= 0) {
            problems.push(`${label}: set a price above 0.`);
        }
        if (!isWhole(tier.quantity) || tier.quantity < 1 || tier.quantity > MAX_QUANTITY) {
            problems.push(
                `${label}: set a quantity from 1 to ${MAX_QUANTITY.toLocaleString('en-US')}.`,
            );
        }
    }
    if (tier.salesStartAt && tier.salesEndAt && tier.salesEndAt <= tier.salesStartAt) {
        problems.push(`${label}: sales must end after they start.`);
    }
    if (tier.salesEndAt && startsAt && tier.salesEndAt.getTime() > startsAt.getTime()) {
        problems.push(`${label}: sales must end before the event starts.`);
    }
    return problems;
}

// What is missing before an event can go on sale, in plain words for the admin. Pure: the
// caller passes the time.
export function publishProblems(event: EventRecord, now: Date): string[] {
    const problems: string[] = [];
    const startsAt = event.startsAt ?? undefined;
    if (!event.title?.trim()) problems.push('Add a title.');
    if (!event.venue?.label) problems.push('Add the venue.');
    if (!event.venue?.city) problems.push('Add the city.');
    if (!startsAt) problems.push('Set the start time.');
    else if (startsAt.getTime() <= now.getTime()) {
        problems.push('The start time must be in the future.');
    }
    if (event.gatesAt && startsAt && event.gatesAt.getTime() >= startsAt.getTime()) {
        problems.push('Gates must open before the event starts.');
    }
    const tiers = event.tiers ?? [];
    if (tiers.length < 1) problems.push('Add at least one ticket tier.');
    if (tiers.length > MAX_TIERS) problems.push(`Use ${MAX_TIERS} tiers or fewer.`);
    for (const tier of tiers) problems.push(...tierProblems(tier, startsAt));
    return problems;
}
