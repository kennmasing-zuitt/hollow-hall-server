import type { ReporterOptions } from 'envalid';
import { EnvMissingError } from 'envalid';

// Prints the NAMES of missing and invalid variables, never their values or the validator's text:
// envalid's own reporter echoes the input for some validators (`Invalid port input: "<value>"`),
// and a mistyped secret must not end up in a deploy log. Then it exits with code 1.
export function namesOnlyReporter<T>({ errors }: ReporterOptions<T>): void {
    const names = Object.entries(errors) as [string, Error | undefined][];
    if (names.length === 0) return;
    const missing = names.filter(([, err]) => err instanceof EnvMissingError).map(([name]) => name);
    const invalid = names.filter(([, err]) => !(err instanceof EnvMissingError)).map(([n]) => n);
    const lines = ['Environment check failed.'];
    if (missing.length) lines.push(`Missing environment variables: ${missing.sort().join(', ')}`);
    if (invalid.length) lines.push(`Invalid environment variables: ${invalid.sort().join(', ')}`);
    process.stderr.write(`${lines.join('\n')}\n`);
    process.exit(1);
}
