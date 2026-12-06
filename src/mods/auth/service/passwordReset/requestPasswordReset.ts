import { issueResetLink } from './issueResetLink.js';
import { runInBackground } from './background.js';

// The answer must not depend on whether the account exists, so nothing here looks at the
// database: it schedules one task for every email and returns. The task does the lookup, the
// document and the email.
export function requestPasswordReset(email: string): void {
    runInBackground('issueResetLink', () => issueResetLink(email));
}
