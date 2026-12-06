import { z } from 'zod';

// Money comes in as pesos and is stored as whole centavos. The number is read as the shortest
// decimal text it prints as ("10.05"), so no float arithmetic can round a fraction away: a price
// with a third decimal is refused, never rounded.
const PESOS_TEXT = /^(\d+)(?:\.(\d{1,2}))?$/;

export function pesosToCentavos(pesos: number): number | null {
    const match = PESOS_TEXT.exec(String(pesos));
    if (!match) return null;
    const centavos = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
    return Number.isSafeInteger(centavos) ? centavos : null;
}

export const centavosToPesos = (centavos: number): number => centavos / 100;

// A price above 0 with at most two decimals. Used for create and edit; the result is centavos.
export const Pesos = z
    .number('Price must be a number.')
    .refine((value) => Number.isFinite(value) && value > 0, 'Price must be above 0.')
    .refine(
        (value) => pesosToCentavos(value) !== null,
        'Price can have at most 2 decimals and must be a reasonable amount.',
    )
    .transform((value) => pesosToCentavos(value) as number);
