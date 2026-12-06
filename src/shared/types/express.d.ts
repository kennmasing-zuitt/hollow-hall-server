declare global {
    namespace Express {
        interface Request {
            validatedData?: unknown;
            validatedParams?: unknown;
            validatedQuery?: unknown;
        }
    }
}

export {};
