import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const script = 'scripts/ci/check-pr-title.mjs';

const readJson = (path: string): Record<string, unknown> =>
    JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

const checkTitle = async (title: string | undefined): Promise<{ code: number; stderr: string }> => {
    // A clean environment: only PR_TITLE, or nothing at all
    const env: NodeJS.ProcessEnv = title === undefined ? {} : { PR_TITLE: title };
    try {
        await run(process.execPath, [script], { env });
        return { code: 0, stderr: '' };
    } catch (error) {
        const failed = error as { code?: number; stderr?: string };
        return { code: failed.code ?? -1, stderr: failed.stderr ?? '' };
    }
};

describe('PR title check', () => {
    it.each([
        'feat(auth): cookie sign-in (EBS-51)',
        'feat(EBS-52): add verify CLI',
        'fix: y',
        'chore(main): release 1.1.0',
        'feat(core)!: breaking change',
        'docs: add AGENTS.md',
        'ci(release): release-please releases and changelog (EBS-71)',
    ])('accepts %s', async (title) => {
        expect((await checkTitle(title)).code).toBe(0);
    });

    it.each([
        'Merge pull request #28 from kennmasing-zuitt/feat-x',
        'add example module',
        'Feat: x',
        'feat:x',
        'feature(auth): x',
        'feat(): x',
        'feat(auth):  ',
        '',
    ])('rejects "%s" with exit 1 and a message naming the rule', async (title) => {
        const result = await checkTitle(title);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('not a Conventional Commit');
        expect(result.stderr).toContain('<type>(<scope>): <summary> (EBS-<n>)');
    });

    it('rejects a missing PR_TITLE', async () => {
        const result = await checkTitle(undefined);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('not a Conventional Commit');
    });
});

describe('release-please files', () => {
    const config = readJson('release-please-config.json');
    const packages = config.packages as Record<string, Record<string, unknown>>;
    const root = packages['.'];

    it('releases the root package as a node package with plain vX.Y.Z tags', () => {
        expect(root?.['release-type']).toBe('node');
        expect(root?.['include-component-in-tag']).toBe(false);
        expect(root?.['changelog-path']).toBe('CHANGELOG.md');
    });

    it('starts after the last legacy commit', () => {
        expect(config['bootstrap-sha']).toMatch(/^[0-9a-f]{40}$/);
    });

    it('keeps the manifest version equal to package.json', () => {
        const manifest = readJson('.release-please-manifest.json');
        expect(manifest['.']).toBe(readJson('package.json').version);
    });

    it('grants the release workflow only contents and pull-requests write', () => {
        const workflow = readFileSync('.github/workflows/release-please.yml', 'utf8');
        const lines = workflow.split('\n');
        const start = lines.indexOf('permissions:');
        expect(start).toBeGreaterThan(-1);
        const block: string[] = [];
        for (const line of lines.slice(start + 1)) {
            if (!line.startsWith(' ')) break;
            block.push(line.trim());
        }
        expect(block).toEqual(['contents: write', 'pull-requests: write']);
        // The release-please job runs one action; the image job (EBS-106) is a separate job
        const releaseJob = workflow.slice(
            workflow.indexOf('    release-please:'),
            workflow.indexOf('    publish:'),
        );
        expect(releaseJob.match(/^\s+- uses:/gm)).toHaveLength(1);
    });

    it('publishes the image only in the publish job, with packages write only there', () => {
        const workflow = readFileSync('.github/workflows/release-please.yml', 'utf8');
        const publishJob = workflow.slice(workflow.indexOf('    publish:'));
        expect(publishJob).toContain('needs: release-please');
        expect(publishJob).toContain("needs.release-please.outputs.release_created == 'true'");
        expect(publishJob).toContain('packages: write');
        expect(publishJob).toContain('platforms: linux/amd64');
        expect(publishJob).toContain('imagetools inspect');
        expect(
            workflow.slice(0, workflow.indexOf('    publish:')).match(/packages: write/g),
        ).toBeNull();
        expect(workflow).toContain('workflow_dispatch:');
    });
});
