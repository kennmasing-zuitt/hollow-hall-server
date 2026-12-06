import type { Request } from 'express';

// Deletes the session document of this request (signed in or anonymous). Safe to call twice.
export async function endSession(req: Request): Promise<void> {
    const session = req.session;
    if (!session) return;
    await new Promise<void>((resolve, reject) =>
        session.destroy((err: unknown) => (err ? reject(err) : resolve())),
    );
}
