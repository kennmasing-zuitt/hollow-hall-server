import { EnvError, makeValidator } from 'envalid';

export const mongoUri = makeValidator<string>((input) => {
    if (!/^mongodb(\+srv)?:\/\//.test(input)) {
        throw new EnvError('must start with mongodb:// or mongodb+srv://');
    }
    return input;
});

export const commaList = makeValidator<string[]>((input) =>
    input
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
);

export const secret = makeValidator<string>((input) => {
    if (input.length < 32) throw new EnvError('must be at least 32 characters');
    return input;
});

// Empty means "not set"; a value must be a real secret.
export const optionalSecret = makeValidator<string>((input) => {
    if (input !== '' && input.length < 32)
        throw new EnvError('must be empty or at least 32 characters');
    return input;
});

export const nonEmptyStr = makeValidator<string>((input) => {
    if (input.trim() === '') throw new EnvError('must not be empty');
    return input;
});

// A whole number between `min` and `max` (both included).
export const intInRange = (min: number, max: number) =>
    makeValidator<number>((input) => {
        const value = Number(input);
        if (input.trim() === '' || !Number.isInteger(value) || value < min || value > max) {
            throw new EnvError(`must be a whole number from ${min} to ${max}`);
        }
        return value;
    });

// A provider key of the test environment. Empty means "not set"; a value must start with the
// test prefix (`sk_test_`, `pk_test_`), so a live key (`sk_live_`) stops the API at start-up
// and never reaches the provider adapter. The value is never part of the error text.
export const testModeKey = (prefix: string) =>
    makeValidator<string>((input) => {
        if (input !== '' && !input.startsWith(prefix)) {
            throw new EnvError(`must be empty or a test key starting with ${prefix}`);
        }
        return input;
    });
