import type { TierRecord } from '../db/event.types.js';
import { eventsRepository } from '../db/repository/index.js';

// The live event as the checkout page shows it next to a hold (the client mock's `eventOf`):
// the acts, the gates time and every tier as it is stored now. Any status, so a hold on a
// cancelled event still reads. `null` when the event is gone. The holds DTO turns the tiers into
// the public shape (this service is version-neutral and knows no DTO).
export interface HoldEventView {
    acts: string[];
    doorsAt: Date | null;
    tiers: TierRecord[];
}

export async function holdEvent(id: unknown): Promise<HoldEventView | null> {
    const event = await eventsRepository.findById(String(id));
    if (!event) return null;
    return {
        acts: event.acts ?? [],
        doorsAt: event.gatesAt ?? null,
        tiers: event.tiers ?? [],
    };
}
