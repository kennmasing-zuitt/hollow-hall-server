// EBS-69, acceptance 2: the endpoint inventory is compared with the saved Confluence page by
// `scripts/verify/contract-check.mjs` (also `npm run verify -- contract-check`). This file runs that
// check on the real page copy (it must pass) and on three changed copies (it must fail, naming the
// difference), so the check cannot pass by being blind.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const PAGE = 'src/tests/integration/contract/endpoints-page.html';
const dir = mkdtempSync(join(tmpdir(), 'hh-contract-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Result {
    ok: boolean;
    page?: number;
    fixture?: number;
    problems: string[];
}

function check(page: string): { code: number; result: Result } {
    try {
        const out = execFileSync(process.execPath, ['scripts/verify/contract-check.mjs', page], {
            encoding: 'utf8',
        });
        return { code: 0, result: JSON.parse(out) as Result };
    } catch (err) {
        const failed = err as { status: number; stdout: string };
        return { code: failed.status, result: JSON.parse(failed.stdout) as Result };
    }
}

function changed(name: string, edit: (html: string) => string): string {
    const file = join(dir, name);
    writeFileSync(file, edit(readFileSync(PAGE, 'utf8')));
    return file;
}

describe('contract-check', () => {
    it('finds 41 = 41 and no difference between endpoints.ts and the saved page', () => {
        const { code, result } = check(PAGE);
        expect(code).toBe(0);
        expect(result).toEqual({ ok: true, page: 41, fixture: 41, problems: [] });
    });

    it('fails when the page has a route the fixture lacks', () => {
        const file = changed('extra.html', (html) =>
            html.replace(
                '</tbody>\n</table>\n<h3>Account</h3>',
                '<tr><td><code>GET</code></td><td><code>/auth/extra</code></td><td>Public</td><td>200</td></tr></tbody>\n</table>\n<h3>Account</h3>',
            ),
        );
        const { code, result } = check(file);
        expect(code).toBe(1);
        expect(result.problems).toEqual(['on the page, missing in endpoints.ts: GET /auth/extra']);
    });

    it('fails when the fixture has a route the page lacks', () => {
        const file = changed('missing.html', (html) =>
            html.replace(
                /<tr>\s*<td><code>GET<\/code><\/td>\s*<td><code>\/auth\/me<\/code><\/td>[\s\S]*?<\/tr>/,
                '',
            ),
        );
        const { code, result } = check(file);
        expect(code).toBe(1);
        expect(result.problems).toEqual(['in endpoints.ts, not on the page: GET /auth/me']);
    });

    it('fails when access or success status differs', () => {
        const file = changed('access.html', (html) =>
            html
                .replace(/(<code>\/admin\/refunds<\/code><\/td>\s*<td>)Admin only/, '$1Signed in')
                .replace(
                    /(<code>\/enquiries<\/code><\/td>\s*<td>Signed in<\/td>\s*<td>)201/,
                    '$1200',
                ),
        );
        const { code, result } = check(file);
        expect(code).toBe(1);
        expect([...result.problems].sort()).toEqual([
            'GET /admin/refunds: access is admin in endpoints.ts, signedIn on the page',
            'POST /enquiries: success is 201 in endpoints.ts, 200 on the page',
        ]);
    });

    it('fails with a clear message when the page file does not exist', () => {
        const { code, result } = check(join(dir, 'nope.html'));
        expect(code).toBe(1);
        expect(result.problems[0]).toMatch(/no such page file/);
    });
});
