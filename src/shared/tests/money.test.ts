import { describe, expect, it } from 'vitest';
import { centavosToPesos, pesosToCentavos } from '../money.js';

describe('money', () => {
    it.each([
        [10.05, 1005],
        [10, 1000],
        [1500.5, 150_050],
        [0.01, 1],
        [0, 0],
        [19.99, 1999],
        // a float sum that prints long is refused, not rounded
        [0.1 + 0.2, null],
        // a third decimal is refused, never rounded
        [10.005, null],
        [1.999, null],
        // not a plain amount
        [-5, null],
        [1e21, null],
        [Number.NaN, null],
        [Infinity, null],
    ])('turns %s pesos into %s centavos', (pesos, centavos) => {
        expect(pesosToCentavos(pesos)).toBe(centavos);
    });

    it('turns whole centavos back into pesos', () => {
        expect(centavosToPesos(1005)).toBe(10.05);
        expect(centavosToPesos(150_000)).toBe(1500);
        expect(centavosToPesos(1)).toBe(0.01);
    });

    it('round-trips every price with two decimals', () => {
        for (const centavos of [1, 99, 100, 1999, 123_456, 9_999_999]) {
            expect(pesosToCentavos(centavosToPesos(centavos))).toBe(centavos);
        }
    });
});
