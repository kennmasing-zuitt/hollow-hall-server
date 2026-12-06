// Minutes a hold lasts (client `src/utils/hold.js`): general admission 20, VIP 30. A hold with
// tiers of both kinds runs for the longest.
export const HOLD_MINUTES = { ga: 20, vip: 30 } as const;

export const holdMinutesFor = (types: readonly ('ga' | 'vip')[]): number =>
    Math.max(...types.map((type) => HOLD_MINUTES[type]));
