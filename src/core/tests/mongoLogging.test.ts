import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { connectDB } from '../loaders/connectToMongo.js';
import { logProcessFailure } from '../loaders/gracefulShutdown.js';
import { captureLogs, expectNoSentinels, type LogCapture } from '../../tests/logCapture.js';

let logs: LogCapture;
beforeEach(() => {
    logs = captureLogs();
});
afterEach(() => {
    logs.restore();
});

describe('database logging', () => {
    it('keeps mongoose query debug off after connecting', async () => {
        const debugOn = true; // what the old development branch did
        mongoose.set('debug', debugOn);
        await connectDB();

        expect(mongoose.get('debug')).toBeFalsy();
    });

    it('does not print queries, to the log or to the console', async () => {
        const printed: string[] = [];
        const spies = (['log', 'info', 'debug', 'warn'] as const).map((method) =>
            vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
                printed.push(args.map(String).join(' '));
            }),
        );
        try {
            const Probe = mongoose.model('LogProbe', new mongoose.Schema({ email: String }));
            await Probe.create({ email: 'sentinel-query@example.com' });
            await Probe.findOne({ email: 'sentinel-query@example.com' });
        } finally {
            spies.forEach((spy) => spy.mockRestore());
        }

        expect(printed.join('\n')).not.toContain('sentinel-query');
        expectNoSentinels(logs.text(), ['sentinel-query@example.com']);
    });
});

describe('logProcessFailure', () => {
    it('logs an Error reason without its message', () => {
        logProcessFailure(
            'unhandledRejection',
            new Error('SENTINEL_REASON mongodb://u:SENTINEL_PW@h'),
        );

        expect(logs.text()).toContain('Unhandled promise rejection');
        expect(logs.text()).toContain('"name":"Error"');
        expectNoSentinels(logs.text(), ['SENTINEL_REASON', 'SENTINEL_PW']);
    });

    it('logs a string or object reason without its text', () => {
        logProcessFailure('unhandledRejection', 'SENTINEL_STRING_REASON');
        logProcessFailure('uncaughtException', { message: 'SENTINEL_OBJECT_REASON' });

        expect(logs.text()).toContain('Uncaught exception');
        expect(logs.text()).toContain('"name":"NonError"');
        expectNoSentinels(logs.text(), ['SENTINEL_STRING_REASON', 'SENTINEL_OBJECT_REASON']);
    });
});
