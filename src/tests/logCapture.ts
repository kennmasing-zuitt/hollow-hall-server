// Test helper and release gate for logging: collects what the real logger writes (after its
// formatter) so a test can prove that a secret never reaches the log. Identity (EBS-51, 55-58)
// and payment (EBS-63 on) tickets call it in their own tests.
import { Writable } from 'node:stream';
import winston from 'winston';
import { logger } from '../core/logger.js';

export interface LogCapture {
    // Everything written, one formatted line per entry joined by newlines
    text(): string;
    lines(): string[];
    // The JSON metadata at the end of each line (dev format), already redacted
    entries(): Record<string, unknown>[];
    restore(): void;
}

export function captureLogs(): LogCapture {
    const lines: string[] = [];
    const stream = new Writable({
        write(chunk: Buffer | string, _encoding, done) {
            lines.push(...String(chunk).split('\n').filter(Boolean));
            done();
        },
    });
    const transport = new winston.transports.Stream({ stream });
    const previousLevel = logger.level;
    // The test env logs errors only; the gate needs every level.
    logger.level = 'debug';
    logger.add(transport);
    return {
        text: () => lines.join('\n'),
        lines: () => [...lines],
        entries: () =>
            lines.flatMap((line) => {
                const start = line.indexOf(' {');
                if (start < 0) return [];
                try {
                    return [JSON.parse(line.slice(start + 1)) as Record<string, unknown>];
                } catch {
                    return [];
                }
            }),
        restore: () => {
            logger.remove(transport);
            logger.level = previousLevel;
        },
    };
}

// Fails (naming the leaked values) when any sentinel appears in the text.
export function expectNoSentinels(text: string, sentinels: string[]): void {
    const leaked = sentinels.filter((sentinel) => text.includes(sentinel));
    if (leaked.length) {
        throw new Error(`Log output contains ${leaked.length} sentinel(s): ${leaked.join(', ')}`);
    }
}
