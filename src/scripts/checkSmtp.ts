// `npm run email:check`: can this machine reach the configured SMTP host? Prints { ok, code } only.
import { verifySmtp } from '../mods/email/index.js';

const result = await verifySmtp();
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exit(result.ok ? 0 : 1);
