// Money comes in as pesos and is stored as whole centavos. The number is read as the shortest
// decimal text it prints as ("10.05"), so no float arithmetic can round a fraction away: an
// amount with a third decimal is refused (null), never rounded.
const PESOS_TEXT = /^(\d+)(?:\.(\d{1,2}))?$/;

export function pesosToCentavos(pesos: number): number | null {
    const match = PESOS_TEXT.exec(String(pesos));
    if (!match) return null;
    const centavos = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
    return Number.isSafeInteger(centavos) ? centavos : null;
}

export const centavosToPesos = (centavos: number): number => centavos / 100;
