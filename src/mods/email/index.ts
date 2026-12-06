// Email foundation (EBS-72). A service-only module: no routes, so it is not in src/mods/index.ts.
// Other features (enquiry reply, booking confirmation, password reset) import from here.
export { sendEmail } from './service/sendEmail.js';
export { verifySmtp, type SmtpCheck } from './service/verifySmtp.js';
export { setMailTransport } from './service/transport.js';
export {
    createSmtpTransport,
    smtpConfigFromEnv,
    type SmtpConfig,
} from './transport/smtpTransport.js';
export type * from './email.types.js';
