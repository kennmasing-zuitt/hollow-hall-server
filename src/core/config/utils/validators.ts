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
