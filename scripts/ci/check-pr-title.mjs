// Checks that a pull request title is a Conventional Commit (release-please reads it).
// CI passes the title in the PR_TITLE environment variable.
import { fileURLToPath } from 'node:url';

const TITLE_PATTERN =
    /^(feat|fix|perf|refactor|docs|test|build|ci|chore|style|revert)(\([A-Za-z0-9._-]+\))?!?: \S.*$/;

export const isConventionalTitle = (title) => TITLE_PATTERN.test(title ?? '');

const check = () => {
    const title = process.env.PR_TITLE ?? '';
    if (isConventionalTitle(title)) {
        console.log(`PR title OK: ${title}`);
        return 0;
    }
    console.error(`PR title is not a Conventional Commit: "${title}"`);
    console.error('Expected: <type>(<scope>): <summary> (EBS-<n>)');
    console.error('Types: feat, fix, perf, refactor, docs, test, build, ci, chore, style, revert.');
    console.error('Example: feat(auth): cookie sign-in (EBS-51)');
    return 1;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    process.exitCode = check();
}
