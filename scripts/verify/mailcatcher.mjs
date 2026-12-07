// verify-hh: a small mail catcher for `up` (EBS-70). It is one more process of the stack group.
// 1. An SMTP server on 127.0.0.1:MAIL_SMTP_PORT that keeps what it accepts. It never relays.
// 2. A control API on 127.0.0.1:MAIL_CTL_PORT, used by `verify -- mail` and the flows:
//    GET /messages            what was caught: to, from, subject, a hash, the length of the text, and
//                             `hasQrText` (does the text contain a `HHB1:` ticket QR text? EBS-63)
//    DELETE /messages         forget them
//    POST /refuse?on=true     refuse every recipient (550) until `on=false`
// The text of a message is never returned, only its SHA-256 hash and its length.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { simpleParser } from 'mailparser';
import { SMTPServer } from 'smtp-server';

const { MAIL_SMTP_PORT, MAIL_CTL_PORT } = process.env;
const messages = [];
let refusing = false;

const smtp = new SMTPServer({
    disabledCommands: ['STARTTLS', 'AUTH'],
    authOptional: true,
    logger: false,
    onRcptTo(_address, _session, done) {
        if (!refusing) return done();
        done(
            Object.assign(new Error('Recipient refused by the verify catcher'), {
                responseCode: 550,
            }),
        );
    },
    onData(stream, _session, done) {
        simpleParser(stream).then(
            (parsed) => {
                const text = parsed.text ?? '';
                messages.push({
                    at: new Date().toISOString(),
                    from: parsed.from?.value.map((v) => v.address).join(',') ?? '',
                    to: [parsed.to]
                        .flat()
                        .flatMap((a) => a?.value.map((v) => v.address ?? '') ?? []),
                    subject: parsed.subject ?? '',
                    textSha256: createHash('sha256').update(text).digest('hex').slice(0, 16),
                    textLength: text.length,
                    hasQrText: text.includes('HHB1:'),
                });
                done();
            },
            (err) => done(err instanceof Error ? err : new Error('parse failed')),
        );
    },
});

const control = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const send = (status, body) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
    };
    if (url.pathname === '/messages' && req.method === 'GET')
        return send(200, { refusing, messages });
    if (url.pathname === '/messages' && req.method === 'DELETE') {
        messages.length = 0;
        return send(200, { refusing, messages });
    }
    if (url.pathname === '/refuse' && req.method === 'POST') {
        refusing = url.searchParams.get('on') === 'true';
        return send(200, { refusing, messages });
    }
    send(404, { message: 'Not found.' });
});

smtp.listen(Number(MAIL_SMTP_PORT), '127.0.0.1', () => {
    control.listen(Number(MAIL_CTL_PORT), '127.0.0.1', () => {
        console.log(`[mail] catcher on SMTP ${MAIL_SMTP_PORT}, control ${MAIL_CTL_PORT}`);
    });
});

const stop = () => process.exit(0);
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
