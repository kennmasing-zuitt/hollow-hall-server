// An in-process SMTP server for tests. It keeps what it accepts, can refuse a recipient or the
// message with a chosen text, and can require a login. It listens on 127.0.0.1 on a free port
// and never relays anything.
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import type { AddressInfo } from 'node:net';

export interface CaughtMail {
    from: string;
    to: string[];
    subject: string;
    text: string;
    messageId: string;
}

export interface CatcherOptions {
    // Refuse every recipient (550) with this server text
    rejectRecipientWith?: string;
    // Accept recipients but refuse the message after DATA (554) with this server text
    rejectDataWith?: string;
    // Wait this long before the server accepts a message (to test two requests at once)
    acceptDelayMs?: number;
    // Require this login
    auth?: { user: string; pass: string };
}

export interface MailCatcher {
    port: number;
    messages: CaughtMail[];
    stop(): Promise<void>;
}

function refusal(message: string, responseCode: number): Error {
    return Object.assign(new Error(message), { responseCode });
}

export async function startMailCatcher(options: CatcherOptions = {}): Promise<MailCatcher> {
    const messages: CaughtMail[] = [];
    const server = new SMTPServer({
        disabledCommands: options.auth ? ['STARTTLS'] : ['STARTTLS', 'AUTH'],
        authOptional: !options.auth,
        allowInsecureAuth: true,
        logger: false,
        onAuth(auth, _session, done) {
            if (
                options.auth &&
                auth.username === options.auth.user &&
                auth.password === options.auth.pass
            ) {
                done(null, { user: auth.username });
            } else {
                done(refusal('535 login refused by test server', 535));
            }
        },
        onRcptTo(_address, _session, done) {
            done(options.rejectRecipientWith ? refusal(options.rejectRecipientWith, 550) : null);
        },
        onData(stream, session, done) {
            simpleParser(stream).then(
                async (parsed) => {
                    if (options.acceptDelayMs) {
                        await new Promise((resolve) => setTimeout(resolve, options.acceptDelayMs));
                    }
                    if (options.rejectDataWith) {
                        done(refusal(options.rejectDataWith, 554));
                        return;
                    }
                    const to = [parsed.to]
                        .flat()
                        .flatMap((a) => a?.value.map((v) => v.address ?? '') ?? []);
                    messages.push({
                        from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
                        to,
                        subject: parsed.subject ?? '',
                        text: parsed.text ?? '',
                        messageId: parsed.messageId ?? '',
                    });
                    done();
                },
                (err: unknown) => done(err instanceof Error ? err : new Error('parse failed')),
            );
        },
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.server.address() as AddressInfo;
    return {
        port,
        messages,
        stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
}
