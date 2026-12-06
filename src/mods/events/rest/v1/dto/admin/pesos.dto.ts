import { z } from 'zod';
import { pesosToCentavos } from '../../../../../../shared/money.js';

// A price above 0 with at most two decimals. Used for create and edit; the result is centavos.
export const Pesos = z
    .number('Price must be a number.')
    .refine((value) => Number.isFinite(value) && value > 0, 'Price must be above 0.')
    .refine(
        (value) => pesosToCentavos(value) !== null,
        'Price can have at most 2 decimals and must be a reasonable amount.',
    )
    .transform((value) => pesosToCentavos(value) as number);
