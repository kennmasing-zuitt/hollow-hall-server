import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The host cannot build the image, so these checks read the files as text (CI builds and runs it).
const read = (name: string): string =>
    readFileSync(new URL(`../../../${name}`, import.meta.url), 'utf8');
const lines = (text: string): string[] =>
    text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('#'));

describe('.dockerignore', () => {
    const ignored = lines(read('.dockerignore'));

    it('keeps secrets, dependencies, state and git out of the build context', () => {
        for (const pattern of [
            '.env*',
            'node_modules',
            '.verify',
            '.git',
            'coverage',
            '**/tests',
        ]) {
            expect(ignored).toContain(pattern);
        }
    });

    it('lets the files the image needs through', () => {
        for (const needed of [
            'package-lock.json',
            'package.json',
            'migrations',
            'migrate-mongo-config.js',
            'src',
        ]) {
            expect(ignored).not.toContain(needed);
        }
        expect(ignored.some((pattern) => pattern.startsWith('tsconfig'))).toBe(false);
    });
});

describe('Dockerfile', () => {
    const dockerfile = read('Dockerfile');
    const instructions = lines(dockerfile).join('\n');

    it('runs as the node user, starts with npm start and has a health check', () => {
        expect(instructions).toMatch(/^USER node$/m);
        expect(instructions).toMatch(/^HEALTHCHECK .*\/health/ms);
        expect(instructions).toContain('CMD ["npm", "start"]');
    });

    it('uses a pinned major base tag in every stage', () => {
        const bases = [...instructions.matchAll(/^FROM (\S+)/gm)].map((match) => match[1]);
        expect(bases.length).toBeGreaterThanOrEqual(3);
        expect(new Set(bases)).toEqual(new Set(['node:22-alpine']));
    });

    it('sets no secret through ENV or ARG', () => {
        const declared = instructions.match(/^(ENV|ARG) .*$/gm) ?? [];
        for (const line of declared) {
            expect(line).not.toMatch(/SECRET|PASSWORD|PASS\b|KEY|TOKEN/i);
        }
    });
});
