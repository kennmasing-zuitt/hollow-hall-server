declare global {
    namespace Express {
        interface Request {
            validatedData?: unknown;
            validatedParams?: unknown;
            validatedQuery?: unknown;
            // Set by `authenticate` from the session, never from the request body
            user?: { id: string; role: 'customer' | 'admin' };
        }
    }
}

export {};
