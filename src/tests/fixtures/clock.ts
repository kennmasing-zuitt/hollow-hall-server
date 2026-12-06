// A fake clock for tests that depend on the date: reference numbers (Manila day), hold expiry,
// cancel windows. Only `Date` is faked, so timers and the database driver keep working.
import { vi } from 'vitest';

const MANILA = 'Asia/Manila'; // UTC+8, no daylight saving

// A Manila wall-clock time as a UTC instant: atManila('2026-12-06T10:00') is 02:00 UTC.
export function atManila(local: string): Date {
    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/.exec(local);
    if (!match) throw new Error(`atManila needs YYYY-MM-DDTHH:mm, got "${local}"`);
    return new Date(`${match[1]}T${match[2]}:${match[3] ?? '00'}+08:00`);
}

// The calendar day in Manila as YYMMDD, the date part of HHB-/HHE-/HHP- references.
export function manilaYYMMDD(at: Date): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: MANILA,
        year: '2-digit',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(at);
    const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
    return `${part('year')}${part('month')}${part('day')}`;
}

export interface FakeClock {
    now(): Date;
    advance(minutes: number): void;
    restore(): void;
}

// Freezes `Date` at a Manila time (or an instant). Call restore() in afterEach.
export function useFakeClock(at: string | Date = '2026-12-06T10:00'): FakeClock {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(typeof at === 'string' ? atManila(at) : at);
    return {
        now: () => new Date(),
        advance: (minutes) => vi.setSystemTime(new Date(Date.now() + minutes * 60_000)),
        restore: () => vi.useRealTimers(),
    };
}
