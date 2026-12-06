import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import n from 'eslint-plugin-n';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';

export default defineConfig(
    { ignores: ['dist', 'coverage'] },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        plugins: { n },
        rules: {
            'n/no-process-env': 'error',
            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    ignoreRestSiblings: true,
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    caughtErrorsIgnorePattern: '^_',
                },
            ],
            'no-console': 'error',
        },
    },
    { files: ['src/core/config/env.ts'], rules: { 'n/no-process-env': 'off' } },
    // verify-hh scripts are plain Node ES modules that read the environment and print JSON
    {
        files: ['scripts/**/*.mjs'],
        languageOptions: n.configs['flat/recommended-module'].languageOptions,
        rules: { 'n/no-process-env': 'off', 'no-console': 'off' },
    },
    // Tooling that runs outside the app (no `env` module): migrate-mongo settings and migrations
    // are plain Node ES modules, and the Vitest config chooses the test database.
    {
        files: ['migrate-mongo-config.js', 'migrations/**/*.js'],
        languageOptions: n.configs['flat/recommended-module'].languageOptions,
        rules: { 'n/no-process-env': 'off' },
    },
    { files: ['vitest.config.ts'], rules: { 'n/no-process-env': 'off' } },
    prettier,
);
