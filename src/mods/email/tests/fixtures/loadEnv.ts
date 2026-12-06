// Child process for envCheck.test.ts: loads the environment module and prints "loaded".
import { env } from '../../../../core/config/env.js';

process.stdout.write(env.SMTP_HOST ? 'loaded\n' : 'empty\n');
